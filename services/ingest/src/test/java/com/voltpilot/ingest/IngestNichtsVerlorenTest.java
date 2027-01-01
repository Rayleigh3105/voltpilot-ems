package com.voltpilot.ingest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.eclipse.paho.client.mqttv3.MqttClient;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.redpanda.RedpandaContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * Was EMQX einer Box bestätigt hat, kommt in Redpanda an - auch wenn der ingest in dem Moment nicht
 * läuft, Redpanda nicht antwortet oder EMQX erst nach dem ingest startet. Die Box löscht einen Wert
 * mit genau dieser Bestätigung; was danach verloren geht, ist für immer weg.
 *
 * <p>Geprüft für v1, v2 und die Messwerte gegen echte Broker. Ob der ingest zu früh quittiert, sagt EMQX selbst
 * ({@code emqx_packets_puback_received}).
 */
@Testcontainers(disabledWithoutDocker = true)
class IngestNichtsVerlorenTest {

    private static final String TENANT = "00000000-0000-0000-0000-000000000001";
    private static final String V1_ROH = "telemetry.raw";
    private static final String V2_ROH = "telemetry-v2.raw";
    private static final String MESSWERTE_ROH = "measurements.raw";
    private static final List<String> ALLE = List.of(V1_ROH, V2_ROH, MESSWERTE_ROH);
    private static final ObjectMapper JSON = new ObjectMapper();

    /** Fest: nach dem Stoppen und Starten muss EMQX unter derselben Adresse stehen. */
    private static final int MQTT_PORT = freierPort();
    private static final int HTTP_PORT = freierPort();

    @Container
    static final GenericContainer<?> EMQX = new GenericContainer<>(
            DockerImageName.parse(BrokerVerlustMetrikTest.ABBILD))
            .withExposedPorts(1883, 18083)
            .waitingFor(Wait.forLogMessage(".*is running now.*", 1).withStartupTimeout(Duration.ofMinutes(2)));

    static {
        EMQX.setPortBindings(List.of(MQTT_PORT + ":1883", HTTP_PORT + ":18083"));
    }

    @Container
    static final RedpandaContainer REDPANDA =
            new RedpandaContainer(DockerImageName.parse("redpandadata/redpanda:v24.2.7"));

    private final String anlage = UUID.randomUUID().toString();
    private final String box = UUID.randomUUID().toString();
    private ConfigurableApplicationContext ingest;
    private MqttClient boxVerbindung;

    @BeforeAll
    static void themen() throws Exception {
        try (Admin a = Admin.create(Map.of("bootstrap.servers", (Object) REDPANDA.getBootstrapServers()))) {
            a.createTopics(ALLE.stream().map(t -> new NewTopic(t, 1, (short) 1)).toList()).all().get();
        }
    }

    @BeforeEach
    void boxVerbinden() throws Exception {
        boxVerbindung = box();
    }

    @AfterEach
    void aufraeumen() throws Exception {
        if (ingest != null) {
            ingest.close();
        }
        boxVerbindung.disconnect();
        boxVerbindung.close();
    }

    @Test
    void waehrendDesNeustartsKommtNichtsWeg() throws Exception {
        ingest = ingestStarten();
        warteBisEinWertDurchgeht();
        ingest.close();

        senden(1, 300);

        ingest = ingestStarten();
        pruefeAlleAngekommen(300);
    }

    @Test
    void ohneRedpandaQuittiertDerIngestNichtsUndHoltDanachAllesNach() throws Exception {
        ingest = ingestStarten();
        warteBisEinWertDurchgeht();

        long quittiertVorher;
        REDPANDA.getDockerClient().pauseContainerCmd(REDPANDA.getContainerId()).exec();
        try {
            quittiertVorher = emqx("emqx_packets_puback_received");
            senden(1, 100);
            // Länger als eine Sendung leben darf (unten 3 s): der ingest muss selbst wiederholen.
            Thread.sleep(8000);
            assertThat(emqx("emqx_packets_puback_received")).as("keine Quittung ohne Redpanda")
                    .isEqualTo(quittiertVorher);
        } finally {
            REDPANDA.getDockerClient().unpauseContainerCmd(REDPANDA.getContainerId()).exec();
        }

        pruefeAlleAngekommen(100);
        long ende = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        while (emqx("emqx_packets_puback_received") < quittiertVorher + 300 && System.nanoTime() < ende) {
            Thread.sleep(250);
        }
        assertThat(emqx("emqx_packets_puback_received")).as("jede Nachricht genau einmal quittiert")
                .isEqualTo(quittiertVorher + 300);
    }

