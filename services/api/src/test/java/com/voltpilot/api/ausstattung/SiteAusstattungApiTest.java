package com.voltpilot.api.ausstattung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.NullNode;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.config.KeycloakRealmRoleConverter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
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
 * Die Ausstattung einer Anlage über die echte API und Datenbank (Timescale 2.17.2-pg16, alle Migrationen; Konzept
 * vp-portal-anlagenarten-konzept P2, Vertrag {@code docs/contracts/anlage-ausstattung-v1.md}).
 *
 * <p>Deckt: Ableitung für den Bestand beim Lesen ohne zu schreiben (AK-8 A) aus Stammdaten, Registerbild, Messung
 * und Geräten; unbekannt bleibt unbekannt; Angeben, Normalisieren, „angegeben am“ nur bei Änderung, Zurücknehmen;
 * die abgelehnten Angaben; das Recht ({@code anlage.verwalten}: Leser liest, ändert nicht); eine fremde Anlage ist
 * 404 und bleibt unberührt; die Leser von {@code asset} sehen vor und nach einer Angabe dasselbe; der CHECK
 * {@code site_ausstattung_chk} hält die Liste des Vertrags.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class SiteAusstattungApiTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final Path VEKTOREN = Path.of("..", "..", "docs", "contracts", "anlage-ausstattung-vectors.json");

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> APP_USER);
        registry.add("spring.datasource.password", () -> APP_PW);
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

    private static JdbcTemplate root;
    private static final AtomicInteger NR = new AtomicInteger();

    private record Welt(UUID mandant, UUID site) {
        String basis() {
            return "/api/v1/sites/" + site + "/ausstattung";
        }

        String sub() {
            return "sub-kundenadministrator-" + mandant;
        }
    }

    private record Antwort(int status, JsonNode body) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    // --- Lesen: Ableitung für den Bestand (AK-8 A) ----------------------------------------------------------------

    @Test
    void ohneAngabeUndOhneBelegIstDieAusstattungUnbekanntNieNurVerbrauch() throws Exception {
        Welt w = welt();
        Antwort a = als(w, get(w.basis()));
        assertThat(a.status()).as(a.body().toString()).isEqualTo(200);
        assertThat(a.body().path("arten").isNull()).isTrue();
        assertThat(a.body().path("quelle").asText()).isEqualTo("unbekannt");
        assertThat(a.body().path("angabe").isNull()).isTrue();
        assertThat(a.body().path("abgeleitet")).isEmpty();
        assertThat(a.body().path("faehigkeiten").isNull()).isTrue();
    }

    @Test
    void bestandBekommtSeineAusstattungBeimLesenAbgeleitetOhneDassEtwasGeschriebenWird() throws Exception {
        Welt w = welt();
        root.update("INSERT INTO asset (tenant_id, site_id, type, pv_capacity_kwp) VALUES (?, ?, 'pv', 9.8)",
                w.mandant(), w.site());
        root.update("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, max_discharge_kw) "
                + "VALUES (?, ?, 'battery', 10, 5, 5)", w.mandant(), w.site());
        komponente(w, "battery-hybrid", "{\"measure\":[{\"channel\":\"pv_power_kw\"},"
                + "{\"channel\":\"battery_power_kw\"}],\"actuate\":[]}");
        komponente(w, "ev-charger", "{\"measure\":[{\"channel\":\"power_kw\"}],\"actuate\":[]}");
        komponente(w, "heating-rod", "{\"measure\":[],\"actuate\":[{\"command\":\"setpoint_kw\"}]}");
        String siteVorher = siteZeile(w);

        Antwort a = als(w, get(w.basis()));
        assertThat(a.status()).as(a.body().toString()).isEqualTo(200);
        assertThat(texte(a.body().path("arten"))).containsExactly("solar", "batteriespeicher", "wallbox", "heizstab");
        assertThat(a.body().path("quelle").asText()).isEqualTo("abgeleitet");
        assertThat(a.body().path("angabe").isNull()).isTrue();
        assertThat(abgeleitet(a)).containsExactly("solar:asset,messung", "batteriespeicher:asset,messung",
                "wallbox:geraet", "heizstab:geraet");
        JsonNode f = a.body().path("faehigkeiten");
        assertThat(f.path("sonne").asBoolean()).isTrue();
        assertThat(f.path("speichert").asBoolean()).isTrue();
        assertThat(f.path("steuerbareVerbraucher").asBoolean()).isTrue();
        assertThat(f.path("erzeugtOhneSonne").asBoolean()).isFalse();
        assertThat(texte(f.path("prognosen"))).containsExactly("sonne", "verbrauch");

        assertThat(siteZeile(w)).as("Lesen schreibt nichts").isEqualTo(siteVorher);
        assertThat(root.queryForObject("SELECT ausstattung IS NULL AND ausstattung_angegeben_am IS NULL FROM site "
                + "WHERE id = ?", Boolean.class, w.site())).isTrue();
    }

    /** Engelhardt: BHKW aus den Stammdaten und dem Registerbild der Anlagensteuerung, keine Sonne. */
    @Test
    void erzeugerAusRegisterbildUndStammdatenOhneSonne() throws Exception {
        Welt w = welt();
        root.update("INSERT INTO asset (tenant_id, site_id, type, bhkw_capacity_kw) VALUES (?, ?, 'bhkw', 100)",
                w.mandant(), w.site());
        steuerung(w, "GR-1", "bhkw", false);
        // Eine ausgebaute Steuerung mit PV-Bild trägt nichts mehr bei.
        steuerung(w, "GR-2", "pv", true);
        komponente(w, "anlagensteuerung", "{\"measure\":[],\"actuate\":[]}");

        Antwort a = als(w, get(w.basis()));
        assertThat(a.status()).as(a.body().toString()).isEqualTo(200);
        assertThat(texte(a.body().path("arten"))).containsExactly("bhkw");
        assertThat(abgeleitet(a)).containsExactly("bhkw:asset,registerbild");
        JsonNode f = a.body().path("faehigkeiten");
        assertThat(f.path("erzeugtOhneSonne").asBoolean()).isTrue();
        assertThat(f.path("sonne").asBoolean()).isFalse();
        assertThat(f.path("prognosen")).isEmpty();
    }

    // --- Ändern ---------------------------------------------------------------------------------------------------

    @Test
    void angebenNormalisiertUndAngegebenAmWandertNurBeiEinerAenderung() throws Exception {
        Welt w = welt();
        Antwort gesetzt = als(w, angabe(w, "{\"arten\":[\"wallbox\",\"bhkw\",\"bhkw\"]}"));
        assertThat(gesetzt.status()).as(gesetzt.body().toString()).isEqualTo(200);
        assertThat(texte(gesetzt.body().path("arten"))).containsExactly("bhkw", "wallbox");
        assertThat(gesetzt.body().path("quelle").asText()).isEqualTo("angabe");
        assertThat(texte(gesetzt.body().path("angabe").path("arten"))).containsExactly("bhkw", "wallbox");
        String am = gesetzt.body().path("angabe").path("angegebenAm").asText();
        assertThat(Instant.parse(am)).isNotNull();
        assertThat(root.queryForObject("SELECT array_to_string(ausstattung, ',') FROM site WHERE id = ?",
                String.class, w.site())).isEqualTo("bhkw,wallbox");

        // Dieselbe Angabe (andere Reihenfolge) lässt den Zeitpunkt stehen.
        root.update("UPDATE site SET ausstattung_angegeben_am = ausstattung_angegeben_am - interval '1 hour' "
                + "WHERE id = ?", w.site());
        String vorher = als(w, get(w.basis())).body().path("angabe").path("angegebenAm").asText();
        Antwort gleich = als(w, angabe(w, "{\"arten\":[\"wallbox\",\"bhkw\"]}"));
        assertThat(gleich.body().path("angabe").path("angegebenAm").asText()).isEqualTo(vorher);

        // Eine geänderte Angabe setzt ihn neu.
        Antwort anders = als(w, angabe(w, "{\"arten\":[\"nur_verbrauch\"]}"));
        assertThat(texte(anders.body().path("arten"))).containsExactly("nur_verbrauch");
        assertThat(Instant.parse(anders.body().path("angabe").path("angegebenAm").asText()))
                .isAfter(Instant.parse(vorher));
        assertThat(anders.body().path("faehigkeiten").path("erzeugt").asBoolean()).isFalse();
        assertThat(texte(anders.body().path("faehigkeiten").path("prognosen"))).containsExactly("verbrauch");

        // Zurücknehmen: zurück zur Ableitung, beide Spalten leer.
        Antwort zurueck = als(w, angabe(w, "{\"arten\":null}"));
        assertThat(zurueck.status()).isEqualTo(200);
        assertThat(zurueck.body().path("angabe").isNull()).isTrue();
        assertThat(zurueck.body().path("quelle").asText()).isEqualTo("unbekannt");
        assertThat(root.queryForObject("SELECT ausstattung IS NULL AND ausstattung_angegeben_am IS NULL FROM site "
                + "WHERE id = ?", Boolean.class, w.site())).isTrue();
    }

    /** Der Befund ergänzt die Angabe und hat Vorrang - Stammdaten allein ergänzen sie nicht (Vertrag §5). */
    @Test
    void derBefundErgaenztDieAngabeUndHatVorrangStammdatenNicht() throws Exception {
        Welt w = welt();
        root.update("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, max_discharge_kw) "
                + "VALUES (?, ?, 'battery', 10, 5, 5)", w.mandant(), w.site());
        komponente(w, "producer", "{\"measure\":[{\"channel\":\"pv_power_kw\"}],\"actuate\":[]}");
        Antwort a = als(w, angabe(w, "{\"arten\":[\"nur_verbrauch\"]}"));
        assertThat(a.status()).as(a.body().toString()).isEqualTo(200);
        assertThat(texte(a.body().path("arten"))).containsExactly("solar");
        assertThat(texte(a.body().path("angabe").path("arten"))).containsExactly("nur_verbrauch");
        assertThat(abgeleitet(a)).containsExactly("solar:messung", "batteriespeicher:asset");
    }

    @Test
    void ungueltigeAngabenSind400MitGrundUndAendernNichts() throws Exception {
        Welt w = welt();
        als(w, angabe(w, "{\"arten\":[\"solar\"]}"));
        String vorher = siteZeile(w);

        assertThat(grund(als(w, angabe(w, "{\"arten\":[]}")))).isEqualTo("leer");
        assertThat(grund(als(w, angabe(w, "{\"arten\":[\"pv\"]}")))).isEqualTo("unbekannt");
        assertThat(grund(als(w, angabe(w, "{\"arten\":[\"solar\",7]}")))).isEqualTo("unbekannt");
        assertThat(grund(als(w, angabe(w, "{\"arten\":[\"nur_verbrauch\",\"wallbox\"]}")))).isEqualTo("nicht_allein");

        Antwort fehlt = als(w, angabe(w, "{}"));
        assertThat(fehlt.status()).isEqualTo(400);
        assertThat(fehlt.body().path("message").asText()).contains("arten");
        assertThat(fehlt.body().has("grund")).isFalse();
        assertThat(als(w, angabe(w, "{\"arten\":\"solar\"}")).status()).isEqualTo(400);

        assertThat(siteZeile(w)).as("keine abgelehnte Angabe ändert etwas").isEqualTo(vorher);
    }

    // --- Zaun und Recht -------------------------------------------------------------------------------------------

    @Test
    void fremdeAnlageIst404UndBleibtUnberuehrt() throws Exception {
        Welt w = welt();
        Welt fremd = welt();
        als(fremd, angabe(fremd, "{\"arten\":[\"wind\"]}"));
        String fremdVorher = siteZeile(fremd);

        Antwort lesen = als(w, get(fremd.basis()));
        assertThat(lesen.status()).isEqualTo(404);
        assertThat(lesen.body().toString()).doesNotContain("wind");
        assertThat(als(w, angabe(fremd, "{\"arten\":[\"solar\"]}")).status()).isEqualTo(404);
        assertThat(als(w, angabe(fremd, "{\"arten\":null}")).status()).isEqualTo(404);
        assertThat(siteZeile(fremd)).isEqualTo(fremdVorher);
    }

    @Test
    void leserSiehtDieAusstattungAendertSieAberNicht() throws Exception {
        Welt w = welt();
        als(w, angabe(w, "{\"arten\":[\"solar\"]}"));
        String leser = "sub-leser-" + w.mandant();
        UUID unternehmen = root.queryForObject("INSERT INTO unternehmen (tenant_id, name) VALUES (?, 'Betrieb') "
                + "RETURNING id", UUID.class, w.mandant());
        UUID standort = root.queryForObject("INSERT INTO standort (tenant_id, unternehmen_id, name, kurzzeichen, "
                + "zeitzone, zustand) VALUES (?, ?, 'Hof', 'ST-1', 'Europe/Berlin', 'aktiv') RETURNING id", UUID.class,
                w.mandant(), unternehmen);
        root.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) VALUES (?, ?, ?, "
                + "'2024-01-01')", w.mandant(), w.site(), standort);
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', "
                + "'Leser', 'aktiv')", w.mandant(), leser);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, 'leser', ?, ?, 'Europe/Berlin')", w.mandant(), leser, standort,
                LocalDate.parse("2024-01-01").atStartOfDay().atOffset(ZoneOffset.ofHours(1)));

        Antwort lesen = als(w.mandant(), leser, get(w.basis()));
        assertThat(lesen.status()).as(lesen.body().toString()).isEqualTo(200);
        assertThat(texte(lesen.body().path("arten"))).containsExactly("solar");
        Antwort aendern = als(w.mandant(), leser, angabe(w, "{\"arten\":[\"bhkw\"]}"));
        assertThat(aendern.status()).as(aendern.body().toString()).isEqualTo(403);
        assertThat(root.queryForObject("SELECT array_to_string(ausstattung, ',') FROM site WHERE id = ?",
                String.class, w.site())).isEqualTo("solar");
    }

    // --- Leser von asset und der CHECK ----------------------------------------------------------------------------

    /**
     * Kein Leser von {@code asset} ändert sein Verhalten: die Zeilen bleiben byte-gleich, und zwei Routen, die
     * {@code asset} lesen (die Liste ohne Typfilter {@code AssetRepository.findForSite} hinter {@code GET …/assets}
     * und das PV-Asset hinter {@code GET …/einspeiseverguetung}), antworten vor und nach einer Angabe gleich.
     */
    @Test
    void leserVonAssetSehenNachDerAngabeDasselbe() throws Exception {
        Welt w = welt();
        root.update("INSERT INTO asset (tenant_id, site_id, type, pv_capacity_kwp, commissioned_on) "
                + "VALUES (?, ?, 'pv', 9.8, '2021-04-01')", w.mandant(), w.site());
        root.update("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, max_discharge_kw) "
                + "VALUES (?, ?, 'battery', 10, 5, 5)", w.mandant(), w.site());
        String zeilenVorher = assetZeilen(w);
        Antwort assetsVorher = als(w, get("/api/v1/sites/" + w.site() + "/assets"));
        Antwort verguetungVorher = als(w, get("/api/v1/sites/" + w.site() + "/einspeiseverguetung"));
        assertThat(assetsVorher.status()).isEqualTo(200);
        assertThat(assetsVorher.body()).hasSize(2);
        assertThat(verguetungVorher.status()).isEqualTo(200);

        als(w, angabe(w, "{\"arten\":[\"bhkw\",\"wind\",\"wasserkraft\",\"waermepumpe\"]}"));
        als(w, get(w.basis()));
        assertThat(assetZeilen(w)).isEqualTo(zeilenVorher);
        assertThat(als(w, get("/api/v1/sites/" + w.site() + "/assets")).body()).isEqualTo(assetsVorher.body());
        assertThat(als(w, get("/api/v1/sites/" + w.site() + "/einspeiseverguetung")).body())
                .isEqualTo(verguetungVorher.body());

        als(w, angabe(w, "{\"arten\":null}"));
        assertThat(assetZeilen(w)).isEqualTo(zeilenVorher);
    }

    /** Der CHECK der Migration V20261208140000 hält genau die Liste des Vertrags - und seine Regeln. */
    @Test
    void derCheckHaeltDieListeDesVertrags() throws Exception {
        String def = root.queryForObject("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                + "WHERE conname = 'site_ausstattung_chk' AND conrelid = 'site'::regclass", String.class);
        Matcher m = Pattern.compile("ARRAY\\[([^\\]]*)\\]").matcher(def);
        assertThat(m.find()).as(def).isTrue();
        List<String> imCheck = new ArrayList<>();
        Matcher wort = Pattern.compile("'([a-z_]+)'").matcher(m.group(1));
        while (wort.find()) {
            imCheck.add(wort.group(1));
        }
        List<String> imVertrag = new ArrayList<>();
        MAPPER.readTree(Files.readString(VEKTOREN)).path("arten").forEach(a -> imVertrag.add(a.path("id").asText()));
        assertThat(imCheck).isEqualTo(imVertrag).isEqualTo(AusstattungRegel.IDS);

        Welt w = welt();
        for (String id : imVertrag) {
            root.update("UPDATE site SET ausstattung = ARRAY[?]::text[], ausstattung_angegeben_am = now() "
                    + "WHERE id = ?", id, w.site());
        }
        root.update("UPDATE site SET ausstattung = ARRAY['solar','bhkw','wind','wasserkraft','batteriespeicher',"
                + "'wallbox','waermepumpe','heizstab'], ausstattung_angegeben_am = now() WHERE id = ?", w.site());
        for (String falsch : List.of(
                "ausstattung = ARRAY['pv']::text[], ausstattung_angegeben_am = now()",
                "ausstattung = ARRAY[]::text[], ausstattung_angegeben_am = now()",
                "ausstattung = ARRAY['nur_verbrauch','solar'], ausstattung_angegeben_am = now()",
                "ausstattung = ARRAY['solar', NULL], ausstattung_angegeben_am = now()",
                "ausstattung = ARRAY[ARRAY['solar'], ARRAY['bhkw']], ausstattung_angegeben_am = now()",
                "ausstattung = ARRAY['solar'], ausstattung_angegeben_am = NULL",
                "ausstattung = NULL, ausstattung_angegeben_am = now()")) {
            assertThatThrownBy(() -> root.update("UPDATE site SET " + falsch + " WHERE id = ?", w.site()))
                    .as(falsch).isInstanceOf(DataIntegrityViolationException.class)
                    .hasMessageContaining("site_ausstattung_chk");
        }
    }

    /** Die Migration fügt nur hinzu: kein Bestand bekommt eine Angabe (alle Demo-Anlagen des Seeds bleiben leer). */
    @Test
    void dieMigrationSchreibtKeinenBestand() {
        Integer mitAngabe = root.queryForObject("SELECT count(*) FROM site WHERE ausstattung IS NOT NULL "
                + "AND name NOT LIKE 'Ausstattung #%'", Integer.class);
        assertThat(mitAngabe).isZero();
        assertThat(root.queryForObject("SELECT count(*) FROM site WHERE name NOT LIKE 'Ausstattung #%'",
                Integer.class)).as("der Seed trägt Bestandsanlagen").isPositive();
    }

    // --- Welt -----------------------------------------------------------------------------------------------------

    private Welt welt() {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class,
                "Ausstattung #" + nr);
        UUID site = root.queryForObject("INSERT INTO site (tenant_id, name, latitude, longitude) VALUES (?, ?, "
                + "48.137, 11.575) RETURNING id", UUID.class, t, "Ausstattung #" + nr);
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', "
                + "'Person', 'aktiv')", t, "sub-kundenadministrator-" + t);
        return new Welt(t, site);
    }

    private static void komponente(Welt w, String typ, String capabilities) {
        root.update("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, capabilities) "
                + "VALUES (?, ?, ?, ?, ?, ?::jsonb)", w.mandant(), w.site(), typ, typ, typ, capabilities);
    }

    private static void steuerung(Welt w, String kennzeichen, String anlagenart, boolean ausgebaut) {
        UUID geraet = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, einbau_kennzeichen, "
                + "geraeteart, eingebaut_am, ausgebaut_am) VALUES (?, ?, ?, ?, 'controller', "
                + "date_trunc('minute', now()) - interval '2 days', "
                + (ausgebaut ? "date_trunc('minute', now()) - interval '1 day'" : "NULL") + ") RETURNING id",
                UUID.class, w.mandant(), w.site(), kennzeichen, kennzeichen);
        root.update("INSERT INTO registerbild_fassung (tenant_id, site_id, geraet_id, bildart, te_anzahl, anlagenart, "
                + "gueltig_ab) VALUES (?, ?, ?, 'erzeuger', 1, ?, date_trunc('minute', now()) - interval '2 days')",
                w.mandant(), w.site(), geraet, anlagenart);
    }

    private static String siteZeile(Welt w) {
        return root.queryForObject("SELECT to_jsonb(s)::text FROM site s WHERE id = ?", String.class, w.site());
    }

    private static String assetZeilen(Welt w) {
        return root.queryForObject("SELECT coalesce(string_agg(to_jsonb(a)::text, '|' ORDER BY a.type), '') "
                + "FROM asset a WHERE site_id = ?", String.class, w.site());
    }

    private static MockHttpServletRequestBuilder angabe(Welt w, String body) {
        return put(w.basis()).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static String grund(Antwort a) {
        assertThat(a.status()).as(a.body().toString()).isEqualTo(400);
        assertThat(a.body().path("message").asText()).isNotBlank();
        return a.body().path("grund").asText();
    }

    private static List<String> texte(JsonNode n) {
        List<String> out = new ArrayList<>();
        n.forEach(x -> out.add(x.asText()));
        return out;
    }

    private static List<String> abgeleitet(Antwort a) {
        List<String> out = new ArrayList<>();
        a.body().path("abgeleitet").forEach(x -> out.add(x.path("art").asText() + ":"
                + String.join(",", texte(x.path("belege")))));
        return out;
    }

    private Antwort als(Welt w, MockHttpServletRequestBuilder r) throws Exception {
        return als(w.mandant(), w.sub(), r);
    }

    private Antwort als(UUID mandant, String sub, MockHttpServletRequestBuilder r) throws Exception {
        Map<String, Object> c = new HashMap<>();
        c.put("sub", sub);
        c.put("preferred_username", sub);
        c.put("realm_access", Map.of("roles", List.of()));
        c.put("tenant_id", mandant.toString());
        Jwt jwt = new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600), Map.of("alg", "none"), c);
        MvcResult res = mvc.perform(r.with(authentication(new KeycloakRealmRoleConverter().convert(jwt)))).andReturn();
        String text = res.getResponse().getContentAsString(StandardCharsets.UTF_8);
        return new Antwort(res.getResponse().getStatus(),
                text.isEmpty() ? NullNode.getInstance() : MAPPER.readTree(text));
    }
}
