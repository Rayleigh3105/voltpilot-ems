package com.voltpilot.api.repo;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import com.voltpilot.api.history.HistoryRange;
import com.voltpilot.api.optimizer.OptimizerProperties;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * {@code telemetry_v2} behält seine Rohwerte 30 statt 90 Tage (V20261212100000, Entscheid 12.12.2026,
 * Speicherplatz Datenebene). Belegt wird:
 * <ul>
 *   <li>Die Migration ersetzt die 90-Tage-Regel durch genau eine 30-Tage-Regel; ein zweiter Lauf ändert nichts.
 *       Die Regel von {@code device_measurement_sample} bleibt dabei bei 90 Tagen (ihre Frist auf dem neuesten
 *       Stand prüft {@code DataRetentionPolicyTest}).
 *   <li>Der Löschlauf entfernt alte Rohwerte, die Verdichtungen 15 min / 1 h / 1 Tag bleiben Zeile für Zeile.
 *       Auch ein Refresh nach dem Löschen, mit einem Fenster weit über die Grenze hinaus, leert keine.
 *   <li>Die Tagesansichten (Anlagen-Historie, Entitäts-Verlauf mit v1/v2-Naht, Entitäts-Energie) zeigen nach dem
 *       Löschlauf dasselbe wie vorher: für einen ganz gelöschten Tag, für den Tag an der Chunk-Grenze (halb
 *       gelöscht) und für den ganzen Bestand. Gelesen unter der App-Rolle mit RLS.
 * </ul>
 * Die Messreihen beginnen auf einer Viertelstunde; Werte sind Vielfache von 0,25, damit avg in jeder
 * Summationsreihenfolge dieselbe Zahl ergibt.
 */
@Testcontainers(disabledWithoutDocker = true)
class TelemetryV2DreissigTageTest {

    private static final String VERSION = "20261212100000";
    private static final String STAND_VORHER = "20261209120000";
    private static final String MIGRATION = "/db/migration/V20261212100000__telemetry_v2_rohwerte_30_tage.sql";

    private static final UUID TENANT = UUID.fromString("b1000000-0000-4000-8000-0000000030d1");
    private static final UUID SITE = UUID.fromString("b2000000-0000-4000-8000-0000000030d1");
    private static final UUID DEVICE = UUID.fromString("b3000000-0000-4000-8000-0000000030d1");
    private static final UUID NETZ = UUID.fromString("b4000000-0000-4000-8000-0000000030d1");
    private static final UUID SPEICHER = UUID.fromString("b5000000-0000-4000-8000-0000000030d1");
    private static final UUID ZAEHLER = UUID.fromString("b6000000-0000-4000-8000-0000000030d1");
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");
    private static final List<String> ROLLUPS = List.of(
            "telemetry_v2_rollup_15m", "telemetry_v2_rollup_1h", "telemetry_v2_rollup_1d");

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    // ---- Die Regel ------------------------------------------------------------------------------------------

    @Test
    void dieMigrationErsetztDieNeunzigTageRegelDurchGenauEineDreissigTageRegel() throws Exception {
        flyway().target(STAND_VORHER).load().migrate();
        assertThat(angewandt(VERSION)).isFalse();
        assertThat(fristen("telemetry_v2")).containsExactly("90 days");
        assertThat(fristen("device_measurement_sample")).containsExactly("90 days");

        // Nur bis zu dieser Migration: spätere dürfen die Löschregeln umbauen (V20261216100000 tut es).
        flyway().target(VERSION).load().migrate();

        assertThat(angewandt(VERSION)).isTrue();
        assertThat(fristen("telemetry_v2")).containsExactly("30 days");
        assertThat(fristen("device_measurement_sample")).as("bleibt bei 90 Tagen").containsExactly("90 days");
        for (String rollup : ROLLUPS) {
            assertThat(fristen(rollup)).as(rollup + " hat keine Löschregel").isEmpty();
        }
    }

