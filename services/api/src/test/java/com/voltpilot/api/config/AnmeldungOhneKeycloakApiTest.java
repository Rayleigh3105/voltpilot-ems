package com.voltpilot.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.nimbusds.jose.jwk.RSAKey;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.Filter;
import java.time.Instant;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * Auftrag: Kann die API wirklich nicht prüfen, antwortet sie 503 statt 500, und der Abruffehler hat
 * eine Kennzahl. Hier war Keycloak seit dem Start der API nie erreichbar, es gibt keinen Schlüssel.
 */
// Der Kontext schließt mit der Klasse die Schlüsselquelle, sonst riefe er bis zum Ende der JVM einen toten Port ab.
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AnmeldungAusfallApiTest.AnmeldungTestApp.class, properties = "voltpilot.security.oidc.enabled=true")
class AnmeldungOhneKeycloakApiTest {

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

    @Test
    void ohneErreichbarenSchluesselserverAntwortetDieApi503MitRetryAfterUndZaehltDenFehler() throws Exception {
        String token = AnmeldungSchluessel.token(SCHLUESSEL, AnmeldungSchluessel.AUSSTELLER,
                Instant.now().plusSeconds(300));
        double vorher = registry.counter(AnmeldungSchluesselConfig.ABRUF_FEHLER).count();

        MockHttpServletResponse antwort = mockMvc.perform(
                        get("/anmeldung-probe").header("Authorization", "Bearer " + token))
                .andReturn().getResponse();

        assertThat(antwort.getStatus()).isEqualTo(503);
        assertThat(antwort.getHeader("Retry-After")).isEqualTo("5");
        assertThat(antwort.getContentAsString()).contains("\"code\":\"anmeldung_voruebergehend_nicht_pruefbar\"", "\"message\"");
        assertThat(registry.counter(AnmeldungSchluesselConfig.ABRUF_FEHLER).count()).isGreaterThan(vorher);
    }

    @Test
    void einAnonymerAufrufBleibtEin401UndWirdNichtZum503() throws Exception {
        assertThat(mockMvc.perform(get("/anmeldung-probe")).andReturn().getResponse().getStatus())
                .isEqualTo(401);
    }
}
