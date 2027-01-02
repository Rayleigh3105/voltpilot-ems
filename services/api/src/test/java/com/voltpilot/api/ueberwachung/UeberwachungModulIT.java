package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.biogasbefund.BiogasBefundRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import com.voltpilot.api.modul.ModulBuchungRepository;
import com.voltpilot.api.modul.ModulKatalog;
import com.voltpilot.api.modul.ModulProperties;
import com.voltpilot.api.modul.ModulSperre;
import com.voltpilot.api.pvbefund.PvBefundRepository;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.repo.HochlastStandRepository;
import com.voltpilot.api.repo.PeakShavingRepository;
import com.voltpilot.api.repo.PriceRepository;
import com.voltpilot.api.tenant.TenantAwareDataSource;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.uems.DeviceDataSourceStatusRepository;
import com.voltpilot.api.uems.EnergiezielService;
import com.voltpilot.api.uems.KennzahlService;
import com.voltpilot.api.uems.MessstelleRepository;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * VOE-167, Teil alarme: die Überwachung hängt am gebuchten Modul. Beide Basen bekommen genau die fünf Meldungen
 * (Box meldet sich nicht, Gerät liefert keine Daten, Wechselrichter liefert nichts, Gerät meldet Störung, Motor steht, obwohl Gas da ist); jede andere Meldung ab Werk gehört zu dem Modul ihrer Funktion,
 * und eine selbst angelegte Überwachung (Grenzwert, Empfänger, Ruhezeiten) braucht Alarme. Eine ruhende Regel bleibt
 * gespeichert und eingeschaltet und läuft nach der Buchung weiter. Echte Datenbank, echte Buchung; nur der Takt wird
 * von Hand gerufen.
 */
@Testcontainers(disabledWithoutDocker = true)
class UeberwachungModulIT {

    private static final String APP = "voltpilot_app";
    private static final String ADMIN = "voltpilot_admin";
    private static final String PW = "ueberwachung_modul_it_pw";
    private static final String EIGENE_BEDINGUNG = "{\"art\":\"zustand\",\"ziel\":[\"nicht_erreichbar\"],\"dauer_s\":0,\"erholen_s\":300}";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate app;
    private static JdbcTemplate adminJdbc;
    private static ModulBuchungRepository buchungen;
    private static ModulSperre sperre;

