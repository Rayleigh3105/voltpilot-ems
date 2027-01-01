package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.core.instrument.MeterRegistry;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Audit-Fund BOX-2 (Server-Teil): Das Verbinden hat keinen Besitznachweis, also sind Fehlversuche
 * je Konto und je Client-Adresse begrenzt, „unbekannt“ und „vergeben“ antworten gleich (mit Weg
 * zum Support), eine Serie steht im Log und in einer Metrik, und ein normaler Anschluss bleibt
 * unberührt. Jeder Fall startet mit leeren Budgets (neuer Kontext).
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
@ExtendWith(OutputCaptureExtension.class)
class DeviceClaimGrenzeApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";
    private static final String HAMBURG_SITE = "10000000-0000-0000-0000-000000000002";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK = new TestKeycloak();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);

        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");

        // Kleine Budgets; der Testclient spielt den einen vertrauenswürdigen Proxy.
        registry.add("voltpilot.claim.rate-limit.per-account-max", () -> "3");
        registry.add("voltpilot.claim.rate-limit.per-client-max", () -> "5");
        registry.add("voltpilot.claim.rate-limit.trusted-proxies", () -> "1");
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Autowired
    MeterRegistry metriken;

    @Test
    void anUnknownIdAndAnotherAccountsBoxGetTheSameAnswer() {
        provision("VP-GRENZE-0001");
        String demo = token("demo");
        String fremd = token("demo2");
        assertThat(claim(demo, BERLIN_SITE, "VP-GRENZE-0001", "203.0.113.1").getStatusCode())
                .isEqualTo(HttpStatus.CREATED);

        var vergeben = claim(fremd, HAMBURG_SITE, "VP-GRENZE-0001", "203.0.113.2");
        var unbekannt = claim(fremd, HAMBURG_SITE, "VP-GRENZE-NIXX", "203.0.113.2");
        assertThat(vergeben.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(unbekannt.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(unbekannt.getBody()).isEqualTo(vergeben.getBody());
        assertThat(vergeben.getBody()).containsEntry("code", "kennung_nicht_verbindbar");
        assertThat((String) vergeben.getBody().get("message")).contains("Support").doesNotContain("GRENZE");

        // Auch eine erfundene „ersetzt“-Box macht den Unterschied nicht sichtbar.
        String erfunden = UUID.randomUUID().toString();
        var mitVergeben = claim(fremd, HAMBURG_SITE, "VP-GRENZE-0001", "203.0.113.2", erfunden);
        var mitUnbekannt = claim(fremd, HAMBURG_SITE, "VP-GRENZE-NIXX", "203.0.113.2", erfunden);
        assertThat(mitUnbekannt.getStatusCode()).isEqualTo(mitVergeben.getStatusCode());
        assertThat(mitUnbekannt.getBody()).isEqualTo(mitVergeben.getBody());
    }

    @Test
    void aSeriesOfWrongIdsExhaustsTheAccountAndShowsInLogAndMetric(CapturedOutput log) {
        provision("VP-GRENZE-0002");
        String demo = token("demo");
        assertThat(claim(demo, BERLIN_SITE, "VP-GRENZE-0002", "203.0.113.10").getStatusCode())
                .isEqualTo(HttpStatus.CREATED);

        // Unbekannt, falsches Prüfzeichen, keine Kennung: jede abgelehnte Kennung zählt.
        assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-1", "203.0.113.10").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        assertThat(claim(demo, BERLIN_SITE, "edge-abcdefk", "203.0.113.10").getStatusCode())
                .isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(log).doesNotContain("Claim failure series");
        assertThat(claim(demo, BERLIN_SITE, "irgendwas", "203.0.113.10").getStatusCode())
                .isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);

        var gesperrt = claim(demo, BERLIN_SITE, "VP-FALSCH-2", "203.0.113.10");
        assertThat(gesperrt.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        // Eine neue Adresse bringt demselben Konto kein neues Budget.
        assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-3", "203.0.113.11").getStatusCode())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        // Die eigene Box antwortet trotzdem, und ein anderes Konto ist nicht betroffen.
        assertThat(claim(demo, BERLIN_SITE, "VP-GRENZE-0002", "203.0.113.10").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat(claim(token("demo2"), HAMBURG_SITE, "VP-FALSCH-4", "203.0.113.12").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        assertThat(log.getOut().split("Claim failure series: account", -1)).hasSize(2);
        assertThat(metriken.counter("voltpilot_claim_fehlversuche").count()).isEqualTo(4);
        assertThat(metriken.counter("voltpilot_claim_gesperrt", "grenze", "konto").count()).isEqualTo(2);
    }

    @Test
    void oneClientAddressIsLimitedAcrossAccountsAndForgedHops(CapturedOutput log) {
        String demo = token("demo");
        String demo2 = token("demo2");
        for (int i = 0; i < 3; i++) {
            assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-A" + i, "198.51.100.5").getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }
        for (int i = 0; i < 2; i++) {
            assertThat(claim(demo2, HAMBURG_SITE, "VP-FALSCH-B" + i, "198.51.100.5").getStatusCode())
                    .isEqualTo(HttpStatus.CONFLICT);
        }
        // Das Konto hätte noch einen Versuch, die Adresse nicht; ein vorgeschobener Eintrag ändert nichts.
        assertThat(claim(demo2, HAMBURG_SITE, "VP-FALSCH-B2", "10.9.9.9, 198.51.100.5").getStatusCode())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(log).contains("Claim failure series: client 198.51.100.5");
        assertThat(metriken.counter("voltpilot_claim_gesperrt", "grenze", "adresse").count()).isEqualTo(1);
        // Die Abweisung an der Adresse hat dem Konto keinen Versuch genommen.
        assertThat(claim(demo2, HAMBURG_SITE, "VP-FALSCH-B3", "198.51.100.6").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void normalConnectionsCostNoBudget() {
        String demo = token("demo");
        assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-C0", "192.0.2.1").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-C1", "192.0.2.1").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        // Mehr gelungene Anschlüsse als beide Budgets zusammen.
        for (int i = 0; i < 9; i++) {
            provision("VP-GRENZE-N" + i);
            assertThat(claim(demo, BERLIN_SITE, "VP-GRENZE-N" + i, "192.0.2.1").getStatusCode())
                    .isEqualTo(HttpStatus.CREATED);
        }
        assertThat(claim(demo, BERLIN_SITE, "VP-FALSCH-C2", "192.0.2.1").getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    private ResponseEntity<Map> claim(String token, String site, String ref, String forwardedFor) {
        return claim(token, site, ref, forwardedFor, null);
    }

    private ResponseEntity<Map> claim(String token, String site, String ref, String forwardedFor, String ersetzt) {
        Map<String, String> body = new HashMap<>(Map.of("siteId", site, "externalRef", ref));
        if (ersetzt != null) {
            body.put("ersetzt", ersetzt);
        }
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.add("X-Forwarded-For", forwardedFor);
        return rest.exchange("http://127.0.0.1:" + port + "/api/v1/devices/claim", HttpMethod.POST,
                new HttpEntity<>(body, headers), Map.class);
    }

    private static void provision(String ref) {
        try (Connection c = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                Statement st = c.createStatement()) {
            st.execute("INSERT INTO provisioned_device (external_ref) VALUES ('" + ref
                    + "') ON CONFLICT DO NOTHING");
        } catch (Exception e) {
            throw new IllegalStateException("seed failed: " + ref, e);
        }
    }

    /** Seeded users carry their name as password. */
    private String token(String username) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", username);
        form.add("password", username);
        form.add("scope", "openid");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        Map<?, ?> body = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        assertThat(body.containsKey("access_token")).as("token response").isTrue();
        return (String) body.get("access_token");
    }
}
