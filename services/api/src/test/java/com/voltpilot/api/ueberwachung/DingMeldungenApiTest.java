package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
        // Motor und Gasspeicher gelten nur mit laufender Prüfung; der Läufer selbst soll hier nicht mitlaufen.
        registry.add("voltpilot.biogas-befund.enabled", () -> "true");
        registry.add("voltpilot.biogas-befund.interval-ms", () -> "3600000");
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
        assertThat(offeneMeldungen(k, "box.erreichbar")).as("keine Box-Meldung hält die Wallboxen zurück").isEmpty();
        assertThat(root.queryForList("SELECT DISTINCT a.bezug_kennung FROM alarm a JOIN alarm_verlauf v "
                + "ON v.alarm_id = a.id WHERE a.tenant_id = ? AND a.wertart = 'ladepunkt.wallbox_meldet_sich_nicht' "
                + "AND v.art = 'versand' AND v.text = 'Versand eingereiht'", String.class, k.tenant()))
                .as("jede Wallbox geht selbst in den Versand")
                .containsExactlyInAnyOrder("anlage:" + k.anlage() + ";ding=wallbox:WB-1",
                        "anlage:" + k.anlage() + ";ding=wallbox:WB-2");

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
        assertThat(JSON.readTree(koerper(an)).path("message").asText()).as(koerper(an))
                .isEqualTo(stoerung.path("grund").asText());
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
    void eineNeuEingeschaltetePruefungStelltBestehendesMitEchtemBeginnOhneVersandInDieListe() throws Exception {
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
        MvcResult zustellung = ruf(get("/api/v1/meldungen/zustellung").param("ids", alarm.get("id").toString()), k);
        assertThat(JSON.readTree(koerper(zustellung)).findValuesAsText("still")).containsExactly("bestand");
    }

    // Kriterium 2 und 6: die eigene Zeile eines Geräts weiß weiter, dass es seit dem Einschalten schon in Ordnung war
    @Test
    void dieEigeneZeileEinesGeraetsBehaeltDassEsSchonInOrdnungWar() throws Exception {
        Kunde k = kunde("Gesund");
        UUID wr = wechselrichter(k);
        root.update("INSERT INTO register_einheit (tenant_id, site_id, art, bestaetigt_am) VALUES (?, ?, 'pv', now())",
                k.tenant(), k.anlage());
        takt(k, Instant.now());
        String kennung = "anlage:" + k.anlage() + ";ding=wechselrichter:" + wr;
        Timestamp gesund = Timestamp.from(Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS));
        assertThat(root.update("INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, "
                + "zustand, gesund_am) SELECT tenant_id, id, ?, 'normal', ? FROM ueberwachung WHERE tenant_id = ? "
                + "AND wertart = 'pv.wechselrichter_liefert_nichts' "
                + "ON CONFLICT (tenant_id, ueberwachung_id, bezug_kennung) DO UPDATE SET gesund_am = EXCLUDED.gesund_am",
                kennung, gesund, k.tenant())).isEqualTo(1);

        MvcResult r = ruf(put("/api/v1/meldungen/dinge/wechselrichter:" + wr + "/liefert_nichts")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"wartezeitS\":3600}"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        assertThat(root.queryForList("SELECT i.gesund_am FROM ueberwachung_instanz i JOIN ueberwachung u "
                + "ON u.id = i.ueberwachung_id WHERE i.tenant_id = ? AND i.bezug_kennung = ? "
                + "AND u.bezug ->> 'ding' IS NOT NULL", Timestamp.class, k.tenant(), kennung)).containsExactly(gesund);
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

    // Kriterium 1: die Liste der Glocke trägt auch Meldungen je Gerät, filtert sie nach Anlage und hakt sie ab
    @Test
    void meldungenJeGeraetStehenInDerListeUndLassenSichAbhaken() throws Exception {
        Kunde k = kunde("Liste je Gerät");
        Instant jetzt = Instant.now();
        wallbox(k, "WB-1", jetzt.minus(Duration.ofMinutes(30)));
        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(16)));

        MvcResult r = ruf(get("/api/v1/meldungen").param("anlage", k.anlage().toString()), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        JsonNode meldungen = JSON.readTree(koerper(r)).path("meldungen");
        assertThat(meldungen.findValuesAsText("anlageId")).containsExactly(k.anlage().toString());
        MvcResult gesehen = ruf(post("/api/v1/meldungen/" + meldungen.get(0).path("id").asText() + "/gesehen"), k);
        assertThat(gesehen.getResponse().getStatus()).as(koerper(gesehen)).isEqualTo(200);
    }

    // Kriterium 3: eine stumme Box hält alles an ihrer Anlage zurück, eine stumme Datenquelle nur ihr Gerät
    @Test
    void eineBoxMeldungHaeltDieGeraeteZurueckEineFremdeDatenquelleNicht() {
        Kunde k = kunde("Sammelmeldung");
        Instant jetzt = Instant.now();
        takt(k, jetzt);
        offeneMeldung(k, "AL-901", "datenquelle.liefert_daten", "wechselrichter:" + UUID.randomUUID());
        wallbox(k, "WB-1", jetzt.minus(Duration.ofMinutes(30)));
        takt(k, jetzt.plusSeconds(30));
        takt(k, jetzt.plus(Duration.ofMinutes(16)));

        assertThat(zurueckgehalten(k, "wallbox:WB-1")).isFalse();

        offeneMeldung(k, "AL-902", "box.erreichbar", "box:" + k.box());
        wallbox(k, "WB-2", jetzt.minus(Duration.ofMinutes(30)));
        takt(k, jetzt.plus(Duration.ofMinutes(17)));
        takt(k, jetzt.plus(Duration.ofMinutes(33)));

        assertThat(zurueckgehalten(k, "wallbox:WB-2")).isTrue();
    }

    // Kriterium 2: ein Gerät ohne Daten zu diesem Ereignis darf die Regel der anderen nicht ändern
    @Test
    void einGeraetOhneDatenAendertNichtDieRegelDerAnderen() throws Exception {
        Kunde k = kunde("Ohne Daten");
        UUID wr = wechselrichter(k);
        UUID quelle = root.queryForObject("INSERT INTO data_source (tenant_id, site_id, kennzeichen, protokoll, "
                + "adresse, geraete_ids, kadenz_s) VALUES (?, ?, 'DQ-1', 'modbus_tcp', '192.0.2.10', '{1}', 60) "
                + "RETURNING id", UUID.class, k.tenant(), k.anlage());
        root.update("INSERT INTO device_data_source_status (device_id, data_source_id, tenant_id, site_id, health, "
                + "reported_at) VALUES (?, ?, ?, ?, 'ok', now())", k.box(), quelle, k.tenant(), k.anlage());
        takt(k, Instant.now());
        String vorher = bedingungen(k, "datenquelle.liefert_daten");

        MvcResult r = ruf(put("/api/v1/meldungen/dinge/wechselrichter:" + wr + "/keine_daten")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"wartezeitS\":7200}"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(409);
        assertThat(bedingungen(k, "datenquelle.liefert_daten")).isEqualTo(vorher);
    }

    // Kriterium 1: ohne Anlage nennt die Abfrage nur, was der Aufrufer an seinen Standorten lesen darf
    @Test
    void zaehlerFremderStandorteBleibenVerborgen() throws Exception {
        Kunde k = kunde("Zwei Standorte");
        UUID zweiter = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, "
                + "zeitzone, zustand) SELECT tenant_id, unternehmen_id, 'Lager', 'ST-2', zeitzone, zustand "
                + "FROM standort WHERE id = ? RETURNING id", UUID.class, k.standort());
        UUID eigene = kennzahl(k, "KZ-0001", k.standort());
        UUID fremde = kennzahl(k, "KZ-0002", zweiter);
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, 'leo', 'benutzer', 'Leo', 'aktiv')", k.tenant());
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, 'leo', 'leser', ?, '2024-01-01T00:00:00Z', 'Europe/Berlin')", k.tenant(), k.standort());

        MvcResult r = ruf(get("/api/v1/meldungen/dinge"), k, "leo");

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        assertThat(JSON.readTree(koerper(r)).path("dinge").findValuesAsText("ding"))
                .contains("kennzahl:" + eigene).doesNotContain("kennzahl:" + fremde);
    }

    // Kriterium 4: auch die Liste „Das melden wir“ nennt, welche Regel gerade nichts melden kann
    @Test
    void dieRegelListeNenntDieNichtLaufendePruefung() throws Exception {
        Kunde k = kunde("Liste Prüfung aus");
        root.update("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, empfaenger, "
                + "herkunft, angelegt_von) VALUES (?, 'Gerät meldet Störung', 'geraet.meldet_stoerung', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"zustand\",\"ziel\":[\"stoerung\"]}', 'warnung', "
                + "'[]', 'ab_werk', 'system')", k.tenant(), k.anlage().toString());

        MvcResult r = ruf(get("/api/v1/meldungen/regeln"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        JsonNode regel = JSON.readTree(koerper(r)).path("ueberwachungen").get(0);
        assertThat(regel.path("wertart").asText()).isEqualTo("geraet.meldet_stoerung");
        assertThat(regel.path("nichtVerfuegbar").asText()).isNotBlank();
    }

    // Kriterium 4 und 5: eine Regel einer nicht mehr angebotenen Art läuft weiter und behält ihren Schalter
    @Test
    void eineLaufendeRegelEinerNichtMehrAngebotenenArtGiltNichtAlsNichtVerfuegbar() throws Exception {
        Kunde k = kunde("Liste nicht angeboten");
        root.update("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, empfaenger, "
                + "herkunft, angelegt_von) VALUES (?, 'Lücke', 'box.luecke', jsonb_build_object('anlage', ?::text), "
                + "'{\"art\":\"ereignis\"}', 'warnung', '[]', 'eigen', 'chef')", k.tenant(), k.anlage().toString());

        MvcResult r = ruf(get("/api/v1/meldungen/regeln"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        JsonNode regel = JSON.readTree(koerper(r)).path("ueberwachungen").get(0);
        assertThat(regel.path("wertart").asText()).isEqualTo("box.luecke");
        assertThat(regel.hasNonNull("nichtVerfuegbar")).isFalse();
    }

    // Kriterium 4: auch unter „weitere“ liest sich eine Regel nicht als laufend, deren Prüfung aus ist
    @Test
    void eineEigeneRegelOhneLaufendePruefungNenntUnterWeitereDenGrund() throws Exception {
        Kunde k = kunde("Weitere ohne Prüfung");
        root.update("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, schwere, empfaenger, "
                + "herkunft, angelegt_von) VALUES (?, 'Meine Störung', 'geraet.meldet_stoerung', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"ereignis\"}', 'warnung', '[]', 'eigen', 'chef')",
                k.tenant(), k.anlage().toString());

        JsonNode weitere = ding(k, "anlage").path("weitere").get(0);
        MvcResult regeln = ruf(get("/api/v1/meldungen/regeln"), k);

        assertThat(weitere.path("name").asText()).isEqualTo("Meine Störung");
        assertThat(weitere.path("nichtVerfuegbar").asText()).isNotBlank().isEqualTo(
                JSON.readTree(koerper(regeln)).path("ueberwachungen").get(0).path("nichtVerfuegbar").asText());
    }

    // Kriterium 3 und 7: eine selbst angelegte Regel der Anlage überwacht auch das Gerät mit eigener Zeile weiter
    @Test
    void eineEigeneRegelLaesstKeinGeraetAus() throws Exception {
        Kunde k = kunde("Eigene Regel");
        Instant jetzt = Instant.now();
        wallbox(k, "WB-1", jetzt);
        takt(k, jetzt);
        UUID eigene = root.queryForObject("INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, "
                + "bedingung, schwere, empfaenger, herkunft, angelegt_von) VALUES (?, ?, 'Meine Wallbox-Regel', "
                + "'ladepunkt.wallbox_meldet_sich_nicht', jsonb_build_object('anlage', ?::text), "
                + "'{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":60,\"erholen_s\":300}', "
                + "'warnung', '[{\"person\":\"chef\"}]', 'eigen', 'chef') RETURNING id", UUID.class, k.tenant(),
                k.standort(), k.anlage().toString());
        MvcResult a = ruf(put("/api/v1/meldungen/dinge/wallbox:WB-1/meldet_sich_nicht")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"anlage\":\"" + k.anlage() + "\",\"wartezeitS\":3600}"), k);
        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        root.update("UPDATE device_charge_point SET last_seen = ? WHERE tenant_id = ?",
                Timestamp.from(jetzt.minus(Duration.ofMinutes(30))), k.tenant());
        root.update("UPDATE ocpp_station SET last_seen = ? WHERE tenant_id = ?",
                Timestamp.from(jetzt.minus(Duration.ofMinutes(30))), k.tenant());

        takt(k, jetzt.plusSeconds(30));
        takt(k, jetzt.plus(Duration.ofMinutes(3)));

        assertThat(root.queryForList("SELECT bezug_kennung FROM alarm WHERE ueberwachung_id = ?", String.class, eigene))
                .containsExactly("anlage:" + k.anlage() + ";ding=wallbox:WB-1");
    }

    // Kriterium 2: eine Anfrage ohne Änderung legt nichts an
    @Test
    void eineLeereAenderungLegtNichtsAn() throws Exception {
        Kunde k = kunde("Leer");
        wallbox(k, "WB-1", Instant.now());
        takt(k, Instant.now());
        int vorher = regeln(k);

        MvcResult r = ruf(put("/api/v1/meldungen/dinge/wallbox:WB-1/meldet_sich_nicht")
                .contentType(MediaType.APPLICATION_JSON).content("{\"anlage\":\"" + k.anlage() + "\"}"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        assertThat(regeln(k)).isEqualTo(vorher);
    }

    // Kriterium 3: eine Auswahl „alle Boxen“ steht an jeder Box und meldet je Box
    @Test
    void eineAuswahlRegelStehtAnJederBoxUndMeldetJeBox() throws Exception {
        Kunde k = kunde("Auswahl");
        Instant jetzt = Instant.now();
        UUID auswahl = root.queryForObject("INSERT INTO ueberwachung (tenant_id, name, wertart, bezug, bedingung, "
                + "schwere, empfaenger, herkunft, angelegt_von) VALUES (?, 'Alle Boxen', 'box.erreichbar', "
                + "'{\"alle\":\"box\"}', '{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":60,"
                + "\"erholen_s\":300}', 'warnung', '[{\"person\":\"chef\"}]', 'eigen', 'chef') RETURNING id",
                UUID.class, k.tenant());
        root.update("UPDATE device SET device_status_seen_at = ? WHERE id = ?",
                Timestamp.from(jetzt.minus(Duration.ofHours(2))), k.box());

        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(3)));

        assertThat(ding(k, "box:" + k.box()).path("weitere").findValuesAsText("name")).contains("Alle Boxen");
        assertThat(root.queryForList("SELECT bezug_kennung FROM ueberwachung_instanz WHERE ueberwachung_id = ?",
                String.class, auswahl)).containsExactly("anlage:" + k.anlage() + ";ding=box:" + k.box());
    }

    // Kriterium 5: eine begründet nicht angebotene Art lässt sich auch nicht auf altem Weg anlegen
    @Test
    void eineNichtAngeboteneArtLaesstSichNichtAnlegen() throws Exception {
        Kunde k = kunde("Nicht angeboten");

        MvcResult r = ruf(post("/api/v1/meldungen/regeln").contentType(MediaType.APPLICATION_JSON)
                .content("{\"wertart\":\"box.luecke\",\"bezug\":{\"anlage\":\"" + k.anlage() + "\"},"
                        + "\"bedingung\":{\"art\":\"ereignis\"},\"schwere\":\"warnung\"}"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(409);
        assertThat(JSON.readTree(koerper(r)).path("message").asText()).as(koerper(r)).isNotBlank();
        assertThat(regeln(k)).isZero();
    }

    // Auftrag: wer nur misst, sieht nichts über Steuern und Optimieren; ein neuer Kunde ohne Funktion ist das nicht
    @Test
    void nurWerBeimMessenBleibtSiehtKeinenStrompreisUndKeineLastspitze() throws Exception {
        Kunde neu = kunde("Neu ohne Funktion");
        Kunde messkunde = kunde("Nur messen");
        messen(messkunde);
        takt(neu, Instant.now());
        takt(messkunde, Instant.now());

        assertThat(arten(neu)).contains(Fertigmeldungen.PREIS, Fertigmeldungen.NETZ);
        assertThat(bedingungen(neu, "anlage.preis.jetzt")).isNotEmpty();
        assertThat(arten(messkunde)).contains(Fertigmeldungen.BOX)
                .doesNotContain(Fertigmeldungen.PREIS, Fertigmeldungen.NETZ);
        assertThat(bedingungen(messkunde, "anlage.preis.jetzt")).isEmpty();

        steuern(messkunde);
        assertThat(arten(messkunde)).contains(Fertigmeldungen.PREIS, Fertigmeldungen.NETZ);
    }

    // Kriterium 1: die Schalter sagen auch einer Person mit nur einem Standort die Wahrheit
    @Test
    void einZaehlerOhneOrtZeigtWerNurEinenStandortHatNicht() throws Exception {
        Kunde k = kunde("Zähler ohne Ort");
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                + "VALUES (?, 'teil', 'benutzer', 'Teil', 'aktiv')", k.tenant());
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, 'teil', 'bearbeiter', ?, '2024-01-01T00:00:00Z', 'Europe/Berlin')", k.tenant(),
                k.standort());
        UUID zaehler = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, "
                + "groesse, richtung, einheit, wertart) VALUES (?, 'MS-1', 'Halle', 'gemessen', 'Strom', "
                + "'Wirkenergie', 'Bezug', 'kWh', 'Zählerstand') RETURNING id", UUID.class, k.tenant());
        takt(k, Instant.now());

        assertThat(koerper(ruf(get("/api/v1/meldungen/dinge"), k, "teil"))).doesNotContain(zaehler.toString());
        MvcResult aendern = ruf(put("/api/v1/meldungen/dinge/messstelle:" + zaehler + "/keine_daten")
                .contentType(MediaType.APPLICATION_JSON).content("{\"an\":true}"), k, "teil");
        assertThat(aendern.getResponse().getStatus()).as(koerper(aendern)).isEqualTo(404);

        root.update("INSERT INTO messstelle_ort (tenant_id, messstelle_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, '2026-01-01')", k.tenant(), zaehler, k.standort());
        takt(k, Instant.now());

        JsonNode halle = JSON.readTree(koerper(ruf(get("/api/v1/meldungen/dinge/messstelle:" + zaehler), k, "teil")));
        assertThat(ereignis(halle, "keine_daten").path("an").asBoolean()).as(halle.toString()).isTrue();
    }

    // Kriterium 1 und 8: ein berechneter Zähler ist ohne Ort aktiv, und einer am Unternehmen hat keinen Standort
    @Test
    void berechneteUndUnternehmensZaehlerEinesNeuenKundenBekommenDieVorgaben() throws Exception {
        Kunde k = kunde("Summe");
        UUID summe = zaehler(k, "MS-1", "Gesamtverbrauch", "berechnet");
        UUID unternehmen = zaehler(k, "MS-2", "Bezug Unternehmen", "berechnet");
        root.update("INSERT INTO messstelle_ort (tenant_id, messstelle_id, unternehmen_id, gueltig_ab) "
                + "SELECT ?, ?, id, '2026-01-01' FROM unternehmen WHERE tenant_id = ?", k.tenant(), unternehmen,
                k.tenant());

        takt(k, Instant.now());

        for (UUID z : List.of(summe, unternehmen)) {
            JsonNode d = JSON.readTree(koerper(ruf(get("/api/v1/meldungen/dinge/messstelle:" + z), k)));
            assertEreignis(d, "keine_daten", true, "warnung", 3600);
            assertEreignis(d, "ungewoehnlich", true, "hinweis", 0);
            assertEreignis(d, "monat_luecke", false, "hinweis", 0);
        }
        JsonNode zeilen = JSON.readTree(koerper(ruf(get("/api/v1/meldungen/regeln"), k)));
        List<String> namen = new java.util.ArrayList<>();
        zeilen.path("ueberwachungen").forEach(r -> {
            if (r.path("wertart").asText().startsWith("messstelle.") && r.path("aktiv").asBoolean()) {
                namen.add(r.path("ereignisName").asText() + " | " + r.path("dingName").asText());
            }
        });
        assertThat(namen).containsExactlyInAnyOrder("Liefert keine Daten | Gesamtverbrauch",
                "Verbrauch ungewöhnlich hoch | Gesamtverbrauch", "Liefert keine Daten | Bezug Unternehmen",
                "Verbrauch ungewöhnlich hoch | Bezug Unternehmen");
    }

    // Kriterium 1 und 8
    @Test
    void motorGasspeicherDirektvermarktungUndEnergiezielNennenIhreEreignisse() throws Exception {
        Kunde k = kunde("Vier Dinge");
        motor(k);
        root.update("INSERT INTO direktvermarktung (id, tenant_id, site_id, partner, zustand, zustimmung_am, "
                + "zustimmung_von, zustimmung_rolle, startdatum) VALUES (gen_random_uuid(), ?, ?, 'luox', "
                + "'verbunden', now(), 'kunde', 'kundenadministrator', CURRENT_DATE)", k.tenant(), k.anlage());
        UUID ziel = energieziel(k);
        takt(k, Instant.now());

        JsonNode liste = JSON.readTree(koerper(ruf(get("/api/v1/meldungen/dinge").param("anlage",
                k.anlage().toString()), k)));

        // Die Störungsmeldung der Steuerung braucht die Störungs-Prüfung, die in dieser Klasse nicht läuft: ihre
        // Vorgaben stehen an der Zeile, der Schalter sagt trotzdem "aus".
        assertDing(liste, "motor", "Steht, obwohl Gas da ist|an|dringend|900", "Meldet eine Störung|aus|warnung|900");
        assertDing(liste, "gas", "Läuft voll|an|warnung|0", "Läuft voll, ein Motor steht|an|dringend|0",
                "Fast leer|aus|hinweis|0");
        assertDing(liste, "dv", "Verbindung unterbrochen|an|warnung|900", "Anlage folgt nicht|an|warnung|900",
                "Zugang läuft bald ab|an|hinweis|0");
        assertDing(JSON.readTree("{\"dinge\":[" + koerper(ruf(get("/api/v1/meldungen/dinge/energieziel:" + ziel), k))
                + "]}"), "energieziel", "Ziel gerät in Gefahr|an|hinweis|0");
    }

    private static void assertDing(JsonNode liste, String art, String... erwartet) {
        List<String> zeilen = new java.util.ArrayList<>();
        int gefunden = 0;
        for (JsonNode d : liste.path("dinge")) {
            if (!d.path("art").asText().equals(art)) {
                continue;
            }
            gefunden++;
            for (JsonNode e : d.path("ereignisse")) {
                zeilen.add(e.path("name").asText() + "|" + (e.path("an").asBoolean() ? "an" : "aus") + "|"
                        + e.path("wichtigkeit").asText() + "|" + e.path("wartezeitS").asInt());
                if (e.path("an").asBoolean()) {
                    assertThat(e.path("empfaenger").findValuesAsText("rolle")).as(e.toString())
                            .contains("kundenadministrator", "bearbeiter");
                }
            }
        }
        assertThat(gefunden).as(liste.toString()).isEqualTo(1);
        assertThat(zeilen).containsExactly(erwartet);
    }

    private void motor(Kunde k) {
        UUID geraet = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, hersteller, typ, eingebaut_am) VALUES (?, ?, uems_geraet_kennzeichen(?), 'PFC200', "
                + "'controller', 'WAGO', 'PFC200 750-8212', date_trunc('minute', now()) - interval '2 days') "
                + "RETURNING id", UUID.class, k.tenant(), k.anlage(), k.tenant());
        root.update("INSERT INTO geraet_teil (tenant_id, geraet_id, teilart, te_nr, bezeichnung, eingebaut_am, "
                + "einheit_art, nennleistung_kw) VALUES (?, ?, 'erzeugungseinheit', 1, 'BHKW 1', "
                + "date_trunc('minute', now()) - interval '2 days', 'bhkw_motor', 400)", k.tenant(), geraet);
    }

    private UUID energieziel(Kunde k) {
        UUID kennzahl = kennzahl(k, "KZ-0001", k.standort());
        UUID basis = root.queryForObject("INSERT INTO bezugsbasis (tenant_id, kennzahl_id, verantwortlich_name, "
                + "actor_sub, actor_name, actor_art) VALUES (?, ?, 'Chefin', 'chef', 'Chefin', 'kunde') "
                + "RETURNING id", UUID.class, k.tenant(), kennzahl);
        root.update("INSERT INTO bezugsbasis_fassung (tenant_id, bezugsbasis_id, fassung, referenzperiode, methode, "
                + "datenlage, gilt_ab, toleranz_prozent, anpassungsgruende, begruendung, basiswert, actor_sub, "
                + "actor_name, actor_rolle, actor_art, freigabe_status, freigabe_sub, freigabe_name, freigabe_rolle, "
                + "freigabe_art, freigabe_am, freigegeben_am) VALUES (?, ?, 1, '2026-01/2026-12', 'verhaeltnis', "
                + "'vorlaeufig', '2027-01-01', 2.0, '{}', 'Freigabe im Meldungs-Test.', 1.0, 'chef', 'Chefin', "
                + "'kundenadministrator', 'kunde', 'freigegeben', 'chef', 'Chefin', 'kundenadministrator', 'kunde', "
                + "now(), now())", k.tenant(), basis);
        java.time.YearMonth monat = java.time.YearMonth.now().plusMonths(2);
        return root.queryForObject("INSERT INTO energieziel (tenant_id, kennzahl_id, bezugsbasis_id, fassung, "
                + "zielwert_prozent, zielperiode, wortlaut, begruendung, verantwortlich_sub, verantwortlich_name, "
                + "verantwortlich_konto, standort_id, actor_sub, actor_name, actor_rolle, actor_art) VALUES (?, ?, ?, 1, "
                + "-3.0, ?, '3 % weniger', 'Beschluss der Managementbewertung.', 'chef', 'Chefin', 'benutzer', ?, "
                + "'chef', 'Chefin', 'kundenadministrator', 'kunde') RETURNING id", UUID.class, k.tenant(), kennzahl,
                basis, monat + "/" + monat, k.standort());
    }

    private UUID zaehler(Kunde k, String kennzeichen, String name, String art) {
        return root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, groesse, "
                + "richtung, einheit, wertart) VALUES (?, ?, ?, ?, 'Strom', 'Wirkenergie', 'Bezug', 'kWh', "
                + "'Zählerstand') RETURNING id", UUID.class, k.tenant(), kennzeichen, name, art);
    }

    private List<String> arten(Kunde k) throws Exception {
        MvcResult r = ruf(get("/api/v1/meldungen/dinge").param("anlage", k.anlage().toString()), k);
        return JSON.readTree(koerper(r)).path("dinge").findValuesAsText("art");
    }

    private void messen(Kunde k) {
        root.update("INSERT INTO funktion (tenant_id, standort_id, funktion, zustand, geaendert_von) "
                + "VALUES (?, ?, 'messen', 'aktiv', 'Test')", k.tenant(), k.standort());
    }

    // Kriterium 2: die Grenze des Vorperioden-Vergleichs ist lesbar und änderbar
    @Test
    void dieProzentGrenzeEinesZaehlersLaesstSichAendern() throws Exception {
        Kunde k = kunde("Grenze");
        UUID zaehler = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, "
                + "groesse, richtung, einheit, wertart) VALUES (?, 'MS-1', 'Halle', 'berechnet', 'Strom', "
                + "'Wirkenergie', 'Bezug', 'kWh', 'Zählerstand') RETURNING id", UUID.class, k.tenant());
        takt(k, Instant.now());

        MvcResult r = ruf(put("/api/v1/meldungen/dinge/messstelle:" + zaehler + "/ungewoehnlich")
                .contentType(MediaType.APPLICATION_JSON).content("{\"an\":true,\"grenze\":50}"), k);

        assertThat(r.getResponse().getStatus()).as(koerper(r)).isEqualTo(200);
        assertThat(ereignis(JSON.readTree(koerper(r)), "ungewoehnlich").path("grenze").asDouble()).isEqualTo(50.0);
        assertThat(bedingungen(k, "messstelle.menge")).contains("\"schwelle_prozent\": 50");
    }

    // Kriterium 7: hat jedes Gerät schon seine eigene Zeile, bleibt die alte offene Meldung nicht verwaist
    @Test
    void dieAlteMeldungGehtAnDieEigeneZeileOderSchliesst() {
        for (boolean nochStumm : new boolean[] {true, false}) {
            Kunde k = kunde("Eigene Zeilen " + nochStumm);
            root.update("INSERT INTO meldungen_bestand (tenant_id) VALUES (?)", k.tenant());
            Instant jetzt = Instant.now();
            wallbox(k, "WB-1", nochStumm ? jetzt.minus(Duration.ofMinutes(30)) : jetzt);
            UUID anlageRegel = wallboxRegel(k, "");
            UUID eigeneZeile = wallboxRegel(k, ", 'ding', 'wallbox:WB-1'");
            String alt = "anlage:" + k.anlage();
            UUID alarm = root.queryForObject("INSERT INTO alarm (tenant_id, kennzeichen, ueberwachung_id, fassung, "
                    + "standort_id, bezug_kennung, wertart, schwere, ausgeloest_am, zustand) VALUES (?, 'AL-1', ?, 1, "
                    + "?, ?, 'ladepunkt.wallbox_meldet_sich_nicht', 'warnung', now(), 'aktiv') RETURNING id",
                    UUID.class, k.tenant(), anlageRegel, k.standort(), alt);
            root.update("INSERT INTO ueberwachung_instanz (tenant_id, ueberwachung_id, bezug_kennung, zustand, seit, "
                    + "offener_alarm) VALUES (?, ?, ?, 'aktiv', now(), ?)", k.tenant(), anlageRegel, alt, alarm);

            takt(k, jetzt);

            Map<String, Object> stand = root.queryForMap("SELECT ueberwachung_id, zustand FROM alarm WHERE id = ?",
                    alarm);
            if (nochStumm) {
                assertThat(stand.get("ueberwachung_id")).isEqualTo(eigeneZeile);
                assertThat(stand.get("zustand")).isEqualTo("aktiv");
            } else {
                assertThat(stand.get("zustand")).isEqualTo("erledigt");
            }
        }
    }

    // Kriterium 4: der Stand einer Prüfung wird nur bei einer Änderung geschrieben, nicht in jedem Takt
    @Test
    void derPruefungsstandWirdNichtInJedemTaktNeuGeschrieben() {
        Kunde k = kunde("Stand");
        takt(k, Instant.now());
        List<String> vorher = staende(k);

        takt(k, Instant.now().plusSeconds(15));

        assertThat(vorher).isNotEmpty();
        assertThat(staende(k)).isEqualTo(vorher);
    }

    // Kriterium 3: nach „Ja, übernehmen“ gehört die eigene Zeile der alten Kennung der neuen
    @Test
    void eineUebernommeneWallboxKennungBehaeltIhreEigeneZeileUndMeldetNurEinmal() throws Exception {
        Kunde k = kunde("Kennung gewechselt");
        Instant jetzt = Instant.now();
        wallbox(k, "WB-NEU", jetzt.minus(Duration.ofMinutes(30)));
        root.update("INSERT INTO site_charge_point_allowlist (tenant_id, site_id, charge_point_id, "
                + "frueher_kennungen) VALUES (?, ?, 'WB-NEU', '{WB-ALT}')", k.tenant(), k.anlage());
        wallboxRegel(k, "");
        UUID eigene = wallboxRegel(k, ", 'ding', 'wallbox:WB-ALT'");

        takt(k, jetzt);
        takt(k, jetzt.plus(Duration.ofMinutes(16)));

        assertThat(root.queryForList("SELECT ueberwachung_id FROM alarm WHERE tenant_id = ? AND wertart = "
                + "'ladepunkt.wallbox_meldet_sich_nicht'", UUID.class, k.tenant())).containsExactly(eigene);
        assertThat(ereignis(ding(k, "wallbox:WB-NEU"), "meldet_sich_nicht").path("regel").asText())
                .isEqualTo(eigene.toString());
    }

    // Kriterium 3: eine Anlagensteuerung, über die PV gelesen wird, hat ein Gerät für deren Befunde
    @Test
    void eineUeberDieAnlagensteuerungGelesenePvEinheitHatEinGeraet() throws Exception {
        Kunde k = kunde("Anlagensteuerung");
        UUID steuerung = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label) "
                + "VALUES (?, ?, 'anlagensteuerung', 'Parkregler') RETURNING id", UUID.class, k.tenant(), k.anlage());
        UUID einheit = root.queryForObject("INSERT INTO register_einheit (tenant_id, site_id, art, bestaetigt_am) "
                + "VALUES (?, ?, 'pv', now()) RETURNING id", UUID.class, k.tenant(), k.anlage());
        root.update("INSERT INTO einheit_geraet (tenant_id, einheit_id, measurement_point_id) VALUES (?, ?, ?)",
                k.tenant(), einheit, steuerung);

        JsonNode geraet = ding(k, "wechselrichter:" + steuerung);

        assertThat(geraet.path("name").asText()).isEqualTo("Parkregler");
    }

    private List<String> staende(Kunde k) {
        return root.queryForList("SELECT pruefung || ':' || xmin::text FROM ueberwachung_pruefung "
                + "WHERE tenant_id = ? ORDER BY 1", String.class, k.tenant());
    }

    private UUID wallboxRegel(Kunde k, String dingImBezug) {
        return root.queryForObject("INSERT INTO ueberwachung (tenant_id, standort_id, name, wertart, bezug, "
                + "bedingung, schwere, empfaenger, herkunft, angelegt_von) VALUES (?, ?, 'Wallbox meldet sich nicht', "
                + "'ladepunkt.wallbox_meldet_sich_nicht', jsonb_build_object('anlage', ?::text" + dingImBezug + "), "
                + "'{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":900,\"erholen_s\":300}', "
                + "'warnung', '[{\"person\":\"chef\"}]', 'ab_werk', 'system') RETURNING id", UUID.class, k.tenant(),
                k.standort(), k.anlage().toString());
    }

    private UUID kennzahl(Kunde k, String kennzeichen, UUID standort) {
        return root.queryForObject("INSERT INTO kennzahl (tenant_id, kennzeichen, name, rechenform, geltung_art, "
                + "standort_id, verantwortlich_sub, verantwortlich_name) VALUES (?, ?, ?, 'quotient', 'standort', ?, "
                + "'chef', 'Chefin') RETURNING id", UUID.class, k.tenant(),
                kennzeichen, kennzeichen, standort);
    }

    private void offeneMeldung(Kunde k, String kennzeichen, String wertart, String ding) {
        UUID regel = root.queryForList("SELECT id FROM ueberwachung WHERE tenant_id = ? LIMIT 1", UUID.class,
                k.tenant()).get(0);
        root.update("INSERT INTO alarm (tenant_id, kennzeichen, ueberwachung_id, fassung, standort_id, "
                + "bezug_kennung, wertart, schwere, ausgeloest_am, zustand) VALUES (?, ?, ?, 1, ?, ?, ?, 'warnung', "
                + "now(), 'aktiv')", k.tenant(), kennzeichen, regel, k.standort(),
                "anlage:" + k.anlage() + ";ding=" + ding, wertart);
    }

    private boolean zurueckgehalten(Kunde k, String ding) {
        return root.queryForObject("SELECT unterdrueckt_durch IS NOT NULL FROM alarm WHERE tenant_id = ? "
                + "AND bezug_kennung = ?", Boolean.class, k.tenant(), "anlage:" + k.anlage() + ";ding=" + ding);
    }

    private String bedingungen(Kunde k, String wertart) {
        return String.join("|", root.queryForList("SELECT bedingung::text FROM ueberwachung WHERE tenant_id = ? "
                + "AND wertart = ? ORDER BY id", String.class, k.tenant(), wertart));
    }

    private void steuern(Kunde k) {
        UUID funktion = root.queryForObject("INSERT INTO funktion (tenant_id, standort_id, funktion, zustand, "
                + "geaendert_von) VALUES (?, ?, 'steuern', 'eingerichtet', 'Test') RETURNING id", UUID.class,
                k.tenant(), k.standort());
        root.update("INSERT INTO funktion_teilnahme (tenant_id, funktion_id, site_id, zustand) "
                + "VALUES (?, ?, ?, 'eingerichtet')", k.tenant(), funktion, k.anlage());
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
