package com.voltpilot.api.versand;

import static org.assertj.core.api.Assertions.assertThat;

import com.icegreen.greenmail.util.GreenMail;
import com.icegreen.greenmail.util.ServerSetupTest;
import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.tenant.TenantAwareDataSource;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.versand.telegram.TelegramAdapter;
import com.voltpilot.api.versand.webhook.WebhookVersandAdapter;
import com.voltpilot.api.versand.webpush.WebPushAdapter;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Alerting Scheibe 0: der Versand gegen einen echten (lokalen) SMTP-Fänger - GreenMail statt eines
 * Mocks, weil genau die Serialisierung der E-Mail (Absender, Empfänger, Betreff, Text) die Eigenschaft
 * ist, die ein Mock nicht prüfen kann. Testcontainers (Postgres), Docker nötig; GreenMail selbst
 * braucht kein Docker.
 */
@Testcontainers(disabledWithoutDocker = true)
class ZustellungGreenMailIT {

    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";
    private static final String ABSENDER = "meldungen@voltpilot.de";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate appJdbc;
    private static JdbcTemplate adminJdbc;
    private static VersandRepository ausgang;
    private static ZustellwegRepository zustellwege;
    private static Zusteller zusteller;
    /** Ihre Nachwirkung nach dem Senden scheitert an der Anmeldung; senden und verbuchen kann sie. */
    private static Zusteller zustellerOhneNachwirkung;
    private static GreenMail greenMail;
    private static UUID tenant;

