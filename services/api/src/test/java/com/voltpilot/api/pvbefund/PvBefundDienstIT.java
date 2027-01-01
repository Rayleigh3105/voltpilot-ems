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
import com.voltpilot.api.ueberwachung.UeberwachungsService;
import com.voltpilot.api.ueberwachung.WerteKatalog;
import com.voltpilot.api.ueberwachung.WerteLeser;
import com.voltpilot.api.web.dto.LageDto;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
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
 * der Befund. Die ausgelöste Meldung der Überwachung entwarnt erst dann, nie nach einer Datenlücke, der Nacht oder
 * ohne aktuelle Lage. Dazu: die Lage der Anlage ist die einzige Datenquelle (nicht „aktuell" heißt nicht bewerten),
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
    /** VOE-598 Kriterium 8, Vorgabe der freigegebenen Vorschau: Neukunden melden „liefert nichts“ nach 15 Minuten. */
    private static final int WARTEZEIT_S = 15 * 60;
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
        // VOE-598 Kriterium 4: Meldungen laufen nur bei eingeschalteter Prüfung. Ihr eigener Takt bleibt aus dem Test.
        registry.add("voltpilot.pv-befund.enabled", () -> "true");
        registry.add("voltpilot.pv-befund.initial-delay-ms", () -> "86400000");
    }

    @Autowired
    MockMvc mvc;
    @Autowired
    PvBefundDienst dienst;
    @Autowired
    PvBefundWerteLeser leser;
    @Autowired
    WerteKatalog katalog;
    @Autowired
    UeberwachungsService ueberwachung;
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
    }

    private void lageIst(String zustand) {
        when(lage.fuer(any())).thenReturn(new LageDto(zustand, JETZT, JETZT, JETZT, null, null, null, null, null));
    }

    @Test
    void ausfallMittagsWirdBefundMitVerlustUndMeldungNenntUrsachenUndWeg() {
        Welt w = welt(true);
        lageIst("aktuell");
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

        WerteLeser.Lesung l = lies(w, "pv.wechselrichter_liefert_nichts", JETZT);
        assertThat(l.bekannt()).isTrue();
        assertThat(l.zustandswort()).isEqualTo("liefert_nichts");
        assertThat(l.text()).contains("Halle Süd liefert seit dem 21.6., 10:30 Uhr nichts", "Bisher fehlen etwa",
                "Häufige Ursachen:", "#/anlage/" + w.site() + "/geraet/" + w.box());

        WerteLeser.Lesung ohne = lies(w, "pv.unter_erwartung", JETZT);
        assertThat(ohne.zustandswort()).as("die andere Art bleibt ok").isEqualTo("ok");
    }

    @Test
    void euroNutztDieErloesGrundlageDerErloesanzeige() {
        Welt w = welt(true);
        lageIst("aktuell");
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
        WerteLeser.Lesung l = lies(w, "pv.wechselrichter_liefert_nichts", spaeter);
        assertThat(l.zustandswort()).isEqualTo("ok");
    }

    /**
     * Absicht (Folgeauftrag zur falschen Entwarnung): eine ausgelöste Meldung entwarnt nur, wenn der Dienst den Befund
     * als behoben sieht - nie nach zwölf Stunden ohne Bewertung und nie, solange die Lage nicht „aktuell" ist
     * („Unbekannt hält"). Der ausgefallene Wechselrichter meldet nach dem Ausfall keine Werte mehr (Datenlücke), die
     * Nacht folgt; am nächsten Morgen liefert er wieder.
     */
    @Test
    void eineAusgeloesteMeldungEntwarntErstWennDerWechselrichterWiederLiefert() {
        Welt w = welt(true);
        lageIst("aktuell");
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);
        ueberwache(w, JETZT);
        ueberwache(w, JETZT.plusSeconds(WARTEZEIT_S));
        assertThat(meldung(w)).as("der Ausfall löst die Meldung aus").isEqualTo("aktiv");

        Instant mitternacht = Instant.parse("2026-06-21T22:00:00Z");
        nurNord(w, JETZT, mitternacht);
        for (Instant t = JETZT.plusSeconds(3600); !t.isAfter(mitternacht); t = t.plusSeconds(3600)) {
            lauf(w, t);
            ueberwache(w, t);
        }
        Instant zwoelfStundenSpaeter = JETZT.plusSeconds(12 * 3600 + 300);
        lauf(w, zwoelfStundenSpaeter);
        ueberwache(w, zwoelfStundenSpaeter);
        ueberwache(w, zwoelfStundenSpaeter.plusSeconds(660));
        assertThat(meldung(w)).as("keine Entwarnung nach einer Datenlücke und der Nacht").isEqualTo("aktiv");
        assertThat(befundZustand(w)).as("zwölf Stunden ohne Bewertung beheben nichts").isEqualTo("offen");
        assertThat(lies(w, "pv.wechselrichter_liefert_nichts", zwoelfStundenSpaeter).zustandswort())
                .isEqualTo("liefert_nichts");

        Instant morgen = Instant.parse("2026-06-22T07:00:00Z");
        reihen(w, morgen, mitternacht);
        lauf(w, morgen);
        assertThat(befundZustand(w)).as("der Wechselrichter liefert wieder").isEqualTo("behoben");

        lageIst("verzoegert");
        ueberwache(w, morgen);
        ueberwache(w, morgen.plusSeconds(660));
        assertThat(meldung(w)).as("ohne aktuelle Lage ist der Wert unbekannt, und Unbekannt hält").isEqualTo("aktiv");

        lageIst("aktuell");
        ueberwache(w, morgen.plusSeconds(720));
        ueberwache(w, morgen.plusSeconds(1380));
        assertThat(meldung(w)).as("erst die aktuelle Lage ohne offenen Befund entwarnt").isEqualTo("erledigt");
        assertThat(root.queryForObject("SELECT count(*) FROM alarm_verlauf v JOIN alarm a ON a.id = v.alarm_id "
                + "WHERE a.tenant_id = ? AND a.wertart = 'pv.wechselrichter_liefert_nichts' "
                + "AND v.art = 'wieder_normal'", Integer.class, w.mandant())).isEqualTo(1);
    }

    /**
     * Absicht (Folgeauftrag „PV-Befund schließt abends, wenn die Erwartung unter 10 % fällt"): der ausgefallene
     * Wechselrichter meldet weiter 0 kW, und die Schwester liefert am Abend und am frühen Morgen weniger als 10 % der
     * Nennleistung, während die Sonne noch über 5° steht. Das sagt nichts darüber, ob er wieder liefert: der Befund
     * bleibt offen, mit seinem Beginn vom Mittag, und die ausgelöste Meldung entwarnt nicht. Der Dienst läuft im Takt
     * der Produktion, alle 5 Minuten bis zum nächsten Morgen.
     */
    @Test
    void misstDieEinheitWeiter0KwBleibtDerBefundAuchBeiSinkenderErwartungOffen() {
        Welt w = welt(true);
        lageIst("aktuell");
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);
        ueberwache(w, JETZT);
        ueberwache(w, JETZT.plusSeconds(WARTEZEIT_S));
        assertThat(meldung(w)).as("der Ausfall löst die Meldung aus").isEqualTo("aktiv");

        Instant morgen = Instant.parse("2026-06-22T06:00:00Z");
        weiterNull(w, JETZT, morgen);
        for (Instant t = JETZT.plusSeconds(WARTEZEIT_S + 300); !t.isAfter(morgen); t = t.plusSeconds(300)) {
            lauf(w, t);
            ueberwache(w, t);
            assertThat(befundZustaende(w)).as("Befund um %s", t).isEqualTo("offen");
        }

        assertThat(Instant.parse(einziger(w).get("seit").asText())).as("der Beginn bleibt der Mittag des Ausfalls")
                .isEqualTo(AUSFALL_AB);
        assertThat(meldung(w)).as("keine Entwarnung am Abend").isEqualTo("aktiv");
        assertThat(root.queryForObject("SELECT count(*) FROM alarm_verlauf v JOIN alarm a ON a.id = v.alarm_id "
                + "WHERE a.tenant_id = ? AND a.wertart = 'pv.wechselrichter_liefert_nichts' "
                + "AND v.art = 'wieder_normal'", Integer.class, w.mandant())).isZero();
    }

    /**
     * Absicht (derselbe Folgeauftrag): misst die Einheit selbst wieder Strom, endet der Ausfall, auch wenn der Lauf
     * sonst nicht bewertet - hier eine geplante Abregelung zur Mittagszeit, während der Wechselrichter wieder läuft.
     */
    @Test
    void liefertDerWechselrichterWiederWaehrendDerPlanAbregeltEndetDerBefund() {
        Welt w = welt(true);
        lageIst("aktuell");
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);
        assertThat(befundZustand(w)).isEqualTo("offen");

        Instant spaeter = JETZT.plusSeconds(3600);
        reihen(w, spaeter, JETZT); // ab 10:00 UTC liefert er wieder
        root.update("INSERT INTO schedule (time, tenant_id, site_id, plan_id, generated_at, battery_kw, curtail_kw) "
                + "VALUES (?, ?, ?, ?, ?, 0, 4.0)", Timestamp.from(spaeter.minusSeconds(900)), w.mandant(), w.site(),
                UUID.randomUUID(), Timestamp.from(JETZT));
        lauf(w, spaeter);

        assertThat(befundZustand(w)).as("15 Minuten gemessener Strom beenden den Ausfall").isEqualTo("behoben");
    }

    /**
     * Absicht (Folgeauftrag „Kachel nennt bei mehrtägigem Ausfall das Datum", Entscheid: Verlust als Summe seit
     * Beginn): der Wechselrichter fällt am Mittag aus und meldet bis zum Mittag des nächsten Tages 0 kW. Kachel und
     * Meldung lesen dann den Verlust beider Tage, nicht nur den des zweiten, und der Satz der Meldung nennt den Tag
     * des Beginns. Der Dienst läuft im Takt der Produktion, alle 5 Minuten.
     */
    @Test
    void ueberNachtSummiertDerVerlustBeideTageUndDieMeldungNenntDenTag() {
        Welt w = welt(true);
        lageIst("aktuell");
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);

        Instant mittagDanach = Instant.parse("2026-06-22T10:00:00Z");
        weiterNull(w, JETZT, mittagDanach);
        for (Instant t = JETZT.plusSeconds(300); !t.isAfter(mittagDanach); t = t.plusSeconds(300)) {
            lauf(w, t);
        }

        JsonNode b = einziger(w);
        assertThat(Instant.parse(b.get("seit").asText())).as("der Beginn bleibt der Mittag des Ausfalls")
                .isEqualTo(AUSFALL_AB);
        double erwartet = verlustBeiErwartung(AUSFALL_AB, mittagDanach);
        assertThat(b.get("verlustKwh").asDouble()).as("Verlust vom 21.6. ab 10:30 Uhr plus 22.6. bis 12:00 Uhr")
                .isCloseTo(erwartet, within(0.01));

        WerteLeser.Lesung l = lies(w, "pv.wechselrichter_liefert_nichts", mittagDanach);
        assertThat(l.text()).contains("Halle Süd liefert seit dem 21.6., 10:30 Uhr nichts", "Bisher fehlen etwa");
    }

    /**
     * Absicht (derselbe Folgeauftrag und Entscheid): eine Wolke am Mittag senkt die Erwartung eine Viertelstunde lang
     * unter 10 % der Nennleistung. Der Befund bleibt offen, und seine Nichts-Strecke beginnt danach neu; der Verlust
     * vor der Wolke bleibt im Verlust seit Beginn, statt mit der neuen Strecke zu verschwinden.
     */
    @Test
    void eineWolkeAmMittagSetztDenVerlustSeitBeginnNichtZurueck() {
        Welt w = welt(true);
        lageIst("aktuell");
        reihen(w, JETZT, AUSFALL_AB);
        lauf(w, JETZT);

        Instant wolkeAb = Instant.parse("2026-06-21T10:20:00Z");
        Instant wolkeBis = Instant.parse("2026-06-21T10:35:00Z");
        Instant spaeter = Instant.parse("2026-06-21T11:00:00Z");
        weiterNull(w, JETZT, wolkeAb);
        wolke(w, wolkeAb, wolkeBis);
        weiterNull(w, wolkeBis, spaeter);
        for (Instant t = JETZT.plusSeconds(300); !t.isAfter(spaeter); t = t.plusSeconds(300)) {
            lauf(w, t);
        }

        JsonNode b = einziger(w);
        assertThat(Instant.parse(b.get("seit").asText())).as("der Beginn bleibt vor der Wolke").isEqualTo(AUSFALL_AB);
        double erwartet = verlustBeiErwartung(AUSFALL_AB, wolkeAb) + verlustBeiErwartung(wolkeBis, spaeter);
        assertThat(b.get("verlustKwh").asDouble()).as("Verlust vor und nach der Wolke, ohne die Wolke")
                .isCloseTo(erwartet, within(0.01));
    }

    @Test
    void ohneAktuelleLageBewertetDerDienstNichtsUndDerLeserKenntKeinenWert() {
        Welt w = welt(true);
        lageIst("verzoegert");
        reihen(w, JETZT, AUSFALL_AB);

        lauf(w, JETZT);

        assertThat(root.queryForObject("SELECT count(*) FROM pv_befund WHERE site_id = ?", Integer.class, w.site()))
                .isZero();
        WerteLeser.Lesung l = lies(w, "pv.wechselrichter_liefert_nichts", JETZT);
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

    private void ueberwache(Welt w, Instant jetzt) {
        TenantContext.set(w.mandant());
        try {
            ueberwachung.lauf(jetzt);
        } finally {
            TenantContext.clear();
        }
    }

    /** Der Zustand der Meldung „Wechselrichter liefert nichts"; {@code null}, solange keine ausgelöst ist. */
    private String meldung(Welt w) {
        return root.query("SELECT zustand FROM alarm WHERE tenant_id = ? "
                + "AND wertart = 'pv.wechselrichter_liefert_nichts'", (rs, i) -> rs.getString(1), w.mandant())
                .stream().findFirst().orElse(null);
    }

    private String befundZustand(Welt w) {
        return root.queryForObject("SELECT zustand FROM pv_befund WHERE site_id = ?", String.class, w.site());
    }

    /** Die Zustände aller Befunde der Anlage in der Reihenfolge ihres Beginns, mit Komma getrennt. */
    private String befundZustaende(Welt w) {
        return root.queryForObject("SELECT string_agg(zustand, ',' ORDER BY seit) FROM pv_befund WHERE site_id = ?",
                String.class, w.site());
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

    /** Minutenwerte nur des ersten Wechselrichters: der zweite meldet von {@code von} bis {@code bis} nichts mehr. */
    private void nurNord(Welt w, Instant von, Instant bis) {
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            wert(w, w.wr1(), m, kw(m));
        }
    }

    /** Minutenwerte beider Wechselrichter von {@code von} bis {@code bis}: der zweite meldet weiter 0 kW. */
    private void weiterNull(Welt w, Instant von, Instant bis) {
        List<Object[]> zeilen = new ArrayList<>();
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            zeilen.add(new Object[] {Timestamp.from(m), w.mandant(), w.site(), w.site(), w.wr1().toString(), kw(m)});
            zeilen.add(new Object[] {Timestamp.from(m), w.mandant(), w.site(), w.site(), w.wr2().toString(), 0.0});
        }
        root.batchUpdate(WERT_SQL, zeilen);
    }

    /** Minutenwerte unter einer Wolke: der erste Wechselrichter liefert 5 % der Nennleistung, der zweite 0 kW. */
    private void wolke(Welt w, Instant von, Instant bis) {
        List<Object[]> zeilen = new ArrayList<>();
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            zeilen.add(new Object[] {Timestamp.from(m), w.mandant(), w.site(), w.site(), w.wr1().toString(),
                    0.05 * KWP});
            zeilen.add(new Object[] {Timestamp.from(m), w.mandant(), w.site(), w.site(), w.wr2().toString(), 0.0});
        }
        root.batchUpdate(WERT_SQL, zeilen);
    }

    private static final String WERT_SQL = "INSERT INTO telemetry_v2 (time, tenant_id, site_id, device_id, entity_id, "
            + "channel, value) VALUES (?, ?, ?, (SELECT id FROM device WHERE site_id = ?), ?, 'pv_power_kw', ?)";

    private static void wert(Welt w, UUID mp, Instant m, double kw) {
        root.update(WERT_SQL, Timestamp.from(m), w.mandant(), w.site(), w.site(), mp.toString(), kw);
    }

    /** Leistung eines gesunden 10-kWp-Dachs: 80 % der Nennleistung bei Sonne im Zenit, sonst nach der Sonnenhöhe. */
    private static double kw(Instant m) {
        double h = SonnenStand.hoehe(BREITE, LAENGE, m);
        return h <= 0 ? 0.0 : 0.8 * KWP * Math.sin(Math.toRadians(h));
    }

    /**
     * Was ein gesundes Dach von {@code von} bis {@code bis} in den Fünfminutenfenstern lieferte, in denen es über 10 %
     * der Nennleistung lag - nur dort erwartet die Regel Strom von der ausgefallenen Schwester.
     */
    private static double verlustBeiErwartung(Instant von, Instant bis) {
        double s = 0;
        for (Instant f = von; f.isBefore(bis); f = f.plusSeconds(300)) {
            double kwh = minutenKwh(f, f.plusSeconds(300));
            if (kwh * 12 > 0.1 * KWP) {
                s += kwh;
            }
        }
        return s;
    }

    private static double minutenKwh(Instant von, Instant bis) {
        double s = 0;
        for (Instant m = von; m.isBefore(bis); m = m.plusSeconds(60)) {
            s += kw(m) / 60.0;
        }
        return s;
    }
}
