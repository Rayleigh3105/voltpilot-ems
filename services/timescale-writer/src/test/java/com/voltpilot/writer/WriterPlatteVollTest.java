package com.voltpilot.writer;

import static com.voltpilot.writer.Stoerungsstapel.TENANT;
import static com.voltpilot.writer.Stoerungsstapel.V1;
import static com.voltpilot.writer.Stoerungsstapel.v1;
import static com.voltpilot.writer.Stoerungsstapel.warte;
import static com.voltpilot.writer.Stoerungsstapel.warteAuf;
import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.config.ConfigResource;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.redpanda.RedpandaContainer;

/**
 * Der Fall vom 12.12.2026, nicht nachgeahmt: die Platte der Datenbank ist wirklich voll ({@code No
 * space left on device}). Nichts darf übersprungen werden, der Offset steht, und sobald wieder Platz
 * ist, ist alles da - genau einmal. Dazu der Gegenfall: ein Datensatz, den die Datenbank nie nehmen
 * wird, hält die Partition nicht auf.
 *
 * <p>Die volle Platte ist ein 24-MB-tmpfs, auf dem nur die Chunks von {@code telemetry} und {@code
 * telemetry_v2} liegen. Ein Wert aus einer neuen Woche braucht einen neuen Chunk, also eine neue
 * Datei; die Datenbank selbst läuft dabei weiter.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "voltpilot.writer.wiederholung.pause-start=200ms",
        "voltpilot.writer.wiederholung.pause-hoechstens=1s",
        "voltpilot.entities.fanout.cache-ttl=0s"})
class WriterPlatteVollTest {

    private static final String PLATTE = "/kleine-platte";
    private static final Stoerungsstapel STAPEL = new Stoerungsstapel();

    @Container
    static final RedpandaContainer REDPANDA = STAPEL.redpanda;

    @Container
    static final PostgreSQLContainer<?> POSTGRES =
            STAPEL.postgres.withTmpFs(Map.of(PLATTE, "rw,size=24m,mode=1777"));

    @Autowired
    MeterRegistry meters;

    @BeforeAll
    static void vorbereiten() throws Exception {
        STAPEL.vorbereiten();
        shell("mkdir -p " + PLATTE + "/ts && chown postgres " + PLATTE + "/ts");
        STAPEL.sql("CREATE TABLESPACE kleine_platte LOCATION '" + PLATTE + "/ts'");
        STAPEL.sql("SELECT attach_tablespace('kleine_platte', 'telemetry')");
        STAPEL.sql("SELECT attach_tablespace('kleine_platte', 'telemetry_v2')");
    }

    @AfterAll
    static void zuhoererBeenden(@Autowired KafkaListenerEndpointRegistry zuhoerer) {
        zuhoerer.stop();
    }

    @DynamicPropertySource
    static void verdrahten(DynamicPropertyRegistry registry) {
        STAPEL.verdrahten(registry);
    }

    @Test
    void beiVollerPlatteWartetDerWriterUndHoltDanachAllesNach() throws Exception {
        String anlage = UUID.randomUUID().toString();
        String box = UUID.randomUUID().toString();
        STAPEL.senden(V1, anlage, v1(anlage, box, "2020-01-01T00:00:00Z", "1"));
        warte("der Writer schreibt", () -> STAPEL.zeilen("telemetry", box), 1);
        long offsetVorher = STAPEL.committet(V1);
        double versucheVorher = versuche("telemetry", "voruebergehend");
        double abgelegtVorher = zaehler(WriterFehlerMetriken.ABGELEGT, "strom", "telemetry", "ziel", "ablage");

        platteFuellen();
        List<String> werte = new ArrayList<>();
        for (int woche = 1; woche <= 20; woche++) {
            werte.add(v1(anlage, box, Instant.parse("2020-01-01T00:00:00Z").plus(7L * woche, ChronoUnit.DAYS)
                    .toString(), String.valueOf(woche)));
        }
        STAPEL.senden(V1, anlage, werte.toArray(String[]::new));

        // Mehr als die zehn Versuche, nach denen die Vorgabe von Spring Kafka übersprungen hätte.
        warteAuf("mehr als zehn Versuche", () -> versuche("telemetry", "voruebergehend") - versucheVorher > 10);
        assertThat(STAPEL.committet(V1)).as("der Offset bleibt stehen").isEqualTo(offsetVorher);
        assertThat(STAPEL.zeilen("telemetry", box)).isEqualTo(1);

        platteLeeren();
        warte("alle 20 Werte nachgeholt", () -> STAPEL.zeilen("telemetry", box), 21);
        warteAuf("Rückstand abgebaut", () -> STAPEL.committet(V1) == STAPEL.logEnde(V1));
        assertThat(zaehler(WriterFehlerMetriken.ABGELEGT, "strom", "telemetry", "ziel", "ablage"))
                .as("nichts beiseitegelegt").isEqualTo(abgelegtVorher);
    }

    /**
     * Nur {@code telemetry_v2} kann nicht: früher stand das als WARN im Log, der Datensatz galt als
     * erledigt und die Gerätewerte fehlten für immer.
     */
    @Test
    void einFehlerBeiDenGeraetewertenWirdWiederholtStattVerschluckt() throws Exception {
        String anlage = UUID.randomUUID().toString();
        String box = UUID.randomUUID().toString();
        String netz = UUID.randomUUID().toString();
        STAPEL.sql("INSERT INTO measurement_point(id,tenant_id,site_id,role,device_id,entity_type) VALUES ('" + netz
                + "','" + TENANT + "','" + anlage + "','grid','" + box + "','grid-meter')");
        // Der v1-Chunk dieser Woche steht schon (andere Box, keine Gerätewerte): v1 passt in seine Seite.
        String andere = UUID.randomUUID().toString();
        STAPEL.senden(V1, anlage, v1(UUID.randomUUID().toString(), andere, "2021-03-03T00:00:00Z", "1"));
        warte("v1-Chunk angelegt", () -> STAPEL.zeilen("telemetry", andere), 1);
        double versucheVorher = versuche("telemetry", "voruebergehend");

        platteFuellen();
        STAPEL.senden(V1, anlage, v1(anlage, box, "2021-03-03T00:00:05Z", "7.5"));
        warteAuf("wiederholt", () -> versuche("telemetry", "voruebergehend") - versucheVorher >= 3);
        assertThat(STAPEL.zeilen("telemetry", box)).as("die v1-Zeile steht").isEqualTo(1);
        assertThat(STAPEL.zeilen("telemetry_v2", box)).isZero();

        platteLeeren();
        warte("Gerätewert nachgeholt", () -> STAPEL.zeilen("telemetry_v2", box), 1);
        assertThat(STAPEL.zeilen("telemetry", box)).as("mehrfach versucht, einmal da").isEqualTo(1);
        assertThat(STAPEL.zahl("SELECT count(*) FROM telemetry_v2 WHERE entity_id='" + netz + "' AND value=7.5")).isOne();
    }


    @Test
    void einUnschreibbarerDatensatzWirdAbgelegtUndHaeltDiePartitionNichtAuf() throws Exception {
        String anlage = UUID.randomUUID().toString();
        String box = UUID.randomUUID().toString();
        // NUMERIC(12,4) fasst das nicht (SQLSTATE 22003) - auch morgen nicht.
        String kaputt = v1(anlage, box, "2023-06-07T00:00:00Z", "1e12");
        double abgelegt = zaehler(WriterFehlerMetriken.ABGELEGT, "strom", "telemetry", "ziel", "ablage");

        STAPEL.senden(V1, anlage, kaputt, v1(anlage, box, "2023-06-07T00:00:05Z", "2"));

        warte("der nächste Wert ist da", () -> STAPEL.zeilen("telemetry", box), 1);
        assertThat(zaehler(WriterFehlerMetriken.ABGELEGT, "strom", "telemetry", "ziel", "ablage") - abgelegt)
                .isEqualTo(1.0);

        String ablage = V1 + WriterFehlerbehandlung.ABLAGE_ENDUNG;
        try (KafkaConsumer<String, String> leser = new KafkaConsumer<>(Map.of("bootstrap.servers",
                STAPEL.redpanda.getBootstrapServers(), "auto.offset.reset", "earliest"),
                new StringDeserializer(), new StringDeserializer())) {
            leser.assign(List.of(new TopicPartition(ablage, 0)));
            List<ConsumerRecord<String, String>> saetze = new ArrayList<>();
            warteAuf("der Datensatz liegt in der Ablage", () -> {
                leser.poll(Duration.ofMillis(500)).forEach(saetze::add);
                return !saetze.isEmpty();
            });
            assertThat(saetze).singleElement().satisfies(s -> {
                assertThat(s.value()).as("unverändert").isEqualTo(kaputt);
                assertThat(s.key()).isEqualTo(TENANT + ":" + anlage);
                assertThat(new String(s.headers().lastHeader("kafka_dlt-original-topic").value())).isEqualTo(V1);
                assertThat(s.headers().lastHeader("kafka_dlt-exception-stacktrace")).isNull();
            });
        }
        try (Admin a = STAPEL.admin()) {
            ConfigResource thema = new ConfigResource(ConfigResource.Type.TOPIC, ablage);
            var config = a.describeConfigs(List.of(thema)).all().get().get(thema);
            assertThat(config.get("retention.bytes").value()).as("füllt die Platte nie").isEqualTo("134217728");
            assertThat(config.get("retention.ms").value()).isEqualTo("2592000000");
        }

        // Der Befehl aus dem README: nach behobener Ursache kommt der Datensatz unverändert zurück.
        STAPEL.sql("ALTER TABLE telemetry ALTER COLUMN power_kw TYPE NUMERIC(20,4)");
        ExecResult zurueck = REDPANDA.execInContainer("sh", "-c", "rpk topic consume " + ablage
                + " -o :end -f '%k\\t%v\\n' | rpk topic produce " + V1 + " -f '%k\\t%v\\n'");
        assertThat(zurueck.getExitCode()).as(zurueck.getStderr()).isZero();
        warte("der abgelegte Wert ist nachgeholt", () -> STAPEL.zeilen("telemetry", box), 2);
    }

    private static void platteFuellen() throws Exception {
        // dd bricht mit „No space left on device“ ab - genau das ist das Ziel.
        POSTGRES.execInContainer("sh", "-c", "dd if=/dev/zero of=" + PLATTE + "/fueller bs=1k count=100000");
        ExecResult frei = POSTGRES.execInContainer("sh", "-c", "df -k " + PLATTE + " | tail -1 | awk '{print $4}'");
        assertThat(frei.getStdout().trim()).as("freie kB").isEqualTo("0");
    }

    private static void platteLeeren() throws Exception {
        shell("rm " + PLATTE + "/fueller");
    }

    private static void shell(String befehl) throws Exception {
        ExecResult r = POSTGRES.execInContainer("sh", "-c", befehl);
        assertThat(r.getExitCode()).as(befehl + ": " + r.getStderr()).isZero();
    }

    private double versuche(String strom, String klasse) {
        return zaehler(WriterFehlerMetriken.VERSUCHE, "strom", strom, "klasse", klasse);
    }

    private double zaehler(String name, String... tags) {
        return meters.get(name).tags(tags).counter().count();
    }
}
