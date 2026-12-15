package com.voltpilot.api.uems;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.voltpilot.api.TestDatenbank;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Die einmalige Berichtigung V20261215143100: Engelhardts SPS meldete vom 10.12.2026 (ab 17:25) bis 14.12.2026,
 * 9:58:45 die Erzeugung 100-fach (8 040 kW statt 80,4 kW).
 *
 * <p>Eine Datenbank mit dem Schema und der TimescaleDB von Produktion (2.17.2-pg16, keine Kompression auf den
 * Tabellen mit RLS). Die Welt: die echten Kennungen der Anlage „Zuhause“ und eine zweite Anlage mit denselben falschen
 * Werten. Rohwerte im 5-Minuten-Takt vom 9.12. 22:00 bis 14.12. 12:00; die Verdichtungen gebildet wie vom Job, die
 * UEMS-Viertelstunden vom Verdichter. Dann die Migration - und geprüft wird:
 * <ul>
 *   <li>nur die eindeutig 100-fach zu hohen Werte der Anlage im Zaun ändern sich, nichts davor, danach, darunter,
 *       darüber, kein anderer Punkt und keine andere Anlage;</li>
 *   <li>die Verdichtungen stimmen danach (Tagesmengen; dasselbe, was der Job aus den berichtigten Werten bildet);</li>
 *   <li>die UEMS-Viertelstunden werden neu gebildet, die Vorgaben zur Neuableitung markiert;</li>
 *   <li>ein zweiter Lauf ändert nichts.</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
class EngelhardtMesswerteKorrekturTest {

    private static final String STAND_VORHER = "20261215143000";
    private static final String VERSION = "20261215143100";
    private static final String MIGRATION = "/db/migration/V20261215143100__engelhardt_messwerte_korrektur.sql";

    // Engelhardt, Anlage „Zuhause“ - die Kennungen der Migration.
    private static final UUID MANDANT = UUID.fromString("15cb7428-0000-4000-8000-00000000e001");
    private static final UUID ANLAGE = UUID.fromString("88cd741c-2d01-40a6-8891-54124a792ed1");
    private static final UUID STEUERUNG = UUID.fromString("155ba0f8-74e8-4851-9dea-78cb905bc77b");
    private static final UUID BOX = UUID.fromString("c76bfbea-1ed6-49cc-86ef-38edbe73bd8d");
    // Eine andere Anlage mit genau denselben falschen Werten.
    private static final UUID FREMD_MANDANT = UUID.fromString("a7000000-0000-4000-8000-00000000f001");
    private static final UUID FREMD_ANLAGE = UUID.fromString("a7000000-0000-4000-8000-00000000f002");
    private static final UUID FREMD_BOX = UUID.fromString("a7000000-0000-4000-8000-00000000f003");

    private static final String ERZEUGUNG = "erzeuger.a.p_erzeugung_w";
    private static final String EINHEIT_IST = "erzeuger.te[1].t_p_ist_w";
    private static final String EINHEIT_SOLL = "erzeuger.te[1].t_p_soll_w";

    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");
    private static final Instant ANFANG = Instant.parse("2026-12-09T21:00:00Z"); // 9.12. 22:00
    private static final Instant ENDE = Instant.parse("2026-12-14T11:00:00Z"); // 14.12. 12:00
    /** Ab hier falsch: 10.12. 17:25 (Berlin). */
    private static final Instant FALSCH_AB = Instant.parse("2026-12-10T16:25:00Z");
    /** Der erste richtige Wert: 14.12. 9:58:50 (Berlin), nach dem Neustart der SPS. */
    private static final Instant RICHTIG_AB = Instant.parse("2026-12-14T08:58:50Z");
    /** Der Zaun der Migration: 10.12. 0:00 bis 14.12. 9:58:50 (Berlin). */
    private static final Instant ZAUN_VON = Instant.parse("2026-12-09T23:00:00Z");
    /** Der Lauf des Verdichters: alle Viertelstunden noch vorläufig (endgültig erst 7 Tage nach Intervallende). */
    private static final Instant JETZT = Instant.parse("2026-12-15T12:00:00Z");

