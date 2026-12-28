package com.voltpilot.api.anliegen;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.anliegen.AnliegenRepository.Anliegen;
import com.voltpilot.api.repo.TenantRepository;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.EmailVersandAdapter;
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
 * Anliegen aus dem Portal (VOE-165) gegen echtes TimescaleDB: wo das Portal früher „Sprechen Sie uns an“ sagte,
 * speichert es jetzt ein Anliegen mit Person und Zeitpunkt und mailt VoltPilot; scheitert die Mail, bleibt das
 * Anliegen in der Kundenakte sichtbar. Ein Kunde sieht nur seine eigenen, und nur die Verwaltung erledigt.
 */
@Testcontainers(disabledWithoutDocker = true)
class AnliegenTest {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final String POSTFACH = "vertrieb@voltpilot.example";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate admin;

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
        admin = new JdbcTemplate(ds(ADMIN_USER, ADMIN_PW));
    }

    @AfterEach
    void aufraeumen() {
        TenantContext.clear();
    }

    private record Aufbau(AnliegenService dienst, MailKanal mail, SingleConnectionDataSource ds) {
    }

    private static Aufbau als(UUID kunde, String empfaenger) {
        SingleConnectionDataSource ds = alsKunde(kunde);
        MailKanal mail = new MailKanal();
        AnliegenService dienst = new AnliegenService(new AnliegenRepository(new JdbcTemplate(ds), admin),
                new TenantRepository(admin), mail, empfaenger, Runnable::run);
        TenantContext.set(kunde);
        return new Aufbau(dienst, mail, ds);
    }

    @Test
    void speichertDasAnliegenMitPersonBezugUndWunschUndMailtAnVoltPilot() {
        UUID k = kunde("Werk Nord");
        Aufbau a = als(k, POSTFACH);

        List<Anliegen> offen = a.dienst.melden("direktvermarkter", "site-7", "Energie Nord", "sub-jana", "Jana Ahrens");

        assertThat(offen).singleElement().satisfies(x -> {
            assertThat(x.art()).isEqualTo("direktvermarkter");
            assertThat(x.bezug()).isEqualTo("site-7");
            assertThat(x.notiz()).isEqualTo("Energie Nord");
            assertThat(x.personName()).isEqualTo("Jana Ahrens");
            assertThat(x.status()).isEqualTo("offen");
        });
        assertThat(root.queryForMap("SELECT person_sub, mail_status FROM kunde_anliegen WHERE tenant_id = ?", k))
                .containsEntry("person_sub", "sub-jana").containsEntry("mail_status", "gesendet");
        assertThat(a.mail.gesendet).singleElement().satisfies(m -> {
            assertThat(m[0]).isEqualTo(POSTFACH);
            assertThat(m[1]).startsWith("Anderer Direktvermarkter: ");
            assertThat(m[2]).contains("Jana Ahrens").contains("site-7").contains("Energie Nord");
        });
    }

    @Test
    void scheitertDieMailBleibtDasAnliegenInDerKundenakteSichtbar() {
        UUID k = kunde("Werk Mailfehler");
        Aufbau a = als(k, POSTFACH);
        a.mail.scheitert = true;

        a.dienst.melden("anschrift-aendern", "site-1", "", "sub-tom", "Tom Berger");

        assertThat(a.dienst.liste(k)).singleElement().satisfies(x -> {
            assertThat(x.status()).isEqualTo("offen");
            assertThat(x.mailStatus()).isEqualTo("fehlgeschlagen");
            assertThat(x.mailFehler()).contains("Mailserver");
        });
    }

    @Test
    void ohneEingerichtetesPostfachIstDieMailFehlgeschlagenUndDasAnliegenGespeichert() {
        UUID k = kunde("Werk Ohne Postfach");
        Aufbau a = als(k, "");

        a.dienst.melden("schalten-freigabe", "dev-3", "", "sub-tom", "Tom Berger");

        assertThat(a.mail.gesendet).isEmpty();
        assertThat(root.queryForMap("SELECT status, mail_status, mail_fehler FROM kunde_anliegen WHERE tenant_id = ?", k))
                .containsEntry("status", "offen").containsEntry("mail_status", "fehlgeschlagen")
                .extractingByKey("mail_fehler").asString().contains("Empfänger");
    }

    @Test
    void einZweitesAnliegenZuDerselbenSacheLegtNichtsNeuAnUndMailtNichtNochmal() {
        UUID k = kunde("Werk Doppelt");
        Aufbau a = als(k, POSTFACH);

        a.dienst.melden("geraet-uebernehmen", "dev-9", "", "sub-jana", "Jana Ahrens");
        List<Anliegen> offen = a.dienst.melden("geraet-uebernehmen", "dev-9", "", "sub-tom", "Tom Berger");
        a.dienst.melden("geraet-uebernehmen", "dev-10", "", "sub-tom", "Tom Berger");

        assertThat(offen).singleElement().extracting(Anliegen::personName).isEqualTo("Jana Ahrens");
        assertThat(a.mail.gesendet).as("eine Mail je neues Anliegen: dev-9 und dev-10").hasSize(2);
    }

    @Test
    void unbekannteArtZuLangerTextUndDirektvermarkterOhneNamenWerdenAbgelehnt() {
        UUID k = kunde("Werk Pruefung");
        Aufbau a = als(k, POSTFACH);

        assertThatThrownBy(() -> a.dienst.melden("gibt-es-nicht", "", "", "s", "N"))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThatThrownBy(() -> a.dienst.melden("direktvermarkter", "s1", "x".repeat(501), "s", "N"))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        assertThatThrownBy(() -> a.dienst.melden("direktvermarkter", "s1", "  ", "s", "N"))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        assertThat(root.queryForObject("SELECT count(*) FROM kunde_anliegen WHERE tenant_id = ?", Integer.class, k)).isZero();
    }

    @Test
    void einKundeSiehtNurSeineAnliegen() {
        UUID eins = kunde("Eins");
        UUID zwei = kunde("Zwei");
        als(eins, POSTFACH).dienst.melden("anschrift-aendern", "site-1", "", "sub-a", "A");

        assertThat(als(zwei, POSTFACH).dienst.offene()).isEmpty();
        assertThat(als(eins, POSTFACH).dienst.offene()).hasSize(1);
    }

    @Test
    void dieAppRolleKannNichtErledigenUndNichtFuerFremdeKundenAnlegen() {
        UUID k = kunde("Werk Rechte");
        UUID fremd = kunde("Fremdes Werk");
        Aufbau a = als(k, POSTFACH);
        a.dienst.melden("anschrift-aendern", "site-1", "", "s", "N");
        JdbcTemplate app = new JdbcTemplate(a.ds);

        assertThatThrownBy(() -> app.update("UPDATE kunde_anliegen SET status = 'erledigt'"))
                .isInstanceOf(DataAccessException.class).rootCause().hasMessageContaining("permission denied");
        assertThatThrownBy(() -> app.update("INSERT INTO kunde_anliegen (tenant_id, art, person_sub, person_name)"
                + " VALUES (?, 'anschrift-aendern', 's', 'N')", fremd))
                .isInstanceOf(DataAccessException.class).rootCause().hasMessageContaining("row-level security");
    }

    @Test
    void erledigenSchliesstDasAnliegenUndDerKundeKannDanachNeuMelden() {
        UUID k = kunde("Werk Entscheid");
        Aufbau a = als(k, POSTFACH);
        a.dienst.melden("anschrift-aendern", "site-1", "", "s", "Jana Ahrens");
        UUID id = a.dienst.liste(k).get(0).id();

        List<Anliegen> danach = a.dienst.erledigen(k, id, "Lena Voss");
        assertThat(danach).singleElement().satisfies(x -> {
            assertThat(x.status()).isEqualTo("erledigt");
            assertThat(x.erledigtVon()).isEqualTo("Lena Voss");
        });
        assertThatThrownBy(() -> a.dienst.erledigen(k, id, "Lena Voss")).as("nicht noch einmal")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(als(k, POSTFACH).dienst.offene()).isEmpty();
        assertThat(als(k, POSTFACH).dienst.melden("anschrift-aendern", "site-1", "", "s", "Jana Ahrens")).hasSize(1);
        assertThatThrownBy(() -> a.dienst.erledigen(kunde("Fremd"), id, "Lena Voss")).as("fremder Kunde")
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
    }

    private static UUID kunde(String name) {
        return root.queryForObject("INSERT INTO tenant (name, segment) VALUES (?, 'CI') RETURNING id", UUID.class,
                name + " " + UUID.randomUUID().toString().substring(0, 8));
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
