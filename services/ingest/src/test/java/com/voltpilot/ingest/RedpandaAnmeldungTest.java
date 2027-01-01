package com.voltpilot.ingest;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.ServerSocket;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import org.apache.kafka.common.errors.AuthenticationException;
import org.apache.kafka.common.errors.TopicAuthorizationException;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.KafkaHeaders;
import org.springframework.messaging.support.MessageBuilder;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

/**
 * Die Anmeldung an Redpanda (Sicherheits-Audit K1: die Datenebene im LAN darf anonym weder schreiben
 * noch lesen, jeder Dienst hat ein eigenes Konto): das ausgelieferte {@code
 * infra/prod/redpanda/init.sh} richtet einen Broker mit den Listenern der Datenebene ein, und die
 * Datenannahme meldet sich mit ihrer {@code application.yml} an.
 */
@Testcontainers(disabledWithoutDocker = true)
class RedpandaAnmeldungTest {

    private static final String VERWALTUNG = "v".repeat(32);
    private static final String ANNAHME = "a".repeat(32);
    private static final String SCHREIBER = "s".repeat(32);

    private static final String MANDANT = "00000000-0000-0000-0000-000000000001";
    private static final String ANLAGE = "00000000-0000-0000-0000-000000000002";
    private static final String BOX = "00000000-0000-0000-0000-000000000003";
    private static final String WERT = "{\"schema_version\":\"1.0\",\"tenant_id\":\"" + MANDANT + "\",\"site_id\":\""
            + ANLAGE + "\",\"device_id\":\"" + BOX + "\",\"ts\":\"" + Instant.now() + "\",\"seq\":1,"
            + "\"measurements\":{\"power_kw\":7.25}}";

    @Test
    void anonymWirdAbgewiesenUndDieDatenannahmeDarfNurSchreiben() throws Exception {
        int aussen = freierPort();
        try (GenericContainer<?> redpanda = redpanda(aussen)) {
            redpanda.start();
            einrichten(redpanda, "SASL_PLAINTEXT");
            // Ein zweiter Lauf (jedes `compose up`) muss mit denselben Konten durchgehen.
            einrichten(redpanda, "SASL_PLAINTEXT");

            mitKonfiguration(aussen, Map.of(), kafka -> assertThatThrownBy(
                    () -> kafka.send("telemetry.raw", "k", "{}").get(30, SECONDS))
                    .as("anonym schreiben").isInstanceOf(Exception.class));

            mitKonfiguration(aussen, konto("ingest", ANNAHME), kafka -> {
                for (String thema : List.of("telemetry.raw", "telemetry-v2.raw", "measurements.raw",
                        "events.raw")) {
                    assertThat(kafka.send(thema, "k", "{}").get(30, SECONDS).getRecordMetadata().offset())
                            .as(thema).isZero();
                }
                assertThatThrownBy(() -> kafka.send("telemetry.raw.dlt", "k", "{}").get(30, SECONDS))
                        .as("die Ablage gehört dem Writer").hasRootCauseInstanceOf(TopicAuthorizationException.class);
            });

            // Fehlt events.raw, legt die Datenannahme es mit ihrem eigenen Konto an.
            rpk(redpanda, "topic delete events.raw");
            runner(aussen, konto("ingest", ANNAHME)).run(kontext -> assertThat(new EventsTopicPruefung(
                    kontext.getBean(KafkaAdmin.class), "events.raw", true, 3, (short) 1).vorhanden())
                    .isTrue());

            // Zurück ohne Anmeldung: derselbe Lauf mit PLAINTEXT schaltet sie wieder ab.
            einrichten(redpanda, "PLAINTEXT");
            mitKonfiguration(aussen, Map.of(), kafka -> assertThat(
                    kafka.send("telemetry.raw", "k", "{}").get(30, SECONDS)).isNotNull());
        }
    }

    @Test
    void ohneBrauchbaresKennwortBrichtDerLaufAb() throws Exception {
        try (GenericContainer<?> redpanda = redpanda(freierPort())) {
            redpanda.start();
            ExecResult lauf = lauf(redpanda, "SASL_PLAINTEXT", "");
            assertThat(lauf.getExitCode()).isNotZero();
            assertThat(lauf.getStderr()).contains("REDPANDA_INGEST_PASSWORD fehlt");
            assertThat(rpk(redpanda, "cluster config get enable_sasl").strip()).isEqualTo("false");
        }
    }

