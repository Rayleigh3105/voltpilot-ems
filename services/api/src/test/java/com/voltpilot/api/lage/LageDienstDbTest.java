package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.LageFaelle.um;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.repo.DeviceSourceStatusRepository;
import com.voltpilot.api.repo.DeviceSourceStatusRepository.SourceRow;
import com.voltpilot.api.tenant.TenantAwareDataSource;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.web.dto.LageDto;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Der 12.12.2026 auf einer echten Datenbank, mit den echten Rollen: {@link LageDienst} liest die Flotte als
 * {@code voltpilot_admin}, und der Writer meldet als {@code voltpilot_app}. Jeder Schritt ist ein Takt zu seiner
 * Uhrzeit. Die Regeln selbst stehen in {@link LageAbleitungTest}.
 */
@Testcontainers(disabledWithoutDocker = true)
class LageDienstDbTest {

    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static JdbcTemplate app;
    private static JdbcTemplate admin;

    private UUID mandant;
    private UUID anlage;
    private UUID box;
    private Boolean broker;
    private LageDienst dienst;

    @BeforeAll
    static void migrieren() {
        POSTGRES.migriere(Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration").baselineOnMigrate(true).baselineVersion("0")
                .placeholders(Map.of("appDbUser", "voltpilot_app", "appDbPassword", APP_PW,
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", ADMIN_PW)));
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        app = new JdbcTemplate(ds("voltpilot_app", APP_PW));
        admin = new JdbcTemplate(ds("voltpilot_admin", ADMIN_PW));
    }

    private static DataSource ds(String user, String pw) {
        PGSimpleDataSource d = new PGSimpleDataSource();
        d.setUrl(POSTGRES.getJdbcUrl());
        d.setUser(user);
        d.setPassword(pw);
        return d;
    }

    @BeforeEach
    void anlegen() {
        mandant = root.queryForObject("INSERT INTO tenant (name) VALUES ('Engelhardt') RETURNING id", UUID.class);
        anlage = neueAnlage("Scheune");
        box = neueBox(anlage, "VP-LAGE-1");
        broker = true;
        neustart();
    }

    @AfterEach
    void aufraeumen() {
        root.update("ALTER ROLE voltpilot_admin RESET default_transaction_read_only");
        root.update("DELETE FROM telemetry WHERE tenant_id = ?", mandant);
        root.update("DELETE FROM device_source_status WHERE tenant_id = ?", mandant);
        root.update("DELETE FROM device WHERE tenant_id = ?", mandant);
        root.update("DELETE FROM site WHERE tenant_id = ?", mandant);
        root.update("DELETE FROM schreibweg_fortschritt");
        root.update("DELETE FROM voltpilot_stoerung");
        root.update("DELETE FROM anlage_lage_merker");
    }

    private void neustart() {
        dienst = new LageDienst(new LageRepository(admin), () -> broker, "telemetry.raw");
    }

    private UUID neueAnlage(String name) {
        return root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, ?) RETURNING id", UUID.class,
                mandant, name);
    }

    private UUID neueBox(UUID site, String kennung) {
        return root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, mandant, site, kennung);
    }

    private void wert(UUID site, UUID device, String gemessen, String angekommen) {
        root.update("INSERT INTO telemetry (time, received_at, tenant_id, site_id, device_id, power_kw, pv_power_kw, "
                        + "load_kw, soc_pct) VALUES (?, ?, ?, ?, ?, -41.0, 41.2, 0.2, NULL) ON CONFLICT DO NOTHING",
                Timestamp.from(um(gemessen)), Timestamp.from(um(angekommen)), mandant, site, device);
    }

    private void herzschlag(UUID site, UUID device, String uhrzeit, String zustand) {
        Timestamp t = Timestamp.from(um(uhrzeit));
        root.update("UPDATE device SET device_status_seen_at = ? WHERE id = ?", t, device);
        root.update("INSERT INTO device_source_status (device_id, source_id, tenant_id, site_id, kind, role, pv_kw, "
                        + "power_kw, health, read_at, reported_at) VALUES (?, 'ems-1', ?, ?, 'source', "
                        + "'plant-controller', 38.7, -38.5, ?, ?, ?) ON CONFLICT (device_id, source_id) DO UPDATE SET "
                        + "health = EXCLUDED.health, read_at = EXCLUDED.read_at, reported_at = EXCLUDED.reported_at",
                device, mandant, site, zustand, t, t);
    }

