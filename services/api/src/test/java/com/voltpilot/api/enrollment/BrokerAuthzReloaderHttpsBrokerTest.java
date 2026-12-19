package com.voltpilot.api.enrollment;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/**
 * An api outside the broker's host reloads the ACL over the broker's HTTPS management port (18084), which the LAN
 * overlay publishes instead of 18083 ({@code infra/prod/dataplane/enabled.yml}). Releasing a box, swapping a box and
 * deleting a customer wait for exactly this confirmation, so it has to work against a certificate of our own CA that
 * was issued for the public broker name - and must not be given for any other certificate.
 *
 * <p>Real EMQX 5.8.3 with the HTTPS settings of {@code docker-compose.prod.yml}; the certificate has the shape
 * {@code tools/pki/voltpilot-ca.sh init-ca --domain} issues.
 */
@Testcontainers(disabledWithoutDocker = true)
class BrokerAuthzReloaderHttpsBrokerTest {

    private static final String BROKER_NAME = "mqtt.voltpilot.example.com";
    private static final String CERTS = "/opt/emqx/etc/certs/";
    private static final String USER = "admin";
    private static final String PASSWORD = "public12345";

    @TempDir
    static Path pki;

    @TempDir
    Path dir;

    private static GenericContainer<?> broker;

    @BeforeAll
    static void startBroker() throws Exception {
        TestPki.writeCa(pki.resolve("ca"));
        TestPki.writeCa(pki.resolve("other-ca"));
        TestPki.writeServerCert(pki.resolve("ca"), pki.resolve("server"), BROKER_NAME);
        broker = new GenericContainer<>(DockerImageName.parse("emqx/emqx:5.8.3"))
                .withExposedPorts(18084)
                .withCopyToContainer(Transferable.of(Files.readAllBytes(pki.resolve("server/server.crt"))),
                        CERTS + "server.crt")
                .withCopyToContainer(Transferable.of(Files.readAllBytes(pki.resolve("server/server.key"))),
                        CERTS + "server.key")
                .withEnv("EMQX_DASHBOARD__DEFAULT_USERNAME", USER)
                .withEnv("EMQX_DASHBOARD__DEFAULT_PASSWORD", PASSWORD)
                .withEnv("EMQX_DASHBOARD__LISTENERS__HTTPS__BIND", "18084")
                .withEnv("EMQX_DASHBOARD__LISTENERS__HTTPS__SSL_OPTIONS__CERTFILE", CERTS + "server.crt")
                .withEnv("EMQX_DASHBOARD__LISTENERS__HTTPS__SSL_OPTIONS__KEYFILE", CERTS + "server.key")
                .waitingFor(Wait.forLogMessage(".*is running now.*", 1).withStartupTimeout(Duration.ofMinutes(2)));
        broker.start();
    }

    @AfterAll
    static void stopBroker() {
        if (broker != null) {
            broker.stop();
        }
    }

    @Test
    void theBrokerTakesTheRulesOverHttps() throws Exception {
        String rule = "{allow, {username, \"reloaded-over-https\"}, publish, [\"ems/t/s/d/telemetry\"]}.";

        assertThat(reload(rule + "\n{deny, all}.\n", pki.resolve("ca/ca.crt").toString(), BROKER_NAME)).isTrue();

        assertThat(broker.execInContainer("cat", "/opt/emqx/data/authz/acl.conf").getStdout())
                .as("the rules the running broker compiled").contains(rule);
    }

    @Test
    void aCertificateIssuedForAnotherNameIsRefused() throws Exception {
        assertThat(reload("{deny, all}.\n", pki.resolve("ca/ca.crt").toString(), "mqtt.somebody-else.example.com"))
                .isFalse();
    }

    @Test
    void withoutAServerNameTheDialledHostMustBeInTheCertificate() throws Exception {
        assertThat(reload("{deny, all}.\n", pki.resolve("ca/ca.crt").toString(), "")).isFalse();
    }

    @Test
    void aCertificateOfAnotherCaIsRefused() throws Exception {
        assertThat(reload("{deny, all}.\n", pki.resolve("other-ca/ca.crt").toString(), BROKER_NAME)).isFalse();
    }

    @Test
    void anUnreadableCaFileFailsTheReloadNotTheStart() throws Exception {
        assertThat(reload("{deny, all}.\n", pki.resolve("missing.crt").toString(), BROKER_NAME)).isFalse();
    }

    private boolean reload(String rules, String caFile, String serverName) throws Exception {
        Path acl = Files.writeString(dir.resolve("acl.conf"), rules);
        String url = "https://" + broker.getHost() + ":" + broker.getMappedPort(18084) + "/api/v5";
        try (BrokerAuthzReloader reloader = new BrokerAuthzReloader(acl.toString(), url, "", "", USER, PASSWORD,
                caFile, serverName, Duration.ofSeconds(5), Duration.ZERO)) {
            return reloader.reloadNow();
        }
    }
}
