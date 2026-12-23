package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import com.voltpilot.api.tenant.TenantFilter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die zwei Kunden-Schreibrouten von „Interesse melden“ durch die ganze Kette (Sicherheitsfilter, Rechte-Interceptor mit
 * Modul-Tor, Methodenschutz, Handler) gegen echtes TimescaleDB, so wie {@code RechtRoutenArchitekturTest.OHNE_RECHT}
 * sie einordnet: kein Matrix-Recht, jede Person des Kunden darf ein Angebot anfragen oder für sich ausblenden. Die
 * Plattform-Verwaltung bekommt 403, sie bucht selbst ({@code docs/contracts/v2/modul-katalog.md}).
 *
 * <p>Die Person mit der Rolle „Einsicht“ hat in der Rechte-Matrix nur das eigene Konto und sonst kein Recht. Darf
 * sie beides, darf es jede Person im Kundenbereich; bekäme eine der Routen ein Recht, das ihr fehlt, wäre sie hier 403.
 *
 * <p>Die Modul-Durchsetzung ist an, und der Kunde hat kein Modul gebucht: angefragt wird gerade, was nicht gebucht ist,
 * darum darf das Modul-Tor keine der beiden Routen sperren.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class ModulAnfrageApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final ObjectMapper JSON = new ObjectMapper();

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("voltpilot.admin-datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.admin-datasource.username", () -> "voltpilot_admin");
        registry.add("voltpilot.admin-datasource.password", () -> "voltpilot_admin_test_pw");
        registry.add("spring.flyway.placeholders.adminDbUser", () -> "voltpilot_admin");
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> "voltpilot_admin_test_pw");
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("voltpilot.module.durchsetzung", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired MockMvc mvc;
    @Autowired ModulSperre sperre;

    private JdbcTemplate root;
    private UUID kunde;
    private String einsicht;

    @BeforeEach
    void seed() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        String nr = UUID.randomUUID().toString().substring(0, 8);
        // Segment CI: Alarme und Ladepark sind für diesen Kunden buchbar (Modul-Katalog, Basis Industrie).
        kunde = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'CI') RETURNING id", UUID.class,
                "Kunststoffwerk Ahrenberg " + nr);
        root.update("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Kunststoffwerk Ahrenberg GmbH')", kunde);
        einsicht = "robert-" + nr;
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, ?, 'benutzer', 'Robert Falk', 'aktiv')", kunde, einsicht);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, 'einsicht', NULL, '2024-01-01T00:00:00Z', 'Europe/Berlin')", kunde, einsicht);
    }

    @Test
    void einsichtBlendetEinAngebotFuerSichAusUndMeldetInteresse() throws Exception {
        assertThat(sperre.gebucht(kunde, "alarme")).isFalse();
        assertThat(sperre.gebucht(kunde, "ladepark")).isFalse();

        MvcResult aus = ruf(post("/api/v1/module/alarme/ausblenden"), konto(einsicht, "Robert Falk"));
        assertThat(aus.getResponse().getStatus()).as(text(aus)).isEqualTo(200);

        MvcResult an = ruf(post("/api/v1/module/ladepark/interesse"), konto(einsicht, "Robert Falk"));
        assertThat(an.getResponse().getStatus()).as(text(an)).isEqualTo(200);

        JsonNode sicht = JSON.readTree(text(ruf(get("/api/v1/module/anfragen"), konto(einsicht, "Robert Falk"))));
        assertThat(texte(sicht.path("ausgeblendet"))).containsExactly("alarme");
        assertThat(sicht.path("angefragt")).hasSize(1);
        assertThat(sicht.path("angefragt").get(0).path("modul").asText()).isEqualTo("ladepark");
        assertThat(sicht.path("angefragt").get(0).path("personName").asText()).isEqualTo("Robert Falk");
        assertThat(sicht.path("angefragt").get(0).path("status").asText()).isEqualTo("angefragt");
    }

    @Test
    void diePlattformVerwaltungBekommt403UndLegtNichtsAn() throws Exception {
        for (String route : List.of("/api/v1/module/alarme/ausblenden", "/api/v1/module/ladepark/interesse")) {
            MvcResult r = ruf(post(route).header(TenantFilter.TENANT_OVERRIDE_HEADER, kunde.toString()), plattform());
            assertThat(r.getResponse().getStatus()).as(route + ": " + text(r)).isEqualTo(403);
        }
        assertThat(root.queryForObject("SELECT count(*) FROM modul_anfrage WHERE tenant_id = ?", Integer.class, kunde))
                .isZero();
        assertThat(root.queryForObject("SELECT count(*) FROM modul_angebot_ausblendung WHERE tenant_id = ?",
                Integer.class, kunde)).isZero();
    }

    private MvcResult ruf(MockHttpServletRequestBuilder anfrage, Authentication auth) throws Exception {
        return mvc.perform(anfrage.with(authentication(auth))).andReturn();
    }

    private static String text(MvcResult r) throws Exception {
        return r.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private static List<String> texte(JsonNode liste) {
        List<String> aus = new ArrayList<>();
        liste.forEach(x -> aus.add(x.asText()));
        return aus;
    }

    private Authentication konto(String sub, String name) {
        return auth(sub, name, kunde, List.of());
    }

    private static Authentication plattform() {
        return auth("betrieb-voss", "Lena Voss", null, List.of("platform-admin"));
    }

    private static Authentication auth(String sub, String name, UUID tenant, List<String> realmRollen) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", sub);
        claims.put("name", name);
        claims.put("preferred_username", sub);
        claims.put("realm_access", Map.of("roles", realmRollen));
        if (tenant != null) {
            claims.put("tenant_id", tenant.toString());
        }
        return new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600),
                Map.of("alg", "none"), claims));
    }
}