    /** Besondere Rohwerte (W), an beiden Anlagen gleich. */
    private static final Map<Instant, Long> BESONDERS = Map.of(
            Instant.parse("2026-12-09T22:55:00Z"), 8_040_000L, // 9.12. 23:55: zu hoch, aber vor dem Zaun - bleibt
            Instant.parse("2026-12-11T10:00:00Z"), 1_000L, // im Zaun, unter 150 kW: nicht zu unterscheiden - bleibt
            Instant.parse("2026-12-11T10:05:00Z"), 99_000_000L, // im Zaun, über 15 000 kW: ein anderer Fehler - bleibt
            Instant.parse("2026-12-14T08:58:45Z"), 8_040_000L, // die letzte falsche Lesung - wird berichtigt
            Instant.parse("2026-12-14T08:58:50Z"), 80_400L, // die erste richtige
            Instant.parse("2026-12-14T10:00:00Z"), 8_040_000L); // nach dem Zaun - bleibt

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    private JdbcTemplate root;
    private long folge;

    @Test
    void berichtigtNurDieHundertfachZuHohenWerteEngelhardtsImZaunRechnetNachUndIstWiederholbar() throws Exception {
        flyway().target(STAND_VORHER).load().migrate();
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        UUID entity = welt(MANDANT, ANLAGE, BOX, "edge-qdtaj8c");
        UUID fremdEntity = welt(FREMD_MANDANT, FREMD_ANLAGE, FREMD_BOX, "edge-fremd");
        root.update("INSERT INTO geraet (id, tenant_id, site_id, kennzeichen, einbau_kennzeichen, geraeteart, hersteller, "
                + "typ, eingebaut_am) VALUES (?, ?, ?, uems_geraet_kennzeichen(?), 'SPS', 'controller', 'Siemens', "
                + "'S7-1500', '2026-11-20T00:00:00Z')", STEUERUNG, MANDANT, ANLAGE, MANDANT);
        root.update("INSERT INTO erzeuger_vorgabe_lauf (geraet_id, tenant_id, site_id, verarbeitet_bis, fassung, zustand) "
                + "VALUES (?, ?, ?, '2026-12-15T11:58:00Z', 1, '{\"vorher\": true}'::jsonb)", STEUERUNG, MANDANT, ANLAGE);
        rohwerte(MANDANT, ANLAGE, BOX, entity, "bhkw-engelhardt");
        rohwerte(FREMD_MANDANT, FREMD_ANLAGE, FREMD_BOX, fremdEntity, "bhkw-fremd");

        // Wie der Betrieb: die Jobs verdichten, der UEMS-Lauf bildet die Viertelstunden.
        jobsVerdichten();
        ViertelstundeVerdichter verdichter = new ViertelstundeVerdichter(
                new JdbcTemplate(ds("voltpilot_admin", "voltpilot_admin_test_pw")),
                UemsTestKatalog.mitKwhTestkanaelen(), new SpaetankunftMelder(), 500, 40, 200_000);
        root.update("INSERT INTO messreihe_viertelstunde_arbeit (tenant_id, entity_id, messkanal, intervall_beginn, "
                + "grund) SELECT DISTINCT tenant_id, entity_id, point_key, time_bucket('15 minutes', time), 'eingang' "
                + "FROM device_measurement_sample WHERE entity_id IS NOT NULL ON CONFLICT DO NOTHING");
        verdichtenBisLeer(verdichter);

        assertThat(tagesmenge(LocalDate.of(2026, 12, 14))).as("das Portal zeigte 80 494 kWh für den 14.12.")
                .isGreaterThan(70_000);
        BigDecimal viertelVorher = viertelMittel(entity, ERZEUGUNG, "2026-12-12T12:00:00Z");
        assertThat(viertelVorher).isEqualByComparingTo("8040000");
        String viertelNachDemZaun = viertel(entity, ERZEUGUNG, "2026-12-14T10:30:00Z");
        Map<String, List<String>> fremdVorher = fremd();
        Map<String, List<String>> rohVorher = rohwerteEngelhardt();
        List<String> wieGesendet = wieGesendet();

        // ---- Die Migration ---------------------------------------------------------------------------------
        flyway().load().migrate();
        assertThat(angewandt()).isTrue();

        // 1. Rohwerte: genau die erwarteten, raw_numeric bleibt, was die SPS sandte.
        for (String punkt : List.of(ERZEUGUNG, EINHEIT_IST)) {
            Map<Instant, BigDecimal> jetzt = proben(BOX, punkt);
            assertThat(jetzt).hasSize(rohVorher.get(punkt).size());
            jetzt.forEach((t, wert) -> assertThat(wert).as(punkt + " " + t).isEqualByComparingTo(erwartet(t, true)));
        }
        assertThat(wieGesendet()).as("raw_numeric bleibt, was die SPS sandte").isEqualTo(wieGesendet);
        assertThat(rohwerteEngelhardt().get(EINHEIT_SOLL)).as("ein anderer Punkt bleibt")
                .isEqualTo(rohVorher.get(EINHEIT_SOLL));
        // v1-Anlagenprobe und v2.
        Map<Instant, BigDecimal> v1 = new TreeMap<>();
        root.query("SELECT time, pv_power_kw FROM telemetry WHERE device_id = ? ORDER BY time",
                rs -> { v1.put(rs.getTimestamp(1).toInstant(), rs.getBigDecimal(2)); }, BOX);
        v1.forEach((t, kw) -> assertThat(kw).as("v1 " + t)
                .isEqualByComparingTo(erwartet(t, true).divide(BigDecimal.valueOf(1000))));
        assertThat(root.queryForList("SELECT value FROM telemetry_v2 WHERE site_id = ? ORDER BY time", Double.class,
                ANLAGE)).containsExactly(80.4, 80.4, 80.4);

        // 2. Verdichtungen: die Tagesmengen aus den berichtigten Werten …
        for (int tag = 10; tag <= 14; tag++) {
            LocalDate d = LocalDate.of(2026, 12, tag);
            assertThat(tagesmenge(d)).as("Tagesmenge " + d).isCloseTo(erwarteteTagesmenge(d), within(1e-6));
        }
        assertThat(tagesmenge(LocalDate.of(2026, 12, 13))).isCloseTo(80.4 * 24, within(1e-6));
        // … und genau, was die Jobs aus ihnen bilden.
        Map<String, List<String>> nachMigration = verdichtungenEngelhardt();
        jobsVerdichten();
        assertThat(verdichtungenEngelhardt()).isEqualTo(nachMigration);
        assertThat(nachMigration.get("device_measurement_rollup_5m")).isNotEmpty();
        assertThat(nachMigration.get("device_measurement_rollup_15m")).isNotEmpty();
        assertThat(root.queryForObject("SELECT max(max_numeric) FROM device_measurement_rollup_5m WHERE device_id = ? "
                + "AND point_key = ? AND bucket >= '2026-12-12T00:00:00Z' AND bucket < '2026-12-13T00:00:00Z'",
                BigDecimal.class, BOX, ERZEUGUNG)).isEqualByComparingTo("80400");

        // 3. UEMS: eingereiht und neu gebildet; nach dem Zaun bleibt die Viertelstunde, wie sie war.
        assertThat(root.queryForList("SELECT DISTINCT tenant_id::text || '|' || grund FROM messreihe_viertelstunde_arbeit",
                String.class)).containsExactly(MANDANT + "|rueckrechnung");
        verdichtenBisLeer(verdichter);
        assertThat(viertelMittel(entity, ERZEUGUNG, "2026-12-12T12:00:00Z")).isEqualByComparingTo("80400");
        assertThat(viertelMittel(entity, EINHEIT_IST, "2026-12-12T12:00:00Z")).isEqualByComparingTo("80400");
        assertThat(viertel(entity, ERZEUGUNG, "2026-12-14T10:30:00Z")).isEqualTo(viertelNachDemZaun);

        // 4. Vorgaben: zur Neuableitung markiert; ein alter Läufer steht bei 'infinity' still.
        assertThat(root.queryForObject("SELECT neu_ableiten AND verarbeitet_bis = 'infinity' AND zustand->>'vorher' = 'true' "
                + "FROM erzeuger_vorgabe_lauf WHERE geraet_id = ?", Boolean.class, STEUERUNG)).isTrue();

        // 5. Die andere Anlage: unberührt, Zeile für Zeile.
        assertThat(fremd()).isEqualTo(fremdVorher);

        // 6. Ohne Kompression: UPDATE traf gewöhnliche Chunks, und so bleibt es.
        assertThat(root.queryForList("SELECT hypertable_name::text FROM timescaledb_information.hypertables "
                + "WHERE compression_enabled AND hypertable_name IN ('device_measurement_sample', 'telemetry', "
                + "'telemetry_v2', 'telemetry_rollup_15m', 'telemetry_rollup_1h', 'telemetry_rollup_1d', "
                + "'device_measurement_rollup_5m', 'device_measurement_rollup_15m', 'messreihe_viertelstunde')",
                String.class)).isEmpty();

        // ---- Ein zweiter Lauf ändert nichts -------------------------------------------------------------------
        Map<String, List<String>> alles = new LinkedHashMap<>(rohwerteEngelhardt());
        alles.putAll(verdichtungenEngelhardt());
        alles.putAll(fremd());
        alles.put("lauf", root.queryForList("SELECT x::text FROM erzeuger_vorgabe_lauf x", String.class));
        alles.put("viertel", root.queryForList("SELECT concat_ws('|', entity_id, messkanal, intervall_beginn, mittel, "
                + "version, berechnet_am) FROM messreihe_viertelstunde ORDER BY 1", String.class));
        root.execute(migration());
        assertThat(root.queryForObject("SELECT count(*) FROM messreihe_viertelstunde_arbeit", Long.class)).isZero();
        Map<String, List<String>> nochmal = new LinkedHashMap<>(rohwerteEngelhardt());
        nochmal.putAll(verdichtungenEngelhardt());
        nochmal.putAll(fremd());
        nochmal.put("lauf", root.queryForList("SELECT x::text FROM erzeuger_vorgabe_lauf x", String.class));
        nochmal.put("viertel", root.queryForList("SELECT concat_ws('|', entity_id, messkanal, intervall_beginn, mittel, "
                + "version, berechnet_am) FROM messreihe_viertelstunde ORDER BY 1", String.class));
        assertThat(nochmal).isEqualTo(alles);
    }

