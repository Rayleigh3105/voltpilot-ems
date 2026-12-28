package com.voltpilot.api.modul;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.modul.ModulAnfrageRepository.Anfrage;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.EmailVersandAdapter;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.mail.MailSendException;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * „Interesse melden“ (VOE-156, Teil interesse) gegen echtes TimescaleDB: die Anfrage wird mit Person und Zeitpunkt
 * gespeichert, die Mail geht an VoltPilot, und scheitert sie, bleibt die Anfrage in der Kundenakte sichtbar. Buchen
 * schließt die Anfrage, Ablehnen auch; der Kunde sieht nur seine eigenen Zeilen.
 */
@Testcontainers(disabledWithoutDocker = true)
class ModulAnfrageTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final String POSTFACH = "vertrieb@voltpilot.example";
    private static final Clock UHR = Clock.fixed(Instant.parse("2027-01-12T09:30:00Z"), ZoneId.of("Europe/Berlin"));

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate admin;
    private static PGSimpleDataSource adminDs;
    private static final ModulKatalog KATALOG = ModulKatalogVarianten.unfertig("strings-anomalien");

    /** Der Mailkanal, so wie der Dienst ihn sieht: er merkt sich, was ankäme, oder scheitert wie ein toter SMTP. */
    static final class MailKanal extends EmailVersandAdapter {
        final List<String[]> gesendet = new ArrayList<>();
        boolean scheitert;

        MailKanal() {
            super(null, "absender@voltpilot.example");
        }

        @Override
        public void senden(String ziel, String betreff, String inhalt) {
            if (scheitert) {
                throw new MailSendException("Verbindung zum Mailserver abgelehnt");
            }
            gesendet.add(new String[] {ziel, betreff, inhalt});
        }
    }

    @BeforeAll
    static void migrieren() {
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        adminDs = ds(ADMIN_USER, ADMIN_PW);
        admin = new JdbcTemplate(adminDs);
    }

    @AfterEach
    void aufraeumen() {
        TenantContext.clear();
    }

    private record Aufbau(UUID kunde, ModulAnfrageService dienst, MailKanal mail, SingleConnectionDataSource ds) {
    }

    private static Aufbau als(UUID kunde, String empfaenger) {
        SingleConnectionDataSource ds = alsKunde(kunde);
        JdbcTemplate app = new JdbcTemplate(ds);
        MailKanal mail = new MailKanal();
        ModulLage lage = new ModulLage(KATALOG, new ModulRepository(app), new ModulProperties(true), UHR);
        ModulAnfrageService dienst = new ModulAnfrageService(KATALOG, lage, new ModulAnfrageRepository(app, admin), app,
                new TenantRepository(admin), mail, empfaenger, Runnable::run);
        TenantContext.set(kunde);
        return new Aufbau(kunde, dienst, mail, ds);
    }

    @Test
    void speichertDieAnfrageMitPersonUndDatumUndMailtAnVoltPilot() {
        UUID k = kunde("Werk Nord", "CI");
        Aufbau a = als(k, POSTFACH);

        var sicht = a.dienst.interesse("ladepark", "sub-jana", "Jana Ahrens");

        assertThat(sicht.angefragt()).singleElement().satisfies(x -> {
            assertThat(x.modul()).isEqualTo("ladepark");
            assertThat(x.personName()).isEqualTo("Jana Ahrens");
            assertThat(x.status()).isEqualTo("angefragt");
        });
        Map<String, Object> zeile = root.queryForMap("SELECT person_sub, angefragt_am, mail_status FROM modul_anfrage"
                + " WHERE tenant_id = ?", k);
        assertThat(zeile).containsEntry("person_sub", "sub-jana").containsEntry("mail_status", "gesendet");
        assertThat(((java.sql.Timestamp) zeile.get("angefragt_am")).toInstant())
                .isBetween(Instant.now().minusSeconds(60), Instant.now().plusSeconds(60));

        assertThat(a.mail.gesendet).singleElement().satisfies(m -> {
            assertThat(m[0]).isEqualTo(POSTFACH);
            assertThat(m[1]).isEqualTo("Interesse an Ladepark: " + root.queryForObject(
                    "SELECT name FROM tenant WHERE id = ?", String.class, k));
            assertThat(m[2]).contains("Jana Ahrens").contains("Ladepark").doesNotContain("€");
        });
    }

    @Test
    void scheitertDieMailBleibtDieAnfrageInDerKundenakteSichtbar() {
        UUID k = kunde("Werk Mailfehler", "CI");
        Aufbau a = als(k, POSTFACH);
        a.mail.scheitert = true;

        a.dienst.interesse("alarme", "sub-tom", "Tom Berger");

        List<Anfrage> akte = new ModulAnfrageRepository(new JdbcTemplate(a.ds), admin).liste(k);
        assertThat(akte).singleElement().satisfies(x -> {
            assertThat(x.status()).isEqualTo("angefragt");
            assertThat(x.mailStatus()).isEqualTo("fehlgeschlagen");
            assertThat(x.mailFehler()).contains("Mailserver");
        });
    }

    @Test
    void ohneEingerichtetesPostfachIstDieMailFehlgeschlagenUndDieAnfrageGespeichert() {
        UUID k = kunde("Werk Ohne Postfach", "CI");
        Aufbau a = als(k, "");

        a.dienst.interesse("alarme", "sub-tom", "Tom Berger");

        assertThat(a.mail.gesendet).isEmpty();
        assertThat(root.queryForMap("SELECT status, mail_status, mail_fehler FROM modul_anfrage WHERE tenant_id = ?", k))
                .containsEntry("status", "angefragt").containsEntry("mail_status", "fehlgeschlagen")
                .extractingByKey("mail_fehler").asString().contains("Empfänger");
    }

    @Test
    void einZweitesInteresseAmselbenModulLegtNichtsNeuAnUndMailtNichtNochmal() {
        UUID k = kunde("Werk Doppelt", "CI");
        Aufbau a = als(k, POSTFACH);

        a.dienst.interesse("ladepark", "sub-jana", "Jana Ahrens");
        var sicht = a.dienst.interesse("ladepark", "sub-tom", "Tom Berger");

        assertThat(sicht.angefragt()).singleElement().extracting(Anfrage::personName).isEqualTo("Jana Ahrens");
        assertThat(a.mail.gesendet).hasSize(1);
    }

    @Test
    void nurFertigeModuleDerEigenenBasisOhneFehlendesBrauchtSindAnfragbar() {
        UUID industrie = kunde("Werk Katalog", "CI");
        Aufbau a = als(industrie, POSTFACH);
        assertThatThrownBy(() -> a.dienst.interesse("strings-anomalien", "s", "N")).as("noch nicht fertig")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThatThrownBy(() -> a.dienst.interesse("lastspitzen", "s", "N")).as("braucht speicher-fahrplan")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThatThrownBy(() -> a.dienst.interesse("gibt-es-nicht", "s", "N"))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));

        UUID zuhause = kunde("Haus Katalog", "B2C");
        Aufbau h = als(zuhause, POSTFACH);
        assertThatThrownBy(() -> h.dienst.interesse("alarme", "s", "N")).as("Alarme gibt es nur für Industrie")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        h.dienst.interesse("speicher-fahrplan", "s", "N");
        assertThat(root.queryForObject("SELECT count(*) FROM modul_anfrage WHERE tenant_id = ?", Integer.class, zuhause))
                .isEqualTo(1);
        assertThat(root.queryForObject("SELECT count(*) FROM modul_anfrage WHERE tenant_id = ?", Integer.class, industrie))
                .isZero();
    }

    @Test
    void einKundeSiehtNurSeineAnfragenUndAusblendungenAmBesten() {
        UUID a1 = kunde("Eins", "CI");
        UUID b1 = kunde("Zwei", "CI");
        Aufbau a = als(a1, POSTFACH);
        a.dienst.interesse("ladepark", "sub-a", "A");
        a.dienst.ausblenden("alarme", "sub-a");
        Aufbau b = als(b1, POSTFACH);

        assertThat(b.dienst.sicht("sub-a").angefragt()).as("fremde Anfrage").isEmpty();
        assertThat(b.dienst.sicht("sub-a").ausgeblendet()).as("fremde Ausblendung").isEmpty();
        Aufbau a2 = als(a1, POSTFACH);
        assertThat(a2.dienst.sicht("sub-a").ausgeblendet()).containsExactly("alarme");
        assertThat(a2.dienst.sicht("sub-andere-person").ausgeblendet()).as("Ausblenden gilt je Person").isEmpty();
    }

    @Test
    void dieAppRolleKannAnfragenNichtEntscheidenUndNichtFuerFremdeKundenAnlegen() {
        UUID k = kunde("Werk Rechte", "CI");
        UUID fremd = kunde("Fremdes Werk", "CI");
        Aufbau a = als(k, POSTFACH);
        a.dienst.interesse("ladepark", "s", "N");
        JdbcTemplate app = new JdbcTemplate(a.ds);

        assertThatThrownBy(() -> app.update("UPDATE modul_anfrage SET status = 'gebucht'"))
                .isInstanceOf(DataAccessException.class).rootCause().hasMessageContaining("permission denied");
        assertThatThrownBy(() -> app.update("INSERT INTO modul_anfrage (tenant_id, modul, person_sub, person_name)"
                + " VALUES (?, 'alarme', 's', 'N')", fremd))
                .isInstanceOf(DataAccessException.class).rootCause().hasMessageContaining("row-level security");
    }

    @Test
    void buchenSchliesstDieAnfrageAblehnenAuchUndDerKundeKannDanachNeuAnfragen() {
        UUID k = kunde("Werk Entscheid", "CI");
        Aufbau a = als(k, POSTFACH);
        a.dienst.interesse("ladepark", "s", "Jana Ahrens");
        a.dienst.interesse("alarme", "s", "Jana Ahrens");
        ModulBuchungService buchung = new ModulBuchungService(KATALOG, new ModulBuchungRepository(admin),
                new ModulAnfrageRepository(admin, admin), new TenantRepository(admin), adminDs, UHR);

        var nachBuchen = buchung.buchen(k, "ladepark", "Lena Voss");
        assertThat(nachBuchen.anfragen()).filteredOn(x -> x.modul().equals("ladepark")).singleElement().satisfies(x -> {
            assertThat(x.status()).isEqualTo("gebucht");
            assertThat(x.entschiedenVon()).isEqualTo("Lena Voss");
        });

        var nachAblehnen = buchung.ablehnen(k, "alarme", "Lena Voss");
        assertThat(nachAblehnen.anfragen()).filteredOn(x -> x.modul().equals("alarme")).singleElement()
                .extracting(Anfrage::status).isEqualTo("abgelehnt");
        assertThatThrownBy(() -> buchung.ablehnen(k, "alarme", "Lena Voss"))
                .as("es gibt keine offene Anfrage mehr")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));

        assertThat(als(k, POSTFACH).dienst.sicht("s").angefragt()).as("nichts offen").isEmpty();
        als(k, POSTFACH).dienst.interesse("alarme", "s", "Jana Ahrens");
        assertThat(als(k, POSTFACH).dienst.sicht("s").angefragt()).singleElement().extracting(Anfrage::modul)
                .isEqualTo("alarme");
    }

    private static UUID kunde(String name, String segment) {
        return root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, ?) RETURNING id", UUID.class,
                name + " " + UUID.randomUUID().toString().substring(0, 8), segment);
    }

    private static SingleConnectionDataSource alsKunde(UUID tenant) {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(POSTGRES.getJdbcUrl(), APP_USER, APP_PW, true);
        new JdbcTemplate(ds).queryForObject("SELECT set_config('app.tenant_id', ?, false)", String.class,
                tenant.toString());
        return ds;
    }

    private static PGSimpleDataSource ds(String user, String pw) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(pw);
        return ds;
    }
}
