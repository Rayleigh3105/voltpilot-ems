package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.admin.KeycloakAdminClient;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import com.voltpilot.api.pvbefund.PvBefundRegel;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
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
 * „Meldungen je Gerät führen, Schalter sagen die Wahrheit“ (VOE-598): Abfrage und Ändern je Ding über HTTP, der Takt
 * über den echten Dienst. Jeder Test hat seinen eigenen Kundenbereich; die Nummern in den Namen sind die
 * Fertig-Kriterien der Aufgabe. Die Vorgaben sind die im Konzept VOE-460 freigegebenen ({@code meldungen_vorgaben}).
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class DingMeldungenApiTest {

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
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
        // Der Takt läuft nur, wenn ein Test ihn ruft.
        registry.add("voltpilot.ueberwachung.enabled", () -> "false");
        registry.add("voltpilot.pv-befund.enabled", () -> "true");
        registry.add("voltpilot.geraete-stoerung.enabled", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired UeberwachungsService dienst;
    @MockitoBean KeycloakAdminClient keycloak;

    private final JdbcTemplate root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(),
            POSTGRES.getUsername(), POSTGRES.getPassword()));

    private record Kunde(UUID tenant, UUID standort, UUID anlage, UUID box) {}

    @AfterEach
    void kontextLeeren() {
        TenantContext.clear();
    }

    // Kriterium 1 und 8
    @Test
    void einNeuerKundeBekommtDieVorgabenUndDieAbfrageNenntSieJeDing() throws Exception {
        Kunde k = kunde("Neu");
        wallbox(k, "WB-1", Instant.now());
        takt(k, Instant.now());

        JsonNode box = ding(k, "box:" + k.box());
        assertEreignis(box, "meldet_sich_nicht", true, "warnung", 900);
        assertEreignis(box, "startet_neu", false, "warnung", 0);
        assertThat(ereignis(box, "meldet_sich_nicht").path("name").asText()).isEqualTo("Meldet sich nicht");
        assertThat(ereignis(box, "meldet_sich_nicht").path("empfaenger").findValuesAsText("rolle"))
                .contains("kundenadministrator");
        JsonNode wallbox = ding(k, "wallbox:WB-1");
        assertEreignis(wallbox, "meldet_sich_nicht", true, "warnung", 900);
        assertEreignis(wallbox, "ziel_knapp", true, "warnung", 0);
        assertEreignis(wallbox, "fertig", false, "hinweis", 0);
        assertEreignis(wallbox, "angesteckt", false, "hinweis", 0);
    }

    // Kriterium 2 und 3
    @Test
    void zweiWallboxenMeldenGetrenntUndLassenSichEinzelnAendern() throws Exception {
        Kunde k = kunde("Zwei Wallboxen");
        Instant jetzt = Instant.now();
        wallbox(k, "WB-1", jetzt.minus(Duration.ofMinutes(30)));
        wallbox(k, "WB-2", jetzt.minus(Duration.ofMinutes(30)));
        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(16)));

        assertThat(offeneMeldungen(k, "ladepunkt.wallbox_meldet_sich_nicht")).containsExactlyInAnyOrder(
                "anlage:" + k.anlage() + ";ding=wallbox:WB-1", "anlage:" + k.anlage() + ";ding=wallbox:WB-2");

        MvcResult a = ruf(put("/api/v1/meldungen/dinge/wallbox:WB-2/meldet_sich_nicht")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"wartezeitS\":3600,\"wichtigkeit\":\"dringend\","
                        + "\"empfaenger\":[{\"person\":\"chef\"}]}"), k);

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        JsonNode zwei = ding(k, "wallbox:WB-2");
        assertEreignis(zwei, "meldet_sich_nicht", true, "dringend", 3600);
        assertThat(ereignis(zwei, "meldet_sich_nicht").path("empfaenger").findValuesAsText("person"))
                .containsExactly("chef");
        assertEreignis(ding(k, "wallbox:WB-1"), "meldet_sich_nicht", true, "warnung", 900);
        assertThat(offeneMeldungen(k, "ladepunkt.wallbox_meldet_sich_nicht"))
                .as("nur die Meldung der geänderten Wallbox schließt sich")
                .containsExactly("anlage:" + k.anlage() + ";ding=wallbox:WB-1");

        MvcResult aus = ruf(put("/api/v1/meldungen/dinge/wallbox:WB-1/meldet_sich_nicht")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"an\":false}"), k);
        assertThat(aus.getResponse().getStatus()).as(koerper(aus)).isEqualTo(200);
        assertEreignis(ding(k, "wallbox:WB-1"), "meldet_sich_nicht", false, "warnung", 900);
        assertEreignis(ding(k, "wallbox:WB-2"), "meldet_sich_nicht", true, "dringend", 3600);
    }

    // Kriterium 2: Ändern je Ding verlangt dieselben Rechte wie jede Regel; abgelehnt heißt auch: nichts angelegt
    @Test
    void ohneDasRechtEntstehtKeineEigeneZeile() throws Exception {
        Kunde k = kunde("Nur lesen");
        wallbox(k, "WB-1", Instant.now());
        takt(k, Instant.now());
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, 'leo', 'benutzer', 'Leo', 'aktiv')", k.tenant());
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, 'leo', 'leser', ?, '2024-01-01T00:00:00Z', 'Europe/Berlin')", k.tenant(), k.standort());
        int vorher = regeln(k);

        MvcResult r = ruf(put("/api/v1/meldungen/dinge/wallbox:WB-1/meldet_sich_nicht")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"wartezeitS\":60}"), k, "leo");

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(403);
        assertThat(regeln(k)).isEqualTo(vorher);
    }

    // Kriterium 4
    @Test
    void einEreignisOhneLaufendePruefungIstNichtVerfuegbarUndLaesstSichNichtEinschalten() throws Exception {
        Kunde k = kunde("Prüfung aus");
        UUID wr = wechselrichter(k);
        takt(k, Instant.now());

        JsonNode stoerung = ereignis(ding(k, "wechselrichter:" + wr), "stoerung");
        assertThat(stoerung.path("verfuegbar").asBoolean()).isFalse();
        assertThat(stoerung.path("an").asBoolean()).isFalse();
        assertThat(stoerung.path("grund").asText()).isNotBlank();
        MvcResult an = ruf(put("/api/v1/meldungen/dinge/wechselrichter:" + wr + "/stoerung")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"an\":true}"), k);
        assertThat(an.getResponse().getStatus()).as(koerper(an)).isEqualTo(409);
    }

    // Kriterium 5: „Box startet immer wieder neu“ meint eine Häufung, nicht jeden Neustart
    @Test
    void einEinzelnerNeustartIstKeineMeldungDreiSind() throws Exception {
        Kunde k = kunde("Neustarts");
        Instant jetzt = Instant.now();
        takt(k, jetzt);
        MvcResult an = ruf(put("/api/v1/meldungen/dinge/box:" + k.box() + "/startet_neu")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"an\":true}"), k);
        assertThat(an.getResponse().getStatus()).as(koerper(an)).isEqualTo(200);

        neustart(k, jetzt.minus(Duration.ofHours(3)));
        takt(k, jetzt.plusSeconds(30));
        takt(k, jetzt.plusSeconds(60));
        assertThat(offeneMeldungen(k, "box.neustarts")).isEmpty();

        neustart(k, jetzt.minus(Duration.ofHours(2)));
        neustart(k, jetzt.minus(Duration.ofHours(1)));
        takt(k, jetzt.plusSeconds(90));
        takt(k, jetzt.plusSeconds(120));
        assertThat(offeneMeldungen(k, "box.neustarts"))
                .containsExactly("anlage:" + k.anlage() + ";ding=box:" + k.box());
    }

    // Kriterium 6
    @Test
    void eineNeuEingeschaltetePruefungStelltBestehendesMitEchtemBeginnOhneVersandInDieListe() {
        Kunde k = kunde("Prüfung neu");
        UUID wr = wechselrichter(k);
        Instant jetzt = Instant.now();
        Instant beginn = jetzt.minus(Duration.ofDays(3)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        root.update("INSERT INTO ueberwachung_pruefung (tenant_id, pruefung, eingeschaltet_seit) "
                + "VALUES (?, 'pv_befund', NULL)", k.tenant());
        UUID einheit = root.queryForObject("INSERT INTO register_einheit (tenant_id, site_id, art, bestaetigt_am) "
                + "VALUES (?, ?, 'pv', now()) RETURNING id", UUID.class, k.tenant(), k.anlage());
        root.update("INSERT INTO pv_befund (tenant_id, site_id, einheit_id, entity_id, art, seit, bewertet_am, "
                + "ursachen) VALUES (?, ?, ?, ?, 'liefert_nichts', ?, ?, ?::jsonb)", k.tenant(), k.anlage(),
                einheit, wr.toString(), Timestamp.from(beginn), Timestamp.from(jetzt), ursachen());

        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(16)));

        Map<String, Object> alarm = root.queryForMap("SELECT id, ausgeloest_am, bezug_kennung FROM alarm "
                + "WHERE tenant_id = ? AND wertart = 'pv.wechselrichter_liefert_nichts'", k.tenant());
        assertThat(((Timestamp) alarm.get("ausgeloest_am")).toInstant()).isEqualTo(beginn);
        assertThat(alarm.get("bezug_kennung")).isEqualTo("anlage:" + k.anlage() + ";ding=wechselrichter:" + wr);
        assertThat(root.queryForList("SELECT text FROM alarm_verlauf WHERE alarm_id = ? AND art = 'versand'",
                String.class, alarm.get("id"))).containsExactly(UeberwachungsService.VERSAND_BESTAND);
    }

    // Kriterium 7
    @Test
    void beimBestandBleibtWasWarUndDieOffeneMeldungWandertOhneZweiteZumGeraet() throws Exception {
        Kunde k = kunde("Bestand");
        root.update("INSERT INTO meldungen_bestand (tenant_id) VALUES (?)", k.tenant());
        Instant jetzt = Instant.now();
        wallbox(k, "WB-1", jetzt.minus(Duration.ofMinutes(30)));
        UUID regel = root.queryForObject("INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, "
                + "bedingung, schwere, empfaenger, herkunft, angelegt_von) VALUES (?, ?, 'Wallbox meldet sich nicht', "
                + "'ladepunkt.wallbox_meldet_sich_nicht', jsonb_build_object('anlage', ?::text), "
                + "'{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":1200,\"erholen_s\":300}', "
                + "'dringend', '[{\"person\":\"chef\"}]', 'ab_werk', 'system') RETURNING id", UUID.class, k.tenant(),
                k.standort(), k.anlage().toString());
        UUID alarm = root.queryForObject("INSERT INTO alarm (tenant_id, kennzeichen, ueberwachung_id, fassung, "
                + "standort_id, bezug_kennung, wertart, schwere, ausgeloest_am, zustand) VALUES (?, 'AL-1', ?, 1, ?, ?, "
                + "'ladepunkt.wallbox_meldet_sich_nicht', 'dringend', now(), 'aktiv') RETURNING id", UUID.class,
                k.tenant(), regel, k.standort(), "anlage:" + k.anlage());
        root.update("INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, seit, "
                + "offener_alarm) VALUES (?, ?, ?, 'aktiv', now(), ?)", k.tenant(), regel, "anlage:" + k.anlage(),
                alarm);

        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(21)));

        assertThat(root.queryForList("SELECT id FROM alarm WHERE tenant_id = ? AND wertart = "
                + "'ladepunkt.wallbox_meldet_sich_nicht'", UUID.class, k.tenant())).containsExactly(alarm);
        assertThat(offeneMeldungen(k, "ladepunkt.wallbox_meldet_sich_nicht"))
                .containsExactly("anlage:" + k.anlage() + ";ding=wallbox:WB-1");
        JsonNode wallbox = ding(k, "wallbox:WB-1");
        assertEreignis(wallbox, "meldet_sich_nicht", true, "dringend", 1200);
        assertThat(ereignis(wallbox, "meldet_sich_nicht").path("empfaenger").findValuesAsText("person"))
                .containsExactly("chef");
        // Zähler-Meldungen sind für Bestandskunden neu: sie entstehen erst, wenn jemand sie einschaltet.
        assertEreignis(ding(k, "box:" + k.box()), "startet_neu", false, "warnung", 0);
        assertThat(root.queryForObject("SELECT count(*) FROM ueberwachung WHERE tenant_id = ? "
                + "AND wertart LIKE 'messstelle.%'", Integer.class, k.tenant())).isZero();
    }

    private int regeln(Kunde k) {
        return root.queryForObject("SELECT count(*) FROM ueberwachung WHERE tenant_id = ?", Integer.class,
                k.tenant());
    }

    private Kunde kunde(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class, name);
        UUID unternehmen = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, ?) RETURNING id",
                UUID.class, tenant, name);
        UUID standort = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, "
                + "zeitzone, zustand) VALUES (?, ?, 'Werk', 'ST-1', 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class,
                tenant, unternehmen);
        UUID anlage = root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Dach') RETURNING id",
                UUID.class, tenant);
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, '2026-01-01')", tenant, anlage, standort);
        UUID box = UUID.randomUUID();
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, kind, status) "
                + "VALUES (?, ?, ?, ?, 'inverter', 'claimed')", box, tenant, anlage, "ref-" + box);
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, 'chef', 'benutzer', 'Chefin', 'aktiv')", tenant);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, gueltig_ab, zeitzone) "
                + "VALUES (?, 'chef', 'kundenadministrator', '2024-01-01T00:00:00Z', 'Europe/Berlin')", tenant);
        return new Kunde(tenant, standort, anlage, box);
    }

    private void wallbox(Kunde k, String kennung, Instant kontakt) {
        root.update("INSERT INTO device_charge_point (device_id, charge_point_id, tenant_id, site_id, connected, "
                + "ready, last_seen, reported_at) VALUES (?, ?, ?, ?, false, true, ?, now())", k.box(), kennung,
                k.tenant(), k.anlage(), Timestamp.from(kontakt));
        // Dieselbe Box meldet die Wallbox auch über ihr OCPP-Journal.
        root.update("INSERT INTO ocpp_station (device_id, charge_point_id, tenant_id, site_id, last_seen, updated_at) "
                + "VALUES (?, ?, ?, ?, ?, now())", k.box(), kennung, k.tenant(), k.anlage(), Timestamp.from(kontakt));
    }

    /** Die Ursachen, die der Befund-Läufer zu dieser Art schreibt. */
    private static String ursachen() {
        try {
            return JSON.writeValueAsString(PvBefundRegel.ursachen(PvBefundRegel.ART_LIEFERT_NICHTS));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private UUID wechselrichter(Kunde k) {
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label) "
                + "VALUES (?, ?, 'pv-generation', 'Dach Süd') RETURNING id", UUID.class, k.tenant(), k.anlage());
    }

    private void neustart(Kunde k, Instant zeit) {
        root.update("INSERT INTO messreihe_ereignis (zeit, tenant_id, ereignis_id, art, urheber, site_id, kennungen, "
                + "device_id) VALUES (?, ?, ?, 'box_restart', 'box', ?, jsonb_build_object('box', ?::text), ?)",
                Timestamp.from(zeit), k.tenant(), UUID.randomUUID(), k.anlage(), k.box().toString(), k.box());
    }

    private void takt(Kunde k, Instant jetzt) {
        TenantContext.set(k.tenant());
        try {
            dienst.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private List<String> offeneMeldungen(Kunde k, String wertart) {
        return root.queryForList("SELECT bezug_kennung FROM alarm WHERE tenant_id = ? AND wertart = ? "
                + "AND zustand <> 'erledigt'", String.class, k.tenant(), wertart);
    }

    private JsonNode ding(Kunde k, String ding) throws Exception {
        MvcResult r = ruf(get("/api/v1/meldungen/dinge/" + ding).param("anlage", k.anlage().toString()), k);
        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        return JSON.readTree(koerper(r));
    }

    private static JsonNode ereignis(JsonNode ding, String ereignis) {
        for (JsonNode e : ding.path("ereignisse")) {
            if (e.path("ereignis").asText().equals(ereignis)) {
                return e;
            }
        }
        throw new AssertionError("kein Ereignis " + ereignis + " in " + ding);
    }

    private static void assertEreignis(JsonNode ding, String ereignis, boolean an, String wichtigkeit,
            int wartezeitS) {
        JsonNode e = ereignis(ding, ereignis);
        assertThat(e.path("an").asBoolean()).as(e.toString()).isEqualTo(an);
        assertThat(e.path("wichtigkeit").asText()).as(e.toString()).isEqualTo(wichtigkeit);
        assertThat(e.path("wartezeitS").asInt()).as(e.toString()).isEqualTo(wartezeitS);
    }

    private static String koerper(MvcResult r) throws Exception {
        return r.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private MvcResult ruf(MockHttpServletRequestBuilder anfrage, Kunde k) throws Exception {
        return ruf(anfrage, k, "chef");
    }

    private MvcResult ruf(MockHttpServletRequestBuilder anfrage, Kunde k, String wer) throws Exception {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", wer);
        claims.put("preferred_username", wer);
        claims.put("realm_access", Map.of("roles", List.of()));
        claims.put("tenant_id", k.tenant().toString());
        Authentication auth = new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(),
                Instant.now().plusSeconds(3600), Map.of("alg", "none"), claims));
        return mvc.perform(anfrage.with(authentication(auth))).andReturn();
    }
}
