package com.voltpilot.writer;

import static com.voltpilot.writer.Stoerungsstapel.V1;
import static com.voltpilot.writer.Stoerungsstapel.logEnde;
import static com.voltpilot.writer.Stoerungsstapel.senden;
import static com.voltpilot.writer.Stoerungsstapel.v1;
import static com.voltpilot.writer.Stoerungsstapel.warteAuf;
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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.producer.ProducerInterceptor;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.errors.TopicAuthorizationException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.event.GenericApplicationListener;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.event.ConsumerRetryAuthEvent;
import org.springframework.kafka.event.ConsumerStoppedEvent;
import org.springframework.kafka.event.KafkaEvent;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.DockerClientFactory;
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
 * selbst keine Messdaten einspeisen. Nach einer Abweisung tut er das alles wieder, ohne Neustart.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
class RedpandaAnmeldungTest {

    private static final String TENANT = "00000000-0000-0000-0000-000000000001";
    private static final String SITE = "00000000-0000-0000-0000-000000000002";
    private static final String DEVICE = "00000000-0000-0000-0000-000000000003";
    /** Eine Zahl, die in keine Spalte passt: der Datensatz gehört in die Ablage. */
    private static final String UNSCHREIBBAR = "1e400000";
    private static final String ABLAGE = V1 + WriterFehlerbehandlung.ABLAGE_ENDUNG;
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String VERWALTUNG = "v".repeat(32);
    private static final String ANNAHME = "a".repeat(32);
    private static final String SCHREIBER = "s".repeat(32);
    private static final int AUSSEN = freierPort();

    @Container
    static final GenericContainer<?> REDPANDA = redpanda(AUSSEN);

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
    static void vorbereiten() throws Exception {
        einrichten(REDPANDA, "SASL_PLAINTEXT", SCHREIBER);
        EreignisTabelleImTest.anlegen(POSTGRES, TENANT);
    }

    /** Die Zuhörer enden, solange ihr Broker läuft (siehe {@link WriterPipeTest}). */
    @AfterAll
    static void zuhoererBeenden(@Autowired KafkaListenerEndpointRegistry zuhoerer) {
        zuhoerer.stop();
    }

