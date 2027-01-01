package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.ruhezeit.RuhezeitRepository;
import com.voltpilot.api.tenant.TenantAwareDataSource;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.BenachrichtigungAusgang;
import com.voltpilot.api.versand.VersandRepository;
import com.voltpilot.api.versand.ZustellwegRepository;
import com.voltpilot.api.zugriff.ZugriffRepository;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalTime;
import java.util.ArrayList;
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
 * Alerting Scheibe 3: {@link ErinnerungsService} (§6.5 - 1 Stunde, dann alle 4 Stunden, höchstens
 * dreimal, endet bei "Gesehen") und {@link TagesZusammenfassungService} (§6.4 Nr. 6 - "nur wenn es
 * etwas gibt, nie leer", Dedup je Person und Tag) gegen echte Zeilen.
 */
@Testcontainers(disabledWithoutDocker = true)
class ErinnerungUndZusammenfassungIT {

    private static final String APP = "voltpilot_app";
    private static final String ADMIN = "voltpilot_admin";
    private static final String PW = "erinnerung_it_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate app;
    private static JdbcTemplate adminJdbc;
    private static UeberwachungRepository repo;
    private static ZustellwegRepository zustellwege;
    private static RuhezeitRepository ruhezeitRepo;
    private static VersandRepository versandRepo;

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
        repo = new UeberwachungRepository(app);
        zustellwege = new ZustellwegRepository(app, adminJdbc);
        ruhezeitRepo = new RuhezeitRepository(app, adminJdbc);
        versandRepo = new VersandRepository(app, adminJdbc);
    }

    @AfterEach
    void zaunZu() {
        TenantContext.clear();
    }

    private record Welt(UUID tenant, UUID standort, UUID anlage) {}

    private static Welt welt(String name) {
        UUID tenant = UUID.randomUUID();
        UUID unternehmen = UUID.randomUUID();
        UUID standort = UUID.randomUUID();
        UUID anlage = UUID.randomUUID();
        adminJdbc.update("INSERT INTO tenant (id, name) VALUES (?, ?)", tenant, name);
        adminJdbc.update("INSERT INTO unternehmen (id, tenant_id, name) VALUES (?, ?, ?)", unternehmen, tenant, name);
        adminJdbc.update("INSERT INTO standort (id, tenant_id, unternehmen_id, name, kurzzeichen, zeitzone, zustand) "
                + "VALUES (?, ?, ?, 'Werk Ahrenberg', 'ST-1', 'Europe/Berlin', 'aktiv')", standort, tenant,
                unternehmen);
        adminJdbc.update("INSERT INTO site (id, tenant_id, name, bidding_zone) VALUES (?, ?, 'Halle 1', 'DE-LU')",
                anlage, tenant);
        return new Welt(tenant, standort, anlage);
    }

    private static UUID regelAnlegen(Welt w, String schwere) {
        UUID regel = UUID.randomUUID();
        app.update("INSERT INTO ueberwachung (id, tenant_id, standort_id, wertart, bezug, bedingung, schwere, "
                + "empfaenger, herkunft, angelegt_von) VALUES (?, ?, ?, 'anlage.netz.leistung', "
                + "jsonb_build_object('anlage', ?::text), '{\"art\":\"ueber\",\"schwelle\":120}'::jsonb, ?, "
                + "'[{\"person\":\"sub-jonas\"}]'::jsonb, 'eigen', 'sub-jonas')",
                regel, w.tenant(), w.standort(), w.anlage(), schwere);
        return regel;
    }

    private static UUID alarmAnlegen(Welt w, UUID regel, String schwere, Instant ausgeloestAm) {
        UUID alarm = UUID.randomUUID();
        app.update("INSERT INTO alarm (id, tenant_id, standort_id, kennzeichen, ueberwachung_id, fassung, "
                + "bezug_kennung, wertart, schwere, ausgeloest_am, zustand) "
                + "VALUES (?, ?, ?, ?, ?, 1, ?, 'anlage.netz.leistung', ?, ?, 'aktiv')",
                alarm, w.tenant(), w.standort(), "AL-TEST-" + alarm.toString().substring(0, 8), regel,
                "anlage:" + w.anlage(), schwere, Timestamp.from(ausgeloestAm));
        return alarm;
    }

    private static final class Einreihung implements BenachrichtigungAusgang {
        final List<String> anlaesse = new ArrayList<>();
        final List<String> inhalte = new ArrayList<>();

        @Override
        public void email(String quelle, UUID quelleId, String empfaengerSub, String anlass, int nr, String betreff,
                String inhalt, Instant naechsterVersuch) {
            anlaesse.add(empfaengerSub + ":" + anlass + ":" + nr);
            inhalte.add(inhalt);
        }

        @Override
        public void webpush(String quelle, UUID quelleId, String empfaengerSub, String anlass, int nr,
                String betreff, String inhalt, Instant naechsterVersuch, String schwere) {
            anlaesse.add(empfaengerSub + ":" + anlass + ":" + nr + ":push");
        }

        @Override
        public void webhook(String quelle, UUID quelleId, String empfaengerSub, String anlass, int nr,
                String betreff, String inhalt, Instant naechsterVersuch, String schwere) {
            anlaesse.add(empfaengerSub + ":" + anlass + ":" + nr + ":webhook");
        }

        @Override
        public void telegram(String quelle, UUID quelleId, String empfaengerSub, String anlass, int nr,
                String betreff, String inhalt, Instant naechsterVersuch, String schwere) {
            anlaesse.add(empfaengerSub + ":" + anlass + ":" + nr + ":telegram");
        }
    }

    // =========================================================== Erinnern (§6.5)

    @Test
    void ersteErinnerungNachEinerStundeDanachAlleVierStundenHoechstensDreimal() {
        Welt w = welt("Erinnern Takt");
        TenantContext.set(w.tenant());
        try {
            UUID regel = regelAnlegen(w, "dringend");
            Instant ausgeloest = Instant.now().minusSeconds(3700); // > 1 h
            UUID alarm = alarmAnlegen(w, regel, "dringend", ausgeloest);

            ErinnerungsService dienst = new ErinnerungsService(repo, new ZugriffRepository(app));
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            int n1 = dienst.lauf(Instant.now());
            assertThat(n1).isEqualTo(1);
            assertThat(einreihung.anlaesse).anyMatch(a -> a.equals("sub-jonas:erinnerung:1"));
            assertThat(repo.alarm(alarm).orElseThrow().erinnerungenGesendet()).isEqualTo(1);

            // Sofort nochmal: die 4-Stunden-Schwelle ist noch nicht erreicht.
            einreihung.anlaesse.clear();
            int n2 = dienst.lauf(Instant.now());
            assertThat(n2).isEqualTo(0);

            // 4 Stunden und 1 Sekunde seit der ersten Erinnerung: die zweite ist fällig.
            app.update("UPDATE alarm SET letzte_erinnerung_am = ? WHERE id = ?",
                    Timestamp.from(Instant.now().minusSeconds(4 * 3600 + 1)), alarm);
            int n3 = dienst.lauf(Instant.now());
            assertThat(n3).isEqualTo(1);
            assertThat(repo.alarm(alarm).orElseThrow().erinnerungenGesendet()).isEqualTo(2);
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void erinnerungEndetSobaldGesehenWurde() {
        Welt w = welt("Erinnern endet bei Gesehen");
        TenantContext.set(w.tenant());
        try {
            UUID regel = regelAnlegen(w, "dringend");
            UUID alarm = alarmAnlegen(w, regel, "dringend", Instant.now().minusSeconds(3700));
            app.update("UPDATE alarm SET gesehen_von = 'sub-jonas', gesehen_am = now() WHERE id = ?", alarm);

            ErinnerungsService dienst = new ErinnerungsService(repo, new ZugriffRepository(app));
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            assertThat(dienst.lauf(Instant.now())).isEqualTo(0);
            assertThat(einreihung.anlaesse).isEmpty();
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void warnungErinnertNieVonSelbst() {
        Welt w = welt("Warnung erinnert nicht");
        TenantContext.set(w.tenant());
        try {
            UUID regel = regelAnlegen(w, "warnung");
            alarmAnlegen(w, regel, "warnung", Instant.now().minusSeconds(3700));

            ErinnerungsService dienst = new ErinnerungsService(repo, new ZugriffRepository(app));
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            assertThat(dienst.lauf(Instant.now())).isEqualTo(0);
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void hoechstensDreiErinnerungen() {
        Welt w = welt("Erinnern Obergrenze");
        TenantContext.set(w.tenant());
        try {
            UUID regel = regelAnlegen(w, "dringend");
            UUID alarm = alarmAnlegen(w, regel, "dringend", Instant.now().minusSeconds(3700));
            app.update("UPDATE alarm SET erinnerungen_gesendet = 3 WHERE id = ?", alarm);

            ErinnerungsService dienst = new ErinnerungsService(repo, new ZugriffRepository(app));
            dienst.setAusgang(new Einreihung());

            assertThat(dienst.lauf(Instant.now())).isEqualTo(0);
        } finally {
            TenantContext.clear();
        }
    }

    // =========================================================== Tages-Zusammenfassung (§6.4 Nr. 6)

    @Test
    void zusammenfassungWirdNurEinmalProTagVersandtUndNieLeer() {
        Welt w = welt("Zusammenfassung");
        TenantContext.set(w.tenant());
        try {
            app.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                    + "VALUES (?, 'sub-ines', 'benutzer', 'Ines', 'aktiv')", w.tenant());
            String token = UUID.randomUUID().toString();
            app.update("INSERT INTO zustellweg (tenant_id, benutzer_sub, weg, ziel, bestaetigung_token, "
                    + "bestaetigung_ablauf, zusammenfassung_aktiv, zusammenfassung_uhrzeit) "
                    + "VALUES (?, 'sub-ines', 'email', 'ines@example.test', ?, now() + interval '1 day', true, ?)",
                    w.tenant(), token, LocalTime.now(java.time.ZoneId.of("Europe/Berlin")).minusMinutes(1));
            zustellwege.bestaetigen(token, Instant.now());

            UUID regel = regelAnlegen(w, "warnung");
            alarmAnlegen(w, regel, "warnung", Instant.now());

            TagesZusammenfassungService dienst = new TagesZusammenfassungService(repo, zustellwege, ruhezeitRepo,
                    versandRepo);
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            int erster = dienst.lauf(Instant.now());
            assertThat(erster).isEqualTo(1);
            assertThat(einreihung.anlaesse).anyMatch(a -> a.startsWith("sub-ines:zusammenfassung"));

            einreihung.anlaesse.clear();
            int zweiter = dienst.lauf(Instant.now());
            assertThat(zweiter).isEqualTo(0); // Dedup: heute schon geschickt
            assertThat(einreihung.anlaesse).isEmpty();
        } finally {
            TenantContext.clear();
        }
    }

    /**
     * Kunden-Alarmierung P4 (§6.5): was die Beruhigung heute bei dieser Person zurückhielt, steht in der Zusammenfassung
     * - auch wenn es schon erledigt ist und darum nicht mehr unter den offenen Meldungen; eine andere Person, bei der
     * nichts beruhigt wurde, sieht davon nichts.
     */
    @Test
    void dieZusammenfassungNenntWasDieBeruhigungZurueckhielt() {
        Welt w = welt("Zusammenfassung beruhigt");
        TenantContext.set(w.tenant());
        try {
            app.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                    + "VALUES (?, 'sub-eva', 'benutzer', 'Eva', 'aktiv')", w.tenant());
            String token = UUID.randomUUID().toString();
            app.update("INSERT INTO zustellweg (tenant_id, benutzer_sub, weg, ziel, bestaetigung_token, "
                    + "bestaetigung_ablauf, zusammenfassung_aktiv, zusammenfassung_uhrzeit) "
                    + "VALUES (?, 'sub-eva', 'email', 'eva@example.test', ?, now() + interval '1 day', true, ?)",
                    w.tenant(), token, LocalTime.now(java.time.ZoneId.of("Europe/Berlin")).minusMinutes(1));
            zustellwege.bestaetigen(token, Instant.now());

            UUID regel = regelAnlegen(w, "warnung");
            UUID alarm = alarmAnlegen(w, regel, "warnung", Instant.now().minusSeconds(120));
            app.update("UPDATE alarm SET zustand = 'erledigt', erledigt_am = now(), erledigt_durch = 'wert', "
                    + "wieder_normal_am = now() WHERE id = ?", alarm);
            app.update("INSERT INTO benachrichtigung (tenant_id, quelle, quelle_id, empfaenger_sub, weg, anlass, nr, "
                    + "betreff, inhalt, zustand, grund, schwere) VALUES (?, 'alarm', ?, 'sub-eva', 'email', "
                    + "'ausgeloest', 0, 'b', 'i', 'unterdrueckt', 'beruhigt', 'warnung')", w.tenant(), alarm);

            TagesZusammenfassungService dienst = new TagesZusammenfassungService(repo, zustellwege, ruhezeitRepo,
                    versandRepo);
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            assertThat(dienst.lauf(Instant.now())).isEqualTo(1);
            assertThat(einreihung.inhalte).singleElement().asString()
                    .contains(TagesZusammenfassungService.BERUHIGT_WORT).contains("erledigt");
        } finally {
            TenantContext.clear();
        }
    }

    /** Vorgabe des Auftraggebers: auch die Mail der Zusammenfassung nennt bei der Wallbox den letzten Kontakt. */
    @Test
    void dieZusammenfassungNenntBeiDerWallboxDenLetztenKontakt() {
        Welt w = welt("Zusammenfassung Wallbox");
        TenantContext.set(w.tenant());
        try {
            app.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                    + "VALUES (?, 'sub-eva', 'benutzer', 'Eva', 'aktiv')", w.tenant());
            String token = UUID.randomUUID().toString();
            app.update("INSERT INTO zustellweg (tenant_id, benutzer_sub, weg, ziel, bestaetigung_token, "
                    + "bestaetigung_ablauf, zusammenfassung_aktiv, zusammenfassung_uhrzeit) "
                    + "VALUES (?, 'sub-eva', 'email', 'eva@example.test', ?, now() + interval '1 day', true, ?)",
                    w.tenant(), token, LocalTime.now(java.time.ZoneId.of("Europe/Berlin")).minusMinutes(1));
            zustellwege.bestaetigen(token, Instant.now());

            UUID regel = regelAnlegen(w, "warnung");
            UUID alarm = alarmAnlegen(w, regel, "warnung", Instant.now());
            Instant kontakt = Instant.now().minusSeconds(20 * 3600);
            app.update("UPDATE alarm SET wertart = 'ladepunkt.wallbox_meldet_sich_nicht', "
                    + "wert_beim_ausloesen = jsonb_build_object('seit', ?::text) WHERE id = ?", kontakt.toString(), alarm);

            TagesZusammenfassungService dienst = new TagesZusammenfassungService(repo, zustellwege, ruhezeitRepo,
                    versandRepo);
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            Instant jetzt = Instant.now();
            assertThat(dienst.lauf(jetzt)).isEqualTo(1);
            assertThat(einreihung.inhalte).singleElement().asString()
                    .contains("- " + MeldungsText.zeit(kontakt, jetzt) + " · ");
        } finally {
            TenantContext.clear();
        }
    }

    @Test
    void ohneAktiveOderHeutigeMeldungenBleibtDieZusammenfassungAus() {
        Welt w = welt("Zusammenfassung leer");
        TenantContext.set(w.tenant());
        try {
            app.update("INSERT INTO benutzer (tenant_id, sub, konto, anzeigename, zustand) "
                    + "VALUES (?, 'sub-dora', 'benutzer', 'Dora', 'aktiv')", w.tenant());
            String token = UUID.randomUUID().toString();
            app.update("INSERT INTO zustellweg (tenant_id, benutzer_sub, weg, ziel, bestaetigung_token, "
                    + "bestaetigung_ablauf, zusammenfassung_aktiv, zusammenfassung_uhrzeit) "
                    + "VALUES (?, 'sub-dora', 'email', 'dora@example.test', ?, now() + interval '1 day', true, ?)",
                    w.tenant(), token, LocalTime.now(java.time.ZoneId.of("Europe/Berlin")).minusMinutes(1));
            zustellwege.bestaetigen(token, Instant.now());

            TagesZusammenfassungService dienst = new TagesZusammenfassungService(repo, zustellwege, ruhezeitRepo,
                    versandRepo);
            Einreihung einreihung = new Einreihung();
            dienst.setAusgang(einreihung);

            assertThat(dienst.lauf(Instant.now())).isEqualTo(0);
            assertThat(einreihung.anlaesse).isEmpty();
        } finally {
            TenantContext.clear();
        }
    }

    /**
     * Wahl vom 01.01.2027 („alte Ausfälle nur noch im Portal zeigen“): eine dringende Meldung mit dem Vermerk bekommt
     * weder Erinnerung noch Vertretung und steht in keiner Zusammenfassung.
     */
    @Test
    void wasNurImPortalStehtGehtAuchSpaeterAnNiemanden() {
        Welt w = welt("Nur im Portal");
        TenantContext.set(w.tenant());
        try {
            UUID regel = regelAnlegen(w, "dringend");
            app.update("UPDATE ueberwachung SET vertretung = '[{\"person\":\"sub-eva\"}]'::jsonb, "
                    + "vertretung_nach_s = 900 WHERE id = ?", regel);
            UUID alarm = alarmAnlegen(w, regel, "dringend", Instant.now().minusSeconds(7200));
            assertThat(repo.dringendOhneGesehenFuerErinnerung()).extracting(a -> a.id()).contains(alarm);
            assertThat(repo.dringendFuerVertretung(Instant.now())).extracting(a -> a.id()).contains(alarm);
            assertThat(repo.fuerZusammenfassung(Instant.now())).extracting(a -> a.id()).contains(alarm);

            app.update("UPDATE alarm SET wert_beim_ausloesen = '{\"nur_portal\":true}'::jsonb WHERE id = ?", alarm);

            assertThat(repo.dringendOhneGesehenFuerErinnerung()).extracting(a -> a.id()).doesNotContain(alarm);
            assertThat(repo.dringendFuerVertretung(Instant.now())).extracting(a -> a.id()).doesNotContain(alarm);
            assertThat(repo.fuerZusammenfassung(Instant.now())).extracting(a -> a.id()).doesNotContain(alarm);

            repo.alarmSchliessenSichtVerloren(alarm, Instant.now());
            assertThat(repo.alarm(alarm)).get().satisfies(a -> {
                assertThat(a.zustand()).isEqualTo("erledigt");
                assertThat(a.wiederNormalAm()).isNull();
            });
        } finally {
            TenantContext.clear();
        }
    }

    private static DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
