package com.voltpilot.api.uems;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.sql.Connection;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * VOE-17 Teil B6 (Befund VOE-136): Job 1014 rechnet nur Buckets neu, in die seit dem letzten Lauf Rohwerte
 * eingetroffen sind, und liefert dabei Zeile für Zeile dasselbe wie die alte 90-Tage-Verdichtung
 * {@code refresh_device_measurement_rollup}, die hier der Maßstab ist.
 *
 * <p>Der Planer-Zeiger wird vor jedem Test auf "vor einer Stunde" gesetzt: der Zeiger der Migration steht am
 * 15.12.2026 und würde mit jedem Tag mehr leere Scheiben ablaufen. Der Hintergrundlauf des Jobs ist angehalten.
 */
@Testcontainers(disabledWithoutDocker = true)
class BoxVerdichtungGeaenderteBucketsTest {

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;

    private static final String KATALOG = "test-1";
    /** Zwei Tage zurück, auf die volle Stunde: mitten im 90-Tage-Fenster, und 5- wie 15-Minuten-Raster fallen glatt. */
    private static final Instant BASIS = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);

    private UUID tenant;
    private UUID site;
    private UUID box;
    private long sequenz;

    @BeforeAll
    static void migrieren() {
        Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of(
                        "appDbUser", "voltpilot_app", "appDbPassword", "voltpilot_app_test_pw",
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw"))
                .load().migrate();
        root = new JdbcTemplate(new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()));
    }

    @BeforeEach
    void bereich() {
        // Erst die Freigabe der Migration prüfen (Lücke ab 15.12.2026 14:00 UTC, Job an, harte Grenze), dann
        // für den Test den Job anhalten und den Zeiger nahe an jetzt setzen.
        Instant zeiger = root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf WHERE stufe = '5m'",
                Timestamp.class).toInstant();
        if (zeiger.equals(Instant.parse("2026-12-15T14:00:00Z"))) {
            assertThat(root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf"
                    + " WHERE stufe = '15m'", Timestamp.class).toInstant())
                    .as("beide Stufen beginnen vor dem Stillstand vom 15.12. 15:25").isEqualTo(zeiger);
            assertThat(root.queryForMap("SELECT scheduled, max_runtime::text AS grenze FROM timescaledb_information.jobs"
                    + " WHERE proc_name = 'device_measurement_rollup_job'"))
                    .as("die Migration schaltet den Job ein und begrenzt seine Laufzeit")
                    .containsEntry("scheduled", true).containsEntry("grenze", "00:10:00");
        }
        root.queryForList("SELECT alter_job(job_id, scheduled => false) FROM timescaledb_information.jobs"
                + " WHERE proc_name = 'device_measurement_rollup_job'");
        root.update("UPDATE device_measurement_rollup_lauf SET eingang_bis = now() - INTERVAL '1 hour'");

        tenant = UUID.randomUUID();
        site = UUID.randomUUID();
        box = UUID.randomUUID();
        legeAn(tenant, site, box);
        sequenz = 1;
    }

    private static void legeAn(UUID t, UUID s, UUID b) {
        root.update("INSERT INTO tenant(id, name) VALUES (?, ?)", t, "Verdichtung " + t);
        root.update("INSERT INTO site(id, tenant_id, name) VALUES (?, ?, 'Werk')", s, t);
        root.update("INSERT INTO device(id, tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, ?, 'online')",
                b, t, s, "box-" + b);
    }

    /** Zählerwert alle drei Minuten: vorgesehener Verlauf mit Rücksetzer; ganze Zahlen, damit Summen exakt sind. */
    private void zaehler(String punkt, UUID entity, String rolle, int minute, double wert) {
        schreibe(tenant, site, box, punkt, entity, rolle, minute, wert, null, "counter", 300);
    }

    private void schreibe(UUID t, UUID s, UUID b, String punkt, UUID entity, String rolle, int minute, Double zahl,
            String text, String art, int takt) {
        root.update("INSERT INTO device_measurement_sample (time, tenant_id, site_id, device_id, point_key, raw_numeric,"
                + " raw_text, quality, catalog_version, edge_sequence, aggregation_kind, long_term_cadence_s,"
                + " entity_id, role) VALUES (?, ?, ?, ?, ?, ?, ?, 'good', ?, ?, ?, ?, ?, ?)",
                Timestamp.from(BASIS.plusSeconds(minute * 60L)), t, s, b, punkt, zahl, text, KATALOG, sequenz++, art,
                takt, entity, rolle);
    }

    private void verdichte() {
        root.execute("CALL device_measurement_rollup_job(0, NULL::jsonb)");
    }

    /** Der alte Lauf über dieselben Rohwerte in eine Tabelle daneben; Zeile für Zeile gleich dem Job, in beide Richtungen. */
    private void gleichAmAltenLauf(UUID t) {
        for (String[] stufe : List.of(new String[] {"5m", "5 minutes"}, new String[] {"15m", "15 minutes"})) {
            String ref = "ref_" + stufe[0] + "_" + t.toString().replace('-', '_');
            root.execute("CREATE TABLE " + ref + " (LIKE device_measurement_rollup_" + stufe[0] + " INCLUDING INDEXES)");
            root.execute("CALL refresh_device_measurement_rollup('" + ref + "', INTERVAL '" + stufe[1] + "', '"
                    + BASIS.minus(1, ChronoUnit.HOURS) + "')");
            String echt = "device_measurement_rollup_" + stufe[0];
            String nurAlt = "SELECT * FROM (SELECT * FROM " + ref + " WHERE tenant_id = ? EXCEPT SELECT * FROM " + echt
                    + " WHERE tenant_id = ?) x";
            String nurNeu = "SELECT * FROM (SELECT * FROM " + echt + " WHERE tenant_id = ? EXCEPT SELECT * FROM " + ref
                    + " WHERE tenant_id = ?) x";
            assertThat(root.queryForList(nurAlt, t, t)).as("Stufe %s: Zeilen, die der Job anders oder nicht schrieb", stufe[0])
                    .isEmpty();
            assertThat(root.queryForList(nurNeu, t, t)).as("Stufe %s: Zeilen, die der alte Lauf nicht schrieb", stufe[0])
                    .isEmpty();
            if (stufe[0].equals("5m")) {
                assertThat(root.queryForObject("SELECT count(*) FROM " + ref + " WHERE tenant_id = ?", Long.class, t))
                        .as("Stufe 5m: der Maßstab ist nicht leer").isPositive();
            }
            root.execute("DROP TABLE " + ref);
        }
    }

    private Double delta(String punkt, int minute) {
        return root.queryForObject("SELECT positive_delta FROM device_measurement_rollup_5m WHERE tenant_id = ?"
                + " AND point_key = ? AND bucket = ?", Double.class, tenant, punkt,
                Timestamp.from(BASIS.plusSeconds(minute * 60L)));
    }

    /**
     * Intent (VOE-136 Punkt 1+2): der Zählerzuwachs des ersten Werts eines Buckets, dessen Vorgänger in einem schon
     * verdichteten früheren Bucket liegt, wird mit dem Vorgänger gerechnet. Ohne den Vorlauf stünde dort 0.
     */
    @Test
    void ersterWertEinesBucketsRechnetMitDemLetztenWertDavor() {
        UUID komponente = UUID.randomUUID();
        zaehler("energie.zaehler", komponente, "fuehrend", 1, 100);
        zaehler("energie.zaehler", komponente, "fuehrend", 4, 110);
        verdichte();
        assertThat(delta("energie.zaehler", 0)).isEqualTo(10.0);

        zaehler("energie.zaehler", komponente, "fuehrend", 6, 130);
        zaehler("energie.zaehler", komponente, "fuehrend", 9, 135);
        verdichte();

        assertThat(delta("energie.zaehler", 5)).as("130 - 110 (Vorlauf aus dem Bucket davor) + 135 - 130").isEqualTo(25.0);
        gleichAmAltenLauf(tenant);
    }

    /**
     * Intent (VOE-136 Punkt 1, "late values included"): ein nachgelieferter Wert mit alter Messzeit rechnet seinen
     * Bucket neu - und den Folge-Bucket, dessen erster Wert nun einen anderen Vorgänger hat, obwohl dort nichts
     * eintraf.
     */
    @Test
    void nachlieferungRechnetIhrenBucketUndDenFolgenden() {
        UUID komponente = UUID.randomUUID();
        zaehler("energie.zaehler", komponente, "fuehrend", 1, 100);
        zaehler("energie.zaehler", komponente, "fuehrend", 11, 160);
        verdichte();
        assertThat(delta("energie.zaehler", 10)).as("160 - 100").isEqualTo(60.0);

        zaehler("energie.zaehler", komponente, "fuehrend", 3, 140);
        verdichte();

        assertThat(delta("energie.zaehler", 0)).as("der Bucket der Nachlieferung: 140 - 100").isEqualTo(40.0);
        assertThat(delta("energie.zaehler", 10)).as("der Folge-Bucket ohne neuen Rohwert: 160 - 140").isEqualTo(20.0);
        gleichAmAltenLauf(tenant);
    }

    /**
     * Intent (VOE-136 Punkt 1): Zeilen ohne Komponente und Zeilen des Spiegels liegen außerhalb des Teilindex
     * idx_device_measurement_sample_eingang und werden trotzdem verdichtet. Zugleich dasselbe Ergebnis wie der alte
     * Lauf über alle Wertarten, mit einem Zählerrücksetzer und Stapeln von einem Schlüssel.
     */
    @Test
    void zeilenAusserhalbDesTeilindexKommenAnUndAlleWertartenGleichenDemAltenLauf() {
        UUID komponente = UUID.randomUUID();
        for (int minute : new int[] {0, 3, 6, 9, 12, 15, 18}) {
            double zaehlerwert = minute < 12 ? 1000 + minute * 2 : 5 + minute; // Rücksetzer bei Minute 12
            schreibe(tenant, site, box, "zaehler.ohne.komponente", null, null, minute, zaehlerwert, null, "counter", 300);
            schreibe(tenant, site, box, "zaehler.spiegel", komponente, "spiegel", minute, zaehlerwert, null, "counter", 300);
            schreibe(tenant, site, box, "leistung.fuehrend", komponente, "fuehrend", minute, 2000.5 + minute, null,
                    "gauge", 300);
            schreibe(tenant, site, box, "leistung.viertelstunde", komponente, "fuehrend", minute, 10.5 + minute, null,
                    "gauge", 900);
            schreibe(tenant, site, box, "betriebsart", komponente, "fuehrend", minute, null,
                    minute < 9 ? "laden" : "entladen", "state", 300);
        }

        // Stapel von einer Schlüsselzeile und eine Scheibe von einer Minute: jede Grenze wird überschritten.
        root.execute("CALL refresh_device_measurement_rollup_geaendert('5m', 'device_measurement_rollup_5m',"
                + " INTERVAL '5 minutes', INTERVAL '1 minute', INTERVAL '1 hour', 1)");
        root.execute("CALL refresh_device_measurement_rollup_geaendert('15m', 'device_measurement_rollup_15m',"
                + " INTERVAL '15 minutes', INTERVAL '1 minute', INTERVAL '1 hour', 1)");

        assertThat(root.queryForObject("SELECT count(DISTINCT point_key) FROM device_measurement_rollup_5m"
                + " WHERE tenant_id = ?", Long.class, tenant)).as("alle Reihen verdichtet, auch ohne Komponente/Spiegel")
                .isEqualTo(4L);
        assertThat(root.queryForObject("SELECT count(DISTINCT point_key) FROM device_measurement_rollup_15m"
                + " WHERE tenant_id = ?", Long.class, tenant)).as("die 15-Minuten-Stufe: Viertelstunden-Reihe und Zustand")
                .isEqualTo(2L);
        gleichAmAltenLauf(tenant);
    }

    /**
     * Intent (VOE-136 Punkt 1+5): der Lauf rechnet nur geänderte Buckets. Ein Bucket ohne neuen Rohwert bleibt
     * unberührt - hier an einer Marke erkennbar, die ein Neuberechnen überschriebe.
     */
    @Test
    void einBucketOhneNeuenRohwertWirdNichtAngefasst() {
        UUID komponente = UUID.randomUUID();
        zaehler("energie.zaehler", komponente, "fuehrend", 1, 100);
        zaehler("energie.zaehler", komponente, "fuehrend", 4, 110);
        verdichte();
        // Die Überlappung von 15 Minuten holt frische Eingänge noch einmal; dieser Eingang liegt weiter zurück.
        root.update("UPDATE device_measurement_sample SET received_at = now() - INTERVAL '3 hours' WHERE tenant_id = ?",
                tenant);
        root.update("UPDATE device_measurement_rollup_5m SET sample_count = -7 WHERE tenant_id = ? AND point_key = ?",
                tenant, "energie.zaehler");
        Instant zeigerVorher = root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf"
                + " WHERE stufe = '5m'", Timestamp.class).toInstant();

        zaehler("energie.zaehler", komponente, "fuehrend", 36, 150);
        verdichte();

        assertThat(root.queryForObject("SELECT sample_count FROM device_measurement_rollup_5m WHERE tenant_id = ?"
                + " AND bucket = ?", Long.class, tenant, Timestamp.from(BASIS))).as("Bucket ohne Eingang").isEqualTo(-7L);
        assertThat(delta("energie.zaehler", 35)).as("der neue Bucket ist da, mit Vorlauf 150 - 110").isEqualTo(40.0);
        assertThat(root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf WHERE stufe = '5m'",
                Timestamp.class).toInstant()).as("der Zeiger rückte vor").isAfter(zeigerVorher);
    }

    /**
     * Intent (VOE-136 Punkt 4): der Mandantenschutz aus V20260926004700 gilt je Stapel. Hält ein Löschzug die Zeile
     * eines Mandanten, schreibt der Lauf für ihn nichts, wartet nicht, verdichtet den Nachbarn - und lässt den
     * Zeiger vor der Scheibe stehen, damit der nächste Lauf den Mandanten nachholt.
     */
    @Test
    void einMandantImLoeschzugWirdAusgelassenUndSpaeterNachgeholt() throws Exception {
        UUID nachbar = UUID.randomUUID();
        UUID nachbarSite = UUID.randomUUID();
        UUID nachbarBox = UUID.randomUUID();
        legeAn(nachbar, nachbarSite, nachbarBox);
        Instant zeigerVorher = root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf"
                + " WHERE stufe = '5m'", Timestamp.class).toInstant();
        UUID komponente = UUID.randomUUID();
        zaehler("energie.zaehler", komponente, "fuehrend", 1, 100);
        schreibe(nachbar, nachbarSite, nachbarBox, "energie.zaehler", komponente, "fuehrend", 1, 100.0, null, "counter", 300);

        try (Connection loeschzug = POSTGRES.createConnection("")) {
            loeschzug.setAutoCommit(false);
            try (Statement st = loeschzug.createStatement()) {
                st.executeQuery("SELECT id FROM tenant WHERE id = '" + tenant + "' FOR UPDATE").close();
            }
            long start = System.nanoTime();
            verdichte();
            long ms = (System.nanoTime() - start) / 1_000_000;

            assertThat(ms).as("der Lauf wartet nicht auf den Löschzug (lock_timeout 10 s)").isLessThan(8_000);
            assertThat(zeilen(tenant)).as("nichts für den Mandanten im Löschzug").isZero();
            assertThat(zeilen(nachbar)).as("der Nachbar ist verdichtet").isPositive();
            assertThat(root.queryForObject("SELECT eingang_bis FROM device_measurement_rollup_lauf WHERE stufe = '5m'",
                    Timestamp.class).toInstant()).as("der Zeiger bleibt vor der Scheibe mit dem Mandanten")
                    .isBefore(Instant.now().minus(30, ChronoUnit.SECONDS)).isAfterOrEqualTo(zeigerVorher);
            loeschzug.rollback();
        }

        verdichte();
        assertThat(zeilen(tenant)).as("nach dem Rollback holt der nächste Lauf den Mandanten nach").isPositive();
    }

    private long zeilen(UUID t) {
        return root.queryForObject("SELECT count(*) FROM device_measurement_rollup_5m WHERE tenant_id = ?", Long.class, t);
    }
}