    @Test
    void einZweiterLaufAendertNichtsUndOhneRegelWirdSieAngelegt() throws Exception {
        flyway().load().migrate();
        String job = wert("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'policy_retention' AND hypertable_name = 'telemetry_v2'");

        exec(migration());
        assertThat(fristen("telemetry_v2")).containsExactly("30 days");
        assertThat(wert("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'policy_retention' AND hypertable_name = 'telemetry_v2'"))
                .as("dieselbe Regel, nicht neu angelegt").isEqualTo(job);

        exec("SELECT remove_retention_policy('telemetry_v2')");
        exec(migration());
        assertThat(fristen("telemetry_v2")).containsExactly("30 days");
    }

    // ---- Der Löschlauf --------------------------------------------------------------------------------------

    @Test
    void nachDemLoeschlaufBleibenDieVerdichtungenUndDieTagesansichtenZeigenDasselbe() throws Exception {
        POSTGRES.migriere(flyway());
        // Der Planer der Testdatenbank läuft sofort: die Regel läuft hier nur, wenn der Test sie ruft.
        exec("SELECT alter_job(job_id, scheduled => false) FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'policy_retention' AND hypertable_name = 'telemetry_v2'");
        Instant beginn = bestand();
        exec("CALL refresh_telemetry_v2_rollups(now() - interval '60 days')");

        long jungeRohwerte = Long.parseLong(wert(
                "SELECT count(*)::text FROM telemetry_v2 WHERE time >= now() - interval '30 days'"));
        Map<String, List<String>> verdichtungVorher = verdichtungen();
        Instant grenze = Instant.parse(wert("SELECT to_char(max(range_end) AT TIME ZONE 'UTC', "
                + "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM timescaledb_information.chunks "
                + "WHERE hypertable_name = 'telemetry_v2' AND range_end < now() - interval '30 days'"));
        List<Fenster> fenster = List.of(
                new Fenster("ganz gelöscht", tag(beginn.plus(Duration.ofDays(3)))),
                new Fenster("Chunk-Grenze", tag(grenze)),
                new Fenster("ganzer Bestand", new Instant[] {beginn.minus(Duration.ofDays(1)),
                        Instant.now().plus(Duration.ofHours(1))}));
        Map<String, Object> vorher = ansichten(fenster);

        exec("CALL run_job(" + wert("SELECT job_id::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'policy_retention' AND hypertable_name = 'telemetry_v2'") + ")");

        assertThat(Instant.parse(wert("SELECT to_char(min(time) AT TIME ZONE 'UTC', "
                + "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM telemetry_v2")))
                .as("die alten Rohwerte sind weg, bis zur Chunk-Grenze")
                .isEqualTo(grenze)
                .isAfter(Instant.now().minus(Duration.ofDays(38)))
                .isBefore(Instant.now().minus(Duration.ofDays(29)));
        assertThat(Long.parseLong(wert(
                "SELECT count(*)::text FROM telemetry_v2 WHERE time >= now() - interval '30 days'")))
                .as("die letzten 30 Tage bleiben ganz").isEqualTo(jungeRohwerte);
        assertThat(verdichtungen()).as("die Verdichtungen nach dem Löschlauf").isEqualTo(verdichtungVorher);

        // Ein Refresh weit über die Grenze hinaus und der Job selbst: Upsert, kein Löschen.
        exec("CALL refresh_telemetry_v2_rollups(now() - interval '60 days')");
        exec("CALL telemetry_v2_rollups_job(0, '{}'::jsonb)");
        assertThat(verdichtungen()).as("die Verdichtungen nach dem Refresh").isEqualTo(verdichtungVorher);

        Map<String, Object> nachher = ansichten(fenster);
        assertThat(nachher.keySet()).isEqualTo(vorher.keySet());
        for (String name : vorher.keySet()) {
            assertThat(nachher.get(name)).as(name).isEqualTo(vorher.get(name));
        }
        // Die Gleichheit ist nicht leer: der gelöschte Tag hatte und hat Werte.
        assertThat((List<?>) vorher.get("v2DayBuckets/ganz gelöscht")).hasSizeGreaterThanOrEqualTo(92);
        assertThat((List<?>) ((Map<?, ?>) vorher.get("history grid-meter/ganz gelöscht")).get("power_kw"))
                .hasSizeGreaterThanOrEqualTo(92);
        assertThat((List<?>) ((Map<?, ?>) vorher.get("energySeries/ganz gelöscht")).get("energy_kwh"))
                .hasSizeGreaterThanOrEqualTo(92);
    }

