package com.voltpilot.api.strings;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.measurement.MeasurementCatalog;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.ueberwachung.MessreiheWerteLeser;
import com.voltpilot.api.ueberwachung.UeberwachungsService;
import com.voltpilot.api.ueberwachung.WerteKatalog;
import com.voltpilot.api.ueberwachung.WerteLeser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Strings und Anomalien von den gespeicherten Messwerten bis zu Route und Meldung. Absicht aus dem Auftrag: die Werte
 * liegen in {@code device_measurement_sample}, die Überwachung liest sie als Quelle, ein toter String meldet sich
 * sofort, nur Industrie bekommt das Modul. Die Ströme sind die gemessenen aus string-befund-vectors.json
 * („toter_eingang“), auf die letzten Tage verschoben und je Viertelstunde auf drei Fünfminutenwerte gelegt; die sechs
 * Strings stehen als {@code pv1} bis {@code pv6} eines Huawei, mit den im Vektor angenommenen 600 V.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class StringDienstIT {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String HUAWEI = "huawei_sun2000_luna";
    /** Der Tag, an dem Eingang 12 ausfällt, und der letzte Tag der Reihe. */
    private static final LocalDate AUSFALL = LocalDate.parse("2020-04-13");
    private static final LocalDate ENDE = LocalDate.parse("2020-04-18");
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
        registry.add("voltpilot.strings.enabled", () -> "true");
        registry.add("voltpilot.strings.initial-delay-ms", () -> "86400000");
    }

    @Autowired
    MockMvc mvc;
    @Autowired
    StringMessplan messplan;
    @Autowired
    StringDienst dienst;
    @Autowired
    MeasurementCatalog messpunkte;
    @Autowired
    UeberwachungsService ueberwachung;
    @Autowired
    MessreiheWerteLeser messreihe;
    @Autowired
    WerteKatalog katalog;

    private static JdbcTemplate root;

    private record Welt(UUID mandant, UUID site, UUID box, UUID wr) {}

    @BeforeAll
    static void verbinde() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    @Test
    void derMessplanWaehltNieMehrEingaengeAlsDasGeraetNennt() {
        Welt w = welt("CI");
        Instant jetzt = Instant.now();

        im(w, () -> messplan.abgleichen(jetzt));
        assertThat(ausgewaehlt(w)).containsExactlyInAnyOrder(HUAWEI + ".pv-string-count", HUAWEI + ".mppt-count");

        wert(w, HUAWEI + ".pv-string-count", jetzt.minusSeconds(60), 2);
        im(w, () -> messplan.abgleichen(jetzt));
        assertThat(ausgewaehlt(w)).containsExactlyInAnyOrder(HUAWEI + ".pv-string-count", HUAWEI + ".mppt-count",
                HUAWEI + ".pv1-voltage", HUAWEI + ".pv1-current", HUAWEI + ".pv2-voltage", HUAWEI + ".pv2-current");
    }

    @Test
    void jederPunktDesVertragsIstImKatalogLesbar() {
        StringVertrag v = StringVertrag.vertrag();
        for (String familie : v.komponentenFamilien()) {
            StringVertrag.Familie f = v.familie(familie);
            if (f == null) {
                continue;
            }
            List<String> punkte = new ArrayList<>(f.anzahl());
            punkte.add(f.punkt(f.spannung(), f.von()));
            punkte.add(f.punkt(f.strom(), f.von()));
            if (f.leistung() != null) {
                punkte.add(f.punkt(f.leistung(), f.von()));
            }
            for (String p : punkte) {
                assertThat(messpunkte.resolve(p)).as(p).isNotNull().matches(x -> x.readable());
            }
        }
    }

    @Test
    void zuhauseBekommtWederMesspunkteNochAnzeige() throws Exception {
        Welt w = welt("B2C");
        reihe(w, ENDE, null);

        im(w, () -> {
            messplan.abgleichen(Instant.now());
            dienst.lauf(Instant.now());
        });

        assertThat(ausgewaehlt(w)).isEmpty();
        assertThat(ruf(w, "/api/v1/sites/" + w.site() + "/strings").get("geraete")).isEmpty();
        assertThat(befunde(w)).isEmpty();
    }

    @Test
    void ausgefallenerStringWirdBefundAnzeigeUndMeldung() throws Exception {
        Welt w = welt("CI");
        reihe(w, ENDE, null);
        Instant jetzt = Instant.now();
        // Die letzten drei 5-Minuten-Fenster: die Werte vom Ausfalltag, 12:00 Uhr.
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        letzteFenster(w, ende, 4.03, 3.93, 4.13, 4.11, 3.86, 0.0);

        im(w, () -> dienst.lauf(jetzt));

        LocalDate seit = ende.minusSeconds(900).atZone(HistoryRange.ZONE).toLocalDate();
        assertThat(befunde(w)).containsExactly("6 offen " + seit + " 100.0");
        JsonNode g = ruf(w, "/api/v1/sites/" + w.site() + "/strings").get("geraete").get(0);
        assertThat(g.get("name").asText()).isEqualTo("Wechselrichter Halle 1");
        assertThat(g.get("wort").asText()).isEqualTo("String");
        assertThat(g.get("stand").asText()).isEqualTo("eingaenge");
        assertThat(g.get("eingaenge")).hasSize(6);
        assertThat(g.get("eingaenge").get(0).get("kw").asDouble()).isCloseTo(2.418,
                org.assertj.core.data.Offset.offset(0.001));
        assertThat(g.get("eingaenge").get(0).get("v").asDouble()).isEqualTo(600);
        assertThat(g.get("eingaenge").get(0).get("a").asDouble()).isEqualTo(4.03);
        assertThat(g.get("eingaenge").get(5).get("auffaellig").asBoolean()).isTrue();
        assertThat(g.get("eingaenge").get(5).get("art").asText()).isEqualTo("offen");
        JsonNode verlauf = g.get("befunde").get(0).get("verlauf");
        assertThat(verlauf).hasSize(7);
        assertThat(verlauf.get(5).get("prozent").asInt()).as("gestern lieferte er nichts").isZero();
        JsonNode hinweis = ruf(w, "/api/v1/strings/befunde").get("befunde").get(0);
        assertThat(hinweis.get("eingang").asInt()).isEqualTo(6);
        assertThat(hinweis.get("geraetId").asText()).isEqualTo("wr1");

        im(w, () -> {
            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(60));
        });
        assertThat(root.queryForList("SELECT wertart FROM alarm WHERE tenant_id = ?", String.class, w.mandant()))
                .contains("pv.string_auffaellig");

        im(w, () -> {
            WerteLeser.Lesung l = messreihe.lese(katalog.eintrag("geraet.messwert"),
                    WerteLeser.Bezug.komponente(w.wr(), "eingang_1_kw"), jetzt);
            assertThat(l.zahlenwert()).isCloseTo(2.418, org.assertj.core.data.Offset.offset(0.001));
        });
    }

    @Test
    void amAusfalltagMeldetSichDerToteStringSofort() {
        Welt w = welt("CI");
        LocalTime bis = LocalTime.of(12, 15);
        reihe(w, AUSFALL, bis);
        Instant jetzt = zeit(verschoben(AUSFALL, AUSFALL), bis);

        im(w, () -> dienst.lauf(jetzt));

        assertThat(befunde(w)).containsExactly("6 offen " + verschoben(AUSFALL, AUSFALL) + " 100.0");
    }

    @Test
    void stromNiedrigWirdHinweisUndKeineWarnung() {
        Welt w = welt("CI");
        LocalDate letzter = LocalDate.parse("2020-08-31");
        reiheMitSpannung(w, "strom_niedrig", letzter);
        // Ein Tag aus der ersten Fassung: ohne Strom und Spannung, der Lauf ergänzt ihn.
        LocalDate alt = verschoben(LocalDate.parse("2020-08-20"), letzter);
        root.update("INSERT INTO string_tag (tenant_id, site_id, entity_id, tag, energie, max_kw, fenster) "
                + "VALUES (?, ?, ?, ?, '{\"1\": 1}'::jsonb, 1, 1)", w.mandant(), w.site(), w.wr(), Date.valueOf(alt));
        Instant jetzt = Instant.now();

        im(w, () -> {
            dienst.lauf(jetzt);
            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(60));
        });

        // Eingang 5 ist der Wechselrichter 23 der Reihe: ab dem 28.08. ein Drittel weniger Strom.
        assertThat(befunde(w)).containsExactly("5 strom " + verschoben(LocalDate.parse("2020-08-28"), letzter) + " 33.8");
        assertThat(root.queryForObject("SELECT strom IS NOT NULL AND fenster > 1 FROM string_tag "
                + "WHERE entity_id = ? AND tag = ?", Boolean.class, w.wr(), Date.valueOf(alt))).isTrue();
        assertThat(root.queryForList("SELECT wertart FROM alarm WHERE tenant_id = ?", String.class, w.mandant()))
                .contains("pv.string_hinweis").doesNotContain("pv.string_auffaellig");
        assertThat(katalog.eintrag("pv.string_hinweis").vorschlag().schwere()).isEqualTo("hinweis");
    }

    /** Abregelung, Nacht, Frost und das Maximum des Wechselrichters ergeben nie einen Befund. */
    @Test
    void beiAbregelungNachtFrostUndAmMaximumWirdKeinAusfallGemeldet() {
        Instant jetzt = Instant.now();
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        double utc = (ende.getEpochSecond() % 86_400) / 3600.0;

        Welt abgeregelt = gelernteWelt(jetzt);
        root.update("INSERT INTO schedule (time, tenant_id, site_id, plan_id, generated_at, battery_kw, curtail_kw) "
                + "VALUES (?, ?, ?, ?, ?, 0, 4.0)", Timestamp.from(ende.minusSeconds(900)), abgeregelt.mandant(),
                abgeregelt.site(), UUID.randomUUID(), Timestamp.from(jetzt));
        Welt nacht = gelernteWelt(jetzt);
        lage(nacht, -utc * 15);
        Welt frost = gelernteWelt(jetzt);
        wetter(frost, ende.truncatedTo(ChronoUnit.HOURS).minusSeconds(7200), -2);
        Welt maximum = gelernteWelt(jetzt);
        Welt mittag = gelernteWelt(jetzt);
        lage(mittag, (12 - utc) * 15);

        for (Welt w : List.of(abgeregelt, nacht, frost, mittag)) {
            letzteFenster(w, ende, 4.03, 3.93, 4.13, 4.11, 3.86, 0.0);
        }
        // Zusammen 54 kW: mehr als je zuvor (höchstens 53 kW), der Wechselrichter läuft an seinem Höchstwert.
        letzteFenster(maximum, ende, 18.0, 18.0, 18.0, 18.0, 18.0, 0.0);
        for (Welt w : List.of(abgeregelt, nacht, frost, maximum, mittag)) {
            im(w, () -> dienst.lauf(jetzt));
        }

        assertThat(befunde(abgeregelt)).as("geplante Abregelung").isEmpty();
        assertThat(befunde(nacht)).as("Sonne unter 10 Grad").isEmpty();
        assertThat(befunde(frost)).as("Frost").isEmpty();
        assertThat(befunde(maximum)).as("am Maximum").isEmpty();
        assertThat(befunde(mittag)).as("Gegenprobe: bei hoher Sonne").hasSize(1);
    }

    @Test
    void dieNennleistungDerPvEinheitGehtVorDerAngabeAnDerKomponente() {
        Instant jetzt = Instant.now();
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        Welt w = gelernteWelt(jetzt);
        // 200 kWp an der Komponente: die rund 12 kW der Eingänge sind dann zu wenig Sonne.
        root.update("UPDATE measurement_point SET capacity_kwp = 200 WHERE id = ?", w.wr());
        letzteFenster(w, ende, 4.03, 3.93, 4.13, 4.11, 3.86, 0.0);
        im(w, () -> dienst.lauf(jetzt));
        assertThat(befunde(w)).isEmpty();

        UUID einheit = root.queryForObject("INSERT INTO register_einheit (tenant_id, site_id, art, bezeichnung, "
                + "inbetriebnahme, leistung_kwp, bestaetigt_am) VALUES (?, ?, 'pv', 'Halle 1', '2020-01-01', 30, "
                + "now()) RETURNING id", UUID.class, w.mandant(), w.site());
        root.update("INSERT INTO einheit_geraet (tenant_id, einheit_id, measurement_point_id) VALUES (?, ?, ?)",
                w.mandant(), einheit, w.wr());
        im(w, () -> dienst.lauf(jetzt));

        assertThat(befunde(w)).hasSize(1);
    }

    @Test
    void einBehobenerAusfallMeldetNichtsNeues() {
        Instant jetzt = Instant.now();
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        Welt w = gelernteWelt(jetzt);
        letzteFenster(w, ende, 4.03, 3.93, 4.13, 4.11, 3.86, 0.0);
        im(w, () -> {
            dienst.lauf(jetzt);
            ueberwachung.lauf(jetzt);
            ueberwachung.lauf(jetzt.plusSeconds(60));
        });

        // 15 Minuten später liefert er wieder, eine Stunde danach noch immer.
        for (long nach : new long[] {900, 4800}) {
            letzteFenster(w, ende.plusSeconds(nach), 4.03, 3.93, 4.13, 4.11, 3.86, 3.99);
            im(w, () -> {
                dienst.lauf(jetzt.plusSeconds(nach));
                ueberwachung.lauf(jetzt.plusSeconds(nach));
                ueberwachung.lauf(jetzt.plusSeconds(nach + 60));
            });
        }

        assertThat(befunde(w)).isEmpty();
        assertThat(root.queryForList("SELECT zustand FROM alarm WHERE tenant_id = ? AND wertart = "
                + "'pv.string_auffaellig'", String.class, w.mandant())).containsExactly("erledigt");
    }

    @Test
    void tageNachFrostZaehlenAuchFuerHinweiseNicht() {
        Welt w = welt("CI");
        LocalDate letzter = LocalDate.parse("2020-08-31");
        reiheMitSpannung(w, "strom_niedrig", letzter);
        for (int vor = 0; vor < 4; vor++) {
            LocalDate d = verschoben(letzter.minusDays(vor), letzter);
            wetter(w, zeit(d, LocalTime.MIDNIGHT), -1);
            wetter(w, zeit(d, LocalTime.NOON), -1);
        }

        im(w, () -> dienst.lauf(Instant.now()));

        assertThat(befunde(w)).isEmpty();
    }

    /** Ein über Monate toter String darf die Hinweise der anderen nicht abschalten. */
    @Test
    void nachLangemAusfallLernenDieAnderenAusDemAmAusfallFestgehaltenen() {
        Welt w = welt("CI");
        LocalDate letzter = LocalDate.parse("2020-08-31");
        reiheMitSpannung(w, "strom_niedrig", letzter);
        String gleich = "{\"1\":0.2,\"2\":0.2,\"3\":0.2,\"4\":0.2,\"5\":0.2,\"6\":0.2}";
        // Eingang 6 ist seit 100 Tagen offen: kein Tag ist frei zum Lernen.
        root.update("INSERT INTO string_befund (tenant_id, site_id, entity_id, eingang, art, seit, bewertet_am, "
                + "defizit_pct, anteile, strom_anteile, spannung_anteile) VALUES (?, ?, ?, 6, 'offen', ?, now(), 100, "
                + "?::jsonb, ?::jsonb, ?::jsonb)", w.mandant(), w.site(), w.wr(),
                Timestamp.from(Instant.now().minus(Duration.ofDays(100))), gleich, gleich, gleich);

        im(w, () -> dienst.lauf(Instant.now()));

        assertThat(befunde(w)).anyMatch(b -> b.startsWith("5 strom "));
    }

    @Test
    void einAusfallInDenErstenTagenHaeltKeineAnteileFuerHinweiseFest() {
        Instant jetzt = Instant.now();
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        Welt w = welt("CI");
        // Die vier Tage vor dem Ausfall: weniger als die sieben, ab denen ein Anteil gelernt ist.
        reihe(w, AUSFALL.minusDays(2), null);
        root.update("DELETE FROM device_measurement_sample WHERE entity_id = ? AND time < ?", w.wr(),
                Timestamp.from(zeit(verschoben(AUSFALL.minusDays(5), AUSFALL), LocalTime.MIDNIGHT)));
        im(w, () -> dienst.lauf(jetzt));
        letzteFenster(w, ende, 4.03, 3.93, 4.13, 4.11, 3.86, 0.0);

        im(w, () -> dienst.lauf(jetzt));

        assertThat(befunde(w)).hasSize(1);
        assertThat(root.queryForObject("SELECT strom_anteile::text || spannung_anteile::text FROM string_befund "
                + "WHERE entity_id = ?", String.class, w.wr())).isEqualTo("{}{}");
    }

    @Test
    void einEinzigerAngeschlossenerEingangBleibtOhneFrischeWerteSichtbar() throws Exception {
        Welt w = welt("CI");
        reihe(w, ENDE, null);
        // Nur an Eingang 1 hängen Module; die anderen melden immer 0 A.
        root.update("UPDATE device_measurement_sample SET raw_numeric = 0, decoded_numeric = 0 WHERE entity_id = ? "
                + "AND point_key ~ 'pv[2-6]-current$'", w.wr());
        im(w, () -> dienst.lauf(Instant.now()));
        String pfad = "/api/v1/sites/" + w.site() + "/strings";

        assertThat(ruf(w, pfad).get("geraete").get(0).get("eingaenge").findValues("nr"))
                .extracting(JsonNode::asInt).containsExactly(1);

        // Nachts: frische Werte, alle 0.
        stroeme(w, Instant.now().minusSeconds(60), 0, 0, 0, 0, 0, 0);

        assertThat(ruf(w, pfad).get("geraete").get(0).get("eingaenge").findValues("nr"))
                .extracting(JsonNode::asInt).containsExactly(1);
    }

    /** Unbekannt ist keine Null: ein fehlender Spannungswert darf keinen Ausfall melden, gemessene 0 V schon. */
    @Test
    void ohneSpannungswertGibtEsKeinenBefundMitNullVoltDenKurzschluss() {
        Instant jetzt = Instant.now();
        Instant ende = jetzt.minusSeconds(jetzt.getEpochSecond() % 300);
        Welt w = gelernteWelt(jetzt);
        double[] ampere = {4.03, 3.93, 4.13, 4.11, 3.86};
        letzteFenster(w, ende, ampere);
        for (long vor : new long[] {660, 360, 60}) {
            wert(w, HUAWEI + ".pv6-current", ende.minusSeconds(vor), 0);
        }

        im(w, () -> dienst.lauf(jetzt));

        assertThat(befunde(w)).isEmpty();

        for (long vor : new long[] {660, 360, 60}) {
            wert(w, HUAWEI + ".pv6-voltage", ende.minusSeconds(vor), 0);
        }
        im(w, () -> dienst.lauf(jetzt));

        LocalDate seit = ende.minusSeconds(900).atZone(HistoryRange.ZONE).toLocalDate();
        assertThat(befunde(w)).containsExactly("6 kurzschluss " + seit + " 100.0");
    }

    @Test
    void fremdeAnlageIstNichtLesbar() throws Exception {
        Welt a = welt("CI");
        Welt b = welt("CI");

        assertThat(antwort(b, "/api/v1/sites/" + a.site() + "/strings").getResponse().getStatus()).isEqualTo(404);
    }

    // ----------------------------------------------------------------------------------------------- Gerüst

    private Welt welt(String segment) {
        int nr = NR.incrementAndGet();
        UUID t = root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, ?) RETURNING id", UUID.class,
                "Strings #" + nr, segment);
        UUID s = root.queryForObject("INSERT INTO site (tenant_id, name, bidding_zone) VALUES (?, ?, 'DE-LU') "
                + "RETURNING id", UUID.class, t, "Werk Ahrenberg #" + nr);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, kind, status) "
                + "VALUES (?, ?, ?, 'gateway', 'claimed') RETURNING id", UUID.class, t, s, "VP-STRING-" + nr);
        UUID wr = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, device_id, role, label, "
                + "family, edge_source_id) VALUES (?, ?, ?, 'pv-generation', 'Wechselrichter Halle 1', ?, 'wr1') "
                + "RETURNING id", UUID.class, t, s, box, HUAWEI);
        return new Welt(t, s, box, wr);
    }

    /** Ein Industriekunde, dessen Eingänge bis gestern gelernt sind; die letzten Minuten fehlen noch. */
    private Welt gelernteWelt(Instant jetzt) {
        Welt w = welt("CI");
        reihe(w, ENDE, null);
        im(w, () -> dienst.lauf(jetzt));
        return w;
    }

    /** Die letzten drei 5-Minuten-Fenster vor {@code ende}. */
    private void letzteFenster(Welt w, Instant ende, double... ampere) {
        for (long vor : new long[] {660, 360, 60}) {
            stroeme(w, ende.minusSeconds(vor), ampere);
        }
    }

    private void lage(Welt w, double laenge) {
        root.update("UPDATE site SET latitude = 0, longitude = ? WHERE id = ?",
                ((laenge % 360) + 540) % 360 - 180, w.site());
    }

    private void wetter(Welt w, Instant stunde, double grad) {
        root.update("INSERT INTO weather_forecast (time, tenant_id, site_id, run_at, temperature_c) "
                + "VALUES (?, ?, ?, now(), ?)", Timestamp.from(stunde), w.mandant(), w.site(), grad);
    }

    /** Die Reihenfolge der sechs Eingänge: die Strings 05 bis 08, 11 und 12 des Sammelkastens. */
    private void reihe(Welt w, LocalDate letzterTag, LocalTime letzteUhr) {
        List<Object[]> zeilen = new ArrayList<>();
        try {
            JsonNode faelle = MAPPER.readTree(Files.readString(
                    Path.of("../../docs/contracts/v2/string-befund-vectors.json"))).get("faelle");
            for (JsonNode f : faelle) {
                if (!"toter_eingang".equals(f.get("name").asText())) {
                    continue;
                }
                for (JsonNode tag : f.get("tage")) {
                    LocalDate original = LocalDate.parse(tag.get("tag").asText());
                    if (original.isAfter(letzterTag)) {
                        continue;
                    }
                    LocalDate d = verschoben(original, letzterTag.equals(ENDE) ? ENDE : AUSFALL);
                    for (JsonNode x : tag.get("fenster")) {
                        LocalTime uhr = LocalTime.parse(x.get(0).asText());
                        if (original.equals(letzterTag) && letzteUhr != null && !uhr.isBefore(letzteUhr)) {
                            continue;
                        }
                        for (int drittel = 0; drittel < 3; drittel++) {
                            Instant m = zeit(d, uhr).plusSeconds(300L * drittel);
                            for (int n = 1; n <= 6; n++) {
                                zeilen.add(zeile(w, HUAWEI + ".pv" + n + "-voltage", m, 600));
                                zeilen.add(zeile(w, HUAWEI + ".pv" + n + "-current", m, x.get(n).asDouble()));
                            }
                        }
                    }
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        root.batchUpdate(WERT, zeilen);
        wert(w, HUAWEI + ".pv-string-count", Instant.now().minusSeconds(60), 6);
    }

    /** Sechs gemessene Eingänge mit Spannung als Strings 1 bis 6, der letzte Tag der Reihe ist gestern. */
    private void reiheMitSpannung(Welt w, String name, LocalDate letzter) {
        List<Object[]> zeilen = new ArrayList<>();
        try {
            for (JsonNode f : MAPPER.readTree(Files.readString(
                    Path.of("../../docs/contracts/v2/string-spannung-vectors.json"))).get("faelle")) {
                if (!name.equals(f.get("name").asText())) {
                    continue;
                }
                for (JsonNode tag : f.get("tage")) {
                    LocalDate d = verschoben(LocalDate.parse(tag.get("tag").asText()), letzter);
                    for (JsonNode x : tag.get("fenster")) {
                        for (int drittel = 0; drittel < 3; drittel++) {
                            Instant m = zeit(d, LocalTime.parse(x.get(0).asText())).plusSeconds(300L * drittel);
                            for (int n = 1; n <= 6; n++) {
                                zeilen.add(zeile(w, HUAWEI + ".pv" + n + "-voltage", m, x.get(2 * n - 1).asDouble()));
                                zeilen.add(zeile(w, HUAWEI + ".pv" + n + "-current", m, x.get(2 * n).asDouble()));
                            }
                        }
                    }
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        root.batchUpdate(WERT, zeilen);
        wert(w, HUAWEI + ".pv-string-count", Instant.now().minusSeconds(60), 6);
    }

    /** Verschiebt so, dass der Bezugstag gestern ist: die Rohwerte leben 90 Tage. */
    private static LocalDate verschoben(LocalDate original, LocalDate bezug) {
        return LocalDate.now(HistoryRange.ZONE).minusDays(1 + ChronoUnit.DAYS.between(original, bezug));
    }

    private static Instant zeit(LocalDate d, LocalTime t) {
        return d.atTime(t).atZone(HistoryRange.ZONE).toInstant();
    }

    private void stroeme(Welt w, Instant m, double... ampere) {
        for (int n = 1; n <= ampere.length; n++) {
            wert(w, HUAWEI + ".pv" + n + "-voltage", m, 600);
            wert(w, HUAWEI + ".pv" + n + "-current", m, ampere[n - 1]);
        }
    }

    private static final String WERT = "INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, "
            + "device_id, entity_id, point_key, raw_numeric, decoded_numeric, quality, catalog_version, "
            + "edge_sequence, aggregation_kind, long_term_cadence_s, gap, dropped_samples) "
            + "VALUES (?, now(), ?, ?, ?, ?, ?, ?, ?, 'good', '2026.12.18.1', ?, 'gauge', 300, false, 0)";
    private static final AtomicInteger FOLGE = new AtomicInteger();

    private static Object[] zeile(Welt w, String punkt, Instant m, double v) {
        return new Object[] {Timestamp.from(m), w.mandant(), w.site(), w.box(), w.wr(), punkt, v, v,
                FOLGE.incrementAndGet()};
    }

    private void wert(Welt w, String punkt, Instant m, double v) {
        root.update(WERT, zeile(w, punkt, m, v));
    }

    private void im(Welt w, Runnable r) {
        TenantContext.set(w.mandant());
        try {
            r.run();
        } finally {
            TenantContext.clear();
        }
    }

    private List<String> ausgewaehlt(Welt w) {
        return root.queryForList("SELECT point_key FROM device_measurement_selection WHERE device_id = ? "
                + "AND enabled", String.class, w.box());
    }

    private List<String> befunde(Welt w) {
        return root.query("SELECT eingang, art, seit, defizit_pct FROM string_befund WHERE entity_id = ? "
                + "AND zustand = 'offen' ORDER BY eingang", (rs, i) -> rs.getInt(1) + " " + rs.getString(2) + " "
                        + rs.getTimestamp(3).toInstant().atZone(HistoryRange.ZONE).toLocalDate() + " "
                        + rs.getBigDecimal(4), w.wr());
    }

    private JsonNode ruf(Welt w, String pfad) throws Exception {
        MvcResult r = antwort(w, pfad);
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        return MAPPER.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private MvcResult antwort(Welt w, String pfad) throws Exception {
        return mvc.perform(get(pfad).with(jwt().jwt(j -> {
            j.subject("sub-" + w.mandant());
            j.claim("preferred_username", "Alex Beispiel");
            j.claim("tenant_id", w.mandant().toString());
        }))).andReturn();
    }
}
