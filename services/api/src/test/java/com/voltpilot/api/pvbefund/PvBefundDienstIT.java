package com.voltpilot.api.pvbefund;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.anlagencheck.SonnenStand;
import com.voltpilot.api.lage.LageDienst;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.ueberwachung.PvBefundWerteLeser;
import com.voltpilot.api.ueberwachung.WerteKatalog;
import com.voltpilot.api.ueberwachung.WerteLeser;
import com.voltpilot.api.web.dto.LageDto;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der PV-Befund-Dienst gegen die echte Kette (VOE-280 Teil pv-befunde, Absicht aus dem Auftrag): zwei Wechselrichter
 * an einer Anlage, einer fällt am Mittag aus - der Dienst öffnet den Befund mit Beginn, Verlust in kWh und Euro, die
 * Meldung des Lesers nennt Ursachen, Verlust und den Weg zur Box, und fällt der Wechselrichter zurück, erledigt sich
 * der Befund. Dazu: die Lage der Anlage ist die einzige Datenquelle (nicht „aktuell" heißt nicht bewerten),
 * Mandantentrennung (RLS/FORCE) und die Rechte der App-Rolle.
 *
 * <p>Die Messreihen sind Ersatz: Ein echter Wechselrichter-Verlauf liegt dem Repository nicht bei. Die Kurve folgt der
 * Sonnenhöhe des Ortes ({@link SonnenStand}), Minute für Minute, mit einem Wechselrichter, der ab 08:30 UTC 0 kW
 * meldet. Ob echte Ausfälle (Wolkenzug, Teilverschattung) richtig eingeordnet werden, beweist das nicht.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class PvBefundDienstIT {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final double BREITE = 48.7;
    private static final double LAENGE = 12.6;
    /** 21.6.2026, 12:00 Uhr Sommerzeit: die Sonne steht hoch, der Tag hat 12 Stunden Messreihe hinter sich. */
    private static final Instant JETZT = Instant.parse("2026-06-21T10:00:00Z");
    private static final Instant TAG_BEGINN = Instant.parse("2026-06-20T22:00:00Z");
    private static final Instant AUSFALL_AB = Instant.parse("2026-06-21T08:30:00Z");
    private static final double KWP = 10.0;
    private static final AtomicInteger NR = new AtomicInteger();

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

    @Autowired
    MockMvc mvc;
    @Autowired
    PvBefundDienst dienst;
    @Autowired
    PvBefundController controller;
    @Autowired
    PvBefundWerteLeser leser;
    @Autowired
    WerteKatalog katalog;
    @MockitoBean
    LageDienst lage;

    private static JdbcTemplate root;

    private record Welt(UUID mandant, UUID site, UUID wr1, UUID wr2, String box) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
        controller.uhrStellen(Clock.systemUTC());
    }

    private void uhrAuf(Instant jetzt) {
        controller.uhrStellen(Clock.fixed(jetzt, ZoneOffset.UTC));
    }

    private void lageIst(String zustand) {
        when(lage.fuer(any())).thenReturn(new LageDto(zustand, JETZT, JETZT, JETZT, null, null, null, null, null));
    }

    @Test
    void ausfallMittagsWirdBefundMitVerlustUndMeldungNenntUrsachenUndWeg() {
        Welt w = welt(true);
        lageIst("aktuell");
        uhrAuf(JETZT);
        reihen(w, JETZT, AUSFALL_AB);

        lauf(w, JETZT);

        JsonNode b = einziger(w);
        assertThat(b.get("art").asText()).isEqualTo("liefert_nichts");
        assertThat(b.get("einheitName").asText()).isEqualTo("Halle Süd");
        assertThat(Instant.parse(b.get("seit").asText())).as("Beginn: das erste Fenster ohne Strom").isEqualTo(AUSFALL_AB);
        double erwartet = minutenKwh(AUSFALL_AB, JETZT);
        assertThat(b.get("verlustKwh").asDouble()).as("kWh aus der Nachbareinheit, die in der Sonne weiterlieferte")
                .isCloseTo(erwartet, within(erwartet * 0.03));
        assertThat(b.get("verlustEur").isNull()).as("ohne bepreiste Tage ist der Wert unbekannt, nicht 0 €").isTrue();
        assertThat(b.at("/ursachen").size()).isGreaterThan(0);
        assertThat(b.at("/geraet/boxRef").asText()).isEqualTo(w.box());

        WerteLeser.Lesung l = lies(w, "anlage.pv.wechselrichter_liefert_nichts", JETZT);
        assertThat(l.bekannt()).isTrue();
        assertThat(l.zustandswort()).isEqualTo("liefert_nichts");
        assertThat(l.text()).contains("Halle Süd liefert seit 10:30 Uhr nichts", "Bisher fehlen etwa",
                "Häufige Ursachen:", "#/anlage/" + w.site() + "/geraet/" + w.box());

        WerteLeser.Lesung ohne = lies(w, "anlage.pv.unter_erwartung", JETZT);
        assertThat(ohne.zustandswort()).as("die andere Art bleibt ok").isEqualTo("ok");
    }

    @Test
    void euroNutztDieErloesGrundlageDerErloesanzeige() {
        Welt w = welt(true);
        lageIst("aktuell");
        uhrAuf(JETZT);
        reihen(w, JETZT, AUSFALL_AB);
        // Die Erlösanzeige bepreist abgedeckte Viertelstunden aus Rollup und Day-Ahead-Preis; hier 40 Stunden Einspeisung.
        for (int i = 0; i < 160; i++) {
            Instant s = JETZT.minusSeconds(86_400L * 2 + 900L * i);
            root.update("INSERT INTO telemetry_rollup_15m (bucket, tenant_id, site_id, pv_kwh, load_kwh, "
                    + "grid_import_kwh, grid_export_kwh, battery_charge_kwh, battery_discharge_kwh, n_samples) "
                    + "VALUES (?, ?, ?, 1.5, 0.5, 0, 1.0, 0, 0, 1) ON CONFLICT DO NOTHING",
                    Timestamp.from(s), w.mandant(), w.site());
            root.update("INSERT INTO day_ahead_prices (ts, bidding_zone, resolution, price_eur_mwh) "
                    + "VALUES (?, 'DE-LU', 'PT15M', 100) ON CONFLICT DO NOTHING", Timestamp.from(s));
        }

        lauf(w, JETZT);

        TenantContext.set(w.mandant());
        Double je = dienst.wertJeKwh(w.site(), JETZT);
        TenantContext.clear();
        assertThat(je).as("Erlös je erzeugter kWh aus Einspeisung und Eigenverbrauch").isNotNull().isPositive();
        JsonNode b = einziger(w);
        assertThat(b.get("verlustEur").asDouble()).isCloseTo(b.get("verlustKwh").asDouble() * je, within(0.005));
    }

    @Test
    void liefertDerWechselrichterWiederErledigtSichDerBefundUndDieMeldungIstOk() {
        Welt w = welt(true);
        lageIst("aktuell");
        uhrAuf(JETZT);
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);
        assertThat(einziger(w)).isNotNull();

        Instant spaeter = JETZT.plusSeconds(1800);
        reihen(w, spaeter, spaeter.minusSeconds(1800)); // ab 10:00 UTC liefert er wieder
        lauf(w, spaeter);

        assertThat(root.queryForObject("SELECT zustand FROM pv_befund WHERE site_id = ?", String.class, w.site()))
                .isEqualTo("behoben");
        assertThat(root.queryForObject("SELECT behoben_am IS NOT NULL FROM pv_befund WHERE site_id = ?",
                Boolean.class, w.site())).isTrue();
        WerteLeser.Lesung l = lies(w, "anlage.pv.wechselrichter_liefert_nichts", spaeter);
        assertThat(l.zustandswort()).isEqualTo("ok");
    }

    @Test
    void ohneAktuelleLageBewertetDerDienstNichtsUndDerLeserKenntKeinenWert() {
        Welt w = welt(true);
        lageIst("verzoegert");
        reihen(w, JETZT, AUSFALL_AB);

        lauf(w, JETZT);

        assertThat(root.queryForObject("SELECT count(*) FROM pv_befund WHERE site_id = ?", Integer.class, w.site()))
                .isZero();
        WerteLeser.Lesung l = lies(w, "anlage.pv.wechselrichter_liefert_nichts", JETZT);
        assertThat(l.bekannt()).as("eine Datenlücke ist keine Entwarnung").isFalse();
    }

    @Test
    void einAusfallInDerNachtIstKeinBefund() {
        Welt w = welt(true);
        lageIst("aktuell");
        Instant nachts = Instant.parse("2026-06-21T01:00:00Z"); // 03:00 Uhr Sommerzeit
        reihen(w, nachts, Instant.parse("2026-06-21T00:00:00Z"));

        lauf(w, nachts);

        assertThat(root.queryForObject("SELECT count(*) FROM pv_befund WHERE site_id = ?", Integer.class, w.site()))
                .isZero();
    }

    @Test
    void fremderMandantSiehtWederZeileNochAnlage() throws Exception {
        Welt a = welt(true);
        Welt b = welt(true);
        lageIst("aktuell");
        uhrAuf(JETZT);
        reihen(a, JETZT, AUSFALL_AB);
        lauf(a, JETZT);

        assertThat(ruf(b, a.site()).getResponse().getStatus()).as("fremde Anlage ist 404").isEqualTo(404);
        JdbcTemplate app = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), APP_USER, APP_PW));
        Long fremd = app.execute((java.sql.Connection c) -> {
            try (var st = c.createStatement()) {
                st.execute("SET app.tenant_id = '" + b.mandant() + "'");
                try (var rs = st.executeQuery("SELECT count(*) FROM pv_befund")) {
                    rs.next();
                    return rs.getLong(1);
                }
            }
        });
        assertThat(fremd).isZero();
        assertThat(root.queryForObject("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'pv_befund'",
                Boolean.class)).isTrue();
        assertThat(root.queryForObject("SELECT has_table_privilege(?, 'pv_befund', 'INSERT')", Boolean.class,
                APP_USER)).isTrue();
    }

    // ----------------------------------------------------------------------------------------------- Gerüst

    private WerteLeser.Lesung lies(Welt w, String wertart, Instant jetzt) {
        TenantContext.set(w.mandant());
        try {
            return leser.lese(katalog.eintrag(wertart), WerteLeser.Bezug.anlage(w.site()), jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private void lauf(Welt w, Instant jetzt) {
        TenantContext.set(w.mandant());
        try {
            dienst.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    private JsonNode einziger(Welt w) {
        try {
            MvcResult r = ruf(w, w.site());
            assertThat(r.getResponse().getStatus()).isEqualTo(200);
            JsonNode l = MAPPER.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8)).get("befunde");
            assertThat(l).hasSize(1);
            return l.get(0);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private MvcResult ruf(Welt w, UUID site) throws Exception {
        return mvc.perform(get("/api/v1/sites/" + site + "/pv-befunde").with(jwt().jwt(j -> {
            j.subject("sub-" + w.mandant());
            j.claim("preferred_username", "Alex Beispiel");
            j.claim("tenant_id", w.mandant().toString());
        }))).andReturn();
    }

    private Welt welt(boolean mitBox) {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name) VALUES (?) RETURNING id", UUID.class,
                "PV-Befund #" + nr);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, latitude, longitude, bidding_zone) "
                + "VALUES (?, ?, ?, ?, 'DE-LU') RETURNING id", UUID.class, t, "Hof Ammersdorf #" + nr, BREITE, LAENGE);
        String box = "VP-BEFUND-" + nr;
        root.update("INSERT INTO device (tenant_id, site_id, external_ref, kind, status) VALUES (?, ?, ?, "
                + "'gateway', 'claimed')", t, s, box);
        UUID mp1 = messpunkt(t, s, "Halle Nord");
        UUID mp2 = messpunkt(t, s, "Halle Süd");
        UUID e1 = einheit(t, s, "Halle Nord");
        UUID e2 = einheit(t, s, "Halle Süd");
        root.update("INSERT INTO einheit_geraet (tenant_id, einheit_id, measurement_point_id) VALUES (?, ?, ?)", t,
                e1, mp1);
        root.update("INSERT INTO einheit_geraet (tenant_id, einheit_id, measurement_point_id) VALUES (?, ?, ?)", t,
                e2, mp2);
        return new Welt(t, s, mp1, mp2, box);
    }

    private static UUID messpunkt(UUID t, UUID s, String label) {
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label) "
                + "VALUES (?, ?, 'pv-generation', ?) RETURNING id", UUID.class, t, s, label);
    }

    private static UUID einheit(UUID t, UUID s, String name) {
        return root.queryForObject("INSERT INTO register_einheit (tenant_id, site_id, art, bezeichnung, "
                + "inbetriebnahme, leistung_kwp, bestaetigt_am) VALUES (?, ?, 'pv', ?, '2020-01-01', ?, now()) "
                + "RETURNING id", UUID.class, t, s, name, KWP);
    }

    /**
     * Minutenwerte beider Wechselrichter von Tagesbeginn bis {@code bis}: ab {@code ausfallAb} liefert der zweite 0 kW.
     * Eine ältere Reihe bleibt liegen; ein zweiter Aufruf füllt nur die Minuten ab {@code ausfallAb} nach.
     */
    private void reihen(Welt w, Instant bis, Instant ausfallAb) {
        Instant von = bis.equals(JETZT) ? TAG_BEGINN : ausfallAb;
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            double kw = kw(m);
            boolean aus = bis.equals(JETZT) && !m.isBefore(ausfallAb);
            wert(w, w.wr1(), m, kw);
            wert(w, w.wr2(), m, aus ? 0.0 : kw);
        }
    }

    private static void wert(Welt w, UUID mp, Instant m, double kw) {
        root.update("INSERT INTO telemetry_v2 (time, tenant_id, site_id, device_id, entity_id, channel, value) "
                + "VALUES (?, ?, ?, (SELECT id FROM device WHERE site_id = ?), ?, 'pv_power_kw', ?)",
                Timestamp.from(m), w.mandant(), w.site(), w.site(), mp.toString(), kw);
    }

    /** Leistung eines gesunden 10-kWp-Dachs: 80 % der Nennleistung bei Sonne im Zenit, sonst nach der Sonnenhöhe. */
    private static double kw(Instant m) {
        double h = SonnenStand.hoehe(BREITE, LAENGE, m);
        return h <= 0 ? 0.0 : 0.8 * KWP * Math.sin(Math.toRadians(h));
    }

    private static double minutenKwh(Instant von, Instant bis) {
        double s = 0;
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            s += kw(m) / 60.0;
        }
        return s;
    }
}
