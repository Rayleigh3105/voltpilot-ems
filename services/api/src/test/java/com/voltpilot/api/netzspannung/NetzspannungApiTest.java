package com.voltpilot.api.netzspannung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.measurement.MeasurementCatalog;
import com.voltpilot.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Netzspannung je Phase von der Messauswahl bis zur Route, gegen die echte Datenbank als {@code voltpilot_app} unter
 * RLS. Absicht aus dem Auftrag: die Quelle ist Netzzähler vor Netzseite des Hybrid vor Solar-Wechselrichter, je Minute
 * ein Wert, eine fehlende Phase wird nie 0, bestehende Anlagen erst auf ausdrücklichen Wunsch.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class NetzspannungApiTest {

    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final AtomicInteger NR = new AtomicInteger();
    private static final String DEYE = "deye.hybrid_3p.grid.grid-l";
    private static final String SHELLY = "shelly.gen2plus.em[*].";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "voltpilot_app");
        registry.add("spring.datasource.password", () -> APP_PW);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        registry.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        registry.add("spring.flyway.placeholders.appDbPassword", () -> APP_PW);
        registry.add("spring.flyway.placeholders.adminDbPassword", () -> "netzspannung_admin_pw");
        registry.add("voltpilot.admin-datasource.password", () -> "netzspannung_admin_pw");
        registry.add("voltpilot.security.oidc.enabled", () -> "true");
        registry.add("spring.security.oauth2.resourceserver.jwt.issuer-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot");
        registry.add("spring.security.oauth2.resourceserver.jwt.jwk-set-uri",
                () -> "http://127.0.0.1:9/realms/voltpilot/protocol/openid-connect/certs");
    }

    @Autowired MockMvc mvc;
    @Autowired NetzspannungMessplan messplan;
    @Autowired NetzspannungRepository repo;
    @Autowired NetzspannungQuellen quellen;
    @Autowired com.voltpilot.api.measurement.MeasurementSelectionService auswahl;
    @Autowired MeasurementCatalog katalog;
    @Autowired @Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc;

    private static JdbcTemplate root;

    private record Welt(UUID mandant, UUID site, UUID box) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @Test
    void derNetzzaehlerGehtVorDemHybridUndNurSeineDreiPunkteWerdenJeMinuteGewaehlt() {
        Welt w = welt();
        UUID hybrid = komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        UUID zaehler = komponente(w, "grid-meter", "shelly_em_triphase", "em1");

        abgleichen(w);

        assertThat(auswahl(w)).containsExactly(zaehler + " " + SHELLY + "a_voltage 60",
                zaehler + " " + SHELLY + "b_voltage 60", zaehler + " " + SHELLY + "c_voltage 60");
        assertThat(auswahl(w)).noneMatch(z -> z.startsWith(hybrid.toString()));
    }

    @Test
    void einZusammengesetzterNetzzaehlerZaehltNichtDannGiltDieNetzseiteDesHybrid() {
        Welt w = welt();
        UUID hybrid = komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        komponente(w, "producer", "sunspec", "wr2");
        root.update("INSERT INTO measurement_point (tenant_id, site_id, device_id, role, entity_type, source_kind) "
                + "VALUES (?, ?, ?, 'grid-meter', 'grid-meter', 'composed')", w.mandant(), w.site(), w.box());

        abgleichen(w);

        assertThat(auswahl(w)).containsExactly(hybrid + " " + DEYE + "1-voltage 60",
                hybrid + " " + DEYE + "2-voltage 60", hybrid + " " + DEYE + "3-voltage 60");
    }

    @Test
    void amSolarWechselrichterWerdenBeideSunSpecKodierungenGewaehltUndOhneGeraetNichts() {
        Welt solar = welt();
        komponente(solar, "producer", "sunspec", "wr1");
        Welt ohne = welt();
        komponente(ohne, "producer", "huawei_sun2000_luna", "wr1");

        abgleichen(solar);
        abgleichen(ohne);

        assertThat(auswahl(solar)).extracting(z -> z.split(" ")[1]).containsExactlyInAnyOrder(
                "sunspec.model_103.phvpha", "sunspec.model_103.phvphb", "sunspec.model_103.phvphc",
                "sunspec.model_113.phvpha", "sunspec.model_113.phvphb", "sunspec.model_113.phvphc");
        assertThat(auswahl(ohne)).isEmpty();
    }

    /**
     * Absicht: eine Box vor der Lesekorrektur liest SunSpec zwei Register zu weit und liefert keine Netzspannung. Die
     * Stände sind die ausgelieferten mit dem Fehler (Edge-Version und Edge Light).
     */
    @ParameterizedTest
    @ValueSource(strings = {"edge-2026.10.7", "edge-light-2026.11.17"})
    void ohneDasWortDerBoxIstSunSpecKeineQuelleUndEineAndereGehtVor(String stand) throws Exception {
        Welt alt = welt();
        komponente(alt, "grid-meter", "sunspec", "m1");
        UUID hybrid = komponente(alt, "battery-hybrid", "hybrid_3p", "wr1");
        alteBox(alt, stand);
        Welt nurSunSpec = welt();
        komponente(nurSunSpec, "producer", "sunspec", "wr1");
        alteBox(nurSunSpec, stand);
        probe(nurSunSpec, "sunspec.model_103.phvpha", Instant.now(), 231);

        abgleichen(alt);
        abgleichen(nurSunSpec);

        assertThat(auswahl(alt)).hasSize(3).allMatch(z -> z.startsWith(hybrid.toString()));
        assertThat(auswahl(nurSunSpec)).isEmpty();
        assertThat(ruf(nurSunSpec, nurSunSpec.site()).get("quelle").isNull()).isTrue();
    }

    private static void alteBox(Welt w, String stand) {
        root.update("UPDATE device SET supports = '[\"data_sources\"]' WHERE id = ?", w.box());
        root.update("INSERT INTO device_edge_version (device_id, tenant_id, site_id, core_version, reported_at) "
                + "VALUES (?, ?, ?, ?, now())", w.box(), w.mandant(), w.site(), stand);
    }

    @Test
    void eineBestehendeAnlageWirdOhneSchalterNichtAngefasst() {
        Welt w = welt();
        komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        root.update("UPDATE site SET netzspannung_bestand = TRUE WHERE id = ?", w.site());

        abgleichen(w);
        assertThat(auswahl(w)).isEmpty();

        new NetzspannungMessplanMitBestand().abgleichen(w);
        assertThat(auswahl(w)).hasSize(3);
    }

    @Test
    void eineAbwahlVonHandBleibtNachDemNaechstenLaufStehen() {
        Welt w = welt();
        komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        abgleichen(w);
        root.update("UPDATE device_measurement_selection SET enabled = FALSE, disabled_at = now(), "
                + "changed_by = 'user:installateur' WHERE device_id = ? AND point_key = ?", w.box(), DEYE + "2-voltage");

        abgleichen(w);

        assertThat(auswahl(w)).extracting(z -> z.split(" ")[1]).containsExactly(DEYE + "1-voltage", DEYE + "3-voltage");
    }

    @Test
    void derAbgleichEinesKundenbereichsLaesstDieAnderenUnberuehrtUndDerTaktErreichtAlle() {
        Welt a = welt();
        komponente(a, "battery-hybrid", "hybrid_3p", "wr1");
        Welt b = welt();
        komponente(b, "battery-hybrid", "hybrid_3p", "wr1");

        abgleichen(a);
        assertThat(auswahl(a)).hasSize(3);
        assertThat(auswahl(b)).isEmpty();

        new NetzspannungLaeufer(adminJdbc, messplan).lauf();
        assertThat(auswahl(b)).hasSize(3);
    }

    @Test
    void amWagoZaehlerLiefertDie495DieSpannungDie494Nicht() {
        Welt mit495 = welt();
        wagoZaehler(mit495, "750-495");
        Welt mit494 = welt();
        wagoZaehler(mit494, "750-494/000-001 (5 A)");

        abgleichen(mit495);
        abgleichen(mit494);

        // Ohne die Kartennummer: wie gezählt wird, gehört der Messauswahl, nicht diesem Test.
        assertThat(auswahl(mit495)).extracting(z -> z.split(" ")[1].replaceFirst("\\[\\d+]", "[n]")).containsExactly(
                "wago.pm495.karte[n].voltage_l1", "wago.pm495.karte[n].voltage_l2", "wago.pm495.karte[n].voltage_l3");
        assertThat(auswahl(mit494)).isEmpty();
    }

    @Test
    void jederPunktDerQuellenStehtLesbarImKatalog() {
        Welt w = welt();
        komponente(w, "grid-meter", "sunspec", "m1");
        komponente(w, "grid-meter", "shelly_em_triphase", "em1");
        komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        komponente(w, "producer", "sunspec", "wr2");
        List<String> punkte = new java.util.ArrayList<>();
        im(w, () -> quellen.der(w.site()).forEach(l -> punkte.addAll(l.punkte().alle())));
        punkte.addAll(NetzspannungRegeln.wago495(2).alle());

        assertThat(punkte).hasSize(6 + 3 + 3 + 6 + 3);
        punkte.forEach(p -> assertThat(katalog.resolve(p)).as(p).isNotNull().matches(x -> x.readable()));
    }

    @Test
    void dieRouteZeigtJePhaseWertStufeUndQuelleUndEineFehlendePhaseNieAlsNull() throws Exception {
        Welt w = welt();
        komponente(w, "grid-meter", "shelly_em_triphase", "em1");
        komponente(w, "battery-hybrid", "hybrid_3p", "wr1");
        abgleichen(w);
        Instant jetzt = Instant.now();
        probe(w, "shelly.gen2plus.em[0].a_voltage", jetzt.minusSeconds(90), 236);
        probe(w, "shelly.gen2plus.em[0].a_voltage", jetzt.minusSeconds(30), 238.4);
        probe(w, "shelly.gen2plus.em[0].b_voltage", jetzt.minusSeconds(30), 247.2);
        // Der Hybrid liefert auch, aber der Netzzähler geht vor.
        probe(w, DEYE + "1-voltage", jetzt.minusSeconds(30), 229);

        JsonNode n = ruf(w, w.site());

        assertThat(n.get("quelle").asText()).isEqualTo("netzzaehler");
        assertThat(n.get("phasen").findValuesAsText("phase")).containsExactly("L1", "L2", "L3");
        assertThat(n.at("/phasen/0/volt").asDouble()).isEqualTo(238.4);
        assertThat(n.at("/phasen/0/stufe").asText()).isEqualTo("normal");
        assertThat(n.at("/phasen/1/stufe").asText()).isEqualTo("hoch");
        assertThat(n.at("/phasen/2/volt").isNull()).isTrue();
        assertThat(n.at("/phasen/2/stufe").isNull()).isTrue();
        assertThat(n.get("tag")).isNotEmpty();
        assertThat(n.get("tag").findValues("volt")).extracting(JsonNode::asDouble).contains(247.2)
                .allMatch(v -> v <= 247.2);
    }

    @Test
    void ohneMesswerteKeineQuelleUndEineFremdeAnlageIstNichtLesbar() throws Exception {
        Welt a = welt();
        komponente(a, "battery-hybrid", "hybrid_3p", "wr1");
        Welt b = welt();

        assertThat(ruf(a, a.site()).get("quelle").isNull()).isTrue();
        assertThat(antwort(b, a.site()).getResponse().getStatus()).isEqualTo(404);
    }

    // ----------------------------------------------------------------------------------------------- Gerüst

    /** Derselbe Messplan mit eingeschaltetem Bestand (in Produktion: {@code VOLTPILOT_NETZSPANNUNG_BESTAND}). */
    private final class NetzspannungMessplanMitBestand {
        void abgleichen(Welt w) {
            im(w, () -> new NetzspannungMessplan(repo, quellen, auswahl, true).abgleichen());
        }
    }

    private Welt welt() {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'B2C') RETURNING id", UUID.class,
                "Netzspannung #" + nr);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, ?, 'DE-LU') "
                + "RETURNING id", UUID.class, t, "Haus #" + nr);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, kind, status) "
                + "VALUES (?, ?, ?, 'gateway', 'claimed') RETURNING id", UUID.class, t, s, "VP-SPANNUNG-" + nr);
        root.update("UPDATE site SET lead_device_id = ? WHERE id = ?", box, s);
        root.update("UPDATE device SET supports = '[\"sunspec_modellbeginn\"]', supports_reported_at = now() "
                + "WHERE id = ?", box);
        return new Welt(t, s, box);
    }

    private UUID komponente(Welt w, String art, String familie, String quelle) {
        String rolle = art.equals("producer") ? "pv-generation" : art;
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, device_id, role, entity_type, "
                + "family, edge_source_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", UUID.class, w.mandant(),
                w.site(), w.box(), rolle, art, familie, quelle);
    }

    /** Eine Energiekarte als Netzzähler, wie Controller, Karte und Komponente sie führen. */
    private void wagoZaehler(Welt w, String typ) {
        UUID controller = root.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, "
                + "einbau_kennzeichen, geraeteart, hersteller, typ, eingebaut_am) VALUES (?, ?, "
                + "uems_geraet_kennzeichen(?), 'PFC200', 'controller', 'WAGO', 'PFC200 750-8212', "
                + "date_trunc('minute', now()) - interval '2 days') RETURNING id", UUID.class, w.mandant(), w.site(),
                w.mandant());
        UUID karte = root.queryForObject("INSERT INTO geraet_teil (tenant_id, geraet_id, steckplatz, typ, "
                + "eingebaut_am) VALUES (?, ?, 1, ?, date_trunc('minute', now()) - interval '2 days') RETURNING id",
                UUID.class, w.mandant(), controller, typ);
        root.queryForObject("WITH m AS (INSERT INTO measurement_point (tenant_id, site_id, device_id, role, "
                + "entity_type, family, edge_source_id) VALUES (?, ?, ?, 'grid-meter', 'grid-meter', "
                + "'registerbild_v1', 'wago1') RETURNING id) INSERT INTO geraet_komponente (tenant_id, geraet_id, "
                + "entity_id, teil_id, gueltig_ab) SELECT ?, ?, m.id, ?, date_trunc('minute', now()) - interval "
                + "'2 days' FROM m RETURNING entity_id", UUID.class, w.mandant(), w.site(), w.box(), w.mandant(),
                controller, karte);
    }

    private void abgleichen(Welt w) {
        im(w, messplan::abgleichen);
    }

    private static void im(Welt w, Runnable r) {
        try {
            TenantContext.set(w.mandant());
            r.run();
        } finally {
            TenantContext.clear();
        }
    }

    private static List<String> auswahl(Welt w) {
        return root.queryForList("SELECT entity_id || ' ' || point_key || ' ' || cadence_s FROM "
                + "device_measurement_selection WHERE device_id = ? AND enabled ORDER BY point_key", String.class,
                w.box());
    }

    private static void probe(Welt w, String punkt, Instant zeit, double volt) {
        root.update("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "point_key, raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, aggregation_kind, "
                + "long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, 'good', 'test', ?, 'gauge', 300)",
                Timestamp.from(zeit), w.mandant(), w.site(), w.box(), punkt, volt, volt, NR.incrementAndGet());
    }

    private JsonNode ruf(Welt w, UUID site) throws Exception {
        MvcResult r = antwort(w, site);
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        return new ObjectMapper().readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private MvcResult antwort(Welt w, UUID site) throws Exception {
        return mvc.perform(get("/api/v1/sites/" + site + "/netzspannung").with(jwt().jwt(j -> {
            j.subject("sub-" + w.mandant());
            j.claim("preferred_username", "Alex Beispiel");
            j.claim("tenant_id", w.mandant().toString());
        }))).andReturn();
    }
}