    @BeforeAll
    static void migrate() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP, "appDbPassword", PW, "adminDbUser", ADMIN,
                        "adminDbPassword", PW)));
        app = new JdbcTemplate(new TenantAwareDataSource(ds(APP, PW)));
        adminJdbc = new JdbcTemplate(ds(ADMIN, PW));
        buchungen = new ModulBuchungRepository(adminJdbc);
        sperre = new ModulSperre(new ModulKatalog(new ObjectMapper()), buchungen, new ModulProperties(true));
        adminJdbc.update("INSERT INTO day_ahead_prices (ts, bidding_zone, resolution, price_eur_mwh, currency, source) "
                + "SELECT g, 'DE-LU', 'PT15M', 80 + 40 * sin(extract(epoch FROM g) / 86400.0), 'EUR', 'it' "
                + "FROM generate_series(now() - interval '29 days', now(), interval '15 minutes') g "
                + "ON CONFLICT DO NOTHING");
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    private record Kunde(UUID tenant, UUID anlage) {}

    /** Ein Kunde mit einer Anlage, deren angenommene Box seit zwei Stunden still ist. */
    private static Kunde kunde(String segment) {
        UUID tenant = UUID.randomUUID();
        UUID unternehmen = UUID.randomUUID();
        UUID standort = UUID.randomUUID();
        UUID anlage = UUID.randomUUID();
        adminJdbc.update("INSERT INTO tenant (id, name, betriebsart, segment) VALUES (?, ?, ?, ?)", tenant,
                "Kunde " + tenant, "B2C".equals(segment) ? "endkunde" : "betreiber", segment);
        adminJdbc.update("INSERT INTO unternehmen (id, tenant_id, name) VALUES (?, ?, 'U')", unternehmen, tenant);
        adminJdbc.update("INSERT INTO standort (id, tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, zustand) "
                + "VALUES (?, ?, ?, 'Standort', 'ST-1', 'Europe/Berlin', 'aktiv')", standort, tenant, unternehmen);
        adminJdbc.update("INSERT INTO site (id, tenant_id, name, bidding_zone) VALUES (?, ?, 'Anlage', 'DE-LU')",
                anlage, tenant);
        adminJdbc.update("INSERT INTO anlage_standort (tenant_id, site_id, standort_id, gueltig_ab) "
                + "VALUES (?, ?, ?, '2026-01-01')", tenant, anlage, standort);
        adminJdbc.update("INSERT INTO device (id, tenant_id, site_id, external_ref, kind, status, "
                + "device_status_seen_at) VALUES (?, ?, ?, ?, 'inverter', 'claimed', ?)", UUID.randomUUID(), tenant,
                anlage, "ref-" + anlage, Timestamp.from(Instant.now().minus(2, ChronoUnit.HOURS)));
        return new Kunde(tenant, anlage);
    }

    private static UeberwachungsService dienst() {
        UeberwachungRepository repo = new UeberwachungRepository(app);
        WerteLeser.Lesung unbekannt = WerteLeser.Lesung.unbekannt();
        org.mockito.stubbing.Answer<Object> sagtUnbekannt = aufruf ->
                aufruf.getMethod().getReturnType() == WerteLeser.Lesung.class
                        ? unbekannt
                        : org.mockito.Mockito.RETURNS_DEFAULTS.answer(aufruf);
        UeberwachungsService dienst = new UeberwachungsService(repo, new WerteKatalog(),
                new ZustandWerteLeser(new DeviceRepository(app), new DeviceDataSourceStatusRepository(app)),
                mock(EreignisWerteLeser.class, sagtUnbekannt), mock(AnlagenflussWerteLeser.class, sagtUnbekannt),
                mock(MessreiheWerteLeser.class, sagtUnbekannt), mock(MengeWerteLeser.class, sagtUnbekannt),
                mock(GeldWerteLeser.class, sagtUnbekannt), mock(KennzahlWerteLeser.class, sagtUnbekannt),
                mock(ZaehlungWerteLeser.class, sagtUnbekannt), mock(LadepunktWerteLeser.class, sagtUnbekannt),
                new ZugriffRepository(app), new PriceRepository(app), mock(PeakShavingRepository.class),
                mock(MessstelleRepository.class), mock(KennzahlService.class), mock(EnergiezielService.class));
        dienst.setAusgang(BenachrichtigungAusgang.STUMM);
        dienst.setModulSperre(sperre);
        // Die Box hat noch keine Wörter geliefert: der Leser liest unbekannt, die Aussaat ist davon unabhängig.
        GeraeteMeldungenService ohneWoerter = mock(GeraeteMeldungenService.class);
        when(ohneWoerter.lesenAktuell(any(), any(), any())).thenReturn(
                new GeraeteMeldungenService.Antwort("nicht_gelesen", null, List.of(), List.of()));
        dienst.geraeteMeldetLeser(new GeraeteMeldetWerteLeser(new GeraeteMeldungenRepository(app), ohneWoerter));
        dienst.pvBefundLeser(new PvBefundWerteLeser(new PvBefundRepository(app)));
        dienst.hochlastLeser(new HochlastWerteLeser(new HochlastStandRepository(app)));
        dienst.biogasBefundLeser(new BiogasBefundWerteLeser(new BiogasBefundRepository(app)));
        return dienst;
    }

    private static void buchen(Kunde k, String modul) {
        buchungen.buchen(k.tenant(), modul, LocalDate.now().minusDays(3), "test");
        sperre.vergessen();
    }

    private static UUID eigeneRegel(Kunde k) {
        UUID id = UUID.randomUUID();
        UUID standort = adminJdbc.queryForObject("SELECT standort_id FROM anlage_standort WHERE site_id = ?",
                UUID.class, k.anlage());
        // Die Admin-Rolle darf auf ueberwachung nicht schreiben; die RLS-Verbindung braucht den Mandanten.
        TenantContext.set(k.tenant());
        app.update("INSERT INTO ueberwachung (id, tenant_id, standort_id, name, wertart, bezug, bedingung, "
                + "schwere, empfaenger, herkunft, aktiv, angelegt_von) VALUES (?, ?, ?, 'Meine Box', "
                + "'box.erreichbar', ?::jsonb, ?::jsonb, 'warnung', '[]'::jsonb, 'eigen', true, 'kunde')", id,
                k.tenant(), standort, "{\"anlage\":\"" + k.anlage() + "\"}", EIGENE_BEDINGUNG);
        return id;
    }

    private static int abWerk(String wertart) {
        return app.queryForObject("SELECT count(*) FROM ueberwachung WHERE herkunft = 'ab_werk' AND wertart = ?",
                Integer.class, wertart);
    }

    private static int alarme(UUID regel) {
        return app.queryForObject("SELECT count(*) FROM alarm WHERE ueberwachung_id = ? AND zustand <> 'erledigt'",
                Integer.class, regel);
    }

    private static void wechselrichterMitStoerungsWoertern(Kunde k) {
        UUID device = adminJdbc.queryForObject("SELECT id FROM device WHERE site_id = ?", UUID.class, k.anlage());
        adminJdbc.update("INSERT INTO measurement_point (tenant_id, site_id, device_id, role, label, family) "
                + "VALUES (?, ?, ?, 'pv-generation', 'Wechselrichter', 'hybrid_1p')", k.tenant(), k.anlage(), device);
    }

    private static void bestaetigtePvEinheit(Kunde k) {
        adminJdbc.update("INSERT INTO register_einheit (tenant_id, site_id, art, bezeichnung, inbetriebnahme, "
                + "leistung_kwp, bestaetigt_am) VALUES (?, ?, 'pv', 'Dach', '2020-01-01', 9.9, now())", k.tenant(),
                k.anlage());
    }

    @Test
    void geraeteStoerungUndPvBefundLaufenInBeidenBasenOhneBuchungDochNurMitWechselrichterUndNichtAlsSteuerlogik() {
        for (String segment : List.of("B2C", "CI")) {
            Kunde ohneGeraet = kunde(segment);
            TenantContext.set(ohneGeraet.tenant());
            dienst().lauf(Instant.now());
            assertThat(abWerk("geraet.meldet_stoerung")).as(segment + " ohne Wechselrichter nichts zu überwachen")
                    .isZero();
            assertThat(abWerk("pv.wechselrichter_liefert_nichts")).as(segment + " ohne PV-Einheit").isZero();

            Kunde mitGeraet = kunde(segment);
            wechselrichterMitStoerungsWoertern(mitGeraet);
            bestaetigtePvEinheit(mitGeraet);
            TenantContext.set(mitGeraet.tenant());
            UeberwachungsService dienst = dienst();
            dienst.lauf(Instant.now());
            assertThat(abWerk("geraet.meldet_stoerung")).as(segment + " ohne Buchung gesät").isEqualTo(1);
            assertThat(abWerk("pv.wechselrichter_liefert_nichts")).as(segment + " ohne Buchung gesät").isEqualTo(1);
            assertThat(abWerk("pv.unter_erwartung")).as("bleibt bei Alarme").isZero();

            // Mit gebuchtem Individuell dürfte die Steuerlogik-Störung laufen: dass sie fehlt, liegt allein an der
            // Aussaat nach Leserart, denn der Kunde hat keine scharfe Logik.
            buchen(mitGeraet, "individuell");
            dienst.lauf(Instant.now());
            assertThat(abWerk("steuerlogik.stoerung")).as("die Steuerlogik-Störung teilt das Feld, aber nicht die "
                    + "Aussaat").isZero();
            assertThat(abWerk("geraet.meldet_stoerung")).as("bleibt eine Regel").isEqualTo(1);
        }
    }

    private static void bhkwMotor(Kunde k) {
        UUID controller = adminJdbc.queryForObject("INSERT INTO geraet (tenant_id, site_id, kennzeichen, "
                + "einbau_kennzeichen, geraeteart, hersteller, typ, eingebaut_am) VALUES (?, ?, "
                + "uems_geraet_kennzeichen(?), 'PFC200', 'controller', 'WAGO', 'PFC200 750-8212', "
                + "date_trunc('minute', now()) - interval '2 days') RETURNING id", UUID.class, k.tenant(), k.anlage(),
                k.tenant());
        adminJdbc.update("INSERT INTO geraet_teil (tenant_id, geraet_id, teilart, te_nr, bezeichnung, eingebaut_am, "
                + "einheit_art, nennleistung_kw) VALUES (?, ?, 'erzeugungseinheit', 1, 'BHKW 1', "
                + "date_trunc('minute', now()) - interval '2 days', 'bhkw_motor', 400)", k.tenant(), controller);
    }

    /** VOE-293, Teil basis-motor-steht: nur diese eine Biogas-Meldung gehört zur Basis, die anderen neun zum Modul. */
    @Test
    void motorStehtLaeuftInBeidenBasenOhneBuchungDieUebrigenBiogasMeldungenErstMitErzeugerUndVermarktung() {
        for (String segment : List.of("B2C", "CI")) {
            Kunde k = kunde(segment);
            bhkwMotor(k);
            TenantContext.set(k.tenant());
            UeberwachungsService dienst = dienst();
            dienst.lauf(Instant.now());
            assertThat(abWerk("biogas.motor_steht")).as(segment + " ohne Buchung gesät").isEqualTo(1);
            for (String w : List.of("biogas.motor_steht_ohne_grund", "biogas.gasspeicher_voll",
                    "biogas.gasspeicher_voll_motor_steht", "biogas.gasspeicher_fast_leer", "biogas.sammelstoerung",
                    "biogas.ueberdruck", "biogas.unterdruck", "biogas.fackel", "biogas.gasqualitaet",
                    "biogas.behaelter_zu_warm", "biogas.behaelter_zu_kalt", "biogas.antrieb_gestoert",
                    "biogas.antrieb_steht_lang", "biogas.behaelter_fast_voll")) {
                assertThat(abWerk(w)).as(w + " bleibt im Modul").isZero();
            }

            buchen(k, "erzeuger-vermarktung");
            dienst.lauf(Instant.now());
            assertThat(abWerk("biogas.motor_steht")).as("bleibt eine Regel").isEqualTo(1);
            assertThat(abWerk("biogas.sammelstoerung")).as("mit dem Modul gesät").isEqualTo(1);
        }
    }

    @Test
    void dieUnterErwartungWirdErstMitAlarmeGesaet() {
        Kunde k = kunde("B2C");
        bestaetigtePvEinheit(k);
        TenantContext.set(k.tenant());
        UeberwachungsService dienst = dienst();
        dienst.lauf(Instant.now());
        assertThat(abWerk("pv.unter_erwartung")).isZero();
        buchen(k, "alarme");
        dienst.lauf(Instant.now());
        assertThat(abWerk("pv.unter_erwartung")).isEqualTo(1);
    }

    @Test
    void industrieBasisSaetNurBoxMeldetSichNichtDochKeinePreisOderLastspitzenMeldung() {
        Kunde k = kunde("CI");
        TenantContext.set(k.tenant());
        dienst().lauf(Instant.now());
        assertThat(abWerk("box.erreichbar")).as("eine der fünf Meldungen der Basis").isEqualTo(1);
        assertThat(abWerk("anlage.preis.jetzt")).as("gehört zu Speicher-Fahrplan").isZero();
    }

    @Test
    void zuhauseBasisSaetDenPreisHinweisErstMitSpeicherFahrplan() {
        Kunde k = kunde("B2C");
        TenantContext.set(k.tenant());
        UeberwachungsService dienst = dienst();
        dienst.lauf(Instant.now());
        assertThat(abWerk("box.erreichbar")).isEqualTo(1);
        assertThat(abWerk("anlage.preis.jetzt")).as("Preis jetzt ohne Speicher-Fahrplan nicht gesät").isZero();

        buchen(k, "speicher-fahrplan");
        dienst.lauf(Instant.now());
        assertThat(abWerk("anlage.preis.jetzt")).as("mit Speicher-Fahrplan gesät").isEqualTo(1);
    }

    @Test
    void eigeneUeberwachungRuhtOhneAlarmeBleibtGespeichertUndLaeuftNachDerBuchungWeiter() {
        Kunde k = kunde("CI");
        UUID eigene = eigeneRegel(k);
        TenantContext.set(k.tenant());
        UeberwachungsService dienst = dienst();
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.SECONDS);

        dienst.lauf(t0);
        dienst.lauf(t0.plusSeconds(20));
        assertThat(alarme(eigene)).as("ohne Alarme meldet die eigene Überwachung nichts").isZero();
        assertThat(app.queryForObject("SELECT aktiv FROM ueberwachung WHERE id = ? AND geloescht_am IS NULL",
                Boolean.class, eigene)).as("ruht, ist aber weder gelöscht noch ausgeschaltet").isTrue();

        // Die fünf Meldungen der Basis laufen unabhängig davon: nach den 15 Minuten der Regel ab Werk ist der Alarm da.
        dienst.lauf(t0.plusSeconds(15 * 60 + 40));
        UUID abWerkRegel = app.queryForObject("SELECT id FROM ueberwachung WHERE herkunft = 'ab_werk' "
                + "AND wertart = 'box.erreichbar'", UUID.class);
        assertThat(alarme(abWerkRegel)).as("Box meldet sich nicht läuft ohne Buchung").isEqualTo(1);

        buchen(k, "alarme");
        dienst.lauf(t0.plusSeconds(16 * 60));
        dienst.lauf(t0.plusSeconds(16 * 60 + 20));
        assertThat(alarme(eigene)).as("nach der Buchung läuft dieselbe Regel weiter").isEqualTo(1);
    }

    @Test
    void endetAlarmeSchliesstSichDieOffeneMeldungDerEigenenUeberwachung() {
        Kunde k = kunde("CI");
        UUID eigene = eigeneRegel(k);
        buchen(k, "alarme");
        TenantContext.set(k.tenant());
        UeberwachungsService dienst = dienst();
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        dienst.lauf(t0);
        dienst.lauf(t0.plusSeconds(20));
        assertThat(alarme(eigene)).isEqualTo(1);

        buchungen.beenden(k.tenant(), "alarme", LocalDate.now(), LocalDate.now().minusDays(1));
        sperre.vergessen();
        dienst.lauf(t0.plusSeconds(40));
        assertThat(alarme(eigene)).as("ruhende Regel hält keine Meldung in der Glocke").isZero();
        assertThat(app.queryForObject("SELECT erledigt_durch FROM alarm WHERE ueberwachung_id = ?", String.class,
                eigene)).isEqualTo("regel_geaendert");
        assertThat(app.queryForObject("SELECT count(*) FROM ueberwachung WHERE id = ? AND aktiv AND geloescht_am IS NULL",
                Integer.class, eigene)).isEqualTo(1);
    }

    /** VOE-590: "Meldung, bevor die Grenze reißt" - das Wort der Box wird mit dem Modul Lastspitzen zur Meldung. */
    @Test
    void meldetDieBoxKnappEntstehtEineMeldungZurHochlastzeit() {
        Kunde k = kunde("CI");
        buchen(k, "lastspitzen");
        UUID device = adminJdbc.queryForObject("SELECT id FROM device WHERE site_id = ?", UUID.class, k.anlage());
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        Instant ende = t0.plusSeconds(7200);
        TenantContext.set(k.tenant());
        app.update("INSERT INTO site_hochlast_fenster (tenant_id, site_id, beginn, ende, grenze_kw) "
                + "VALUES (?, ?, ?, ?, 135)", k.tenant(), k.anlage(), Timestamp.from(t0.minusSeconds(600)),
                Timestamp.from(ende));
        HochlastStandRepository staende = new HochlastStandRepository(app);
        staende.upsert(device, k.anlage(), new HochlastStandRepository.Stand("haelt", t0, ende, 135, t0));
        UeberwachungsService dienst = dienst();
        dienst.lauf(t0);
        assertThat(abWerk("hochlast.grenze")).isEqualTo(1);
        UUID regel = app.queryForObject("SELECT id FROM ueberwachung WHERE wertart = 'hochlast.grenze' "
                + "AND herkunft = 'ab_werk'", UUID.class);
        assertThat(alarme(regel)).as("die Grenze wird gehalten").isZero();

        staende.upsert(device, k.anlage(), new HochlastStandRepository.Stand("knapp", t0, ende, 135,
                t0.plusSeconds(30)));
        dienst.lauf(t0.plusSeconds(30));
        dienst.lauf(t0.plusSeconds(100));

        assertThat(alarme(regel)).isEqualTo(1);
    }

    @Test
    void ohneDurchsetzungLaeuftJedeRegelWieVorDenModulen() {
        Kunde k = kunde("CI");
        UUID eigene = eigeneRegel(k);
        TenantContext.set(k.tenant());
        UeberwachungsService dienst = dienst();
        dienst.setModulSperre(new ModulSperre(new ModulKatalog(new ObjectMapper()), buchungen,
                new ModulProperties(false)));
        Instant t0 = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        dienst.lauf(t0);
        dienst.lauf(t0.plusSeconds(20));
        assertThat(alarme(eigene)).isEqualTo(1);
        assertThat(List.of(abWerk("anlage.preis.jetzt"), abWerk("box.erreichbar"))).containsExactly(0, 1);
    }

    private static DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