    @DynamicPropertySource
    static void wire(DynamicPropertyRegistry registry) {
        registry.add("REDPANDA_BOOTSTRAP_SERVERS", () -> host() + ":" + AUSSEN);
        registry.add("REDPANDA_SECURITY_PROTOCOL", () -> "SASL_PLAINTEXT");
        registry.add("REDPANDA_SASL_USERNAME", () -> "writer");
        registry.add("REDPANDA_SASL_PASSWORD", () -> SCHREIBER);
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "voltpilot_app");
        registry.add("spring.datasource.password", () -> APP_PW);
    }

    @Test
    void liestSchreibtUndLegtAbMitSeinemKonto() throws Exception {
        senden(konto(AUSSEN, "ingest", ANNAHME), V1, SITE, v1(SITE, DEVICE, "2026-07-01T08:58:45.827Z", "2.29"),
                v1(SITE, DEVICE, "2026-07-01T08:59:45.827Z", UNSCHREIBBAR));

        warteAuf("ein Datensatz in der Ablage", () -> abgelegt(AUSSEN) == 1);
        assertThat(zeilen(DEVICE)).isEqualTo(1);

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
        try (Admin betrieb = Admin.create(konto(AUSSEN, "voltpilot-admin", VERWALTUNG))) {
            assertThat(betrieb.listConsumerGroupOffsets("timescale-writer")
                    .partitionsToOffsetAndMetadata().get(10, SECONDS).keySet())
                    .extracting(TopicPartition::topic).contains("telemetry.raw");
        }
    }

    /**
     * Der Fehler aus der Probe zum Umschalten: der Writer bekam sein Konto, bevor Redpanda die Anmeldung
     * verlangte, und las danach bis zu einem Neustart nichts mehr, obwohl er sich bereit meldete.
     */
    @Test
    void nachEinerAbweisungLiestSchreibtUndLegtDerWriterOhneNeustartAb() throws Exception {
        String box = "00000000-0000-0000-0000-000000000004";
        int aussen = freierPort();
        try (GenericContainer<?> redpanda = redpanda(aussen)) {
            redpanda.start();
            einrichten(redpanda, "PLAINTEXT", SCHREIBER);
            Set<String> abgewiesen = ConcurrentHashMap.newKeySet();
            try (ConfigurableApplicationContext writer = writer(aussen, abgewiesen)) {
                warteAuf("Redpanda hat alle vier Verbraucher abgewiesen", () -> abgewiesen.size() == 4);

                einrichten(redpanda, "SASL_PLAINTEXT", SCHREIBER);
                senden(konto(aussen, "ingest", ANNAHME), V1, SITE, v1(SITE, box, "2026-07-01T09:00:45.827Z", "7.25"),
                        v1(SITE, box, "2026-07-01T09:01:45.827Z", UNSCHREIBBAR));

                warteAuf("geschrieben", () -> zeilen(box) == 1);
                warteAuf("abgelegt", () -> abgelegt(aussen) == 1);
                warteAuf("alle vier Verbraucher lesen wieder", () -> writer.getBean(KafkaListenerEndpointRegistry.class)
                        .getListenerContainers().stream().noneMatch(z -> z.getAssignedPartitions().isEmpty()));
            }
        }
    }

    /**
     * Trifft die Abweisung die erste Anmeldung des Producers der Ablage, sandte er nie wieder; der nächste
     * nicht schreibbare Datensatz hielt dann sein ganzes Thema an.
     */
    @Test
    void nachEinerAbweisungSeinesProducersLegtDerWriterOhneNeustartAb() throws Exception {
        String box = "00000000-0000-0000-0000-000000000005";
        int aussen = freierPort();
        try (GenericContainer<?> redpanda = redpanda(aussen)) {
            redpanda.start();
            einrichten(redpanda, "SASL_PLAINTEXT", SCHREIBER);
            VorDerAnmeldung.EINMAL.set(() -> einrichten(redpanda, "SASL_PLAINTEXT", "x".repeat(32)));
            try (ConfigurableApplicationContext writer = writer(aussen, ConcurrentHashMap.newKeySet(),
                    "--spring.kafka.producer.properties.interceptor.classes=" + VorDerAnmeldung.class.getName())) {
                Map<String, Object> annahme = konto(aussen, "ingest", ANNAHME);
                senden(annahme, V1, SITE, v1(SITE, box, "2026-07-01T09:02:45.827Z", UNSCHREIBBAR),
                        v1(SITE, box, "2026-07-01T09:03:45.827Z", "7.25"));
                warteAuf("der Datensatz hinter dem abgewiesenen ist geschrieben", () -> zeilen(box) == 1);
                assertThat(abgelegt(aussen)).as("der Producer wurde abgewiesen").isZero();

                einrichten(redpanda, "SASL_PLAINTEXT", SCHREIBER);
                senden(annahme, V1, SITE, v1(SITE, box, "2026-07-01T09:04:45.827Z", UNSCHREIBBAR),
                        v1(SITE, box, "2026-07-01T09:05:45.827Z", "7.5"));

                // Beide Fristen liegen unter den 120 s, nach denen ein Datensatz in einem stummen Producer abläuft.
                warteAuf("abgelegt", () -> abgelegt(aussen) == 1);
                warteAuf("der Datensatz dahinter ist geschrieben", () -> zeilen(box) == 2);
            }
        }
    }

    /** Kafka ruft {@link #configure} im Konstruktor des Producers auf, also vor dessen erster Anmeldung. */
    public static class VorDerAnmeldung implements ProducerInterceptor<String, String> {

        private interface Schritt {
            void tun() throws Exception;
        }

        private static final AtomicReference<Schritt> EINMAL = new AtomicReference<>();

        @Override
        public void configure(Map<String, ?> werte) {
            Schritt schritt = EINMAL.getAndSet(null);
            if (schritt != null) {
                try {
                    schritt.tun();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            }
        }

        @Override
        public ProducerRecord<String, String> onSend(ProducerRecord<String, String> satz) {
            return satz;
        }

        @Override
        public void close() {
        }
    }

    /** Der ganze Dienst an einem eigenen Redpanda; {@code abgewiesen} sammelt die Verbraucher, die es abweist. */
    private static ConfigurableApplicationContext writer(int aussen, Set<String> abgewiesen, String... weitere) {
        List<String> werte = new ArrayList<>(List.of("--server.port=0",
                "--REDPANDA_BOOTSTRAP_SERVERS=" + host() + ":" + aussen, "--REDPANDA_SECURITY_PROTOCOL=SASL_PLAINTEXT",
                "--REDPANDA_SASL_USERNAME=writer", "--REDPANDA_SASL_PASSWORD=" + SCHREIBER,
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(), "--spring.datasource.username=voltpilot_app",
                "--spring.datasource.password=" + APP_PW));
        werte.addAll(List.of(weitere));
        return new SpringApplicationBuilder(WriterApplication.class)
                .listeners(GenericApplicationListener.forEventType(KafkaEvent.class, e -> {
                    if (e instanceof ConsumerRetryAuthEvent || e instanceof ConsumerStoppedEvent ende
                            && ende.getReason() == ConsumerStoppedEvent.Reason.AUTH) {
                        abgewiesen.add(e.getContainer(MessageListenerContainer.class).getListenerId());
                    }
                }))
                .run(werte.toArray(String[]::new));
    }

    private static void einrichten(GenericContainer<?> redpanda, String protokoll, String kennwortDesWriters)
            throws Exception {
        ExecResult lauf = redpanda.execInContainer("env", "REDPANDA_SECURITY_PROTOCOL=" + protokoll,
                "REDPANDA_ADMIN_PASSWORD=" + VERWALTUNG, "REDPANDA_INGEST_PASSWORD=" + ANNAHME,
                "REDPANDA_WRITER_PASSWORD=" + kennwortDesWriters, "REDPANDA_INIT_BROKERS=localhost:29092",
                "REDPANDA_INIT_ADMIN_API=localhost:9644", "bash", "/redpanda-init.sh");
        assertThat(lauf.getExitCode()).as(lauf.getStdout() + lauf.getStderr()).isZero();
    }

    private static Map<String, Object> konto(int aussen, String name, String kennwort) {
        return Map.of("bootstrap.servers", host() + ":" + aussen, "security.protocol", "SASL_PLAINTEXT",
                "sasl.mechanism", "SCRAM-SHA-256", "sasl.jaas.config",
                "org.apache.kafka.common.security.scram.ScramLoginModule required username=\"" + name
                        + "\" password=\"" + kennwort + "\";");
    }

    private static long abgelegt(int aussen) throws Exception {
        return logEnde(konto(aussen, "voltpilot-admin", VERWALTUNG), ABLAGE);
    }

    private static int zeilen(String box) throws Exception {
        try (Connection c = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                Statement st = c.createStatement();
                ResultSet rs = st.executeQuery("SELECT count(*) FROM telemetry WHERE device_id = '" + box + "'")) {
            rs.next();
            return rs.getInt(1);
        }
    }

    private static GenericContainer<?> redpanda(int aussen) {
        GenericContainer<?> c = new GenericContainer<>(DockerImageName.parse("redpandadata/redpanda:v24.2.7"))
                .withCommand("redpanda", "start", "--smp=1", "--memory=1G", "--reserve-memory=0M",
                        "--overprovisioned", "--node-id=0", "--check=false",
                        "--kafka-addr=INTERNAL://0.0.0.0:29092,EXTERNAL://0.0.0.0:29093",
                        "--advertise-kafka-addr=INTERNAL://localhost:29092,EXTERNAL://" + host() + ":" + aussen)
                .withCopyFileToContainer(MountableFile.forHostPath(
                        Path.of("../../infra/prod/redpanda/init.sh").toAbsolutePath()), "/redpanda-init.sh")
                .waitingFor(Wait.forLogMessage(".*Successfully started Redpanda!.*", 1));
        c.setPortBindings(List.of(aussen + ":29093"));
        return c;
    }

    /**
     * Wo Testcontainers den veröffentlichten Port erreicht. Läuft der Test selbst in einem Container
     * (Job auf dem Runner), ist das der Docker-Host und nicht localhost.
     */
    private static String host() {
        return DockerClientFactory.instance().dockerHostIpAddress();
    }

    private static int freierPort() {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
