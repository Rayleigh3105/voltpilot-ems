package com.voltpilot.writer;

import static com.voltpilot.writer.Stoerungsstapel.EREIGNISSE;
import static com.voltpilot.writer.Stoerungsstapel.V2;
import static com.voltpilot.writer.Stoerungsstapel.ereignis;
import static com.voltpilot.writer.Stoerungsstapel.v2;
import static com.voltpilot.writer.Stoerungsstapel.V1;
import static com.voltpilot.writer.Stoerungsstapel.v1;
import static com.voltpilot.writer.Stoerungsstapel.warte;
import static com.voltpilot.writer.Stoerungsstapel.warteAuf;
import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.core.instrument.MeterRegistry;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.redpanda.RedpandaContainer;

/** Die Datenbank ist ganz weg (gestoppt) oder antwortet nicht mehr (angehalten) und kommt wieder. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "voltpilot.writer.wiederholung.pause-start=200ms",
        "voltpilot.writer.wiederholung.pause-hoechstens=1s",
        "spring.datasource.hikari.connection-timeout=1000",
        "DB_SOCKET_TIMEOUT_S=3"})
class WriterDatenbankWegTest {

    private static final Stoerungsstapel STAPEL = new Stoerungsstapel();

    @Container
    static final RedpandaContainer REDPANDA = STAPEL.redpanda;

    @Container
    static final PostgreSQLContainer<?> POSTGRES = STAPEL.postgres;

    @Autowired
    MeterRegistry meters;

    @BeforeAll
    static void vorbereiten() throws Exception {
        STAPEL.vorbereiten();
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
    void istDieDatenbankWegWartenAlleVerbraucherUndHolenAllesNach() throws Exception {
        String anlage = UUID.randomUUID().toString();
        String box = UUID.randomUUID().toString();
        String geraet = UUID.randomUUID().toString();
        STAPEL.senden(V1, anlage, v1(anlage, box, "2022-05-04T00:00:00Z", "1"));
        warte("der Writer schreibt", () -> STAPEL.zeilen("telemetry", box), 1);
        double v1Vorher = versuche("telemetry", "voruebergehend");
        double v2Vorher = versuche("telemetry_v2", "voruebergehend");
        double eventsVorher = versuche("events", "voruebergehend");

        POSTGRES.getDockerClient().stopContainerCmd(POSTGRES.getContainerId()).withTimeout(5).exec();
        try {
            List<String> v1 = new ArrayList<>();
            List<String> v2 = new ArrayList<>();
            for (int s = 1; s <= 200; s++) {
                String zeit = Instant.parse("2022-05-04T00:00:00Z").plusSeconds(5L * s).toString();
                v1.add(v1(anlage, box, zeit, String.valueOf(s)));
                v2.add(v2(anlage, box, geraet, zeit, s));
            }
            STAPEL.senden(V1, anlage, v1.toArray(String[]::new));
            STAPEL.senden(V2, anlage, v2.toArray(String[]::new));
            STAPEL.senden(EREIGNISSE, anlage, ereignis(anlage, box));
            warteAuf("alle drei Verbraucher wiederholen",
                    () -> versuche("telemetry", "voruebergehend") - v1Vorher >= 3
                            && versuche("telemetry_v2", "voruebergehend") - v2Vorher >= 3
                            && versuche("events", "voruebergehend") - eventsVorher >= 3);
        } finally {
            POSTGRES.getDockerClient().startContainerCmd(POSTGRES.getContainerId()).exec();
        }
        warteAuf("Datenbank wieder da", () -> {
            try {
                return STAPEL.zahl("SELECT 1") == 1;
            } catch (java.sql.SQLException e) {
                return false;
            }
        });
        warte("v1 nachgeholt", () -> STAPEL.zeilen("telemetry", box), 201);
        warte("v2 nachgeholt", () -> STAPEL.zeilen("telemetry_v2", box), 200);
        warte("Ereignis nachgeholt", () -> STAPEL.zeilen("messreihe_ereignis", box), 1);
        for (String thema : List.of(V1, V2, EREIGNISSE)) {
            warteAuf("Rückstand abgebaut: " + thema, () -> STAPEL.committet(thema) == STAPEL.logEnde(thema));
            assertThat(STAPEL.logEnde(thema + WriterFehlerbehandlung.ABLAGE_ENDUNG)).isZero();
        }
    }

    /**
     * Der Rechner der Datenbank verschwindet, ohne die Verbindung zu schließen: nichts kommt zurück,
     * auch kein Fehler. Ohne {@code socketTimeout} wartete der Verbraucher auf diese eine Antwort,
     * auch wenn die Datenbank längst wieder da ist.
     */
    @Test
    void antwortetDieDatenbankNichtMehrBleibtDerWriterNichtHaengen() throws Exception {
        String anlage = UUID.randomUUID().toString();
        String box = UUID.randomUUID().toString();
        STAPEL.senden(V1, anlage, v1(anlage, box, "2022-06-04T00:00:00Z", "1"));
        warte("der Writer schreibt", () -> STAPEL.zeilen("telemetry", box), 1);
        double vorher = versuche("telemetry", "voruebergehend");

        POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
        try {
            STAPEL.senden(V1, anlage, v1(anlage, box, "2022-06-04T00:00:05Z", "2"),
                    v1(anlage, box, "2022-06-04T00:00:10Z", "3"));
            warteAuf("wiederholt", () -> versuche("telemetry", "voruebergehend") - vorher >= 2);
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        warte("nachgeholt, jeder Wert einmal", () -> STAPEL.zeilen("telemetry", box), 3);
    }

    private double versuche(String strom, String klasse) {
        return zaehler(WriterFehlerMetriken.VERSUCHE, "strom", strom, "klasse", klasse);
    }

    private double zaehler(String name, String... tags) {
        return meters.get(name).tags(tags).counter().count();
    }
}
