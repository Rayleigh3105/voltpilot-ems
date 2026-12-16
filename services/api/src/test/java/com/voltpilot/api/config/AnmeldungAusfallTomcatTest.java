package com.voltpilot.api.config;

import static org.assertj.core.api.Assertions.assertThat;

import com.nimbusds.jose.jwk.RSAKey;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Auftrag: Kann die API wirklich nicht prüfen, antwortet sie 503. Der Körper trägt ein "ü"; der
 * Browser liest ihn immer als UTF-8. MockMvc ergänzt UTF-8 für JSON von selbst und verdeckte so,
 * dass Tomcat ohne gesetzten Zeichensatz ISO-8859-1 schreibt - deshalb hier über echtes Tomcat.
 */
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AnmeldungAusfallApiTest.AnmeldungTestApp.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "voltpilot.security.oidc.enabled=true")
class AnmeldungAusfallTomcatTest {

    private static final RSAKey SCHLUESSEL;
    private static final AnmeldungSchluessel KEYCLOAK;

    static {
        try {
            SCHLUESSEL = AnmeldungSchluessel.neuerSchluessel();
            KEYCLOAK = new AnmeldungSchluessel(false, SCHLUESSEL);
        } catch (Exception e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    @DynamicPropertySource
    static void keycloak(DynamicPropertyRegistry registry) {
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> AnmeldungSchluessel.AUSSTELLER);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri", KEYCLOAK::jwkSetUri);
    }

    @AfterAll
    static void aufraeumen() {
        KEYCLOAK.close();
    }

    @LocalServerPort
    private int port;

    @Test
    void dieMeldungDer503AntwortKommtBeiTomcatAlsUtf8An() throws Exception {
        String token = AnmeldungSchluessel.token(SCHLUESSEL, AnmeldungSchluessel.AUSSTELLER,
                Instant.now().plusSeconds(300));

        HttpResponse<byte[]> antwort = HttpClient.newHttpClient().send(
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/anmeldung-probe"))
                        .header("Authorization", "Bearer " + token).build(),
                HttpResponse.BodyHandlers.ofByteArray());

        assertThat(antwort.statusCode()).isEqualTo(503);
        assertThat(new String(antwort.body(), StandardCharsets.UTF_8))
                .contains("Die Anmeldung kann gerade nicht geprüft werden.");
    }
}