    /**
     * Der Fall, in dem Spring Integration das Quittieren von Hand nie einschaltet
     * ({@link MqttVerbindung}): EMQX kommt erst nach dem ingest hoch.
     */
    @Test
    void kommtEmqxErstNachDemIngestGiltDasselbe() throws Exception {
        boxVerbindung.disconnect();
        EMQX.getDockerClient().stopContainerCmd(EMQX.getContainerId()).withTimeout(10).exec();
        try {
            ingest = ingestStarten();
        } finally {
            EMQX.getDockerClient().startContainerCmd(EMQX.getContainerId()).exec();
        }
        long ende = System.nanoTime() + Duration.ofSeconds(90).toNanos();
        while (true) {
            try {
                boxVerbindung.close();
                boxVerbindung = box();
                break;
            } catch (Exception e) {
                if (System.nanoTime() > ende) {
                    throw e;
                }
                Thread.sleep(500);
            }
        }
        long emqxDa = System.nanoTime();
        warteBisEinWertDurchgeht();
        assertThat(Duration.ofNanos(System.nanoTime() - emqxDa)).as("der Zuhörer ist schnell zurück")
                .isLessThan(Duration.ofSeconds(20));

        REDPANDA.getDockerClient().pauseContainerCmd(REDPANDA.getContainerId()).exec();
        try {
            long vorher = emqx("emqx_packets_puback_received");
            senden(1, 20);
            Thread.sleep(3000);
            assertThat(emqx("emqx_packets_puback_received")).as("auch hier keine Quittung ohne Redpanda")
                    .isEqualTo(vorher);
        } finally {
            REDPANDA.getDockerClient().unpauseContainerCmd(REDPANDA.getContainerId()).exec();
        }
        pruefeAlleAngekommen(20);
    }

    // ------------------------------------------------------------------ Handwerkszeug

    private static ConfigurableApplicationContext ingestStarten() {
        return new SpringApplicationBuilder(IngestApplication.class).run(
                "--server.port=0",
                "--voltpilot.mqtt.broker-url=tcp://" + EMQX.getHost() + ":" + MQTT_PORT,
                "--spring.kafka.bootstrap-servers=" + REDPANDA.getBootstrapServers(),
                "--voltpilot.provisioning.enabled=false",
                "--spring.kafka.producer.properties.delivery.timeout.ms=3000",
                "--spring.kafka.producer.properties.request.timeout.ms=2000",
                "--spring.kafka.producer.properties.linger.ms=0",
                "--spring.lifecycle.timeout-per-shutdown-phase=5s");
    }

    private static MqttClient box() throws Exception {
        MqttClient c = new MqttClient("tcp://" + EMQX.getHost() + ":" + MQTT_PORT,
                "box-" + UUID.randomUUID(), new MemoryPersistence());
        // Paho gibt publish() frei, bevor es die Nachricht aus „im Flug“ austraegt; unter Last laeuft dieser Zaehler
        // nach und die Vorgabe 10 weist die naechste Sendung ab, obwohl immer nur eine offen ist.
        MqttConnectOptions options = new MqttConnectOptions();
        options.setMaxInflight(1000);
        c.connect(options);
        return c;
    }

    /** Alle drei Abos stehen: je ein Wert unter der Nummer 0 ist angekommen. */
    private void warteBisEinWertDurchgeht() throws Exception {
        long ende = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        while (System.nanoTime() < ende) {
            senden(0, 0);
            boolean alle = true;
            for (String thema : ALLE) {
                alle &= !lesen(thema, 1, Duration.ofSeconds(1)).isEmpty();
            }
            if (alle) {
                return;
            }
        }
        throw new AssertionError("der ingest hört nicht zu");
    }

