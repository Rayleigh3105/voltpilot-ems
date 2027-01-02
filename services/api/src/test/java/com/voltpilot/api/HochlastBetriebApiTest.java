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
 * Quelle: Auftrag. „Hochlastzeiten meiden“ ist nur wählbar, wenn Uhrzeiten geprüft sind, der Abstand mit 10 kW Reserve
 * reicht, der Speicher nach Fahrplan freigegeben ist, die Box die Grenze mit Uhrzeit kann und VoltPilot die Anlage
 * freigegeben hat. Weiter läuft nur ein Betriebsmodell. Die Box bekommt die Grenze nur aus den Fenstern.
 */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
class HochlastBetriebApiTest {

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
    void erstNachAllenVoraussetzungenUndMitFreigabe() throws Exception {
        String admin = token("admin", "admin");
        String kunde = token("demo", "demo");
        int jahr = LocalDate.now(ZoneId.of("Europe/Berlin")).getYear();
        messwerteEinspielen(jahr - 1);
        String profile = "/api/v1/sites/" + BERLIN_SITE + "/profiles";
        String freigabe = "/api/v1/admin/sites/" + BERLIN_SITE + "/hochlast-freigabe";
        String betrieb = "/api/v1/sites/" + BERLIN_SITE + "/hochlast-betrieb";

        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("Leistungsmessung");
        assertThat(schalten(profile, "atypische-netznutzung", "an", kunde).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        String netz = body(call(HttpMethod.POST, "/api/v1/admin/netzbetreiber", admin,
                Map.of("name", "Netz Ellerbrück"))).get("netzbetreiber").get(0).get("id").asText();
        body(call(HttpMethod.PUT, "/api/v1/sites/" + BERLIN_SITE + "/netzbetreiber", kunde,
                Map.of("netzbetreiberId", netz, "netzebene", "ms_ns")));
        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("keine geprüften Uhrzeiten");
        uhrzeiten(admin, netz, jahr);
        speicher(true);
        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("nach Fahrplan");
        box(false);
        // Maßgeblich ist die Box des Speichers, nicht die, die sich zuletzt gemeldet hat.
        andereBox();
        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("neuere Version");
        box(true);
        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("noch nicht freigegeben");

        body(schalten(profile, "lastspitzenkappung", "an", kunde));
        assertThat(schalten(profile, "atypische-netznutzung", "an", kunde).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(karte(get(profile, kunde), "lastspitzenkappung").get("active").asBoolean())
                .as("ein abgelehntes Einschalten beendet nichts").isTrue();
        assertThat(call(HttpMethod.PUT, freigabe, kunde, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster")).isZero();
        body(call(HttpMethod.PUT, freigabe, admin, null));
        // Der Abstand wird erst gemessen, wenn alles andere stimmt: ohne bekannte Speichergröße ist er nicht belegt.
        sql("UPDATE asset SET capacity_kwh = NULL WHERE site_id = '" + BERLIN_SITE + "' AND type = 'battery'");
        assertThat(modell(get(profile, kunde)).get("blockedReason").asText()).contains("10 kW Reserve");
        sql("UPDATE asset SET capacity_kwh = 215 WHERE site_id = '" + BERLIN_SITE + "' AND type = 'battery'");

        JsonNode an = body(schalten(profile, "atypische-netznutzung", "an", kunde));
        assertThat(modell(an).get("active").asBoolean()).isTrue();
        assertThat(modell(an).get("blockedReason").isNull()).isTrue();
        assertThat(karte(an, "lastspitzenkappung").get("active").asBoolean()).isFalse();

        // Eingeschaltet zeigen die Erlöse keine vermiedene Spitze, weder an der Anlage noch in der Übersicht.
        assertThat(spitzenNachweise(kunde)).containsExactly(true, true);

        JsonNode ansicht = get(betrieb, kunde);
        // Jahresspitze 244,596 kW, nötiger Abstand 100 kW, Reserve 10 kW.
        assertThat(ansicht.get("grenzeKw").asDouble()).isBetween(134.595, 134.597);
        assertThat(ansicht.get("naechstes").get("beginn").asText()).isNotBlank();
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster WHERE grenze_kw BETWEEN 134.595 AND 134.597"))
                .isEqualTo(anzahl("SELECT count(*) FROM site_hochlast_fenster")).isBetween(12L, 17L);
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster "
                + "WHERE extract(isodow FROM beginn AT TIME ZONE 'Europe/Berlin') > 5")).isZero();
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster "
                + "WHERE (beginn AT TIME ZONE 'Europe/Berlin')::time <> '02:00'")).isZero();
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster WHERE beginn > now() + interval '13 days'"))
                .as("mindestens 14 Tage voraus").isPositive();

        JsonNode fristen = get("/api/v1/hochlast-fristen", kunde);
        assertThat(fristen.findValuesAsText("art")).containsExactlyInAnyOrder("anzeige", "nachweis");
        int erstes = fristen.get(0).get("jahr").asInt();
        assertThat(fristen.findValuesAsText("faelligAm"))
                .containsExactly(erstes + "-09-30", (erstes + 1) + "-06-30");

        body(call(HttpMethod.DELETE, freigabe, admin, null));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster WHERE ende > now()")).isZero();
        assertThat(call(HttpMethod.GET, betrieb, kunde, null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(get("/api/v1/hochlast-fristen", kunde).findValuesAsText("art"))
                .as("ohne laufende Grenze nichts anzuzeigen, der Nachweis des begonnenen Jahres bleibt")
                .containsExactly(erstes == jahr ? new String[] {"nachweis"} : new String[0]);
        body(call(HttpMethod.PUT, freigabe, admin, null));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster")).isPositive();

        // Im Folgejahr gilt eine neu bestimmte Grenze; die Grundlage des ersten Jahres bleibt.
        sql("UPDATE site_hochlast_betrieb SET erstes_jahr = " + (jahr - 1) + ", jahr = " + (jahr - 1)
                + ", grenze_kw = 999, nachweis_grenze_kw = 140");
        Map<String, String> wahl = Map.of("netzbetreiberId", netz, "netzebene", "ms_ns");
        body(call(HttpMethod.PUT, "/api/v1/sites/" + BERLIN_SITE + "/netzbetreiber", kunde, wahl));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_betrieb WHERE jahr = " + jahr
                + " AND grenze_kw BETWEEN 134.595 AND 134.597 AND nachweis_grenze_kw = 140")).isOne();

        // Ein anderer Netzbetreiber ohne geprüfte Uhrzeiten: die alte Grenze gilt sofort nicht mehr.
        String anderes = null;
        for (JsonNode n : body(call(HttpMethod.POST, "/api/v1/admin/netzbetreiber", admin,
                Map.of("name", "Netz Mienbach"))).get("netzbetreiber")) {
            if (!n.get("id").asText().equals(netz)) {
                anderes = n.get("id").asText();
            }
        }
        body(call(HttpMethod.PUT, "/api/v1/sites/" + BERLIN_SITE + "/netzbetreiber", kunde,
                Map.of("netzbetreiberId", anderes, "netzebene", "ms_ns")));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster WHERE ende > now()")).isZero();
        assertThat(call(HttpMethod.GET, betrieb, kunde, null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        body(call(HttpMethod.PUT, "/api/v1/sites/" + BERLIN_SITE + "/netzbetreiber", kunde, wahl));

        // Nach Beginn des ersten Jahres überlebt der Nachweis das Ausschalten, die Anzeige nicht.
        sql("UPDATE site_hochlast_betrieb SET erstes_jahr = " + jahr);
        body(schalten(profile, "atypische-netznutzung", "aus", kunde));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_fenster WHERE ende > now()")).isZero();
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_betrieb WHERE beendet IS NOT NULL")).isOne();
        assertThat(call(HttpMethod.GET, betrieb, kunde, null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        JsonNode nachweis = get("/api/v1/hochlast-fristen", kunde);
        assertThat(nachweis.findValuesAsText("art")).containsExactly("nachweis");
        assertThat(nachweis.get(0).get("werte").get("grenzeKw").asDouble()).isEqualTo(140);
        assertThat(modell(get(profile, kunde)).get("active").asBoolean()).isFalse();
        body(schalten(profile, "lastspitzenkappung", "an", kunde));
        assertThat(spitzenNachweise(kunde)).as("ausgeschaltet wieder da").containsExactly(false, false);
        body(schalten(profile, "lastspitzenkappung", "aus", kunde));

        // Vor Beginn des ersten Jahres bleibt nichts zurück.
        body(schalten(profile, "atypische-netznutzung", "an", kunde));
        sql("UPDATE site_hochlast_betrieb SET erstes_jahr = " + (jahr + 1));
        body(schalten(profile, "atypische-netznutzung", "aus", kunde));
        assertThat(anzahl("SELECT count(*) FROM site_hochlast_betrieb")).isZero();

        assertThat(call(HttpMethod.GET, "/api/v1/sites/" + fremdeAnlage() + "/hochlast-betrieb", kunde, null)
                .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    private ResponseEntity<String> schalten(String profile, String id, String state, String token) {
        return call(HttpMethod.PUT, profile, token, Map.of("profile", id, "state", state));
    }

    /** Ob {@code peakShaving} fehlt: erst an der Anlage, dann in der Übersicht. */
    private List<Boolean> spitzenNachweise(String token) throws Exception {
        JsonNode anlage = get("/api/v1/sites/" + BERLIN_SITE + "/earnings", token);
        for (JsonNode s : get("/api/v1/earnings", token).get("sites")) {
            if (s.get("id").asText().equals(BERLIN_SITE)) {
                return List.of(anlage.path("peakShaving").isNull(), s.path("peakShaving").isNull());
            }
        }
        throw new AssertionError("Anlage fehlt in der Übersicht");
    }

    private static JsonNode modell(JsonNode regal) {
        return karte(regal, "atypische-netznutzung");
    }

    private static JsonNode karte(JsonNode regal, String id) {
        for (JsonNode p : regal.get("profiles")) {
            if (p.get("id").asText().equals(id)) {
                return p;
            }
        }
        throw new AssertionError("Karte fehlt: " + id);
    }

    /** Nachts, damit der gemessene Lastgang die Grenze in keinem Fenster erreicht. */
    private void uhrzeiten(String admin, String netz, int jahr) throws Exception {
        var zeiten = List.of("winter", "fruehling", "sommer", "herbst").stream()
                .map(j -> Map.of("jahreszeit", j, "von", "02:00", "bis", "03:00")).toList();
        for (int j : new int[] {jahr, jahr + 1}) {
            body(call(HttpMethod.PUT, "/api/v1/admin/netzbetreiber/" + netz + "/hochlastzeiten", admin,
                    Map.of("netzebene", "ms_ns", "jahr", j, "zeiten", zeiten,
                            "quelleUrl", "https://netz.example/hochlastzeiten.pdf", "geprueftAm", jahr + "-01-01")));
        }
    }

    private static void speicher(boolean vorhanden) throws SQLException {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("DELETE FROM asset WHERE site_id = '" + BERLIN_SITE + "' AND type = 'battery'");
            if (vorhanden) {
                st.execute("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, "
                        + "max_discharge_kw) VALUES ('" + TENANT_A + "', '" + BERLIN_SITE + "', 'battery', 215, 108, 108)");
            }
        }
    }

    private static final String BOX = "00000000-0000-0000-0000-0000000000b0";

    private static void box(boolean kannGrenze) throws SQLException {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute("INSERT INTO device (id, tenant_id, site_id, external_ref, kind) VALUES ('" + BOX + "', '"
                    + TENANT_A + "', '" + BERLIN_SITE + "', 'hochlast-box', 'gateway') ON CONFLICT (id) DO NOTHING");
            st.execute("INSERT INTO device_control_status (device_id, tenant_id, site_id, all_match, control_enabled, "
                    + "certified, checked_at) VALUES ('" + BOX + "', '" + TENANT_A + "', '" + BERLIN_SITE
                    + "', TRUE, TRUE, TRUE, now()) ON CONFLICT (device_id) DO NOTHING");
            st.execute("INSERT INTO device_edge_version (device_id, tenant_id, site_id, core_version, "
                    + "palette_version, reported_at) VALUES ('" + BOX + "', '" + TENANT_A + "', '" + BERLIN_SITE
                    + "', '1.4.0', '0.3.0', now()) ON CONFLICT (device_id) DO NOTHING");
            st.execute("UPDATE device SET supports = " + (kannGrenze ? "'[\"bezugsgrenze_zeitfenster\"]'" : "'[]'")
                    + "::jsonb, supports_reported_at = now() WHERE id = '" + BOX + "'");
            st.execute("UPDATE asset SET device_id = '" + BOX + "' WHERE site_id = '" + BERLIN_SITE
                    + "' AND type = 'battery'");
        }
    }

    /** Eine zweite, neuere Box, die alles kann, den Speicher aber nicht steuert. */
    private static void andereBox() throws SQLException {
        String id = "00000000-0000-0000-0000-0000000000b1";
        sql("INSERT INTO device (id, tenant_id, site_id, external_ref, kind, supports, supports_reported_at) VALUES ('"
                + id + "', '" + TENANT_A + "', '" + BERLIN_SITE
                + "', 'zaehler-box', 'gateway', '[\"bezugsgrenze_zeitfenster\"]'::jsonb, now())");
        sql("INSERT INTO device_control_status (device_id, tenant_id, site_id, all_match, control_enabled, "
                + "certified, checked_at) VALUES ('" + id + "', '" + TENANT_A + "', '" + BERLIN_SITE
                + "', TRUE, TRUE, TRUE, now() + interval '1 minute')");
    }

    private static void sql(String befehl) throws SQLException {
        try (Connection c = superuser(); Statement st = c.createStatement()) {
            st.execute(befehl);
        }
    }

    private static long anzahl(String sql) throws SQLException {
        try (Connection c = superuser(); Statement st = c.createStatement(); var rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getLong(1);
        }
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