    /** So meldet der Writer: mit der App-Rolle, ohne Mandanten. */
    private void writer(String verarbeitetBis, String verarbeitetAm, long wartend, String gemeldet) {
        app.update("INSERT INTO schreibweg_fortschritt (thema, partition, verarbeitet_bis, verarbeitet_am, rueckstand, "
                        + "gemeldet_am) VALUES ('telemetry.raw', 0, ?, ?, ?, ?) ON CONFLICT (thema, partition) DO UPDATE "
                        + "SET verarbeitet_bis = EXCLUDED.verarbeitet_bis, verarbeitet_am = EXCLUDED.verarbeitet_am, "
                        + "rueckstand = EXCLUDED.rueckstand, gemeldet_am = EXCLUDED.gemeldet_am",
                Timestamp.from(um(verarbeitetBis)), Timestamp.from(um(verarbeitetAm)), wartend,
                Timestamp.from(um(gemeldet)));
    }

    private LageDto takt(String uhrzeit) {
        return takt(um(uhrzeit));
    }

    private LageDto takt(Instant jetzt) {
        dienst.aktualisieren(jetzt);
        return dienst.fuer(anlage, jetzt);
    }

    /**
     * Der Morgen des 12.12.: um 09:33 Uhr sind erst die Werte von 06:24 Uhr geschrieben. Die Lage sagt „holt auf“ und
     * nennt Stand, Beginn und Restzeit; live zeigt sie, was die Anlagensteuerung gerade meldet.
     */
    @Test
    void engelhardtHoltAufUndZeigtTrotzdemJetzt() {
        wert(anlage, box, "00:20", "00:20");
        herzschlag(anlage, box, "00:21", "ok");
        writer("00:20", "00:20", 0, "00:21");
        assertThat(takt("00:22").zustand()).isEqualTo("aktuell");

        // Die Datenbank nimmt nichts mehr an; der Herzschlag kommt ebenfalls nicht mehr hinein.
        root.update("ALTER ROLE voltpilot_admin SET default_transaction_read_only = on");
        takt("00:24");
        LageDto nachts = takt("00:26");
        assertThat(nachts.zustand()).isEqualTo("stoerung_voltpilot");
        assertThat(nachts.seit()).isEqualTo(um("00:24"));
        assertThat(nachts.standBis()).isEqualTo(um("00:20"));

        // Behoben: der Writer arbeitet den Rückstand ab, älteste Werte zuerst.
        root.update("ALTER ROLE voltpilot_admin RESET default_transaction_read_only");
        wert(anlage, box, "05:40", "05:40");
        herzschlag(anlage, box, "09:28", "ok");
        writer("05:40", "09:28", 9_000, "09:28");
        assertThat(takt("09:28").restMinuten()).as("ein Stand ergibt kein Tempo").isNull();

        wert(anlage, box, "06:24", "06:24");
        herzschlag(anlage, box, "09:33", "ok");
        writer("06:24", "09:33", 7_000, "09:33");
        LageDto l = takt("09:33");

        assertThat(l.zustand()).isEqualTo("holt_auf");
        assertThat(l.standBis()).isEqualTo(um("06:24"));
        assertThat(l.von()).isEqualTo(um("00:20"));
        assertThat(l.ursache()).isEqualTo("voltpilot");
        // 44 Minuten in 5: es fehlen 189, also gut 24 Minuten - und dann noch der Lauf der Verdichtung.
        assertThat(l.restMinuten()).isBetween(25, 40);
        assertThat(l.jetzt().pvKw()).isEqualTo(38.7);
        assertThat(l.jetzt().gridKw()).isEqualTo(-38.5);
        assertThat(l.jetzt().ts()).isEqualTo(um("09:33"));
        assertThat(root.queryForObject("SELECT count(*) FROM voltpilot_stoerung WHERE ende IS NOT NULL",
                Integer.class)).as("die Störung ist nachgetragen").isEqualTo(1);

        // Ein Neustart der api mitten im Aufholen vergisst weder Beginn noch Ursache.
        neustart();
        LageDto danach = takt("09:34");
        assertThat(danach.von()).isEqualTo(um("00:20"));
        assertThat(danach.ursache()).isEqualTo("voltpilot");
        assertThat(danach.seit()).isEqualTo(um("09:28"));
    }

