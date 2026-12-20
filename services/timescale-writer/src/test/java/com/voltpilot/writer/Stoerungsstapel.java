package com.voltpilot.writer;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.ServerSocket;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.redpanda.RedpandaContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * Redpanda und Datenbank der Störungstests samt Handwerkszeug. Die Datenbank hängt an einem FESTEN
 * Port des Rechners: nach dem Stoppen und Starten hat sie dieselbe Adresse, wie im Betrieb.
 */
final class Stoerungsstapel {

    static final String TENANT = "00000000-0000-0000-0000-000000000001";
    static final String V1 = "telemetry.raw";
    static final String V2 = "telemetry-v2.raw";
    static final String EREIGNISSE = "events.raw";

    private final int port = freierPort();
    final RedpandaContainer redpanda =
            new RedpandaContainer(DockerImageName.parse("redpandadata/redpanda:v24.2.7"));
    final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>(
            DockerImageName.parse("timescale/timescaledb:2.17.2-pg16").asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("voltpilot")
            .withUsername("voltpilot")
            .withPassword("voltpilot_dev_pw")
            .withInitScript("writer-schema.sql");

    Stoerungsstapel() {
        postgres.setPortBindings(List.of(port + ":5432"));
    }

    void vorbereiten() throws Exception {
        EreignisTabelleImTest.anlegen(postgres, TENANT);
        try (Admin a = admin()) {
            a.createTopics(List.of(new NewTopic(V1, 1, (short) 1), new NewTopic(V2, 1, (short) 1),
                    new NewTopic("measurements.raw", 1, (short) 1), new NewTopic(EREIGNISSE, 1, (short) 1)))
                    .all().get();
        }
    }

    void verdrahten(DynamicPropertyRegistry registry) {
        registry.add("spring.kafka.bootstrap-servers", redpanda::getBootstrapServers);
        registry.add("spring.datasource.url", this::adresse);
        registry.add("spring.datasource.username", () -> "voltpilot_app");
        registry.add("spring.datasource.password", () -> "voltpilot_app_test_pw");
    }

    private String adresse() {
        return "jdbc:postgresql://" + postgres.getHost() + ":" + port + "/voltpilot";
    }

    private Map<String, Object> zugang() {
        return Map.of("bootstrap.servers", redpanda.getBootstrapServers());
    }

    Admin admin() {
        return Admin.create(zugang());
    }

    void sql(String anweisung) throws Exception {
        try (Connection c = db(); Statement st = c.createStatement()) {
            st.execute(anweisung);
        }
    }

    long zahl(String abfrage) throws SQLException {
        try (Connection c = db(); Statement st = c.createStatement(); ResultSet rs = st.executeQuery(abfrage)) {
            rs.next();
            return rs.getLong(1);
        }
    }

    private Connection db() throws SQLException {
        return DriverManager.getConnection(adresse(), postgres.getUsername(), postgres.getPassword());
    }

    long zeilen(String tabelle, String box) throws SQLException {
        return zahl("SELECT count(*) FROM " + tabelle + " WHERE device_id='" + box + "'");
    }

    long committet(String thema) throws Exception {
        try (Admin a = admin()) {
            OffsetAndMetadata o = a.listConsumerGroupOffsets("timescale-writer").partitionsToOffsetAndMetadata()
                    .get().get(new TopicPartition(thema, 0));
            return o == null ? 0 : o.offset();
        }
    }

    long logEnde(String thema) throws Exception {
        return logEnde(zugang(), thema);
    }

    /** 0 auch dann, wenn es das Thema gar nicht gibt. */
    static long logEnde(Map<String, Object> zugang, String thema) throws Exception {
        try (Admin a = Admin.create(zugang)) {
            if (!a.listTopics().names().get().contains(thema)) {
                return 0;
            }
            TopicPartition p = new TopicPartition(thema, 0);
            return a.listOffsets(Map.of(p, OffsetSpec.latest())).all().get().get(p).offset();
        }
    }

    void senden(String thema, String anlage, String... werte) throws Exception {
        senden(zugang(), thema, anlage, werte);
    }

    static void senden(Map<String, Object> zugang, String thema, String anlage, String... werte) throws Exception {
        try (KafkaProducer<String, String> producer =
                new KafkaProducer<>(zugang, new StringSerializer(), new StringSerializer())) {
            for (String w : werte) {
                producer.send(new ProducerRecord<>(thema, TENANT + ":" + anlage, w)).get();
            }
        }
    }

    static String v1(String anlage, String box, String zeit, String leistung) {
        return "{\"schema_version\":\"1.0\",\"event_id\":\"" + UUID.randomUUID() + "\",\"tenant_id\":\"" + TENANT
                + "\",\"site_id\":\"" + anlage + "\",\"device_id\":\"" + box + "\",\"observed_at\":\"" + zeit
                + "\",\"ingested_at\":\"" + zeit + "\",\"source_topic\":\"ems/" + TENANT + "/" + anlage + "/" + box
                + "/telemetry\",\"measurements\":{\"power_kw\":" + leistung + "}}";
    }

    static String v2(String anlage, String box, String geraet, String zeit, int wert) {
        return "{\"schema_version\":\"2.0\",\"event_id\":\"" + UUID.randomUUID() + "\",\"tenant_id\":\"" + TENANT
                + "\",\"site_id\":\"" + anlage + "\",\"device_id\":\"" + box + "\",\"observed_at\":\"" + zeit
                + "\",\"ingested_at\":\"" + zeit + "\",\"source_topic\":\"ems/" + TENANT + "/" + anlage + "/" + box
                + "/v2/telemetry\",\"entities\":{\"" + geraet + "\":{\"channels\":{\"power_kw\":" + wert + "}}}}";
    }

    static String ereignis(String anlage, String box) {
        return "{\"schema_version\":\"1.0\",\"event_id\":\"" + UUID.randomUUID() + "\",\"tenant_id\":\"" + TENANT
                + "\",\"site_id\":\"" + anlage + "\",\"urheber\":\"box\",\"ingested_at\":\"2026-11-03T10:00:01Z\","
                + "\"device_id\":\"" + box + "\",\"source_topic\":\"ems/" + TENANT + "/" + anlage + "/" + box
                + "/v2/events\",\"sequence\":7,\"observed_at\":\"2026-11-03T10:00:00Z\",\"ereignis\":"
                + "{\"ereignis_id\":\"" + UUID.randomUUID() + "\",\"art\":\"data_gap\",\"von\":"
                + "\"2026-11-03T09:00:00Z\",\"bis\":\"2026-11-03T09:30:00Z\",\"box\":\"" + box
                + "\",\"erkannt_aus\":\"verdraengung\"}}";
    }

    @FunctionalInterface
    interface Messung<T> {
        T lesen() throws Exception;
    }

    static void warte(String was, Messung<Long> messung, long soll) throws Exception {
        long ende = System.nanoTime() + Duration.ofSeconds(90).toNanos();
        long ist = messung.lesen();
        while (ist < soll && System.nanoTime() < ende) {
            Thread.sleep(200);
            ist = messung.lesen();
        }
        assertThat(ist).as(was).isEqualTo(soll);
    }

    static void warteAuf(String was, Messung<Boolean> messung) throws Exception {
        long ende = System.nanoTime() + Duration.ofSeconds(90).toNanos();
        boolean erfuellt = messung.lesen();
        while (!erfuellt && System.nanoTime() < ende) {
            Thread.sleep(200);
            erfuellt = messung.lesen();
        }
        assertThat(erfuellt).as(was).isTrue();
    }

    private static int freierPort() {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
