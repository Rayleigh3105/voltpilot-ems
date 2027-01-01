package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Quelle: Auftrag. VoltPilot pflegt die Hochlastzeiten, der Betrieb wählt Netzbetreiber und Netzebene und sieht
 * Jahresspitze, Abstand und Ergebnis in kW; Euro bekommt nur VoltPilot. Die Viertelstunden sind ein gemessener
 * Lastgang aus dem Speicher-Rechner, gelegt auf das Vorjahr.
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class HochlastzeitenApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final String TENANT_A = "00000000-0000-0000-0000-000000000001";
    private static final String BERLIN_SITE = "00000000-0000-0000-0000-000000000002";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @Container
    static final TestKeycloak KEYCLOAK = new TestKeycloak();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("voltpilot.admin-datasource.url", POSTGRES::getJdbcUrl);
        registry.add("voltpilot.admin-datasource.username", () -> ADMIN_USER);
        registry.add("voltpilot.admin-datasource.password", () -> ADMIN_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> APP_USER);
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("spring.flyway.placeholders.adminDbUser", () -> ADMIN_USER);
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> ADMIN_PW);
        String realm = KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot";
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri", () -> realm);
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> realm + "/protocol/openid-connect/certs");
    }

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    private final ObjectMapper json = new ObjectMapper();

    @Test
    void vonDerWahlBisZumErgebnis() throws Exception {
        String admin = token("admin", "admin");
        String kunde = token("demo", "demo");
        int jahr = LocalDate.now(ZoneId.of("Europe/Berlin")).getYear();
        messwerteEinspielen(jahr - 1);
        String pruefung = "/api/v1/sites/" + BERLIN_SITE + "/hochlastzeiten";
        String wahl = "/api/v1/sites/" + BERLIN_SITE + "/netzbetreiber";

        assertThat(get(pruefung, kunde).get("zutreffend").asBoolean()).as("ohne Netzebene").isFalse();

        assertThat(call(HttpMethod.POST, "/api/v1/admin/netzbetreiber", kunde, Map.of("name", "Netz Ellerbrück"))
                .getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        JsonNode uebersicht = body(call(HttpMethod.POST, "/api/v1/admin/netzbetreiber", admin,
                Map.of("name", "Netz Ellerbrück")));
        String netz = uebersicht.get("netzbetreiber").get(0).get("id").asText();
        assertThat(call(HttpMethod.POST, "/api/v1/admin/netzbetreiber", admin, Map.of("name", "netz ellerbrück"))
                .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(get("/api/v1/netzbetreiber", kunde).get(0).get("name").asText()).isEqualTo("Netz Ellerbrück");

        JsonNode gewaehlt = body(call(HttpMethod.PUT, wahl, kunde,
                Map.of("netzbetreiberId", netz, "netzebene", "ms_ns")));
        assertThat(gewaehlt.get("netzbetreiber").asText()).isEqualTo("Netz Ellerbrück");
        assertThat(gewaehlt.get("hochlastzeiten").isNull()).isTrue();

        JsonNode ohneZeiten = get(pruefung, kunde);
        assertThat(ohneZeiten.get("zustand").asText()).isEqualTo("uhrzeiten_fehlen");
        assertThat(ohneZeiten.get("fehlt").asText()).isEqualTo("veroeffentlichung");
        assertThat(ohneZeiten.get("jahresspitzeKw").asDouble()).isBetween(244.595, 244.597);
        assertThat(get("/api/v1/admin/hochlastzeiten", admin).get("fehlt").get(0).get("jahr").asInt())
                .isEqualTo(jahr);

        String zeiten = "/api/v1/admin/netzbetreiber/" + netz + "/hochlastzeiten";
        Map<String, Object> nachts = Map.of("netzebene", "ms_ns", "jahr", jahr,
                "zeiten", List.of(Map.of("jahreszeit", "winter", "von", "02:00", "bis", "03:00")),
                "quelleUrl", "https://netz.example/hochlastzeiten.pdf", "geprueftAm", jahr + "-01-01");
        assertThat(call(HttpMethod.PUT, zeiten, kunde, nachts).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PUT, zeiten, admin, nachts).getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode vorschau = get("/api/v1/netzbetreiber/" + netz + "/hochlastzeiten?netzebene=ms_ns", kunde);
        assertThat(vorschau.get("hochlastzeiten").get("zeiten").get(0).get("von").asText()).isEqualTo("02:00");

        JsonNode ergebnis = get(pruefung, kunde);
        assertThat(ergebnis.get("zustand").asText()).isEqualTo("erreicht");
        assertThat(ergebnis.get("messJahr").asInt()).isEqualTo(jahr - 1);
        assertThat(ergebnis.get("prozent").asInt()).isEqualTo(30);
        assertThat(ergebnis.get("voltpilot").isNull()).as("keine Euro für den Kunden").isTrue();

        JsonNode rechnung = body(call(HttpMethod.GET, pruefung, admin, null, TENANT_A)).get("voltpilot");
        double abstand = rechnung.get("abstandKw").asDouble();
        assertThat(rechnung.get("eurImJahr").asDouble()).isEqualTo((double) Math.round(abstand * 120));

        assertThat(call(HttpMethod.POST, "/api/v1/anliegen/hochlastzeiten", kunde, Map.of("bezug", BERLIN_SITE))
                .getStatusCode()).isEqualTo(HttpStatus.OK);

        UUID fremd = fremdeAnlage();
        for (String pfad : List.of("/hochlastzeiten", "/netzbetreiber")) {
            assertThat(call(HttpMethod.GET, "/api/v1/sites/" + fremd + pfad, kunde, null).getStatusCode())
                    .as("fremder Mandant " + pfad).isEqualTo(HttpStatus.NOT_FOUND);
        }
        assertThat(call(HttpMethod.PUT, "/api/v1/sites/" + fremd + "/netzbetreiber", kunde,
                Map.of("netzbetreiberId", netz, "netzebene", "ns")).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    /** Die Anlage hat keinen eingetragenen Netzanschluss; Leistungsmessung folgt aus dem Leistungspreis. */
    private static void messwerteEinspielen(int jahr) throws Exception {
        var werte = com.voltpilot.api.hochlast.HochlastTestdaten.institut(jahr);
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("DELETE FROM telemetry_rollup_15m WHERE site_id = '" + BERLIN_SITE + "'");
            st.execute("UPDATE site SET leistungspreis_eur_kw = 120, abrechnung_leistung = 'jahr' WHERE id = '"
                    + BERLIN_SITE + "'");
            try (PreparedStatement ps = c.prepareStatement("INSERT INTO telemetry_rollup_15m "
                    + "(bucket, tenant_id, site_id, grid_import_kwh, n_samples) VALUES (?, ?::uuid, ?::uuid, ?, 1)")) {
                for (var wert : werte.entrySet()) {
                    ps.setTimestamp(1, Timestamp.from(wert.getKey().truncatedTo(ChronoUnit.SECONDS)));
                    ps.setString(2, TENANT_A);
                    ps.setString(3, BERLIN_SITE);
                    ps.setBigDecimal(4, wert.getValue().multiply(new java.math.BigDecimal("0.25")));
                    ps.addBatch();
                }
                ps.executeBatch();
            }
        }
    }

    private static UUID fremdeAnlage() throws SQLException {
        UUID mandant = UUID.randomUUID();
        UUID anlage = UUID.randomUUID();
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("INSERT INTO tenant (id, name) VALUES ('" + mandant + "', 'Bäckerei Mienbach')");
            st.execute("INSERT INTO site (id, tenant_id, name, bidding_zone) VALUES ('" + anlage + "', '" + mandant
                    + "', 'Backstube', 'DE-LU')");
        }
        return anlage;
    }

    private static Connection superuser() throws SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private JsonNode get(String pfad, String token) throws Exception {
        return body(call(HttpMethod.GET, pfad, token, null));
    }

    private JsonNode body(ResponseEntity<String> antwort) throws Exception {
        assertThat(antwort.getStatusCode().is2xxSuccessful()).as(antwort.getBody()).isTrue();
        return json.readTree(antwort.getBody());
    }

    private ResponseEntity<String> call(HttpMethod methode, String pfad, String token, Object rumpf) {
        return call(methode, pfad, token, rumpf, null);
    }

    /** Die Plattform erreicht Kundenrouten nur mit dem Mandanten-Umschalter. */
    private ResponseEntity<String> call(HttpMethod methode, String pfad, String token, Object rumpf, String mandant) {
        HttpHeaders headers = new HttpHeaders();
        if (mandant != null) {
            headers.set("X-Tenant-Id", mandant);
        }
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange("http://localhost:" + port + pfad, methode, new HttpEntity<>(rumpf, headers),
                String.class);
    }

    private String token(String username, String password) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "password");
        form.add("client_id", "voltpilot-api");
        form.add("client_secret", "voltpilot-api-dev-secret");
        form.add("username", username);
        form.add("password", password);
        form.add("scope", "openid");
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        Map<?, ?> antwort = new TestRestTemplate().postForObject(
                KEYCLOAK.getAuthServerUrl() + "/realms/voltpilot/protocol/openid-connect/token",
                new HttpEntity<>(form, headers), Map.class);
        return (String) antwort.get("access_token");
    }
}