    /** Aufgeholt ist eine Anlage erst, wenn auch der Verlauf gebildet ist. */
    @Test
    void nachDemAufholenHaeltDieLageDenStandDesVerlaufsFest() {
        wert(anlage, box, "09:15", "12:25");
        herzschlag(anlage, box, "12:25", "ok");
        root.update("INSERT INTO telemetry_rollup_15m (bucket, tenant_id, site_id, n_samples) VALUES (?, ?, ?, 1)",
                Timestamp.from(um("09:00")), mandant, anlage);
        assertThat(takt("12:25").zustand()).isEqualTo("holt_auf");
        assertThat(takt("12:26").verlaufBis()).isEqualTo(um("09:15"));

        wert(anlage, box, "12:30", "12:30");
        herzschlag(anlage, box, "12:30", "ok");
        LageDto da = takt("12:30");
        assertThat(da.zustand()).isEqualTo("aktuell");
        assertThat(da.verlaufBis()).isEqualTo(um("09:15"));
        // Wann der nächste Lauf kommt, weiß hier nur die Uhr der Datenbank; gerechnet wird in LageAbleitungTest.
        assertThat(da.restMinuten()).isPositive();

        root.update("INSERT INTO telemetry_rollup_15m (bucket, tenant_id, site_id, n_samples) VALUES (?, ?, ?, 1)",
                Timestamp.from(um("12:15")), mandant, anlage);
        LageDto fertig = takt("12:31");
        assertThat(fertig.verlaufBis()).isNull();
        assertThat(fertig.von()).isNull();
        assertThat(root.queryForObject("SELECT count(*) FROM anlage_lage_merker", Integer.class)).isZero();
        root.update("DELETE FROM telemetry_rollup_15m WHERE tenant_id = ?", mandant);
    }

    /** Dieselbe alte Messzeit, drei verschiedene Gründe. */
    @Test
    void werteFehlenIstNichtBoxNichtVerbunden() {
        UUID andere = neueAnlage("Halle");
        UUID andereBox = neueBox(andere, "VP-LAGE-2");
        wert(anlage, box, "06:24", "06:24");
        herzschlag(anlage, box, "09:33", "stale");
        wert(andere, andereBox, "08:02", "08:02");
        herzschlag(andere, andereBox, "08:02", "ok");
        writer("09:33", "09:33", 0, "09:33");

        takt("09:31"); // VoltPilot lauscht erst nach 90 Sekunden sicher
        LageDto l = takt("09:33");
        LageDto weg = dienst.fuer(andere, um("09:33"));

        assertThat(l.zustand()).isEqualTo("werte_fehlen");
        assertThat(l.quelle()).isEqualTo("anlagensteuerung");
        assertThat(l.jetzt()).as("die Box liest selbst nichts").isNull();
        assertThat(weg.zustand()).isEqualTo("box_nicht_verbunden");
        assertThat(weg.seit()).isEqualTo(um("08:02"));
    }

    /** Ohne eigenen Zugang zum Broker sieht JEDE Box weg aus; gesagt wird, woran es liegt. */
    @Test
    void ohneBrokerVerbindungIstEsEineStoerungUndKeineStummeBox() {
        wert(anlage, box, "12:00", "12:00");
        herzschlag(anlage, box, "12:00", "ok");
        takt("12:00");
        takt("12:02");
        assertThat(dienst.boxUrteilOffen(um("12:02"))).as("VoltPilot lauscht").isFalse();
        broker = false;
        takt("12:03");

        assertThat(takt("12:08").zustand()).isEqualTo("stoerung_voltpilot");
        assertThat(dienst.boxUrteilOffen(um("12:08"))).isTrue();
        assertThat(dienst.boxUrteilOffen(um("12:08").plus(Duration.ofSeconds(61)))).as("der Takt steht").isFalse();

        broker = true;
        takt("12:20");
        takt("12:22");
        assertThat(dienst.boxUrteilOffen(um("12:22"))).as("die Boxen melden sich erst wieder").isTrue();
        takt("12:28");
        assertThat(dienst.boxUrteilOffen(um("12:28"))).isFalse();
    }