    @BeforeAll
    static void aufbauen() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW)));
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        appJdbc = new JdbcTemplate(new TenantAwareDataSource(ds(APP_USER, APP_PW)));
        adminJdbc = new JdbcTemplate(ds(ADMIN_USER, ADMIN_PW));
        ausgang = new VersandRepository(appJdbc, adminJdbc);
        zustellwege = new ZustellwegRepository(appJdbc, adminJdbc);

        greenMail = new GreenMail(ServerSetupTest.SMTP);
        greenMail.start();

        JavaMailSenderImpl mailSender = new JavaMailSenderImpl();
        mailSender.setHost("localhost");
        mailSender.setPort(ServerSetupTest.SMTP.getPort());
        EmailVersandAdapter adapter = new EmailVersandAdapter(mailSender, ABSENDER);
        // Diese Probe prüft nur den E-Mail-Weg - der Push-Adapter bekommt nie etwas zu tun, seine
        // Schlüssel müssen darum nicht gültig sein, nur syntaktisch dekodierbar.
        // BouncyCastle verlangt fuer den privaten Schluessel einen Skalar in [1, n-1] - lauter
        // Nullen waeren ungueltig; diese Probe prueft ohnehin nur den E-Mail-Weg.
        byte[] privatPlatzhalter = new byte[32];
        privatPlatzhalter[31] = 1;
        WebPushAdapter push = new WebPushAdapter(Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[65]),
                Base64.getUrlEncoder().withoutPadding().encodeToString(privatPlatzhalter), "mailto:test@voltpilot.de");
        // Diese Probe prüft nur den E-Mail-Weg - Webhook und Telegram bekommen nie etwas zu tun.
        WebhookVersandAdapter webhook = new WebhookVersandAdapter();
        TelegramAdapter telegram = (chatId, text) -> { };
        zusteller = new Zusteller(ausgang, zustellwege, adapter, push, webhook, telegram, appJdbc);
        zustellerOhneNachwirkung = new Zusteller(ausgang, zustellwege, adapter, push, webhook, telegram,
                new JdbcTemplate(ds("unbekannte_rolle", APP_PW)));

        tenant = root.queryForObject("INSERT INTO tenant (name) VALUES ('GreenMail-Test') RETURNING id", UUID.class);
    }

    @AfterAll
    static void beenden() {
        greenMail.stop();
    }

    @BeforeEach
    void leeren() throws Exception {
        greenMail.purgeEmailFromAllMailboxes();
    }

    @AfterEach
    void aufraeumen() {
        TenantContext.clear();
        adminJdbc.update("DELETE FROM benachrichtigung WHERE tenant_id = ?", tenant);
        adminJdbc.update("DELETE FROM zustellweg WHERE tenant_id = ?", tenant);
    }

    @Test
    void bestaetigungsMailGehtDirektAnDasNochUnbestaetigteZiel() throws Exception {
        TenantContext.set(tenant);
        UUID zustellwegId = zustellwege.anlegenOderErneuern("sub-jonas", "jonas@example.test",
                "token-1", Instant.now().plusSeconds(3600));
        ausgang.emailMitZiel("zustellweg_bestaetigung", zustellwegId, "sub-jonas", "bestaetigung", 0,
                "VoltPilot: Adresse bestätigen", "Bitte bestätigen Sie …", "jonas@example.test");
        TenantContext.clear();

        // `emailMitZiel` lässt `naechster_versuch` auf dem Spalten-Vorgabewert `now()` DER DATENBANK -
        // anders als jede andere Zeile hier, die ihn vom JVM-Takt mitbringt. Ein kleiner Vorlauf
        // toleriert die paar Millisekunden Uhrdrift zwischen Testcontainer und JVM (sonst flackert
        // dieser Test: `faellig()` ließe die Zeile liegen, bis der nächste echte Takt sie holt).
        int gesendet = zusteller.lauf(Instant.now().plusSeconds(2));

        assertThat(gesendet).isEqualTo(1);
        var nachrichten = greenMail.getReceivedMessages();
        assertThat(nachrichten).hasSize(1);
        assertThat(nachrichten[0].getAllRecipients()[0].toString()).isEqualTo("jonas@example.test");
        assertThat(nachrichten[0].getFrom()[0].toString()).isEqualTo(ABSENDER);
        assertThat(nachrichten[0].getSubject()).isEqualTo("VoltPilot: Adresse bestätigen");
    }

    @Test
    void normaleMeldungGehtAnDenBestaetigtenZustellweg() throws Exception {
        TenantContext.set(tenant);
        String token = "token-2";
        zustellwege.anlegenOderErneuern("sub-ines", "ines@example.test", token, Instant.now().plusSeconds(3600));
        zustellwege.bestaetigen(token, Instant.now());
        ausgang.email("unterstuetzung_hinweis", UUID.randomUUID(), "sub-ines", "gewaehrt", "VoltPilot-Hinweis",
                "Installateur hat Zugriff auf Werk Ahrenberg.");
        TenantContext.clear();

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        var nachrichten = greenMail.getReceivedMessages();
        assertThat(nachrichten).hasSize(1);
        assertThat(nachrichten[0].getAllRecipients()[0].toString()).isEqualTo("ines@example.test");
        assertThat((String) nachrichten[0].getContent()).contains("Installateur hat Zugriff");
    }

    /** Ein Fehler zählt als Versuch und führt zur Wiederholung - nach dem Senden hieße das: dieselbe Mail zweimal. */
    @Test
    void einFehlerNachDemSendenVerschicktDieMailNichtNocheinmal() {
        TenantContext.set(tenant);
        zustellwege.anlegenOderErneuern("sub-nach", "nach@example.test", "token-nach",
                Instant.now().plusSeconds(3600));
        zustellwege.bestaetigen("token-nach", Instant.now());
        ausgang.email("unterstuetzung_hinweis", UUID.randomUUID(), "sub-nach", "gewaehrt", "VoltPilot-Hinweis",
                "Installateur hat Zugriff auf Werk Ahrenberg.");
        TenantContext.clear();

        zustellerOhneNachwirkung.lauf(Instant.now());
        zustellerOhneNachwirkung.lauf(Instant.now().plusSeconds(600));

        assertThat(greenMail.getReceivedMessages()).hasSize(1);
    }

    @Test
    void alarmUnterDerGewaehltenStufeWirdNichtPerEmailVersandt() {
        // B3: "ab Dringend" muss jede Warnung zurückhalten - vorher reihte die Überwachung E-Mail
        // IMMER ohne Stufe ein, der Zusteller prüfte die Zustell-Vorgabe darum nie.
        TenantContext.set(tenant);
        String token = "token-b3";
        zustellwege.anlegenOderErneuern("sub-b3", "b3@example.test", token, Instant.now().plusSeconds(3600));
        zustellwege.bestaetigen(token, Instant.now());
        zustellwege.emailEinstellungenSetzen("sub-b3", "dringend", false, java.time.LocalTime.of(7, 0));
        ausgang.email("alarm", UUID.randomUUID(), "sub-b3", "ausgeloest", 0, "Betreff", "Inhalt", Instant.now(),
                "warnung", null);
        TenantContext.clear();

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        assertThat(greenMail.getReceivedMessages()).isEmpty();
    }

    @Test
    void alarmAufDerGewaehltenStufeWirdWeiterhinVersandt() {
        TenantContext.set(tenant);
        String token = "token-b3-dringend";
        zustellwege.anlegenOderErneuern("sub-b3-d", "b3-dringend@example.test", token,
                Instant.now().plusSeconds(3600));
        zustellwege.bestaetigen(token, Instant.now());
        zustellwege.emailEinstellungenSetzen("sub-b3-d", "dringend", false, java.time.LocalTime.of(7, 0));
        ausgang.email("alarm", UUID.randomUUID(), "sub-b3-d", "ausgeloest", 0, "Betreff", "Inhalt", Instant.now(),
                "dringend", null);
        TenantContext.clear();

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(1);
        assertThat(greenMail.getReceivedMessages()).hasSize(1);
    }

    @Test
    void ohneBestaetigtenZustellwegWirdUnterdruecktUndNichtsVersandt() {
        TenantContext.set(tenant);
        ausgang.email("unterstuetzung_hinweis", UUID.randomUUID(), "sub-ohne-weg", "notfall", "Betreff", "Inhalt");
        TenantContext.clear();

        int gesendet = zusteller.lauf(Instant.now());

        assertThat(gesendet).isEqualTo(0);
        assertThat(greenMail.getReceivedMessages()).isEmpty();
        String zustand = adminJdbc.queryForObject(
                "SELECT zustand FROM benachrichtigung WHERE tenant_id = ? AND empfaenger_sub = 'sub-ohne-weg'",
                String.class, tenant);
        assertThat(zustand).isEqualTo("unterdrueckt");
    }

    private static DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
