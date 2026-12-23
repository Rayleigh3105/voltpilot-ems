package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die Umstellung auf Pakete an echten Routen (VOE-156, Teil umstellung): vorher ändert sich für niemanden etwas, der
 * Start verlangt die Entscheidung jedes Kunden, danach gilt das Paket an den Toren, und nach der Rücknahme gilt wieder
 * der alte Stand. Nur die Plattform-Verwaltung sieht und schaltet.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class ModulUmstellungApiTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String HANDEINGRIFF = "{\"action\":\"start\"}";
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.module.einspeisegrenze-eigener-weg", () -> "true");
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
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired MockMvc mvc;
    @MockitoBean KeycloakAdminClient keycloak;

    private JdbcTemplate root;
    private UUID tenant;
    private UUID site;
    private UUID pumpe;
    private String kunde;

    @BeforeEach
    void seed() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        root.update("UPDATE modul_umstellung SET durchsetzung = FALSE, boxen_neu_senden = FALSE");
        String nr = UUID.randomUUID().toString().substring(0, 8);
        tenant = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'B2C') RETURNING id", UUID.class,
                "Familie " + nr);
        site = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Anlage', 'DE-LU') "
                + "RETURNING id", UUID.class, tenant);
        pumpe = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, "
                + "edge_source_id) VALUES (?, ?, 'consumer', 'pump', 'pump', ?) RETURNING id", UUID.class, tenant, site,
                "quelle-" + nr);
        root.update("INSERT INTO consumer_profile (entity_id, tenant_id, site_id, control_kind, rated_power_kw) "
                + "VALUES (?, ?, ?, 'on_off', 1)", pumpe, tenant, site);
        root.update("INSERT INTO consumer_policy (entity_id, tenant_id, site_id, version, lifecycle, document, "
                + "content_hash, created_by) VALUES (?, ?, ?, 1, 'active', '{}'::jsonb, 'sha256:test', 'test')", pumpe,
                tenant, site);
        kunde = "kunde-" + nr;
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', ?, 'aktiv')",
                tenant, kunde, kunde);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, 'kundenadministrator', NULL, '2024-01-01T00:00:00Z', 'Europe/Berlin')", tenant, kunde);
    }

    @Test
    void vorDemStartAendertSichNichtsDannGiltDasPaketUndNachDerRuecknahmeWiederDerAlteStand() throws Exception {
        String pfad = "/api/v1/sites/" + site + "/consumers/" + pumpe + "/override";
        assertThat(kundeCode(pfad)).as("vor der Umstellung").isNotEqualTo("modul_nicht_gebucht");
        assertThat(tenantContext().path("durchsetzung").asBoolean()).isFalse();

        JsonNode karte = admin(get("/api/v1/admin/modul-umstellung"), 200);
        assertThat(karte.path("durchsetzung").asBoolean()).isFalse();
        JsonNode zeile = zeile(karte);
        assertThat(zeile.path("stand").asText()).isEqualTo("entscheiden");
        assertThat(zeile.path("ohneBuchung")).extracting(JsonNode::asText).containsExactly("regeln");

        admin(post("/api/v1/admin/modul-umstellung/start"), 409);
        assertThat(kundeCode(pfad)).as("ein abgelehnter Start ändert nichts").isNotEqualTo("modul_nicht_gebucht");

        entscheideAlle();
        assertThat(zeile(admin(get("/api/v1/admin/modul-umstellung"), 200)).path("stand").asText())
                .isEqualTo("basis-genuegt");
        JsonNode gestartet = admin(post("/api/v1/admin/modul-umstellung/start"), 200);
        assertThat(gestartet.path("durchsetzung").asBoolean()).isTrue();

        assertThat(kundeCode(pfad)).as("nach dem Start: die Pumpe braucht Weitere Geräte und Regeln")
                .isEqualTo("modul_nicht_gebucht");
        assertThat(tenantContext().path("durchsetzung").asBoolean()).isTrue();

        admin(post("/api/v1/admin/modul-umstellung/zuruecknehmen"), 200);
        assertThat(kundeCode(pfad)).as("nach der Rücknahme").isNotEqualTo("modul_nicht_gebucht");
        assertThat(tenantContext().path("durchsetzung").asBoolean()).isFalse();
        assertThat(root.queryForObject("SELECT boxen_neu_senden FROM modul_umstellung", Boolean.class)).isTrue();
    }

    @Test
    void einKundeDarfDieKarteWederLesenNochSchalten() throws Exception {
        for (MockHttpServletRequestBuilder b : List.of(get("/api/v1/admin/modul-umstellung"),
                post("/api/v1/admin/modul-umstellung/start"), post("/api/v1/admin/modul-umstellung/zuruecknehmen"),
                post("/api/v1/admin/modul-umstellung/kunden/" + tenant + "/basis-genuegt"))) {
            assertThat(mvc.perform(b.with(authentication(konto(kunde, tenant, List.of())))).andReturn().getResponse()
                    .getStatus()).isEqualTo(403);
        }
        assertThat(root.queryForObject("SELECT durchsetzung FROM modul_umstellung", Boolean.class)).isFalse();
    }

    private void entscheideAlle() throws Exception {
        for (JsonNode k : admin(get("/api/v1/admin/modul-umstellung"), 200).path("kunden")) {
            if ("entscheiden".equals(k.path("stand").asText())) {
                admin(post("/api/v1/admin/modul-umstellung/kunden/" + k.path("tenantId").asText() + "/basis-genuegt"), 200);
            }
        }
    }

    private JsonNode zeile(JsonNode karte) {
        for (JsonNode k : karte.path("kunden")) {
            if (tenant.toString().equals(k.path("tenantId").asText())) {
                return k;
            }
        }
        throw new AssertionError("Kunde fehlt in der Karte");
    }

    private JsonNode admin(MockHttpServletRequestBuilder b, int status) throws Exception {
        MvcResult r = mvc.perform(b.contentType(MediaType.APPLICATION_JSON)
                .with(authentication(konto("verwaltung", null, List.of("platform-admin"))))).andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(text).isEqualTo(status);
        return text.isBlank() ? JSON.createObjectNode() : JSON.readTree(text);
    }

    private JsonNode tenantContext() throws Exception {
        MvcResult r = mvc.perform(get("/api/v1/tenant-context").with(authentication(konto(kunde, tenant, List.of()))))
                .andReturn();
        return JSON.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private String kundeCode(String pfad) throws Exception {
        MvcResult r = mvc.perform(post(pfad).contentType(MediaType.APPLICATION_JSON).content(HANDEINGRIFF)
                .with(authentication(konto(kunde, tenant, List.of())))).andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        try {
            return text.isBlank() ? "" : JSON.readTree(text).path("code").asText("");
        } catch (Exception e) {
            return "";
        }
    }

    private static Authentication konto(String sub, UUID tenant, List<String> rollen) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", sub);
        claims.put("preferred_username", sub);
        claims.put("realm_access", Map.of("roles", rollen));
        if (tenant != null) {
            claims.put("tenant_id", tenant.toString());
        }
        return new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600),
                Map.of("alg", "none"), claims));
    }
}
