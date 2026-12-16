package com.voltpilot.api.config;

import com.voltpilot.api.zugriff.ZugriffKontextLader;
import com.voltpilot.api.zugriff.ZugriffRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.mockito.Mockito;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceTransactionManagerAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.nimbusds.jose.jwk.RSAKey;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.Filter;
import java.time.Instant;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * Auftrag: Ist Keycloak kurz weg, beantwortet die API Anfragen mit gültigem Token weiter; kann sie
 * wirklich nicht prüfen, antwortet sie 503 statt 500; Ablauf, Aussteller und Signatur bleiben streng.
 * Durch die echte Sicherheitskette, mit Keycloak als abschaltbarem Schlüsselserver. Die Reihenfolge
 * ist Teil des Ablaufs: erst laufend, dann abgeschaltet.
 */
// Der Kontext schließt mit der Klasse die Schlüsselquelle, sonst riefe er bis zum Ende der JVM einen toten Port ab.
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AnmeldungAusfallApiTest.AnmeldungTestApp.class, properties = {
    "voltpilot.security.oidc.enabled=true",
    // Gültigkeit der Schlüssel auf 3 s statt 5 min, damit der Ablauf des Zwischenspeichers im Test durchlaufen wird.
    "voltpilot.security.oidc.jwks.gueltigkeit=PT3S",
    "voltpilot.security.oidc.jwks.vorlauf=PT0.3S",
    "voltpilot.security.oidc.jwks.verbindungs-zeitgrenze=PT0.5S",
    "voltpilot.security.oidc.jwks.lese-zeitgrenze=PT0.5S"})
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AnmeldungAusfallApiTest {

    private static final RSAKey SCHLUESSEL;
    private static final AnmeldungSchluessel KEYCLOAK;

    static {
        try {
            SCHLUESSEL = AnmeldungSchluessel.neuerSchluessel();
            KEYCLOAK = new AnmeldungSchluessel(true, SCHLUESSEL);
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

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private MeterRegistry registry;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(context.getBean("springSecurityFilterChain", Filter.class))
                .build();
    }

    private int status(String token) throws Exception {
        return mockMvc.perform(get("/anmeldung-probe").header("Authorization", "Bearer " + token))
                .andReturn().getResponse().getStatus();
    }

    private String gueltig() throws Exception {
        return AnmeldungSchluessel.token(SCHLUESSEL, AnmeldungSchluessel.AUSSTELLER, Instant.now().plusSeconds(300));
    }

    @Test
    @Order(1)
    void gueltigesTokenWirdBeiLaufendemKeycloakAngenommen() throws Exception {
        assertThat(status(gueltig())).isEqualTo(200);
    }

    @Test
    @Order(2)
    void nachAbschaltenVonKeycloakBleibtEinGueltigesTokenGueltig() throws Exception {
        KEYCLOAK.abschalten();
        // Über die Gültigkeit der Schlüssel (3 s) hinaus: die Vorgabe von Spring scheiterte hier mit 500.
        Thread.sleep(5_000);

        assertThat(status(gueltig())).isEqualTo(200);
        assertThat(registry.counter(AnmeldungSchluesselConfig.ABRUF_FEHLER).count()).isGreaterThan(0);
    }

    @Test
    @Order(3)
    void abgelaufenFalscherAusstellerUndFalscheSignaturSindAuchOhneKeycloakEin401() throws Exception {
        KEYCLOAK.abschalten();
        String abgelaufen = AnmeldungSchluessel.token(SCHLUESSEL, AnmeldungSchluessel.AUSSTELLER,
                Instant.now().minusSeconds(600));
        String fremderAussteller = AnmeldungSchluessel.token(SCHLUESSEL, "http://boese.test/realms/x",
                Instant.now().plusSeconds(300));
        RSAKey fremd = new com.nimbusds.jose.jwk.gen.RSAKeyGenerator(2048).keyID(SCHLUESSEL.getKeyID()).generate();
        String falscheSignatur = AnmeldungSchluessel.token(fremd, AnmeldungSchluessel.AUSSTELLER,
                Instant.now().plusSeconds(300));

        assertThat(status(abgelaufen)).isEqualTo(401);
        assertThat(status(fremderAussteller)).isEqualTo(401);
        assertThat(status(falscheSignatur)).isEqualTo(401);
        assertThat(mockMvc.perform(get("/anmeldung-probe")).andReturn().getResponse().getStatus())
                .as("ohne Token").isEqualTo(401);
    }

    /**
     * Die echte Sicherheitskette und der echte Token-Prüfer der API, ohne Datenbank: eine einzige
     * geschützte Route genügt, um zu sehen, was die Kette mit einem Token macht. Verschachtelt in
     * einem Test, damit der Komponentenscan von {@code ApiApplication} sie nicht aufnimmt: ihr
     * {@code exclude} würde dort die Datenbank-Autokonfiguration abschalten.
     */
    @SpringBootConfiguration
    @EnableAutoConfiguration(exclude = {
        DataSourceAutoConfiguration.class,
        DataSourceTransactionManagerAutoConfiguration.class,
        JdbcTemplateAutoConfiguration.class,
        FlywayAutoConfiguration.class
    })
    @Import({SecurityConfig.class, AnmeldungSchluesselConfig.class})
    static class AnmeldungTestApp {

        @Bean
        MeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }

        @Bean
        ZugriffKontextLader zugriffKontextLader(MeterRegistry registry) {
            return new ZugriffKontextLader(Mockito.mock(ZugriffRepository.class), registry, true);
        }

        @RestController
        static class Probe {
            @GetMapping("/anmeldung-probe")
            String probe() {
                return "ok";
            }
        }
    }
}