    @Test
    void ohneDieAnlageEngelhardtAendertSieNichts() throws Exception {
        flyway().target(STAND_VORHER).load().migrate();
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        // Dieselben Kennungen von Anlage und Box, aber ein anderer Mandant: kein Engelhardt.
        UUID entity = welt(FREMD_MANDANT, ANLAGE, BOX, "edge-fremd");
        rohwerte(FREMD_MANDANT, ANLAGE, BOX, entity, "bhkw-fremd");
        Map<String, List<String>> vorher = rohwerteEngelhardt();
        flyway().load().migrate();
        assertThat(angewandt()).isTrue();
        assertThat(rohwerteEngelhardt()).isEqualTo(vorher);
        assertThat(root.queryForObject("SELECT count(*) FROM erzeuger_vorgabe_lauf", Long.class)).isZero();
        assertThat(root.queryForObject("SELECT count(*) FROM messreihe_viertelstunde_arbeit", Long.class)).isZero();
    }

    // ---- Die Welt --------------------------------------------------------------------------------------------

    /** Mandant, Anlage, Box und die Komponente der Anlagensteuerung (UEMS-Reihe); gibt die Komponente zurück. */
    private UUID welt(UUID mandant, UUID anlage, UUID box, String ref) {
        root.update("INSERT INTO tenant (id, name) VALUES (?, ?)", mandant, "Mandant " + ref);
        root.update("INSERT INTO site (id, tenant_id, name) VALUES (?, ?, 'Zuhause')", anlage, mandant);
        root.update("INSERT INTO device (id, tenant_id, site_id, external_ref, status) VALUES (?, ?, ?, ?, 'claimed')",
                box, mandant, anlage, ref);
        UUID entity = root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, entity_type, "
                + "device_id, communication, connection_json, created_at) VALUES (?, ?, 'consumer', 'Anlagensteuerung', "
                + "'anlagensteuerung', ?, 'modbus_tcp', '{\"ip\":\"192.168.10.20\",\"unit_id\":1}'::jsonb, "
                + "'2026-11-20T00:00:00Z') RETURNING id", UUID.class, mandant, anlage, box);
        for (String punkt : List.of(ERZEUGUNG, EINHEIT_IST)) {
            root.update("INSERT INTO device_measurement_selection (tenant_id, site_id, device_id, entity_id, point_key, "
                    + "enabled, cadence_s, desired_revision, enabled_at, catalog_version, changed_by, apply_status, "
                    + "retention_class, long_term_strategy) VALUES (?, ?, ?, ?, ?, true, 300, 1, "
                    + "'2026-11-20T00:00:00Z', '2026.12.07.1', 'test', 'pending_edge', 'live_power', 'fifteen_minute')",
                    mandant, anlage, box, entity, punkt);
        }
        return entity;
    }

    /**
     * Rohwerte im 5-Minuten-Takt: die Erzeugung (fünf Minuten lang verdichtet), die Einheit (15 Minuten, nur roh,
     * ohne decoded_numeric), dazu stündlich ein Sollwert, der zufällig so groß ist. Die v1-Anlagenprobe der Box
     * (kW, wie {@code erzeugerbild.Quelle}) und drei v2-Werte.
     */
    private void rohwerte(UUID mandant, UUID anlage, UUID box, UUID entity, String v2Entity) {
        List<Object[]> proben = new ArrayList<>();
        List<Object[]> v1 = new ArrayList<>();
        for (Instant t : zeiten()) {
            BigDecimal w = gespeichert(t);
            proben.add(new Object[] {ts(t), mandant, anlage, box, entity, ERZEUGUNG, w, w, folge++, 300});
            proben.add(new Object[] {ts(t), mandant, anlage, box, entity, EINHEIT_IST, w, null, folge++, 900});
            if (t.getEpochSecond() % 3600 == 0) {
                proben.add(new Object[] {ts(t), mandant, anlage, box, entity, EINHEIT_SOLL,
                        BigDecimal.valueOf(8_040_000), null, folge++, 300});
            }
            v1.add(new Object[] {ts(t), mandant, anlage, box, w.max(BigDecimal.ZERO).divide(BigDecimal.valueOf(1000))});
        }
        root.batchUpdate("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, "
                + "entity_id, point_key, raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, "
                + "aggregation_kind, long_term_cadence_s, role) VALUES (?, ?::timestamptz + interval '3 seconds', ?, ?, "
                + "?, ?, ?, ?, ?, 'good', '2026.12.07.1', ?, 'gauge', ?, 'fuehrend')",
                proben.stream().map(p -> new Object[] {p[0], p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9]})
                        .toList());
        root.batchUpdate("INSERT INTO telemetry (time, tenant_id, site_id, device_id, pv_power_kw) VALUES (?, ?, ?, ?, ?)",
                v1);
        for (String t : List.of("2026-12-11T12:00:00Z", "2026-12-11T12:05:00Z", "2026-12-11T12:10:00Z")) {
            root.update("INSERT INTO telemetry_v2 (time, tenant_id, site_id, device_id, entity_id, channel, value) "
                    + "VALUES (?, ?, ?, ?, ?, 'pv_power_kw', 8040)", ts(Instant.parse(t)), mandant, anlage, box, v2Entity);
        }
    }

    private static List<Instant> zeiten() {
        List<Instant> out = new ArrayList<>();
        for (Instant t = ANFANG; t.isBefore(ENDE); t = t.plus(Duration.ofMinutes(5))) {
            out.add(t);
        }
        for (Instant t : BESONDERS.keySet()) {
            if (!out.contains(t)) {
                out.add(t);
            }
        }
        out.sort(null);
        return out;
    }

    /** Was die SPS meldete (W): 80,4 kW, der Motor steht am 12.12. von 3:00 bis 3:30; dazwischen 100-fach. */
    private static BigDecimal gespeichert(Instant t) {
        if (BESONDERS.containsKey(t)) {
            return BigDecimal.valueOf(BESONDERS.get(t));
        }
        boolean steht = !t.isBefore(Instant.parse("2026-12-12T02:00:00Z"))
                && t.isBefore(Instant.parse("2026-12-12T02:30:00Z"));
        long wahr = steht ? 0 : 80_400;
        boolean falsch = !t.isBefore(FALSCH_AB) && t.isBefore(RICHTIG_AB);
        return BigDecimal.valueOf(falsch ? wahr * 100 : wahr);
    }

    /** Was nach der Migration gilt: im Zaun und 150 kW < Wert ≤ 15 000 kW geteilt durch 100, sonst wie gemeldet. */
    private static BigDecimal erwartet(Instant t, boolean engelhardt) {
        BigDecimal w = gespeichert(t);
        boolean imZaun = !t.isBefore(ZAUN_VON) && t.isBefore(RICHTIG_AB);
        boolean eindeutig = w.compareTo(BigDecimal.valueOf(150_000)) > 0 && w.compareTo(BigDecimal.valueOf(15_000_000)) <= 0;
        return engelhardt && imZaun && eindeutig ? w.divide(BigDecimal.valueOf(100)) : w;
    }

    /** Die Tagesmenge der Erzeugung wie telemetry_anlage_15m: je Viertelstunde Mittel × 0,25, summiert. */
    private static double erwarteteTagesmenge(LocalDate tag) {
        Map<Instant, List<BigDecimal>> viertel = new TreeMap<>();
        for (Instant t : zeiten()) {
            if (t.atZone(BERLIN).toLocalDate().equals(tag)) {
                Instant v = Instant.ofEpochSecond(t.getEpochSecond() / 900 * 900);
                viertel.computeIfAbsent(v, k -> new ArrayList<>())
                        .add(erwartet(t, true).max(BigDecimal.ZERO).divide(BigDecimal.valueOf(1000)));
            }
        }
        double summe = 0;
        for (List<BigDecimal> werte : viertel.values()) {
            BigDecimal s = werte.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
            summe += s.divide(BigDecimal.valueOf(werte.size()), 12, RoundingMode.HALF_UP).doubleValue() * 0.25;
        }
        return summe;
    }

    // ---- Werkzeug --------------------------------------------------------------------------------------------

    /** Die Verdichtungen, wie sie die Jobs bilden (ohne die COMMITs der Job-Prozeduren). */
    private void jobsVerdichten() {
        root.execute("CALL refresh_telemetry_rollups('2026-12-09T00:00:00Z')");
        root.execute("CALL refresh_telemetry_v2_rollups('2026-12-09T00:00:00Z')");
        root.execute("CALL refresh_device_measurement_rollup('device_measurement_rollup_5m', '5 minutes', "
                + "'2026-12-09T00:00:00Z')");
        root.execute("CALL refresh_device_measurement_rollup('device_measurement_rollup_15m', '15 minutes', "
                + "'2026-12-09T00:00:00Z')");
    }

    private void verdichtenBisLeer(ViertelstundeVerdichter verdichter) {
        while (verdichter.verdichteEinenStapel(JETZT)[0] > 0) {
            // weiter
        }
    }

    private double tagesmenge(LocalDate tag) {
        return root.queryForObject("SELECT pv_kwh FROM telemetry_rollup_1d WHERE site_id = ? AND bucket = ?",
                Double.class, ANLAGE, ts(tag.atStartOfDay(BERLIN).toInstant()));
    }

    private BigDecimal viertelMittel(UUID entity, String kanal, String beginn) {
        return root.queryForObject("SELECT mittel FROM messreihe_viertelstunde WHERE entity_id = ? AND messkanal = ? "
                + "AND intervall_beginn = ?", BigDecimal.class, entity, kanal, ts(Instant.parse(beginn)));
    }

    private String viertel(UUID entity, String kanal, String beginn) {
        return root.queryForObject("SELECT x::text FROM messreihe_viertelstunde x WHERE entity_id = ? AND messkanal = ? "
                + "AND intervall_beginn = ?", String.class, entity, kanal, ts(Instant.parse(beginn)));
    }

    private Map<Instant, BigDecimal> proben(UUID box, String punkt) {
        Map<Instant, BigDecimal> out = new TreeMap<>();
        root.query("SELECT time, coalesce(decoded_numeric, raw_numeric) FROM device_measurement_sample "
                + "WHERE device_id = ? AND point_key = ? ORDER BY time",
                rs -> { out.put(rs.getTimestamp(1).toInstant(), rs.getBigDecimal(2)); }, box, punkt);
        return out;
    }

    private Map<String, List<String>> rohwerteEngelhardt() {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String punkt : List.of(ERZEUGUNG, EINHEIT_IST, EINHEIT_SOLL)) {
            out.put(punkt, root.queryForList("SELECT concat_ws('|', time, raw_numeric, decoded_numeric) "
                    + "FROM device_measurement_sample WHERE device_id = ? AND point_key = ? ORDER BY time",
                    String.class, BOX, punkt));
        }
        out.put("telemetry", root.queryForList("SELECT x::text FROM telemetry x WHERE device_id = ? ORDER BY time",
                String.class, BOX));
        out.put("telemetry_v2", root.queryForList("SELECT x::text FROM telemetry_v2 x WHERE site_id = ? ORDER BY time",
                String.class, ANLAGE));
        return out;
    }

    private List<String> wieGesendet() {
        return root.queryForList("SELECT concat_ws('|', point_key, time, raw_numeric) FROM device_measurement_sample "
                + "WHERE device_id = ? ORDER BY 1", String.class, BOX);
    }

    private Map<String, List<String>> verdichtungenEngelhardt() {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String t : List.of("telemetry_rollup_15m", "telemetry_rollup_1h", "telemetry_rollup_1d",
                "telemetry_v2_rollup_15m", "telemetry_v2_rollup_1h", "telemetry_v2_rollup_1d",
                "device_measurement_rollup_5m", "device_measurement_rollup_15m")) {
            out.put(t, root.queryForList("SELECT x::text FROM " + t + " x WHERE site_id = ? AND bucket >= ? "
                    + "AND bucket < ? ORDER BY 1", String.class, ANLAGE, ts(ZAUN_VON),
                    ts(Instant.parse("2026-12-14T23:00:00Z"))));
        }
        return out;
    }

    /** Alles der anderen Anlage, Zeile für Zeile. */
    private Map<String, List<String>> fremd() {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String t : List.of("device_measurement_sample", "telemetry", "telemetry_v2", "telemetry_rollup_15m",
                "telemetry_rollup_1h", "telemetry_rollup_1d", "telemetry_v2_rollup_15m", "telemetry_v2_rollup_1h",
                "telemetry_v2_rollup_1d", "device_measurement_rollup_5m", "device_measurement_rollup_15m",
                "messreihe_viertelstunde")) {
            List<String> zeilen = root.queryForList("SELECT x::text FROM " + t + " x WHERE tenant_id = ? ORDER BY 1",
                    String.class, FREMD_MANDANT);
            assertThat(zeilen).as("fremd " + t + " ist gefüllt").isNotEmpty();
            out.put("fremd " + t, zeilen);
        }
        return out;
    }

    private boolean angewandt() {
        return Boolean.TRUE.equals(root.queryForObject("SELECT bool_or(success) FROM flyway_schema_history "
                + "WHERE version = ?", Boolean.class, VERSION));
    }

    private String migration() throws Exception {
        return new String(getClass().getResourceAsStream(MIGRATION).readAllBytes(), StandardCharsets.UTF_8);
    }

    private static Timestamp ts(Instant t) {
        return Timestamp.from(t);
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

    private DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
