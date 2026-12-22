package com.voltpilot.api.erzeuger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.forecast.ForecastModelService;
import com.voltpilot.api.history.Ereignisse;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.history.HistoryService;
import com.voltpilot.api.optimizer.OptimizerDiagnosticsService;
import com.voltpilot.api.repo.HistoryRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.AnteilVerlustRepository;
import com.voltpilot.api.web.dto.AnlagensteuerungDto;
import com.voltpilot.api.web.dto.ErzeugerVorgabenDto;
import com.voltpilot.api.web.dto.HistoryDto;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * UEMS EZ-7 gegen die echte Datenbank, als Laufzeitrolle {@code voltpilot_app} unter RLS: der Vorgaben-Läufer leitet
 * aus gespeicherten Werten einer Gore-Steuerung (Simulator-Fall E1) die Netzbetreiber-Vorgabe ab — genau datiert,
 * mit Schätzung aus der PV-Prognose —, ein zweiter Lauf ändert nichts, ein späterer setzt nahtlos fort und meldet
 * die weiteren Wechsel einer Datenlücke; die Routen lesen Chronik, Detail, Zählung, heute und CSV, ein fremder
 * Mandant sieht nichts, und beide Protokoll-Tabellen behalten zehn Jahre.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest
@ActiveProfiles("local")
class VorgabenDbTest {
    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", () -> "voltpilot_app");
        r.add("spring.datasource.password", () -> "vorgaben_test_pw");
        r.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        r.add("spring.flyway.user", POSTGRES::getUsername);
        r.add("spring.flyway.password", POSTGRES::getPassword);
        r.add("spring.flyway.placeholders.appDbUser", () -> "voltpilot_app");
        r.add("spring.flyway.placeholders.appDbPassword", () -> "vorgaben_test_pw");
        r.add("spring.flyway.placeholders.adminDbPassword", () -> "vorgaben_admin_pw");
        r.add("voltpilot.admin-datasource.password", () -> "vorgaben_admin_pw");
    }

    @Autowired AnlagensteuerungService anlagen;
    @Autowired VorgabenService vorgaben;
    @Autowired VorgabenRepository vorgabenRepo;
    @Autowired VorgabenLaufRepository laufRepo;
    @Autowired PlatformTransactionManager transaktionen;
    @Autowired ObjectMapper json;
    @Autowired ForecastModelService modelle;
    @Autowired AnteilVerlustRepository prognosen;
    @Autowired OptimizerDiagnosticsService preise;
    @Autowired HistoryRepository boerse;
    @Autowired HistoryService historie;
    @Autowired @Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc;
    @Autowired JdbcTemplate appJdbc;
    static JdbcTemplate root;

    @BeforeAll static void start() {
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    record Welt(UUID tenant, UUID site, UUID box, UUID quelle) {}

    private static Welt welt(String name) {
        UUID tenant = root.queryForObject("INSERT INTO tenant(name) VALUES (?) RETURNING id", UUID.class, name);
        UUID site = root.queryForObject("INSERT INTO site(tenant_id,name) VALUES (?, 'Gore') RETURNING id",
                UUID.class, tenant);
        UUID box = root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref, supports, "
                + "supports_reported_at) VALUES (?, ?, ?, '[\"erzeuger_registerbild\"]'::jsonb, now()) RETURNING id",
                UUID.class, tenant, site, "edge-" + name.toLowerCase().replaceAll("[^a-z0-9]", ""));
        UUID quelle = root.queryForObject("INSERT INTO data_source (tenant_id, site_id, kennzeichen, protokoll, adresse, "
                + "geraete_ids, kadenz_s) VALUES (?, ?, 'DQ-1', 'modbus_tcp', '192.168.1.50:503', '{1}', 5) RETURNING id",
                UUID.class, tenant, site);
        root.update("INSERT INTO data_source_assignment (tenant_id, data_source_id, device_id, protokoll, adresse, "
                + "effective_from) SELECT d.tenant_id, d.id, ?, d.protokoll, d.adresse, "
                + "date_trunc('minute', now()) - interval '1 day' FROM data_source d WHERE d.id = ?", box, quelle);
        return new Welt(tenant, site, box, quelle);
    }

    private static <T> T als(UUID tenant, Supplier<T> was) {
        TenantContext.set(tenant);
        try {
            return was.get();
        } finally {
            TenantContext.clear();
        }
    }

    private VorgabenLaeufer laeufer() {
        return new VorgabenLaeufer(adminJdbc, laufRepo, transaktionen, json, modelle, prognosen, preise, boerse);
    }

    /** Eine Gore-Steuerung (PV, drei Wechselrichter), deren Bindung seit drei Stunden gilt. */
    private AnlagensteuerungDto.Anlagensteuerung gore(Welt w) {
        List<AnlagensteuerungDto.NeueEinheit> einheiten = new ArrayList<>();
        for (int te = 1; te <= 3; te++) {
            einheiten.add(new AnlagensteuerungDto.NeueEinheit(te, "pv_wechselrichter", "WR " + te, null, null,
                    new BigDecimal("125"), null));
        }
        AnlagensteuerungDto.Anlagensteuerung s = als(w.tenant(), () -> anlagen.anlegen(w.site(),
                new AnlagensteuerungDto.Anlegen(w.quelle(), 1, "Anlagensteuerung Gore", "WAGO", "PFC200 750-8212",
                        null, null, null, "pv", null, null, null, null, einheiten, null), "sub-einrichter"));
        // Die Wechselgrenze (uems_wechsel_grenze) lässt nur künftige Wechsel berichtigen; der Test datiert die
        // Bindung zurück, damit es schon gespeicherte Werte gibt — ohne Trigger, in derselben Sitzung.
        root.execute("SET session_replication_role = replica; UPDATE geraet_komponente "
                + "SET gueltig_ab = gueltig_ab - interval '3 hours' WHERE geraet_id = '" + s.geraetId() + "'; "
                + "SET session_replication_role = origin");
        return s;
    }

    /** Gore E1: Netzbetreiber 60 % über Fernwirktechnik, bindet; drei Wechselrichter folgen. */
    private static Map<String, Number> goreBild() {
        Map<String, Number> w = new LinkedHashMap<>();
        w.put("erzeuger.a.a_gueltig", 9);
        w.put("erzeuger.a.p_erzeugung_w", 158400);
        w.put("erzeuger.a.p_installiert_kw", 265);
        w.put("erzeuger.nb.n_kanal", 3);
        w.put("erzeuger.nb.n_bits", 7);
        w.put("erzeuger.nb.n_p_prozent", 60.0);
        w.put("erzeuger.nb.n_seit_s", 340);
        w.put("erzeuger.nb.n_zaehler", 17);
        w.put("erzeuger.dv.d_kanal", 0);
        w.put("erzeuger.dv.d_bits", 0);
        w.put("erzeuger.wirkung.quelle_p", 1);
        w.put("erzeuger.wirkung.s_bits", 3);
        w.put("erzeuger.wirkung.p_grenze_w", 159000);
        for (int te = 1; te <= 3; te++) {
            w.put("erzeuger.te[" + te + "].t_zustand", 3);
            w.put("erzeuger.te[" + te + "].t_bits", 3);
            w.put("erzeuger.te[" + te + "].t_nenn_kw", 125);
            w.put("erzeuger.te[" + te + "].t_p_ist_w", 52800);
            w.put("erzeuger.te[" + te + "].t_p_soll_w", 53000);
        }
        return w;
    }

    private static Map<String, Number> mit(Map<String, Number> basis, Object... paare) {
        Map<String, Number> w = new LinkedHashMap<>(basis);
        for (int i = 0; i < paare.length; i += 2) {
            w.put((String) paare[i], (Number) paare[i + 1]);
        }
        return w;
    }

    /** Eine Lesung als Proben der Komponente; Prozent und cos φ roh mit Faktor wie im Katalog. */
    private static void lesung(Welt w, UUID entity, Instant t, Map<String, Number> werte) {
        List<Object[]> zeilen = new ArrayList<>();
        werte.forEach((punkt, wert) -> {
            BigDecimal decoded = new BigDecimal(wert.toString());
            BigDecimal raw = punkt.endsWith("n_p_prozent") ? decoded.movePointRight(1) : decoded;
            zeilen.add(new Object[] {Timestamp.from(t), w.tenant(), w.site(), w.box(), entity, punkt, raw, decoded});
        });
        root.batchUpdate("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, "
                + "aggregation_kind, long_term_cadence_s) VALUES (?, now(), ?, ?, ?, ?, ?, ?, ?, 'good', "
                + "'2026.10.21.1', 1, 'gauge', 300)", zeilen);
    }

    @Test
    void derLaeuferLeitetGoreAbIstIdempotentSetztFortUndDieRoutenLesenEs() {
        Welt w = welt("Vorgaben-Gore");
        AnlagensteuerungDto.Anlagensteuerung s = gore(w);
        UUID entity = s.entityId();
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.MINUTES).minus(60, ChronoUnit.MINUTES);
        // Die PV-Prognose der Anlage: 200 kW, ausgegeben am Vortag.
        for (int v = -2; v < 9; v++) {
            Instant slot = t0.truncatedTo(ChronoUnit.HOURS).plus(15L * v, ChronoUnit.MINUTES);
            root.update("INSERT INTO forecast (time, tenant_id, site_id, kind, model, value_kw, run_at, horizon_min, "
                    + "method) VALUES (?, ?, ?, 'pv', 'pv-physical', 200, ?, 1440, 'test')", Timestamp.from(slot),
                    w.tenant(), w.site(), Timestamp.from(slot.minus(1, ChronoUnit.DAYS)));
        }
        // Fünf Minuten 60 %, dann hebt der Netzbetreiber auf 100 % an (n_zaehler 17 → 18, n_seit_s ab 0).
        Map<String, Number> frei = mit(goreBild(), "erzeuger.nb.n_bits", 3, "erzeuger.nb.n_p_prozent", 100.0,
                "erzeuger.nb.n_zaehler", 18, "erzeuger.wirkung.quelle_p", 0, "erzeuger.a.p_erzeugung_w", 162000);
        for (int sek = 0; sek < 600; sek += 5) {
            Map<String, Number> bild = sek < 300 ? mit(goreBild(), "erzeuger.nb.n_seit_s", 340 + sek)
                    : mit(frei, "erzeuger.nb.n_seit_s", sek - 300);
            lesung(w, entity, t0.plusSeconds(sek), bild);
        }

        VorgabenLaeufer laeufer = laeufer();
        laeufer.lauf(Instant.now());

        ErzeugerVorgabenDto.Chronik c1 = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null));
        assertThat(c1.vorgaben()).singleElement().satisfies(v -> {
            assertThat(v.urheber()).isEqualTo("netzbetreiber");
            assertThat(v.art()).isEqualTo("p_begrenzung");
            assertThat(v.teNr()).isNull();
            assertThat(v.beginn().toInstant()).isEqualTo(t0.minusSeconds(340));
            assertThat(v.beginnGenau()).isTrue();
            assertThat(v.ende().toInstant()).isEqualTo(t0.plusSeconds(300));
            assertThat(v.endeGenau()).isTrue();
            assertThat(v.vorgabeProzent()).isEqualByComparingTo("60");
            assertThat(v.vorgabeW()).isEqualByComparingTo("159000");
            assertThat(v.kanal()).isEqualTo("fernwirktechnik");
            assertThat(v.bindung()).isEqualTo("bindend");
            assertThat(v.zaehlerBeginn()).isEqualTo(17);
            assertThat(v.zaehlerEnde()).isEqualTo(18);
            assertThat(v.methode()).isEqualTo("pv_prognose");
            // (200 − 158,4) kW über die 300 s, in denen der Netzbetreiber band.
            assertThat(v.energieKwh()).isEqualByComparingTo("3.467");
            // Dieselbe Grundlage wie die Erlösanzeige: Eigenverbrauch ohne Inbetriebnahme = Börsenpreis je
            // Viertelstunde (die Dev-Seeds legen ihn für DE-LU an).
            assertThat(v.wertEur()).isEqualByComparingTo(erwarteterWert(t0, 300, 200000 - 158400));
            assertThat(v.unvollstaendig()).as("vor der ersten Lesung fehlt, was geschah").isTrue();
        });
        assertThat(c1.verarbeitetBis().toInstant()).isEqualTo(t0.plusSeconds(595));
        UUID erste = c1.vorgaben().get(0).id();

        // Ein zweiter Lauf ohne neue Werte ändert nichts.
        laeufer.lauf(Instant.now());
        assertThat(root.queryForObject("SELECT count(*) FROM erzeuger_vorgabe WHERE site_id = ?", Integer.class,
                w.site())).isEqualTo(1);

        // Weiter: ab 11 min begrenzt der Netzbetreiber auf 50 %, ab 12 min fehlen acht Minuten, danach ist die
        // Grenze aufgehoben und n_zaehler steht vier weiter — drei Wechsel sah niemand.
        for (int sek = 600; sek < 720; sek += 5) {
            Map<String, Number> bild = sek < 660 ? mit(frei, "erzeuger.nb.n_seit_s", sek - 300)
                    : mit(goreBild(), "erzeuger.nb.n_p_prozent", 50.0, "erzeuger.nb.n_seit_s", sek - 660,
                            "erzeuger.nb.n_zaehler", 19);
            lesung(w, entity, t0.plusSeconds(sek), bild);
        }
        for (int sek = 1200; sek < 1260; sek += 5) {
            lesung(w, entity, t0.plusSeconds(sek), mit(frei, "erzeuger.nb.n_seit_s", sek - 1170,
                    "erzeuger.nb.n_zaehler", 23));
        }
        laeufer.lauf(Instant.now());

        ErzeugerVorgabenDto.Chronik c2 = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null));
        assertThat(c2.vorgaben()).hasSize(2);
        assertThat(c2.vorgaben().get(0).id()).isEqualTo(erste);
        ErzeugerVorgabenDto.Vorgabe zweite = c2.vorgaben().get(1);
        assertThat(zweite.beginn().toInstant()).isEqualTo(t0.plusSeconds(660));
        assertThat(zweite.vorgabeProzent()).isEqualByComparingTo("50");
        // Das Ende liegt in der Lücke: genau aus n_seit_s, aber unvollständig belegt.
        assertThat(zweite.ende().toInstant()).isEqualTo(t0.plusSeconds(1170));
        assertThat(zweite.endeGenau()).isTrue();
        assertThat(zweite.unvollstaendig()).isTrue();
        assertThat(c2.luecken()).singleElement().satisfies(l -> {
            assertThat(l.urheber()).isEqualTo("netzbetreiber");
            assertThat(l.beginn().toInstant()).isEqualTo(t0.plusSeconds(715));
            assertThat(l.ende().toInstant()).isEqualTo(t0.plusSeconds(1200));
            assertThat(l.weitereWechsel()).isEqualTo(3);
            assertThat(l.zaehlerVorher()).isEqualTo(19);
            assertThat(l.zaehlerNachher()).isEqualTo(23);
        });

        // Detail: Rohsignale am Beginn und Ende in der Sprache des Bilds, dazu die Proben ihres Zeitraums.
        ErzeugerVorgabenDto.Detail d = als(w.tenant(), () -> vorgaben.detail(w.site(), erste));
        assertThat(d.rohBeginn()).filteredOn(r -> r.feld().equals("n_bits")).singleElement()
                .satisfies(r -> assertThat(r.bits()).extracting(AnlagensteuerungDto.Bit::wort)
                        .containsExactly("vorgabe_gueltig", "verbindung_steht", "wirkleistung_begrenzt"));
        assertThat(d.rohEnde()).filteredOn(r -> r.feld().equals("quelle_p")).singleElement()
                .satisfies(r -> assertThat(r.wort()).isEqualTo("keine_grenze"));
        assertThat(d.signale()).isNotEmpty();
        assertThat(d.signale()).allSatisfy(x -> assertThat(x.pointKey()).startsWith("erzeuger."));

        // Zählung je Tag und „heute“ (nur, wenn die Werte heute in Berlin liegen — nicht kurz nach Mitternacht).
        LocalDate tag = t0.atZone(VorgabenAbleitung.ZONE).toLocalDate();
        boolean einTag = t0.minusSeconds(340).atZone(VorgabenAbleitung.ZONE).toLocalDate().equals(tag)
                && t0.plusSeconds(1260).atZone(VorgabenAbleitung.ZONE).toLocalDate().equals(tag);
        ErzeugerVorgabenDto.Zaehlung z = als(w.tenant(), () -> vorgaben.zaehlung(w.site(), "tag", tag.toString(),
                tag.toString()));
        // Über Mitternacht zählt der Tag eine statt zwei Vorgaben, je nachdem, wo Mitternacht zwischen den beiden liegt.
        if (einTag) {
            assertThat(z.abschnitte()).singleElement().satisfies(a -> {
                assertThat(a.gruppen()).singleElement().satisfies(g -> {
                    assertThat(g.urheber()).isEqualTo("netzbetreiber");
                    assertThat(g.anzahl()).isEqualTo(2);
                    // 340 s vor t0 bis 300 s danach, dann 660 s bis 1170 s.
                    assertThat(g.dauerS()).isEqualTo(640 + 510);
                    assertThat(g.energieKwh()).isNotNull();
                });
                assertThat(a.jeUrheber()).singleElement().satisfies(u -> assertThat(u.anzahl()).isEqualTo(2));
            });
        }
        if (einTag && tag.equals(LocalDate.now(VorgabenAbleitung.ZONE))) {
            ErzeugerVorgabenDto.Heute h = als(w.tenant(), () -> vorgaben.heute(w.site()));
            assertThat(h.jeUrheber()).singleElement().satisfies(u -> {
                assertThat(u.urheber()).isEqualTo("netzbetreiber");
                assertThat(u.anzahl()).isEqualTo(2);
            });
            assertThat(h.laufend()).isEmpty();
        }

        // CSV: BOM, deutsche Kopfzeile, de-DE-Zahlen.
        String csv = new String(als(w.tenant(), () -> vorgaben.csv(w.site(), null, null)), StandardCharsets.UTF_8);
        assertThat(csv).startsWith(VorgabenCsv.BOM + "Urheber;Art;Einheit;");
        assertThat(csv).contains("Netzbetreiber;Wirkleistung begrenzt;ganze Anlage;").contains(";Datenlücke;")
                .contains(";3,467;PV-Prognose der Anlage;");

        // Ein fremder Mandant sieht die Anlage nicht (404), ohne Mandant liefert die Tabelle nichts.
        Welt fremd = welt("Vorgaben-Fremd");
        assertThatThrownBy(() -> als(fremd.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThatThrownBy(() -> als(fremd.tenant(), () -> vorgaben.detail(fremd.site(), erste)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(appJdbc.queryForObject("SELECT count(*) FROM erzeuger_vorgabe", Integer.class)).isZero();
        assertThat(appJdbc.queryForObject("SELECT count(*) FROM erzeuger_vorgabe_lauf", Integer.class)).isZero();
    }

    /**
     * UEMS EZ-9: der Verlauf liest dieselben Vorgaben als Ereignisse und zählt sie „Nach Art“ - als
     * {@code voltpilot_app} unter RLS. Eine Anlage ohne Anlagensteuerung bekommt nichts davon.
     */
    /**
     * Nach einer Berichtigung der Rohwerte (V20261215143100, Engelhardt: die SPS meldete die Erzeugung 100-fach)
     * steht {@code neu_ableiten}: der Läufer verwirft Vorgaben, Lücken und Stand der Steuerung und leitet sie in einer
     * Transaktion aus den berichtigten Werten neu ab. Bis dahin gilt die Anlage als nicht ausgewertet.
     */
    @Test
    void nachEinerBerichtigungLeitetDerLaeuferDieSteuerungAusDenBerichtigtenWertenNeuAb() {
        Welt w = welt("Vorgaben-Neu");
        AnlagensteuerungDto.Anlagensteuerung s = gore(w);
        UUID entity = s.entityId();
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.MINUTES).minus(60, ChronoUnit.MINUTES);
        for (int v = -2; v < 9; v++) {
            Instant slot = t0.truncatedTo(ChronoUnit.HOURS).plus(15L * v, ChronoUnit.MINUTES);
            root.update("INSERT INTO forecast (time, tenant_id, site_id, kind, model, value_kw, run_at, horizon_min, "
                    + "method) VALUES (?, ?, ?, 'pv', 'pv-physical', 200, ?, 1440, 'test')", Timestamp.from(slot),
                    w.tenant(), w.site(), Timestamp.from(slot.minus(1, ChronoUnit.DAYS)));
        }
        // Wie im ersten Fall (Netzbetreiber 60 %, 158,4 kW, nach 300 s frei) - aber die Leistung 100-fach.
        Map<String, Number> frei = mit(goreBild(), "erzeuger.nb.n_bits", 3, "erzeuger.nb.n_p_prozent", 100.0,
                "erzeuger.nb.n_zaehler", 18, "erzeuger.wirkung.quelle_p", 0, "erzeuger.a.p_erzeugung_w", 162000);
        for (int sek = 0; sek < 600; sek += 5) {
            Map<String, Number> bild = sek < 300 ? mit(goreBild(), "erzeuger.nb.n_seit_s", 340 + sek)
                    : mit(frei, "erzeuger.nb.n_seit_s", sek - 300);
            Map<String, Number> hundertfach = new LinkedHashMap<>(bild);
            bild.forEach((punkt, wert) -> {
                if (punkt.equals("erzeuger.a.p_erzeugung_w") || punkt.endsWith(".t_p_ist_w")) {
                    hundertfach.put(punkt, wert.longValue() * 100);
                }
            });
            lesung(w, entity, t0.plusSeconds(sek), hundertfach);
        }
        VorgabenLaeufer laeufer = laeufer();
        laeufer.lauf(Instant.now());
        ErzeugerVorgabenDto.Vorgabe falsch = als(w.tenant(),
                () -> vorgaben.chronik(w.site(), null, null, null, null)).vorgaben().get(0);
        assertThat(String.valueOf(falsch.energieKwh())).as("aus der falschen Leistung").isNotEqualTo("3.467");

        // Die Berichtigung, wie die Migration sie schreibt.
        assertThat(root.update("UPDATE device_measurement_sample SET decoded_numeric = coalesce(decoded_numeric, "
                + "raw_numeric) / 100 WHERE entity_id = ? AND (point_key = 'erzeuger.a.p_erzeugung_w' "
                + "OR point_key ~ '^erzeuger\\.te\\[[0-9]+\\]\\.t_p_ist_w$')", entity)).isEqualTo(120 * 4);
        root.update("INSERT INTO erzeuger_vorgabe_lauf (geraet_id, tenant_id, site_id, verarbeitet_bis, fassung, "
                + "zustand, neu_ableiten) VALUES (?, ?, ?, 'infinity', 1, '{}'::jsonb, true) ON CONFLICT (geraet_id) "
                + "DO UPDATE SET verarbeitet_bis = 'infinity', neu_ableiten = true, aktualisiert_am = now()",
                s.geraetId(), w.tenant(), w.site());
        assertThat(als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null)).verarbeitetBis())
                .as("bis zur Neuableitung nicht ausgewertet - nie „bis in alle Zukunft“").isNull();

        laeufer.lauf(Instant.now());
        ErzeugerVorgabenDto.Chronik c = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null));
        assertThat(c.vorgaben()).singleElement().satisfies(v -> {
            assertThat(v.id()).isNotEqualTo(falsch.id());
            assertThat(v.urheber()).isEqualTo("netzbetreiber");
            assertThat(v.vorgabeProzent()).isEqualByComparingTo("60");
            assertThat(v.bindung()).isEqualTo("bindend");
            assertThat(v.energieKwh()).as("wie aus richtigen Werten").isEqualByComparingTo("3.467");
        });
        assertThat(c.verarbeitetBis().toInstant()).isEqualTo(t0.plusSeconds(595));
        assertThat(root.queryForObject("SELECT neu_ableiten FROM erzeuger_vorgabe_lauf WHERE geraet_id = ?",
                Boolean.class, s.geraetId())).isFalse();

        // Ein zweiter Lauf ändert nichts.
        UUID neu = c.vorgaben().get(0).id();
        laeufer.lauf(Instant.now());
        assertThat(root.queryForList("SELECT id FROM erzeuger_vorgabe WHERE site_id = ?", UUID.class, w.site()))
                .containsExactly(neu);
    }

    /**
     * Ein Ersatzwert von 100 % begrenzt niemanden: auch eine schon gespeicherte Vorgabe (Engelhardt seit 07.12.2026,
     * 3,890 kWh geschätzt) zählt in keiner Lesung mehr; ein echter Ersatzwert unter 100 % bleibt sichtbar.
     */
    @Test
    void einGespeicherterErsatzwertVonHundertProzentZaehltInKeinerLesung() {
        Welt w = welt("Vorgaben-Ersatzwert");
        AnlagensteuerungDto.Anlagensteuerung s = gore(w);
        Instant b = Instant.now().truncatedTo(ChronoUnit.MINUTES).minus(30, ChronoUnit.MINUTES);
        UUID voll = UUID.randomUUID();
        UUID halb = UUID.randomUUID();
        for (Object[] z : List.<Object[]>of(new Object[] {voll, 100, 265000, "3.890"},
                new Object[] {halb, 50, 132500, "1.200"})) {
            root.update("INSERT INTO erzeuger_vorgabe (id, tenant_id, site_id, geraet_id, urheber, art, beginn, "
                    + "beginn_genau, gesehen_bis, vorgabe_prozent, vorgabe_w, energie_kwh, methode, bindung) "
                    + "VALUES (?, ?, ?, ?, 'ersatzwert', 'ersatzwert', ?, true, ?, ?, ?, ?::numeric, "
                    + "'nennleistung_bereite_motoren', 'bindend')", z[0], w.tenant(), w.site(), s.geraetId(),
                    Timestamp.from(b), Timestamp.from(b.plusSeconds(600)), z[1], z[2], z[3]);
        }
        ErzeugerVorgabenDto.Chronik c = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null));
        assertThat(c.vorgaben()).extracting(ErzeugerVorgabenDto.Vorgabe::id).containsExactly(halb);
        assertThat(als(w.tenant(), () -> vorgaben.heute(w.site())).laufend())
                .extracting(ErzeugerVorgabenDto.Vorgabe::id).containsExactly(halb);
        assertThat(als(w.tenant(), () -> vorgabenRepo.vorgabe(w.site(), voll))).isEmpty();
        assertThat(als(w.tenant(), () -> vorgabenRepo.vorgabe(w.site(), halb))).isPresent();
    }

    /**
     * Konzept Anlagenarten S2 (AK-7 A): Ereignisse und Zählung des Verlaufs nennen den Direktvermarkter nur beim Namen,
     * den der Kunde eingetragen hat - der Name im Bild ist ein Vorschlag und kein Rückfall.
     */
    @Test
    void derVerlaufNenntDenDirektvermarkterNurBeimEingetragenenNamen() {
        Welt w = welt("Vorgaben-DV-Name");
        AnlagensteuerungDto.Anlagensteuerung s = gore(w);
        als(w.tenant(), () -> anlagen.namenAusBild(s.geraetId(),
                new AnlagensteuerungDto.NamenAusBild(null, "luox energy", null), "sub-einrichter"));
        assertThat(als(w.tenant(), () -> vorgabenRepo.direktvermarkterName(w.site()))).isEmpty();
        int rev = als(w.tenant(), () -> anlagen.netzVermarktung(w.site())).revision();
        als(w.tenant(), () -> anlagen.netzVermarktungAendern(w.site(),
                new AnlagensteuerungDto.NetzVermarktungAendern(rev, "Next Kraftwerke", "box", null, null), "sub-kunde"));
        assertThat(als(w.tenant(), () -> vorgabenRepo.direktvermarkterName(w.site()))).contains("Next Kraftwerke");
    }

    @Test
    void derVerlaufZeigtDieVorgabenAlsEreignisseUndZaehltSieNachArt() {
        Welt w = welt("Vorgaben-Verlauf");
        UUID entity = gore(w).entityId();
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.MINUTES).minus(30, ChronoUnit.MINUTES);
        Map<String, Number> frei = mit(goreBild(), "erzeuger.nb.n_bits", 3, "erzeuger.nb.n_p_prozent", 100.0,
                "erzeuger.nb.n_zaehler", 18, "erzeuger.wirkung.quelle_p", 0, "erzeuger.a.p_erzeugung_w", 162000);
        for (int sek = 0; sek < 600; sek += 5) {
            lesung(w, entity, t0.plusSeconds(sek), sek < 300 ? mit(goreBild(), "erzeuger.nb.n_seit_s", 340 + sek)
                    : mit(frei, "erzeuger.nb.n_seit_s", sek - 300));
        }
        laeufer().lauf(Instant.now());

        LocalDate tag = t0.atZone(VorgabenAbleitung.ZONE).toLocalDate();
        HistoryDto h = als(w.tenant(), () -> historie.history(w.site(), "DE-LU", HistoryRange.DAY, tag));
        assertThat(h.events()).filteredOn(e -> "netzbetreiber".equals(e.type())).singleElement().satisfies(e -> {
            assertThat(e.vorgabe().id()).isNotNull();
            assertThat(e.vorgabe().vorgabeProzent()).isEqualByComparingTo("60");
            assertThat(e.vorgabe().bindung()).isEqualTo("bindend");
            assertThat(e.text()).startsWith("Netzbetreiber begrenzt auf 60 %");
        });
        assertThat(h.vorgaben()).isNotNull();
        assertThat(h.vorgaben().verarbeitetBis()).isEqualTo(t0.plusSeconds(595));
        assertThat(h.vorgaben().zaehlung()).singleElement().satisfies(z -> {
            assertThat(z.type()).isEqualTo("netzbetreiber");
            assertThat(z.anzahl()).isEqualTo(1);
            // Diese Anlage hat keine PV-Prognose: keine Grundlage, also keine Schätzung - nie 0.
            assertThat(z.energyKwh()).isNull();
            assertThat(z.ohneSchaetzung()).isEqualTo(1);
        });

        Welt ohne = welt("Vorgaben-ohne-Steuerung");
        HistoryDto o = als(ohne.tenant(), () -> historie.history(ohne.site(), "DE-LU", HistoryRange.DAY, tag));
        assertThat(o.vorgaben()).isNull();
        assertThat(o.events()).noneMatch(e -> Ereignisse.VORGABEN_ARTEN.contains(e.type()));
        // Fremder Mandant: die Anlage mit Steuerung liefert ihm keine Vorgabe.
        HistoryDto fremd = als(ohne.tenant(), () -> historie.history(w.site(), "DE-LU", HistoryRange.DAY, tag));
        assertThat(fremd.vorgaben()).isNull();
    }

    /** Σ je 5-s-Stück: Energie × Börsenpreis seiner Viertelstunde (ct/kWh = €/MWh ÷ 10), in Euro. */
    private static BigDecimal erwarteterWert(Instant von, int sekunden, int watt) {
        double ct = 0;
        for (int s = 0; s < sekunden; s += 5) {
            Instant t = von.plusSeconds(s);
            long e = t.getEpochSecond();
            Instant slot = Instant.ofEpochSecond(e - Math.floorMod(e, 900));
            BigDecimal eurMwh = root.queryForObject("SELECT price_eur_mwh FROM day_ahead_prices "
                    + "WHERE bidding_zone = 'DE-LU' AND resolution = 'PT15M' AND ts = ?", BigDecimal.class,
                    Timestamp.from(slot));
            ct += watt * 5 / 3_600_000.0 * eurMwh.doubleValue() / 10.0;
        }
        return BigDecimal.valueOf(ct / 100.0).setScale(2, java.math.RoundingMode.HALF_UP);
    }

    /**
     * Berichtigung vom 07.12.2026 (Engelhardt, E2-A): meldet die Steuerung den Direktvermarkter über die VoltPilot-Box
     * (d_kanal 3), schreibt der Läufer die Vorgabe mit Kanal {@code box} — die Prüfung der Tabelle kennt das Wort
     * (V20261207190000), ebenso die des eingetragenen Wegs.
     */
    @Test
    void einDirektvermarkterUeberDieBoxWirdMitKanalBoxGeschrieben() {
        Welt w = welt("Vorgaben-Box");
        AnlagensteuerungDto.Anlagensteuerung s = gore(w);
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.MINUTES).minus(30, ChronoUnit.MINUTES);
        Map<String, Number> box = mit(goreBild(), "erzeuger.dv.d_kanal", 3, "erzeuger.dv.d_bits", 27,
                "erzeuger.dv.d_soll_w", 100000, "erzeuger.dv.d_zaehler", 3, "erzeuger.wirkung.quelle_p", 2,
                "erzeuger.wirkung.p_grenze_w", 100000);
        for (int sek = 0; sek < 60; sek += 5) {
            lesung(w, s.entityId(), t0.plusSeconds(sek), mit(box, "erzeuger.dv.d_seit_s", 600 + sek,
                    "erzeuger.nb.n_seit_s", 340 + sek));
        }

        laeufer().lauf(Instant.now());

        ErzeugerVorgabenDto.Chronik c = als(w.tenant(), () -> vorgaben.chronik(w.site(), null, null, null, null));
        assertThat(c.vorgaben()).filteredOn(v -> "direktvermarkter".equals(v.urheber()) && v.teNr() == null)
                .singleElement().satisfies(v -> {
                    assertThat(v.art()).isEqualTo("dv_aktivierung");
                    assertThat(v.kanal()).isEqualTo("box");
                    assertThat(v.bindung()).isEqualTo("bindend");
                });
        assertThat(root.queryForObject("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                + "WHERE conname = 'anlage_netz_vermarktung_chk' AND conrelid = 'anlage_netz_vermarktung'::regclass",
                String.class)).contains("'box'::text");
    }

    @Test
    void beideProtokollTabellenBehaltenZehnJahreOhneKompression() {
        for (String tabelle : List.of("erzeuger_vorgabe", "erzeuger_vorgabe_luecke")) {
            assertThat(root.queryForObject("SELECT config->>'drop_after' FROM timescaledb_information.jobs "
                    + "WHERE proc_name = 'voltpilot_aufbewahrung' AND config->>'hypertable' = 'public.' || ?",
                    String.class, tabelle))
                    .as(tabelle).isEqualTo("3653 days");
            assertThat(root.queryForObject("SELECT compression_enabled FROM timescaledb_information.hypertables "
                    + "WHERE hypertable_name = ?", Boolean.class, tabelle)).as(tabelle).isFalse();
        }
        for (String tabelle : List.of("erzeuger_vorgabe", "erzeuger_vorgabe_luecke", "erzeuger_vorgabe_lauf")) {
            assertThat(root.queryForObject("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class "
                    + "WHERE relname = ?", Boolean.class, tabelle)).as(tabelle).isTrue();
        }
    }
}