    /** Wie die Box: der nächste Wert geht erst raus, wenn EMQX den vorigen bestätigt hat. */
    private void senden(int von, int bis) throws Exception {
        String basis = "ems/" + TENANT + "/" + anlage + "/" + box;
        for (int n = von; n <= bis; n++) {
            String zeit = Instant.now().truncatedTo(ChronoUnit.MILLIS).toString();
            String kopf = "\"tenant_id\":\"" + TENANT + "\",\"site_id\":\"" + anlage + "\",\"device_id\":\"" + box
                    + "\",\"ts\":\"" + zeit + "\",\"seq\":" + n;
            boxVerbindung.publish(basis + "/telemetry", ("{\"schema_version\":\"1.0\"," + kopf
                    + ",\"measurements\":{\"power_kw\":" + n + "}}").getBytes(StandardCharsets.UTF_8), 1, false);
            boxVerbindung.publish(basis + "/v2/telemetry", ("{\"schema_version\":\"2.0\"," + kopf
                    + ",\"entities\":{\"" + UUID.randomUUID() + "\":{\"channels\":{\"power_kw\":" + n
                    + "}}}}").getBytes(StandardCharsets.UTF_8), 1, false);
            boxVerbindung.publish(basis + "/v2/measurement-samples", ("{\"schema_version\":\"2.0\",\"tenant_id\":\""
                    + TENANT + "\",\"site_id\":\"" + anlage + "\",\"device_id\":\"" + box
                    + "\",\"catalog_version\":\"2026.08.25.1\",\"sequence\":" + n + ",\"observed_at\":\"" + zeit
                    + "\",\"samples\":[{\"point_key\":\"goe.api_v2.alw\",\"raw\":false,\"quality\":\"good\"}]}")
                    .getBytes(StandardCharsets.UTF_8), 1, false);
        }
    }

    private void pruefeAlleAngekommen(int bis) throws Exception {
        for (String thema : ALLE) {
            assertThat(lesen(thema, bis + 1, Duration.ofSeconds(60))).as(thema).containsAll(nummern(1, bis));
        }
    }

    /** Die Nummern DIESER Box, sobald es so viele verschiedene sind - oder was nach der Frist da ist. */
    private Set<Integer> lesen(String thema, int mindestens, Duration frist) throws Exception {
        Map<String, Object> p = new HashMap<>();
        p.put("bootstrap.servers", REDPANDA.getBootstrapServers());
        Set<Integer> gefunden = new HashSet<>();
        try (KafkaConsumer<String, String> c =
                new KafkaConsumer<>(p, new StringDeserializer(), new StringDeserializer())) {
            TopicPartition tp = new TopicPartition(thema, 0);
            c.assign(List.of(tp));
            c.seekToBeginning(List.of(tp));
            long ende = System.nanoTime() + frist.toNanos();
            while (gefunden.size() < mindestens && System.nanoTime() < ende) {
                for (ConsumerRecord<String, String> r : c.poll(Duration.ofMillis(250))) {
                    var e = JSON.readTree(r.value());
                    if (!box.equals(e.path("device_id").asText())) {
                        continue;
                    }
                    gefunden.add(switch (thema) {
                        case V1_ROH -> e.at("/measurements/power_kw").asInt();
                        case V2_ROH -> e.path("entities").elements().next().at("/channels/power_kw").asInt();
                        default -> e.path("sequence").asInt();
                    });
                }
            }
        }
        return gefunden;
    }

    private static List<Integer> nummern(int von, int bis) {
        List<Integer> n = new ArrayList<>();
        for (int i = von; i <= bis; i++) {
            n.add(i);
        }
        return n;
    }

    private static long emqx(String zaehler) throws Exception {
        HttpResponse<String> r = HttpClient.newHttpClient().send(HttpRequest.newBuilder(URI.create("http://"
                + EMQX.getHost() + ":" + HTTP_PORT + "/api/v5/prometheus/stats"))
                .timeout(Duration.ofSeconds(10)).GET().build(), HttpResponse.BodyHandlers.ofString());
        Matcher m = Pattern.compile("(?m)^" + zaehler + " (\\S+)$").matcher(r.body());
        assertThat(m.find()).as("Zeile %s im Abruf", zaehler).isTrue();
        return (long) Double.parseDouble(m.group(1));
    }

    private static int freierPort() {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