    @Test
    void ohneRohwerteNimmtDieNahtDenErstenEimerDerVerdichtung() {
        Instant eimer = Instant.parse("2026-11-01T10:00:00Z");
        assertThat(EntityHistoryRepository.ersterV2(null, null)).isNull();
        assertThat(EntityHistoryRepository.ersterV2(eimer.plusSeconds(120), null)).isEqualTo(eimer.plusSeconds(120));
        assertThat(EntityHistoryRepository.ersterV2(null, eimer)).isEqualTo(eimer);
        assertThat(EntityHistoryRepository.ersterV2(eimer.plusSeconds(120), eimer))
                .as("derselbe Eimer: der Rohwert gilt, wie bisher").isEqualTo(eimer.plusSeconds(120));
        assertThat(EntityHistoryRepository.ersterV2(eimer.plus(Duration.ofDays(9)), eimer))
                .as("Rohwerte erst später: die Verdichtung weiß es früher").isEqualTo(eimer);
    }

    // ---- Bestand und Ansichten ------------------------------------------------------------------------------

    private record Fenster(String name, Instant[] von_bis) {
    }

    /** 45 Tage im 5-min-Takt, ab einer Viertelstunde; liefert den Beginn. */
    private Instant bestand() throws Exception {
        exec("INSERT INTO tenant (id, name) VALUES ('" + TENANT + "', 'Kunde Dreißig')");
        exec("INSERT INTO site (id, tenant_id, name, bidding_zone) VALUES ('" + SITE + "', '" + TENANT
                + "', 'Anlage Dreißig', 'DE-LU')");
        exec("INSERT INTO device (id, tenant_id, site_id, external_ref, kind, status) VALUES ('" + DEVICE + "', '"
                + TENANT + "', '" + SITE + "', 'ref-dreissig', 'inverter', 'claimed')");
        exec("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, entity_type) VALUES "
                + "('" + NETZ + "', '" + TENANT + "', '" + SITE + "', 'grid-meter', 'Netz', 'grid-meter'),"
                + "('" + SPEICHER + "', '" + TENANT + "', '" + SITE + "', 'battery-hybrid', 'Speicher', "
                + "'battery-hybrid'),"
                + "('" + ZAEHLER + "', '" + TENANT + "', '" + SITE + "', 'pv-generation', 'Unterzähler', NULL)");
        String reihe = "FROM generate_series(time_bucket('15 minutes', now() - interval '45 days'), now(), "
                + "interval '5 minutes') g, LATERAL (SELECT (extract(epoch FROM g) / 300)::bigint AS k) n";
        String kopf = "INSERT INTO telemetry_v2 (time, received_at, tenant_id, site_id, device_id, entity_id, "
                + "channel, value) SELECT g, g, '" + TENANT + "', '" + SITE + "', '" + DEVICE + "', ";
        exec(kopf + "'" + NETZ + "', 'power_kw', (k % 41 - 20) * 0.5 " + reihe);
        exec(kopf + "'" + SPEICHER + "', 'soc_pct', (k % 101) * 0.5 " + reihe);
        exec(kopf + "'" + SPEICHER + "', 'battery_power_kw', (k % 17 - 8) * 0.25 " + reihe);
        exec(kopf + "'" + SPEICHER + "', 'pv_power_kw', (k % 23) * 0.25 " + reihe);
        exec(kopf + "'" + ZAEHLER + "', 'energy_kwh', (k - " + "(SELECT (extract(epoch FROM time_bucket("
                + "'15 minutes', now() - interval '45 days')) / 300)::bigint)) * 0.25 " + reihe);
        exec(kopf + "'" + ZAEHLER + "', 'power_kw', (k % 9) * 0.5 " + reihe);
        assertThat(Integer.parseInt(wert("SELECT count(*)::text FROM show_chunks('telemetry_v2')")))
                .as("mehrere 7-Tage-Chunks").isGreaterThanOrEqualTo(7);
        return Instant.parse(wert("SELECT to_char(min(time) AT TIME ZONE 'UTC', "
                + "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM telemetry_v2"));
    }

    /** Der Berliner Kalendertag, in dem {@code t} liegt. */
    private static Instant[] tag(Instant t) {
        var beginn = t.atZone(BERLIN).toLocalDate().atStartOfDay(BERLIN);
        return new Instant[] {beginn.toInstant(), beginn.plusDays(1).toInstant()};
    }