    /** Solange Werte unterwegs sind, urteilt keine Schwelle über die alten. */
    @Test
    void werteUnterwegsGiltNurSolangeDieMesswerteAltSind() {
        wert(anlage, box, "09:15", "12:29");
        herzschlag(anlage, box, "12:30", "ok");
        takt("12:28");
        takt("12:30");
        assertThat(dienst.fuer(anlage, um("12:30")).zustand()).isEqualTo("holt_auf");
        assertThat(dienst.werteUnterwegs(anlage, um("12:30"))).isTrue();

        wert(anlage, box, "12:31", "12:31");
        assertThat(takt("12:31").zustand()).isEqualTo("aktuell");
        assertThat(dienst.werteUnterwegs(anlage, um("12:31"))).isFalse();
    }

    /** Steht der Takt, gibt es keine Lage statt einer alten. */
    @Test
    void einAlterStandIstKeineLage() {
        wert(anlage, box, "12:00", "12:00");
        herzschlag(anlage, box, "12:00", "ok");
        takt("12:00");

        assertThat(dienst.fuer(anlage, um("12:00").plus(Duration.ofSeconds(60)))).isNotNull();
        assertThat(dienst.fuer(anlage, um("12:00").plus(Duration.ofSeconds(61)))).isNull();
    }

    /** Der Ladestand überlebt den Weg durch die Tabelle bis ins Bild von jetzt. */
    @Test
    void einHybridZeigtAuchLadestandUndBatterie() {
        root.update("INSERT INTO asset (tenant_id, site_id, type, capacity_kwh, max_charge_kw, max_discharge_kw, "
                + "roundtrip_efficiency_pct) VALUES (?, ?, 'battery', 10, 5, 5, 90)", mandant, anlage);
        root.update("INSERT INTO telemetry (time, received_at, tenant_id, site_id, device_id, power_kw, pv_power_kw, "
                        + "load_kw, soc_pct) VALUES (?, ?, ?, ?, ?, 0, 4, 1, 55)",
                Timestamp.from(um("09:15")), Timestamp.from(um("12:30")), mandant, anlage, box);
        root.update("UPDATE device SET device_status_seen_at = ? WHERE id = ?", Timestamp.from(um("12:30")), box);
        TenantContext.set(mandant);
        try {
            new DeviceSourceStatusRepository(new JdbcTemplate(new TenantAwareDataSource(ds("voltpilot_app", APP_PW))))
                    .replaceForDevice(box, mandant, anlage, um("12:30"), List.of(new SourceRow("inverter", "primary",
                            null, null, null, null, 6.0, -1.5, 1.2, "ok", um("12:30"), null, 64.0)));
        } finally {
            TenantContext.clear();
        }

        LageDto.JetztDto jetzt = takt("12:30").jetzt();

        assertThat(jetzt.socPct()).isEqualTo(64.0);
        assertThat(jetzt.loadKw()).isEqualTo(1.2);
        assertThat(jetzt.battKw()).isCloseTo(3.3, within(1e-9));
    }

    /** Mandantenzaun: die App-Rolle liest den Merker nur im eigenen Kundenbereich und schreibt ihn nie. */
    @Test
    void derMerkerLiegtHinterDemMandantenzaun() {
        wert(anlage, box, "08:02", "08:02");
        herzschlag(anlage, box, "08:02", "ok");
        takt("09:31");
        takt("09:33");

        assertThat(root.queryForObject("SELECT count(*) FROM anlage_lage_merker", Integer.class)).isEqualTo(1);
        assertThat(app.queryForObject("SELECT count(*) FROM anlage_lage_merker", Integer.class)).isZero();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> app.update("DELETE FROM anlage_lage_merker"))
                .hasStackTraceContaining("permission denied");
    }
}
