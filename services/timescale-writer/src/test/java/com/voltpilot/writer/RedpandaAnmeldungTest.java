package com.voltpilot.writer;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.ServerSocket;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.errors.TopicAuthorizationException;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

/**
 * Die Anmeldung an Redpanda auf der Leseseite (Sicherheits-Audit K1: jeder Dienst hat ein eigenes
 * Konto): mit dem Broker, wie ihn das ausgelieferte {@code infra/prod/redpanda/init.sh} einrichtet,
 * meldet sich der Writer über seine {@code application.yml} an, schreibt den Datensatz der
 * Datenannahme, legt einen nicht schreibbaren in seine Ablage und liest seinen Rückstand - und darf
 * selbst keine Messdaten einspeisen.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
class RedpandaAnmeldungTest {

    private static final String TENANT = "00000000-0000-0000-0000-000000000001";
    private static final String SITE = "00000000-0000-0000-0000-000000000002";
    private static final String DEVICE = "00000000-0000-0000-0000-000000000003";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String VERWALTUNG = "v".repeat(32);
    private static final String ANNAHME = "a".repeat(32);
    private static final String SCHREIBER = "s".repeat(32);
    private static final int AUSSEN = freierPort();

    @Container
    static final GenericContainer<?> REDPANDA = redpanda();

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("timescale/timescaledb:2.17.2-pg16")
                    .asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("voltpilot")
            .withUsername("voltpilot")
            .withPassword("voltpilot_dev_pw")
            .withInitScript("writer-schema.sql");

    @Autowired
    KafkaTemplate<String, String> vorlageDesWriters;

    @Autowired
    KafkaAdmin verwaltungDesWriters;

    @BeforeAll
    static void einrichten() throws Exception {
        ExecResult lauf = REDPANDA.execInContainer("env", "REDPANDA_SECURITY_PROTOCOL=SASL_PLAINTEXT",
                "REDPANDA_ADMIN_PASSWORD=" + VERWALTUNG, "REDPANDA_INGEST_PASSWORD=" + ANNAHME,
                "REDPANDA_WRITER_PASSWORD=" + SCHREIBER, "REDPANDA_INIT_BROKERS=localhost:29092",
                "REDPANDA_INIT_ADMIN_API=localhost:9644", "bash", "/redpanda-init.sh");
        assertThat(lauf.getExitCode()).as(lauf.getStdout() + lauf.getStderr()).isZero();
        EreignisTabelleImTest.anlegen(POSTGRES, TENANT);
    }

    /** Die Zuhörer enden, solange ihr Broker läuft (siehe {@link WriterPipeTest}). */
    @AfterAll
    static void zuhoererBeenden(@Autowired KafkaListenerEndpointRegistry zuhoerer) {
        zuhoerer.stop();
    }

    @DynamicPropertySource
    static void wire(DynamicPropertyRegistry registry) {
        registry.add("REDPANDA_BOOTSTRAP_SERVERS", () -> "localhost:" + AUSSEN);
        registry.add("REDPANDA_SECURITY_PROTOCOL", () -> "SASL_PLAINTEXT");
        registry.add("REDPANDA_SASL_USERNAME", () -> "writer");
        registry.add("REDPANDA_SASL_PASSWORD", () -> SCHREIBER);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "voltpilot_app");
        registry.add("spring.datasource.password", () -> APP_PW);
    }

    @Test
    void liestSchreibtUndLegtAbMitSeinemKonto() throws Exception {
        try (KafkaProducer<String, String> annahme =
                new KafkaProducer<>(konto("ingest", ANNAHME), new StringSerializer(), new StringSerializer())) {
            String key = TENANT + ":" + SITE;
            annahme.send(new ProducerRecord<>("telemetry.raw", key, ereignis("2.29"))).get(30, SECONDS);
            // Eine Zahl, die in keine Spalte passt: der Datensatz gehört in die Ablage.
            annahme.send(new ProducerRecord<>("telemetry.raw", key, ereignis("1e400000"))).get(30, SECONDS);
        }

        TopicPartition ablage = new TopicPartition("telemetry.raw.dlt", 0);
        try (KafkaConsumer<String, String> betrieb = new KafkaConsumer<>(
                konto("voltpilot-admin", VERWALTUNG), new StringDeserializer(), new StringDeserializer())) {
            betrieb.assign(List.of(ablage));
            betrieb.seekToBeginning(List.of(ablage));
            int gefunden = 0;
            long frist = System.nanoTime() + Duration.ofSeconds(60).toNanos();
            while (gefunden == 0 && System.nanoTime() < frist) {
                gefunden = betrieb.poll(Duration.ofMillis(500)).count();
            }
            assertThat(gefunden).as("Datensatz in der Ablage").isEqualTo(1);
        }
        assertThat(zeilen()).isEqualTo(1);

        // Der Rückstand kommt über den Verwaltungs-Client: Gruppe und Topic-Enden lesen (der getaktete
        // Sammler ist im Testlauf aus, pom.xml).
        try (AdminKafkaLagProbe rueckstand = new KafkaLagMetricsConfig()
                .kafkaLagProbe(verwaltungDesWriters, "timescale-writer", Duration.ofSeconds(10))) {
            assertThat(rueckstand.currentOffsets()).filteredOn(p -> p.topic().equals("telemetry.raw"))
                    .isNotEmpty()
                    .allSatisfy(p -> assertThat(p.committed()).isEqualTo(p.endOffset()));
        }

        assertThatThrownBy(() -> vorlageDesWriters.send("telemetry.raw", "k", "{}").get(30, SECONDS))
                .as("der Writer speist keine Messdaten ein")
                .hasRootCauseInstanceOf(TopicAuthorizationException.class);
        try (Admin betrieb = Admin.create(konto("voltpilot-admin", VERWALTUNG))) {
            assertThat(betrieb.listConsumerGroupOffsets("timescale-writer")
                    .partitionsToOffsetAndMetadata().get(10, SECONDS).keySet())
                    .extracting(TopicPartition::topic).contains("telemetry.raw");
        }
    }

    private static Map<String, Object> konto(String name, String kennwort) {
        return Map.of("bootstrap.servers", "localhost:" + AUSSEN, "security.protocol", "SASL_PLAINTEXT",
                "sasl.mechanism", "SCRAM-SHA-256", "sasl.jaas.config",
                "org.apache.kafka.common.security.scram.ScramLoginModule required username=\"" + name
                        + "\" password=\"" + kennwort + "\";");
    }

    private static String ereignis(String leistung) {
        return "{\"schema_version\":\"1.0\",\"event_id\":\"" + UUID.randomUUID() + "\",\"tenant_id\":\""
                + TENANT + "\",\"site_id\":\"" + SITE + "\",\"device_id\":\"" + DEVICE
                + "\",\"observed_at\":\"2026-07-01T08:58:45.827Z\",\"ingested_at\":\"2026-07-01T08:58:46.000Z\","
                + "\"source_topic\":\"ems/" + TENANT + "/" + SITE + "/" + DEVICE + "/telemetry\","
                + "\"measurements\":{\"power_kw\":" + leistung + "}}";
    }

    private static int zeilen() throws Exception {
        try (Connection c = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                Statement st = c.createStatement();
                ResultSet rs = st.executeQuery("SELECT count(*) FROM telemetry WHERE device_id = '" + DEVICE + "'")) {
            rs.next();
            return rs.getInt(1);
        }
    }

    private static GenericContainer<?> redpanda() {
        GenericContainer<?> c = new GenericContainer<>(DockerImageName.parse("redpandadata/redpanda:v24.2.7"))
                .withCommand("redpanda", "start", "--smp=1", "--memory=1G", "--reserve-memory=0M",
                        "--overprovisioned", "--node-id=0", "--check=false",
                        "--kafka-addr=INTERNAL://0.0.0.0:29092,EXTERNAL://0.0.0.0:29093",
                        "--advertise-kafka-addr=INTERNAL://localhost:29092,EXTERNAL://localhost:" + AUSSEN)
                .withCopyFileToContainer(MountableFile.forHostPath(
                        Path.of("../../infra/prod/redpanda/init.sh").toAbsolutePath()), "/redpanda-init.sh")
                .waitingFor(Wait.forLogMessage(".*Successfully started Redpanda!.*", 1));
        c.setPortBindings(List.of(AUSSEN + ":29093"));
        return c;
    }

    private static int freierPort() {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