    /** Jede Tagesansicht über jedes Fenster, unter der App-Rolle mit RLS. */
    private Map<String, Object> ansichten(List<Fenster> fenster) throws Exception {
        Map<String, Object> bild = new LinkedHashMap<>();
        try (SingleConnectionDataSource ds = appRole()) {
            JdbcTemplate jdbc = new JdbcTemplate(ds);
            HistoryRepository history = new HistoryRepository(jdbc, new OptimizerProperties(4.0, 0.3, null, null, false));
            EntityHistoryRepository entity = new EntityHistoryRepository(jdbc);
            for (Fenster f : fenster) {
                Instant von = f.von_bis()[0];
                Instant bis = f.von_bis()[1];
                bild.put("v2DayBuckets/" + f.name(), history.v2DayBuckets(SITE, von, bis, "DE-LU"));
                bild.put("history grid-meter/" + f.name(), entity.history(SITE, NETZ.toString(), HistoryRange.DAY,
                        von, bis, "grid-meter", DEVICE));
                bild.put("history battery-hybrid/" + f.name(), entity.history(SITE, SPEICHER.toString(),
                        HistoryRange.DAY, von, bis, "battery-hybrid", DEVICE));
                bild.put("history v2-nativ/" + f.name(), entity.history(SITE, ZAEHLER.toString(), HistoryRange.DAY,
                        von, bis));
                bild.put("energySeries/" + f.name(), entity.energySeries(SITE, ZAEHLER.toString(), HistoryRange.DAY,
                        von, bis));
            }
        }
        return bild;
    }

    /** Jede Verdichtung Zeile für Zeile, als Text. */
    private Map<String, List<String>> verdichtungen() throws Exception {
        Map<String, List<String>> bild = new LinkedHashMap<>();
        for (String rollup : ROLLUPS) {
            bild.put(rollup, zeilen("SELECT concat_ws('|', bucket, tenant_id, site_id, entity_id, channel, "
                    + "avg_value, min_value, max_value, last_value, n_samples) FROM " + rollup
                    + " ORDER BY entity_id, channel, bucket"));
            assertThat(bild.get(rollup)).as(rollup + " ist gefüllt").isNotEmpty();
        }
        return bild;
    }

    // ---- Werkzeug -------------------------------------------------------------------------------------------

    private List<String> fristen(String tabelle) throws Exception {
        return zeilen("SELECT (config->>'drop_after')::interval::text FROM timescaledb_information.jobs "
                + "WHERE proc_name = 'policy_retention' AND hypertable_name = '" + tabelle + "'");
    }

    private String migration() throws Exception {
        return new String(getClass().getResourceAsStream(MIGRATION).readAllBytes(),
                java.nio.charset.StandardCharsets.UTF_8);
    }

    private SingleConnectionDataSource appRole() throws Exception {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), "voltpilot_app", "voltpilot_app_test_pw", true);
        new JdbcTemplate(ds).queryForObject("SELECT set_config('app.tenant_id', ?, false)", String.class,
                TENANT.toString());
        return ds;
    }

    private FluentConfiguration flyway() {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .outOfOrder(true)
                .placeholders(Map.of(
                        "appDbUser", "voltpilot_app", "appDbPassword", "voltpilot_app_test_pw",
                        "adminDbUser", "voltpilot_admin", "adminDbPassword", "voltpilot_admin_test_pw"));
    }

    private boolean angewandt(String version) throws Exception {
        return "1".equals(wert("SELECT count(*)::text FROM flyway_schema_history WHERE version = '" + version
                + "' AND success"));
    }

    private String wert(String sql) throws Exception {
        List<String> z = zeilen(sql);
        return z.isEmpty() ? null : z.get(0);
    }

    private List<String> zeilen(String sql) throws Exception {
        List<String> out = new ArrayList<>();
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement();
                ResultSet rs = s.executeQuery(sql)) {
            while (rs.next()) {
                out.add(rs.getString(1));
            }
        }
        return out;
    }

    private void exec(String sql) throws Exception {
        try (Connection c = POSTGRES.createConnection("");
                Statement s = c.createStatement()) {
            s.execute(sql);
        }
    }
}
