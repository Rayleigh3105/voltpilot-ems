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
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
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
import org.springframework.http.MediaType;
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
 * Meldungen verlässlich über HTTP und Dienst (Auftrag, Teil 1 des PV-Monitorings):
 *
 * <ul>
 *   <li><b>Vertretung:</b> eine dringende Meldung, die nach der Frist der Überwachung niemand als gesehen markiert
 *       hat, geht einmal an die Vertretung; Vertretung und Frist sind je Überwachung einstellbar.</li>
 *   <li><b>Zustellbeleg:</b> die Meldung zeigt je Weg und Empfänger, wann zugestellt wurde - ohne eine Adresse.</li>
 *   <li><b>Installateure:</b> je Anlage als externer Empfänger wählbar, mit Bestätigung wie jede Adresse.</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class MeldungenVerlaesslichApiTest {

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
    }

    @Autowired MockMvc mvc;
    @Autowired VertretungsService vertretung;
    @MockitoBean KeycloakAdminClient keycloak;

    private static JdbcTemplate root;
    private static UUID tenant;
    private static UUID st1;
    private static UUID st2;
    private static UUID andererKunde;
    private static int kennzeichenNr;

    @BeforeEach
    void welt() {
        if (root != null) {
            return;
        }
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        tenant = root.queryForObject("INSERT INTO tenant (name) VALUES ('Kunststoffwerk Ahrenberg') RETURNING id",
                UUID.class);
        UUID unternehmen = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Ahrenberg') "
                + "RETURNING id", UUID.class, tenant);
        st1 = standort(tenant, unternehmen, "Werk Ahrenberg", "ST-1");
        st2 = standort(tenant, unternehmen, "Lager Ostheim", "ST-2");
        person(tenant, "jw", "kundenadministrator", null, "Jonas Wendlinger");
        person(tenant, "peter", "bearbeiter", st1, "Peter Lindner");
        person(tenant, "ost", "leser", st2, "Olga Ost");

        andererKunde = root.queryForObject("INSERT INTO tenant (name) VALUES ('Nordwind') RETURNING id", UUID.class);
        root.update("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Nordwind')", andererKunde);
        person(andererKunde, "nw", "kundenadministrator", null, "Nina Nordwind");
    }

    @Test
    void vertretungUndFristLassenSichJeUeberwachungEinstellenUndLesen() throws Exception {
        UUID regel = regel(st1, false);

        MvcResult vorher = ruf(get("/api/v1/meldungen/regeln"), konto("jw", tenant));
        JsonNode ohne = regelJson(vorher, regel);
        assertThat(ohne.path("vertretungNachS").asInt()).as("Vorgabe 30 Minuten").isEqualTo(1800);
        assertThat(ohne.path("vertretung")).isEmpty();

        MvcResult gesetzt = ruf(put("/api/v1/meldungen/regeln/" + regel + "/vertretung")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"vertretung\":[{\"person\":\"peter\"}],\"nachS\":2700}"), konto("jw", tenant));

        assertThat(gesetzt.getResponse().getStatus()).as(koerper(gesetzt)).isEqualTo(200);
        JsonNode nachher = regelJson(ruf(get("/api/v1/meldungen/regeln"), konto("jw", tenant)), regel);
        assertThat(nachher.path("vertretungNachS").asInt()).isEqualTo(2700);
        assertThat(nachher.path("vertretung").get(0).path("person").asText()).isEqualTo("peter");
        assertThat(nachher.path("vertretung").get(0).path("name").asText()).isEqualTo("Peter Lindner");
        assertThat(nachher.path("fassung").asInt()).as("keine neue Fassung, offene Meldungen bleiben offen")
                .isEqualTo(1);
    }

    @Test
    void vertretungVerlangtVerwaltenUndEineSinnvolleFrist() throws Exception {
        UUID regel = regel(st1, false);
        String ok = "{\"vertretung\":[{\"person\":\"peter\"}],\"nachS\":1800}";

        MvcResult ohneRecht = ruf(put("/api/v1/meldungen/regeln/" + regel + "/vertretung")
                .contentType(MediaType.APPLICATION_JSON).content(ok), konto("ost", tenant));
        MvcResult zuKurz = ruf(put("/api/v1/meldungen/regeln/" + regel + "/vertretung")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"vertretung\":[{\"person\":\"peter\"}],\"nachS\":60}"), konto("jw", tenant));
        MvcResult unbekannteRolle = ruf(put("/api/v1/meldungen/regeln/" + regel + "/vertretung")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"vertretung\":[{\"rolle\":\"zauberer\"}],\"nachS\":1800}"), konto("jw", tenant));

        assertThat(ohneRecht.getResponse().getStatus()).as(koerper(ohneRecht)).isEqualTo(403);
        assertThat(zuKurz.getResponse().getStatus()).as("unter fünf Minuten").isEqualTo(400);
        assertThat(unbekannteRolle.getResponse().getStatus()).isEqualTo(400);
        assertThat(root.queryForObject("SELECT vertretung IS NULL FROM ueberwachung WHERE id = ?", Boolean.class,
                regel)).as("nichts gespeichert").isTrue();
    }

    @Test
    void eineUngeseheneDringendeMeldungGehtNachDerFristEinmalAnDieVertretung() {
        Instant jetzt = Instant.parse("2026-12-22T11:05:00Z");
        UUID zuAlt = dringend(st1, mitVertretung(), jetzt.minusSeconds(31 * 60));
        UUID nochFruh = dringend(st1, mitVertretung(), jetzt.minusSeconds(29 * 60));
        UUID gesehen = dringend(st1, mitVertretung(), jetzt.minusSeconds(40 * 60));
        root.update("UPDATE alarm SET zustand = 'gesehen', gesehen_von = 'jw', gesehen_am = ? WHERE id = ?",
                java.sql.Timestamp.from(jetzt.minusSeconds(35 * 60)), gesehen);
        UUID warnung = dringend(st1, mitVertretung(), jetzt.minusSeconds(40 * 60));
        root.update("UPDATE alarm SET schwere = 'warnung' WHERE id = ?", warnung);

        int erste = lauf(jetzt);
        int zweite = lauf(jetzt.plusSeconds(15));

        assertThat(erste).as("nur die 31 Minuten alte, ungesehene, dringende Meldung").isEqualTo(1);
        assertThat(zweite).as("ein zweiter Takt sendet nichts nochmal").isZero();
        List<String> wege = root.queryForList("SELECT weg || ':' || empfaenger_sub FROM benachrichtigung "
                + "WHERE anlass = 'vertretung' AND quelle_id = ? ORDER BY weg", String.class, zuAlt);
        assertThat(wege).containsExactly("email:peter", "webpush:peter");
        assertThat(root.queryForObject("SELECT count(*) FROM benachrichtigung WHERE anlass = 'vertretung' "
                + "AND quelle_id IN (?, ?, ?)", Integer.class, nochFruh, gesehen, warnung)).isZero();
        assertThat(root.queryForObject("SELECT vertretung_am FROM alarm WHERE id = ?", java.sql.Timestamp.class,
                zuAlt)).isNotNull();
        assertThat(root.queryForObject("SELECT count(*) FROM alarm_verlauf WHERE alarm_id = ? AND art = 'versand' "
                + "AND text LIKE 'Vertretung gefragt%'", Integer.class, zuAlt)).isEqualTo(1);
        assertThat(lauf(jetzt.plusSeconds(60 * 60))).as("nach 60 Minuten ist nochFruh dran").isEqualTo(1);
    }

    @Test
    void derBelegNenntJeEmpfaengerWegUndZeitUndKeineAdresse() throws Exception {
        UUID regel = regel(st1, false);
        UUID meldung = dringend(st1, regel, Instant.parse("2026-12-22T09:20:00Z"));
        Instant elf = Instant.parse("2026-12-22T09:35:00Z");
        Instant vertretungUm = Instant.parse("2026-12-22T10:05:00Z");
        zeile(meldung, "jw", "email", "ausgeloest", "gesendet", null, elf);
        zeile(meldung, "jw", "webpush", "ausgeloest", "gesendet", null, elf);
        zeile(meldung, "peter", "email", "vertretung", "gesendet", null, vertretungUm);
        UUID huber = externeZeile(regel, "huber@solartechnik-huber.test", "Solartechnik Huber", "inst-huber");
        UUID frei = externeZeile(regel, "unbekannt@beispiel.test", null, null);
        externGesendet(meldung, huber, elf);
        externGesendet(meldung, frei, elf);

        MvcResult a = ruf(get("/api/v1/meldungen/zustellung").param("ids", meldung.toString()), konto("jw", tenant));

        assertThat(a.getResponse().getStatus()).as(koerper(a)).isEqualTo(200);
        assertThat(koerper(a)).as("eine Adresse steht nie im Beleg").doesNotContain("@");
        JsonNode empfaenger = JSON.readTree(koerper(a)).path("zustellungen").get(0).path("empfaenger");
        Map<String, JsonNode> je = new HashMap<>();
        empfaenger.forEach(e -> je.put(e.path("art").asText() + ":" + (e.path("name").isNull() ? "" : e.path("name").asText()), e));
        assertThat(je.keySet()).containsExactlyInAnyOrder("person:Jonas Wendlinger", "vertretung:Peter Lindner",
                "installateur:Solartechnik Huber", "extern:");
        assertThat(je.get("person:Jonas Wendlinger").path("ich").asBoolean()).isTrue();
        assertThat(je.get("vertretung:Peter Lindner").path("ich").asBoolean()).isFalse();
        JsonNode wegeJw = je.get("person:Jonas Wendlinger").path("wege");
        assertThat(wegeJw).hasSize(2);
        assertThat(Instant.parse(wegeJw.get(0).path("am").asText())).isEqualTo(elf);
        assertThat(je.get("vertretung:Peter Lindner").path("wege").get(0).path("anlass").asText())
                .isEqualTo("vertretung");
        assertThat(Instant.parse(je.get("installateur:Solartechnik Huber").path("wege").get(0).path("am").asText()))
                .isEqualTo(elf);
    }

    @Test
    void einInstallateurDerAnlageIstAlsExternerEmpfaengerWaehlbarUndBrauchtDieBestaetigung() throws Exception {
        UUID regel = regel(st1, false);
        installateur("inst-huber", "Solartechnik Huber", "huber@solartechnik-huber.test", st1);
        installateur("inst-fremd", "Nordlicht Elektro", "info@nordlicht.test", st2);
        String pfad = "/api/v1/meldungen/regeln/" + regel;

        JsonNode liste = JSON.readTree(koerper(ruf(get(pfad + "/installateure"), konto("jw", tenant))));
        MvcResult gewaehlt = ruf(post(pfad + "/externe-empfaenger").contentType(MediaType.APPLICATION_JSON)
                .content("{\"installateur\":\"inst-huber\"}"), konto("jw", tenant));
        MvcResult doppelt = ruf(post(pfad + "/externe-empfaenger").contentType(MediaType.APPLICATION_JSON)
                .content("{\"installateur\":\"inst-huber\"}"), konto("jw", tenant));
        MvcResult andererStandort = ruf(post(pfad + "/externe-empfaenger").contentType(MediaType.APPLICATION_JSON)
                .content("{\"installateur\":\"inst-fremd\"}"), konto("jw", tenant));
        MvcResult ohneRecht = ruf(get(pfad + "/installateure"), konto("ost", tenant));

        assertThat(liste).as("nur der Installateur dieses Standorts, ohne Adresse").hasSize(1);
        assertThat(liste.get(0).path("name").asText()).isEqualTo("Solartechnik Huber");
        assertThat(liste.get(0).has("email")).isFalse();
        assertThat(gewaehlt.getResponse().getStatus()).as(koerper(gewaehlt)).isEqualTo(201);
        JsonNode neu = JSON.readTree(koerper(gewaehlt));
        assertThat(neu.path("bezeichnung").asText()).isEqualTo("Solartechnik Huber");
        assertThat(neu.path("installateur").asBoolean()).isTrue();
        assertThat(neu.path("bestaetigt").asBoolean()).as("die Wahl allein macht ihn nicht wirksam").isFalse();
        assertThat(root.queryForObject("SELECT count(*) FROM benachrichtigung WHERE quelle = 'alarm_extern' "
                + "AND anlass = 'externe_empfaenger_bestaetigung' AND ziel = 'huber@solartechnik-huber.test'",
                Integer.class)).as("die Bestätigungs-Mail ging an seine Adresse").isEqualTo(1);
        assertThat(doppelt.getResponse().getStatus()).as(koerper(doppelt)).isEqualTo(409);
        assertThat(andererStandort.getResponse().getStatus()).as("an einem anderen Standort: nicht wählbar")
                .isEqualTo(404);
        assertThat(ohneRecht.getResponse().getStatus()).as("Leserin in Ostheim: die Regel im Werk liegt hinter dem Zaun")
                .isEqualTo(404);
    }

    // ------------------------------------------------------------------ Hilfen

    private int lauf(Instant jetzt) {
        TenantContext.set(tenant);
        try {
            return vertretung.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private static JsonNode regelJson(MvcResult a, UUID regel) throws Exception {
        for (JsonNode r : JSON.readTree(koerper(a)).path("ueberwachungen")) {
            if (regel.toString().equals(r.path("id").asText())) {
                return r;
            }
        }
        throw new AssertionError("Regel fehlt in der Liste: " + koerper(a));
    }

    /** Eine eigene Regel je Meldung: je Regel und Bezug darf nur EINE Meldung offen sein ({@code uq_alarm_offen}). */
    private static UUID mitVertretung() {
        UUID regel = regel(st1, false);
        root.update("UPDATE ueberwachung SET vertretung = '[{\"person\":\"peter\"}]'::jsonb, "
                + "vertretung_nach_s = 1800 WHERE id = ?", regel);
        return regel;
    }

    private static UUID dringend(UUID standort, UUID regel, Instant ausgeloest) {
        UUID id = meldung(standort, regel, false, null);
        root.update("UPDATE alarm SET schwere = 'dringend', ausgeloest_am = ? WHERE id = ?",
                java.sql.Timestamp.from(ausgeloest), id);
        return id;
    }

    private static UUID externeZeile(UUID regel, String email, String bezeichnung, String installateurSub) {
        return root.queryForObject("""
                INSERT INTO ueberwachung_externer_empfaenger (tenant_id, ueberwachung_id, email, bestaetigt_am,
                       abbestellen_token, hinzugefuegt_von, bezeichnung, installateur_sub)
                VALUES (?, ?, ?, now(), ?, 'jw', ?, ?) RETURNING id
                """, UUID.class, tenant, regel, email, UUID.randomUUID().toString(), bezeichnung, installateurSub);
    }

    private static void externGesendet(UUID meldung, UUID extern, Instant gesendet) {
        root.update("INSERT INTO benachrichtigung (tenant_id, quelle, quelle_id, empfaenger_sub, weg, anlass, nr, "
                + "betreff, inhalt, ziel, zustand, gesendet_am) VALUES (?, 'alarm_extern', ?, ?, 'email', "
                + "'ausgeloest', 0, 'B', 'I', 'x@y.test', 'gesendet', ?)", tenant, meldung, "extern:" + extern,
                java.sql.Timestamp.from(gesendet));
    }

    private static void installateur(String sub, String name, String email, UUID ort) {
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, email, zustand) "
                + "VALUES (?, ?, 'partner', ?, ?, 'angelegt')", tenant, sub, name, email);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, art, umfang, gueltig_ab, "
                + "gueltig_bis, endet_am, zeitzone, gewaehrt_von) VALUES (?, ?, 'unterstuetzer', ?, 'installateur', "
                + "'einrichten_und_bedienen', '2026-11-01T00:00:00Z', DATE '2026-11-14', "
                + "((DATE '2026-11-14' + 1)::timestamp AT TIME ZONE 'Europe/Berlin'), 'Europe/Berlin', 'jw')",
                tenant, sub, ort);
    }

    // ------------------------------------------------------------------ Welt

    private static UUID standort(UUID kunde, UUID unternehmen, String name, String kurzzeichen) {
        return root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, "
                + "zustand) VALUES (?, ?, ?, ?, 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class, kunde,
                unternehmen, name, kurzzeichen);
    }

    private static UUID regel(UUID standort, boolean probelauf) {
        UUID anlage = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, ?, 'DE-LU') "
                + "RETURNING id", UUID.class, tenant, "Anlage " + UUID.randomUUID());
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, '2026-01-01')", tenant, anlage, standort);
        UUID id = UUID.randomUUID();
        root.update("""
                INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, schwere,
                       empfaenger, herkunft, aktiv, angelegt_von, probelauf_bis)
                VALUES (?, ?, ?, NULL, 'anlage.netz.leistung', ?::jsonb,
                       '{"art":"ueber","schwelle":120,"rueckkehr":114}'::jsonb, 'warnung',
                       '[{"rolle":"kundenadministrator"}]'::jsonb, 'eigen', true, 'jw', ?)
                """, id, tenant, standort, "{\"anlage\":\"" + anlage + "\"}",
                probelauf ? java.sql.Timestamp.from(Instant.now().plusSeconds(86_400)) : null);
        return id;
    }

    private static UUID meldung(UUID standort, UUID regel, boolean probelauf, UUID unterdruecktDurch) {
        return root.queryForObject("""
                INSERT INTO alarm (tenant_id, standort_id, kennzeichen, ueberwachung_id, fassung, bezug_kennung,
                       wertart, schwere, ausgeloest_am, probelauf, unterdrueckt_durch)
                VALUES (?, ?, ?, ?, 1, 'anlage:' || (SELECT bezug ->> 'anlage' FROM ueberwachung WHERE id = ?),
                       'anlage.netz.leistung', 'warnung', now(), ?, ?) RETURNING id
                """, UUID.class, tenant, standort, String.format("AL-2026-%06d", ++kennzeichenNr), regel, regel,
                probelauf, unterdruecktDurch);
    }

    private static void zeile(UUID meldung, String sub, String weg, String anlass, String zustand, String grund,
            Instant gesendetAm) {
        root.update("INSERT INTO benachrichtigung (tenant_id, quelle, quelle_id, empfaenger_sub, weg, anlass, nr, "
                + "betreff, inhalt, zustand, grund, gesendet_am, schwere) "
                + "VALUES (?, 'alarm', ?, ?, ?, ?, 0, 'Betreff', 'Inhalt', ?, ?, ?, 'warnung')",
                tenant, meldung, sub, weg, anlass, zustand, grund,
                gesendetAm == null ? null : java.sql.Timestamp.from(gesendetAm));
    }

    private static void person(UUID kunde, String wer, String rolle, UUID ort, String name) {
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', ?, "
                + "'aktiv')", kunde, wer, name);
        root.update("DELETE FROM zustellweg WHERE tenant_id = ? AND benutzer_sub = ?", kunde, wer);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, ?, ?, '2024-01-01T00:00:00Z', 'Europe/Berlin')", kunde, wer, rolle, ort);
    }

    private static String koerper(MvcResult a) throws Exception {
        return a.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private MvcResult ruf(MockHttpServletRequestBuilder anfrage, Authentication auth) throws Exception {
        return mvc.perform(anfrage.with(authentication(auth))).andReturn();
    }

    private Authentication konto(String wer, UUID kunde) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", wer);
        claims.put("preferred_username", wer);
        claims.put("realm_access", Map.of("roles", List.of()));
        claims.put("tenant_id", kunde.toString());
        return new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600),
                Map.of("alg", "none"), claims));
    }
}