    /**
     * Der Fehler aus der Probe zum Umschalten: der ingest bekam sein Konto, bevor Redpanda die Anmeldung
     * verlangte, und sandte danach bis zu einem Neustart nichts mehr, obwohl er sich bereit meldete.
     */
    @Test
    void nachEinerAbgewiesenenAnmeldungSendetDieDatenannahmeOhneNeustartWeiter() throws Exception {
        int aussen = freierPort();
        try (GenericContainer<?> redpanda = redpanda(aussen)) {
            redpanda.start();
            einrichten(redpanda, "PLAINTEXT");
            try (ConfigurableApplicationContext ingest = ingest(aussen, konto("ingest", ANNAHME))) {
                KafkaTemplate<?, ?> kafka = ingest.getBean(KafkaTemplate.class);
                assertThatThrownBy(() -> kafka.send(MessageBuilder.withPayload("{}")
                        .setHeader(KafkaHeaders.TOPIC, "telemetry.raw").build()).get(30, SECONDS))
                        .as("die erste Anmeldung").hasRootCauseInstanceOf(AuthenticationException.class);
                CompletableFuture<Void> quittiert = new CompletableFuture<>();
                ingest.getBean(TelemetryIngestHandler.class).handle(
                        SofortVersand.nachricht(WERT, () -> quittiert.complete(null)),
                        "ems/" + MANDANT + "/" + ANLAGE + "/" + BOX + "/telemetry");

                einrichten(redpanda, "SASL_PLAINTEXT");

                // Unter den 120 s, nach denen ein Datensatz in einem stummen Producer abläuft.
                assertThat(quittiert).as("quittiert, also in Redpanda").succeedsWithin(Duration.ofSeconds(60));
            }
            assertThat(rpk(redpanda, "topic consume telemetry.raw --num 1 --format %v")).contains("\"power_kw\":7.25");
        }
    }

    private interface Schritt {
        void mit(KafkaTemplate<String, String> kafka) throws Exception;
    }

    private static Map<String, String> konto(String name, String kennwort) {
        return Map.of("REDPANDA_SECURITY_PROTOCOL", "SASL_PLAINTEXT", "REDPANDA_SASL_USERNAME", name,
                "REDPANDA_SASL_PASSWORD", kennwort);
    }

    /** Der ganze Dienst, nur ohne MQTT: die Nachricht kommt im Test von Hand herein. */
    private static ConfigurableApplicationContext ingest(int port, Map<String, String> umgebung) {
        List<String> werte = new ArrayList<>(List.of("--server.port=0", "--voltpilot.provisioning.enabled=false",
                "--spring.integration.endpoint.no-auto-startup=*", "--REDPANDA_BOOTSTRAP_SERVERS=" + host() + ":" + port));
        umgebung.forEach((name, wert) -> werte.add("--" + name + "=" + wert));
        return new SpringApplicationBuilder(IngestApplication.class).run(werte.toArray(String[]::new));
    }

    private static ApplicationContextRunner runner(int port, Map<String, String> umgebung) {
        return new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer())
                .withConfiguration(AutoConfigurations.of(KafkaAutoConfiguration.class))
                .withPropertyValues("REDPANDA_BOOTSTRAP_SERVERS=" + host() + ":" + port)
                .withPropertyValues(umgebung.entrySet().stream()
                        .map(e -> e.getKey() + "=" + e.getValue()).toArray(String[]::new));
    }

    @SuppressWarnings("unchecked")
    private static void mitKonfiguration(int port, Map<String, String> umgebung, Schritt schritt) {
        runner(port, umgebung).run(kontext -> schritt.mit(kontext.getBean(KafkaTemplate.class)));
    }

    /** Die zwei Listener der Datenebene: innen 29092, außen der veröffentlichte Port. */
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

    private static void einrichten(GenericContainer<?> redpanda, String protokoll) throws Exception {
        ExecResult lauf = lauf(redpanda, protokoll, ANNAHME);
        assertThat(lauf.getExitCode()).as(lauf.getStdout() + lauf.getStderr()).isZero();
    }

    private static ExecResult lauf(GenericContainer<?> redpanda, String protokoll, String annahme)
            throws IOException, InterruptedException {
        return redpanda.execInContainer("env", "REDPANDA_SECURITY_PROTOCOL=" + protokoll,
                "REDPANDA_ADMIN_PASSWORD=" + VERWALTUNG, "REDPANDA_INGEST_PASSWORD=" + annahme,
                "REDPANDA_WRITER_PASSWORD=" + SCHREIBER, "REDPANDA_INIT_BROKERS=localhost:29092",
                "REDPANDA_INIT_ADMIN_API=localhost:9644", "bash", "/redpanda-init.sh");
    }

    private static String rpk(GenericContainer<?> redpanda, String befehl) throws Exception {
        String anmeldung = befehl.startsWith("topic") ? " -X brokers=localhost:29092 -X user=voltpilot-admin -X pass="
                + VERWALTUNG + " -X sasl.mechanism=SCRAM-SHA-256" : "";
        ExecResult lauf = redpanda.execInContainer("bash", "-c", "rpk " + befehl + anmeldung);
        assertThat(lauf.getExitCode()).as(lauf.getStderr()).isZero();
        return lauf.getStdout();
    }

    /**
     * Wo Testcontainers den veröffentlichten Port erreicht. Läuft der Test selbst in einem Container
     * (Job auf dem Runner), ist das der Docker-Host und nicht localhost.
     */
    private static String host() {
        return DockerClientFactory.instance().dockerHostIpAddress();
    }

    private static int freierPort() throws IOException {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }
}
