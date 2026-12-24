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
 * Die Tore der Module an echten Routen (VOE-156, Teil modul-sperre): sichtbar und erlaubt ist nur, was gebucht ist.
 * Ein Kunde der Basis Zuhause steuert Heizstab und Wallbox, aber weder Speicher noch Regeln noch Register; ein Kunde der
 * Basis Industrie keines davon. Eine Buchung öffnet nur ihr Modul, ein Ende schließt das Schreiben und das laufende
 * Lesen, lässt den Verlauf aber lesbar. Nie am Paket: Anhalten, Zurücknehmen, Löschen. Mit ausgeschalteter
 * Durchsetzung antwortet jede Route wie vor den Modulen.
 *
 * <p>"Gesperrt" ist {@code 403 modul_nicht_gebucht}. "Offen" heißt hier: das Tor lässt durch - die Route antwortet
 * dann mit ihrer eigenen Antwort (meist 400/404, denn der Körper ist leer), nie mit dieser.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class ModulGateApiTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final ObjectMapper JSON = new ObjectMapper();
    /**
     * Gültige Starts: Handeingriff ({@code action}) und Ladeboost (Säule und Stecker) fragen das Paket erst, wenn der
     * Körper einer ist; andere Routen übergehen die Felder.
     */
    private static final String HANDEINGRIFF = "{\"action\":\"start\"}";
    private static final String BOOST =
            "{\"chargePointId\":\"saeule-1\",\"connectorId\":1,\"cancel\":false,\"untilUnplug\":false}";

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
    @Autowired ModulSperre sperre;
    @Autowired ModulBuchungService buchungsdienst;
    @MockitoBean KeycloakAdminClient keycloak;
    /** Der Schalter ist ein Wert der Konfiguration; der Test stellt ihn je Fall. */
    @MockitoBean ModulProperties einstellungen;

    private JdbcTemplate root;
    private Kunde zuhause;
    private Kunde industrie;

    private record Kunde(UUID tenant, UUID site, UUID heizstab, UUID pumpe, String admin) {
    }

    @BeforeEach
    void seed() {
        when(einstellungen.durchsetzung()).thenReturn(true);
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
        zuhause = kunde("B2C");
        industrie = kunde("CI");
        sperre.vergessen();
    }

    private Kunde kunde(String segment) {
        String nr = UUID.randomUUID().toString().substring(0, 8);
        UUID tenant = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, ?) RETURNING id", UUID.class,
                "Modulkunde " + nr, segment);
        UUID site = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, 'Anlage', 'DE-LU') "
                + "RETURNING id", UUID.class, tenant);
        UUID heizstab = punkt(tenant, site, "heating-rod");
        UUID pumpe = punkt(tenant, site, "pump");
        String admin = "kunde-" + nr;
        root.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) VALUES (?, ?, 'benutzer', ?, 'aktiv')",
                tenant, admin, admin);
        root.update("INSERT INTO zugriff (tenant_id, benutzer_sub, rolle, standort_id, gueltig_ab, zeitzone) "
                + "VALUES (?, ?, 'kundenadministrator', NULL, '2024-01-01T00:00:00Z', 'Europe/Berlin')", tenant, admin);
        return new Kunde(tenant, site, heizstab, pumpe, admin);
    }

    /** Ein verbundener Verbraucher: ohne Profil und Quelle antwortet der Handeingriff vor der Frage nach dem Paket. */
    private UUID punkt(UUID tenant, UUID site, String typ) {
        UUID id = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, "
                + "edge_source_id) VALUES (?, ?, 'consumer', ?, ?, ?) RETURNING id", UUID.class, tenant, site, typ, typ,
                "quelle-" + typ);
        root.update("INSERT INTO consumer_profile (entity_id, tenant_id, site_id, control_kind, rated_power_kw) "
                + "VALUES (?, ?, ?, 'on_off', 1)", id, tenant, site);
        return id;
    }

    private static LocalDate heute() {
        return LocalDate.now(ModulLage.BETRIEBSZEIT);
    }

    private void buchen(Kunde k, String modul, LocalDate ab, LocalDate bis) {
        root.update("INSERT INTO tenant_modul (tenant_id, modul, gebucht_ab, endet_am, gebucht_von) "
                + "VALUES (?, ?, ?, ?, 'test')", k.tenant(), modul, ab, bis);
        sperre.vergessen();
    }

    // ---------------------------------------------------------------------------------------------- Schreiben

    @Test
    void zuhauseSteuertHeizstabUndWallboxOhneBuchung() throws Exception {
        assertThat(code(post(s(zuhause, "/consumers/" + zuhause.heizstab() + "/override")), zuhause)).isNotEqualTo("modul_nicht_gebucht");
        assertThat(code(put(s(zuhause, "/consumers/" + zuhause.heizstab() + "/policy")), zuhause)).isNotEqualTo("modul_nicht_gebucht");
        assertThat(code(post(s(zuhause, "/charging-boost")), zuhause)).isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void zuhauseOhneBuchungSteuertWederPumpeNochSpeicherNochRegelnNochRegister() throws Exception {
        assertGesperrt(post(s(zuhause, "/consumers/" + zuhause.pumpe() + "/override")), zuhause, "weitere-geraete-regeln");
        assertGesperrt(post(s(zuhause, "/battery-override")), zuhause, "speicher-fahrplan");
        assertGesperrt(put(s(zuhause, "/scene")), zuhause, "weitere-geraete-regeln");
        assertGesperrt(post(s(zuhause, "/register-write/preview")), zuhause, "individuell");
        assertGesperrt(put(s(zuhause, "/anlagensteuerungen/" + UUID.randomUUID() + "/leistungsgrenze")), zuhause,
                "erzeuger-vermarktung");
    }

    /**
     * Plan-Antwort "Basis bekommt Motor steht, der Rest bleibt im Modul": Gas, Behälter und Motorwerte lesen und die Namen
     * dazu schreiben gehört zu Erzeuger und Vermarktung. Das Einrichten braucht nur ein Recht der Basis, trägt das Tor
     * aber selbst; sonst gäbe seine Antwort die ganze Lage preis.
     */
    @Test
    void dieBiogasLageGehoertZumModulLesenUndEinrichten() throws Exception {
        for (Kunde k : List.of(zuhause, industrie)) {
            assertGesperrt(get(s(k, "/biogas")), k, "erzeuger-vermarktung");
            assertGesperrt(put("/api/v1/geraete/" + UUID.randomUUID() + "/anlagensteuerung/biogas"), k, "erzeuger-vermarktung");
        }
        buchen(industrie, "erzeuger-vermarktung", heute().minusDays(1), null);
        assertThat(code(get(s(industrie, "/biogas")), industrie)).isNotEqualTo("modul_nicht_gebucht");
    }

    /** Plan-Antwort "Basis bekommt Motor steht, der Rest bleibt im Modul", auch für die Befundliste des Cockpits. */
    @Test
    void dieBefundlisteDerBasisNenntNurMotorSteht() throws Exception {
        for (String art : List.of("motor_steht", "motor_steht_ohne_grund", "behaelter_zu_warm", "antrieb_gestoert", "gasqualitaet")) {
            root.update("INSERT INTO biogas_befund (tenant_id, site_id, art, einheit_nr, seit, bewertet_am) "
                    + "VALUES (?, ?, ?, 1, now(), now())", industrie.tenant(), industrie.site(), art);
        }
        assertThat(befundArten(industrie)).containsExactly("motor_steht");
        buchen(industrie, "erzeuger-vermarktung", heute().minusDays(1), null);
        assertThat(befundArten(industrie)).containsExactlyInAnyOrder("motor_steht", "motor_steht_ohne_grund", "behaelter_zu_warm",
                "antrieb_gestoert", "gasqualitaet");
    }

    private List<String> befundArten(Kunde k) throws Exception {
        MvcResult r = mvc.perform(get(s(k, "/biogas-befunde")).with(authentication(konto(k)))).andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(text).isEqualTo(200);
        List<String> arten = new java.util.ArrayList<>();
        JSON.readTree(text).path("befunde").forEach(b -> arten.add(b.path("art").asText()));
        return arten;
    }

    @Test
    void industrieOhneBuchungSteuertAuchHeizstabUndWallboxNicht() throws Exception {
        assertGesperrt(post(s(industrie, "/consumers/" + industrie.heizstab() + "/override")), industrie,
                "weitere-geraete-regeln");
        assertGesperrt(post(s(industrie, "/charging-boost")), industrie, "ladepark");
    }

    @Test
    void eineBuchungOeffnetNurIhrModul() throws Exception {
        buchen(zuhause, "speicher-fahrplan", heute().minusDays(1), null);
        assertThat(code(post(s(zuhause, "/battery-override")), zuhause)).isNotEqualTo("modul_nicht_gebucht");
        assertGesperrt(put(s(zuhause, "/scene")), zuhause, "weitere-geraete-regeln");

        buchen(industrie, "ladepark", heute(), null);
        assertThat(code(post(s(industrie, "/charging-boost")), industrie)).isNotEqualTo("modul_nicht_gebucht");
        assertGesperrt(post(s(industrie, "/battery-override")), industrie, "speicher-fahrplan");
    }

    /** Wer bucht, sieht das Modul im Portal sofort; die Sperre darf nicht noch bis zum Ablauf ihres Stands ablehnen. */
    @Test
    void eineBuchungDurchDieVerwaltungWirktSofort() throws Exception {
        assertGesperrt(post(s(zuhause, "/battery-override")), zuhause, "speicher-fahrplan");
        buchungsdienst.buchen(zuhause.tenant(), "speicher-fahrplan", "test");
        assertThat(code(post(s(zuhause, "/battery-override")), zuhause)).isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void einBeendetesModulSperrtAbDemTagNachDemEnde() throws Exception {
        buchen(zuhause, "speicher-fahrplan", heute().minusDays(10), heute());
        assertThat(code(post(s(zuhause, "/battery-override")), zuhause)).as("der letzte Tag zählt noch")
                .isNotEqualTo("modul_nicht_gebucht");
        root.update("UPDATE tenant_modul SET endet_am = ? WHERE tenant_id = ?", heute().minusDays(1), zuhause.tenant());
        sperre.vergessen();
        assertGesperrt(post(s(zuhause, "/battery-override")), zuhause, "speicher-fahrplan");
    }

    @Test
    void nieAmPaketAnhaltenZuruecknehmenLoeschen() throws Exception {
        for (Kunde k : List.of(zuhause, industrie)) {
            assertThat(code(post(s(k, "/automation-pause")), k)).as("Anhalten von Hand").isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(delete(s(k, "/automation-pause")), k)).as("Fortsetzen").isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(delete(s(k, "/battery-override")), k)).as("Speicher-Eingriff zurücknehmen").isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(delete(s(k, "/scene")), k)).as("Szene löschen").isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(post(s(k, "/consumers/" + k.pumpe() + "/pause")), k)).as("Verbraucher anhalten")
                    .isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(delete(s(k, "/anlagensteuerungen/" + UUID.randomUUID() + "/leistungsgrenze")), k))
                    .as("Grenze aufheben").isNotEqualTo("modul_nicht_gebucht");
        }
    }

    // ---------------------------------------------------------------------------------------------- Lesen

    @Test
    void lesenBrauchtDasModulUndDerVerlaufBleibtNachDemEnde() throws Exception {
        assertGesperrt(get(s(zuhause, "/register-write/targets")), zuhause, "individuell");
        assertGesperrt(get(s(zuhause, "/register-write/history")), zuhause, "individuell");

        buchen(zuhause, "individuell", heute().minusDays(30), heute().minusDays(5));
        assertGesperrt(get(s(zuhause, "/register-write/targets")), zuhause, "individuell");
        assertThat(code(get(s(zuhause, "/register-write/history")), zuhause)).as("Verlauf nach dem Ende lesbar")
                .isNotEqualTo("modul_nicht_gebucht");

        buchen(industrie, "individuell", heute(), null);
        assertThat(code(get(s(industrie, "/register-write/targets")), industrie)).isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void dasLesenDerBasisBleibtOffen() throws Exception {
        for (Kunde k : List.of(zuhause, industrie)) {
            assertThat(code(get("/api/v1/sites"), k)).isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(get(s(k, "/consumers")), k)).isNotEqualTo("modul_nicht_gebucht");
            assertThat(code(get("/api/v1/tenant-context"), k)).isNotEqualTo("modul_nicht_gebucht");
        }
    }

    /** Gespeicherte Nachweise bleiben nach dem Ende lesbar, auch wo die Klasse das laufende Modul verlangt. */
    @Test
    void gespeicherteNachweiseBleibenNachDemEndeLesbarRechnungenNicht() throws Exception {
        List<String[]> verlauf = List.of(
                new String[] {s(zuhause, "/abrechnung/pruefungen"), "messstellen-berichte"},
                new String[] {"/api/v1/massnahmen", "energiemanagement"},
                new String[] {s(zuhause, "/direktvermarktung"), "erzeuger-vermarktung"});
        for (String[] r : verlauf) {
            assertGesperrt(get(r[0]), zuhause, r[1]);
            buchen(zuhause, r[1], heute().minusDays(30), heute().minusDays(5));
            assertThat(code(get(r[0]), zuhause)).as(r[0]).isNotEqualTo("modul_nicht_gebucht");
        }
        assertGesperrt(get(s(zuhause, "/abrechnung?von=2026-01-01&bis=2026-01-31")), zuhause, "messstellen-berichte");
    }

    // ------------------------------------------------------------------------------- Regeln in einem freien Rumpf

    /** Die Anschlussgrenze ist Schutz und frei; Reihenfolge und Quellen-Wahl sind Ladepark. */
    @Test
    void ladeRegelnBrauchenDenLadeparkDieAnschlussgrenzeNicht() throws Exception {
        String pfad = s(industrie, "/charging-config");
        assertThat(codeMit(put(pfad), "{\"gridLimitKw\":40}", industrie)).isNotEqualTo("modul_nicht_gebucht");
        assertThat(codeMit(put(pfad), "{\"surplusPolicy\":\"nur_sonne\"}", industrie)).isEqualTo("modul_nicht_gebucht");
        buchen(industrie, "ladepark", heute(), null);
        assertThat(codeMit(put(pfad), "{\"surplusPolicy\":\"nur_sonne\"}", industrie))
                .isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void speicherDarfAushelfenIstEineRegelAmGeraet() throws Exception {
        String rumpf = "{\"allowStorageDischarge\":true}";
        assertThat(codeMit(patch(s(industrie, "/consumers/" + industrie.heizstab())), rumpf, industrie))
                .isEqualTo("modul_nicht_gebucht");
        assertThat(codeMit(patch(s(zuhause, "/consumers/" + zuhause.heizstab())), rumpf, zuhause))
                .isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void eineAnwendungEinschaltenBrauchtIhrModulAusschaltenNicht() throws Exception {
        String pfad = s(zuhause, "/profiles");
        String an = "{\"profile\":\"speicher-fahrplan\",\"state\":\"an\"}";
        assertThat(codeMit(put(pfad), an, zuhause)).isEqualTo("modul_nicht_gebucht");
        assertThat(codeMit(put(pfad), an.replace("\"an\"", "\"aus\""), zuhause)).isNotEqualTo("modul_nicht_gebucht");
        buchen(zuhause, "speicher-fahrplan", heute(), null);
        assertThat(codeMit(put(pfad), an, zuhause)).isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void dieReihenfolgeGehoertZumPaketSobaldEinGeraetDarinSteuerbarIst() throws Exception {
        String stab = "{\"eintraege\":[{\"art\":\"verbraucher\",\"entityId\":\"%s\"}]}";
        assertThat(codeMit(put(s(industrie, "/rangliste")), stab.formatted(industrie.heizstab()), industrie))
                .isEqualTo("modul_nicht_gebucht");
        assertThat(codeMit(put(s(zuhause, "/rangliste")), stab.formatted(zuhause.heizstab()), zuhause))
                .isNotEqualTo("modul_nicht_gebucht");
    }

    @Test
    void anhaltenUeberDieRoutenGehtOhneModul() throws Exception {
        assertThat(codeMit(post(s(industrie, "/consumers/" + industrie.pumpe() + "/override")),
                "{\"action\":\"stop\"}", industrie)).isNotEqualTo("modul_nicht_gebucht");
        for (String rumpf : List.of(BOOST.replace("\"cancel\":false", "\"cancel\":true"),
                BOOST.replace("\"cancel\":false", "\"cancel\":false,\"action\":\"pause\""))) {
            assertThat(codeMit(post(s(industrie, "/charging-boost")), rumpf, industrie)).as(rumpf)
                    .isNotEqualTo("modul_nicht_gebucht");
        }
        assertThat(codeMit(post(s(industrie, "/gemeinsame-steuerung/anhalten")), "", industrie))
                .isNotEqualTo("modul_nicht_gebucht");
    }

    // ---------------------------------------------------------------------------------------------- Schalter aus

    /** Mit ausgeschalteter Durchsetzung ändert sich nichts: keine Route antwortet mit dem Modulfehler, die Buchung wird nicht gelesen. */
    @Test
    void ausgeschaltetAntwortetJedeRouteWieVorDenModulen() throws Exception {
        when(einstellungen.durchsetzung()).thenReturn(false);
        sperre.vergessen();
        List<MockHttpServletRequestBuilder> alle = List.of(
                post(s(industrie, "/consumers/" + industrie.pumpe() + "/override")),
                post(s(industrie, "/battery-override")),
                put(s(industrie, "/scene")),
                post(s(industrie, "/register-write/preview")),
                post(s(industrie, "/charging-boost")),
                put(s(industrie, "/anlagensteuerungen/" + UUID.randomUUID() + "/leistungsgrenze")),
                get(s(industrie, "/register-write/targets")),
                get(s(industrie, "/register-write/history")));
        for (MockHttpServletRequestBuilder b : alle) {
            assertThat(code(b, industrie)).isNotEqualTo("modul_nicht_gebucht");
        }
    }

    // ---------------------------------------------------------------------------------------------- Plumbing

    /** Ein Verlauf endet beim letzten gebuchten Tag der jüngsten Buchung; wieder gebucht, endet er nirgends. */
    @Test
    void derVerlaufReichtBisZumLetztenGebuchtenTag() {
        buchen(zuhause, "ladepark", heute().minusDays(30), heute().minusDays(20));
        buchen(zuhause, "ladepark", heute().minusDays(10), heute().minusDays(2));
        sperre.vergessen();
        assertThat(sperre.verlaufBis(zuhause.tenant(), "ladepark")).contains(heute().minusDays(2));

        buchen(zuhause, "ladepark", heute(), null);
        sperre.vergessen();
        assertThat(sperre.verlaufBis(zuhause.tenant(), "ladepark")).isEmpty();
    }

    private static String s(Kunde k, String pfad) {
        return "/api/v1/sites/" + k.site() + pfad;
    }

    private void assertGesperrt(MockHttpServletRequestBuilder b, Kunde k, String modul) throws Exception {
        MvcResult r = mvc.perform(b.contentType(MediaType.APPLICATION_JSON).content(b.buildRequest(new MockServletContext()).getRequestURI().endsWith("/charging-boost")
                        ? BOOST : HANDEINGRIFF).with(authentication(konto(k))))
                .andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(text).isEqualTo(403);
        JsonNode koerper = JSON.readTree(text);
        assertThat(koerper.path("code").asText()).as(text).isEqualTo("modul_nicht_gebucht");
        assertThat(koerper.path("modul").asText()).as(text).isEqualTo(modul);
    }

    private String codeMit(MockHttpServletRequestBuilder b, String rumpf, Kunde k) throws Exception {
        MvcResult r = mvc.perform(b.contentType(MediaType.APPLICATION_JSON).content(rumpf).with(authentication(konto(k))))
                .andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        return text.isBlank() ? "" : JSON.readTree(text).path("code").asText("");
    }

    /** Der {@code code} der Antwort, leer wenn keiner. */
    private String code(MockHttpServletRequestBuilder b, Kunde k) throws Exception {
        MvcResult r = mvc.perform(b.contentType(MediaType.APPLICATION_JSON).content(b.buildRequest(new MockServletContext()).getRequestURI().endsWith("/charging-boost")
                        ? BOOST : HANDEINGRIFF).with(authentication(konto(k))))
                .andReturn();
        String text = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        try {
            return text.isBlank() ? "" : JSON.readTree(text).path("code").asText("");
        } catch (Exception e) {
            return "";
        }
    }

    private static Authentication konto(Kunde k) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", k.admin());
        claims.put("preferred_username", k.admin());
        claims.put("realm_access", Map.of("roles", List.of()));
        claims.put("tenant_id", k.tenant().toString());
        return new KeycloakRealmRoleConverter().convert(new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600),
                Map.of("alg", "none"), claims));
    }
}
