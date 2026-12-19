package com.voltpilot.ingest;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.ServerSocket;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.apache.kafka.common.errors.TopicAuthorizationException;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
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

    private interface Schritt {
        void mit(KafkaTemplate<String, String> kafka) throws Exception;
    }

    private static Map<String, String> konto(String name, String kennwort) {
        return Map.of("REDPANDA_SECURITY_PROTOCOL", "SASL_PLAINTEXT", "REDPANDA_SASL_USERNAME", name,
                "REDPANDA_SASL_PASSWORD", kennwort);
    }

    private static ApplicationContextRunner runner(int port, Map<String, String> umgebung) {
        return new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer())
                .withConfiguration(AutoConfigurations.of(KafkaAutoConfiguration.class))
                .withPropertyValues("REDPANDA_BOOTSTRAP_SERVERS=localhost:" + port)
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
                        "--advertise-kafka-addr=INTERNAL://localhost:29092,EXTERNAL://localhost:" + aussen)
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

    private static int freierPort() throws IOException {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }
}
