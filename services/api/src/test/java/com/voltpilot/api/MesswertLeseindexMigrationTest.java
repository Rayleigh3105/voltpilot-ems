package com.voltpilot.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.geraete.BoxBefundSql;
import com.voltpilot.api.geraete.BoxDatenBestand;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * V20261212100100 entfernt {@code idx_device_measurement_sample_read} {@code (device_id, point_key, time DESC)}:
 * ein Doppel von {@code idx_device_measurement_sample_tenant} {@code (tenant_id, device_id, point_key, time DESC)}.
 * Belegt wird je Leseabfrage, die ihn nutzen konnte, mit EXPLAIN unter {@code voltpilot_app} (RLS mit Mandant)
 * und unter {@code voltpilot_admin} (ohne RLS):
 * <ul>
 *   <li>eine Abfrage, deren Plan den Leseindex vorher nicht nutzte, hat nachher denselben Plan, Zeichen für
 *       Zeichen. Das sind alle Abfragen mit {@code tenant_id} in der Bedingung (ausdrücklich oder über RLS): der
 *       Mandanten-Index hat dieselben Spalten mit {@code tenant_id} davor, der Planer nimmt ihn schon heute.
 *   <li>eine Abfrage, deren Plan ihn nutzte, und die beiden umgebauten Box-Abfragen greifen nachher über einen
 *       Index je Gerät oder Reihe zu, dessen führende Spalten die Index-Bedingung nennt
 *       ({@link #FUEHRENDE_SPALTEN}) - kein Seq Scan, kein voller Index-Lauf. {@code enable_seqscan = off} macht
 *       den Planer unabhängig von der kleinen Testmenge.
 *   <li>jede Abfrage läuft nachher auch (die SkipScan-Falle unter RLS zeigt sich nur beim Ausführen,
 *       {@code VorgabenDatenlueckenSkipScanTest}).
 *   <li>die beiden Admin-Abfragen ohne Mandant (Box-Befund, Box-Datenbestand) nutzten vorher genau diesen Index;
 *       ohne die {@code tenant_id} fänden sie nachher keinen. Mit ihr finden sie den Mandanten-Index.
 * </ul>
 * Die Abfragen liegen in vier Diensten und zwei Modulen. Wo der Text nicht zugänglich ist, läuft ein Zwilling mit
 * festen Werten, dessen Bedingungs-Text an die Quelldatei gepinnt ist ({@link #dieZwillingeStehenSoInDerQuelle}).
 * Die Pläne vorher und nachher stehen in {@code target/messwert-leseindex-belege.txt}.
 *
 * <p>Vorher heißt: jede Migration außer dieser, sie kommt danach spät an. Nicht der Stand vor ihr, denn die Abfragen
 * sind der heutige Code: {@code BoxDatenBestand} fragt jede Tabelle mit {@code device_id} ab, auch die späterer
 * Migrationen ({@code consumer_stage_event} aus V20261222100000), und läuft nur auf dem heutigen Schema. So
 * unterscheiden sich die Pläne vorher und nachher allein durch diese Migration.
 */
@Testcontainers(disabledWithoutDocker = true)
class MesswertLeseindexMigrationTest {

    private static final String VERSION = "20261212100100";
    private static final String MIGRATION = "/db/migration/V20261212100100__messwert_leseindex_entfernen.sql";
    private static final String LESEINDEX = "idx_device_measurement_sample_read";
    private static final List<String> BLEIBEN = List.of(
            "idx_device_measurement_sample_tenant", "uq_device_measurement_sample_reihe",
            "uq_device_measurement_sample_box", "uq_device_measurement_sample_box_komponente",
            "device_measurement_sample_time_idx", "idx_device_measurement_sample_eingang",
            "uq_device_measurement_sample_ablesung");

    private static final String T_A = "c1000000-0000-4000-8000-0000000000a1";
    private static final String T_B = "c1000000-0000-4000-8000-0000000000b1";
    private static final String S_A = "c2000000-0000-4000-8000-0000000000a1";
    private static final String S_B = "c2000000-0000-4000-8000-0000000000b1";
    private static final String D_A1 = "c3000000-0000-4000-8000-0000000000a1";
    private static final String D_A2 = "c3000000-0000-4000-8000-0000000000a2";
    private static final String D_B1 = "c3000000-0000-4000-8000-0000000000b1";
    private static final String E_A1 = "c4000000-0000-4000-8000-0000000000a1";
    private static final String E_A2 = "c4000000-0000-4000-8000-0000000000a2";
    private static final String E_B1 = "c4000000-0000-4000-8000-0000000000b1";
    private static final String K_A1 = "c5000000-0000-4000-8000-0000000000a1";

    /**
     * Die Indexe, die einen Zugriff je Gerät oder Reihe tragen, mit ihren führenden Spalten: die Index-Bedingung muss
     * jede davon nennen. Eine Bedingung nur auf einer hinteren Spalte liest den ganzen Index (Postgres 16 kennt
     * keinen Skip-Scan im B-Baum), der Zeit- und der Eingangsindex lesen alle Geräte des Zeitraums.
     */
    private static final Map<String, List<String>> FUEHRENDE_SPALTEN = Map.of(
            "idx_device_measurement_sample_tenant", List.of("tenant_id", "device_id"),
            "uq_device_measurement_sample_reihe", List.of("tenant_id", "entity_id"),
            "uq_device_measurement_sample_box", List.of("device_id"),
            "uq_device_measurement_sample_box_komponente", List.of("device_id"),
            LESEINDEX, List.of("device_id"));

    private static final Path BELEGE = Path.of("target", "messwert-leseindex-belege.txt");
    private static final ObjectMapper JSON = new ObjectMapper();

    @Container
    final TestDatenbank POSTGRES = new TestDatenbank();

    private enum Rolle { APP, ADMIN }

    /** Eine Leseabfrage; {@code streng}: ihr Plan muss nachher die führenden Spalten nennen, auch ohne Leseindex vorher. */
    private record Abfrage(String name, Set<Rolle> rollen, String sql, boolean streng) {
        Abfrage(String name, Set<Rolle> rollen, String sql) {
            this(name, rollen, sql, false);
        }
    }

    // ---- Indexe -----------------------------------------------------------------------------------------------

    @Test
    void derLeseindexIstAufHypertableUndChunksWegJederPlanBleibtSelektivUndJedeAbfrageLaeuft(@TempDir Path ohneDiese)
            throws Exception {
        flyway().locations("filesystem:" + ohneDieseMigration(ohneDiese)).load().migrate();
        assertThat(angewandt(VERSION)).isFalse();
        bestand();
        int chunks = Integer.parseInt(wert("SELECT count(*)::text FROM show_chunks('device_measurement_sample')"));
        assertThat(chunks).as("1-Tages-Chunks").isGreaterThanOrEqualTo(5);
        assertThat(indizes(LESEINDEX)).as("vorher: Hypertable + je Chunk").hasSize(chunks + 1);

        StringBuilder belege = new StringBuilder("Pläne vor und nach V" + VERSION + " (enable_seqscan = off)\n");
        Instant von = jetzt().minus(Duration.ofHours(30));
        Instant bis = jetzt().minus(Duration.ofHours(6));
        List<Abfrage> abfragen = abfragen(von, bis);
        List<Abfrage> alteFormen = alteFormen();
        Map<String, String> vorher = new LinkedHashMap<>();
        for (Abfrage a : concat(abfragen, alteFormen)) {
            for (Rolle r : a.rollen()) {
                vorher.put(a.name() + " / " + r, plan(r, a.sql(), false));
            }
        }
        for (Abfrage a : alteFormen) {
            assertThat(vorher.get(a.name() + " / ADMIN")).as(a.name() + " nutzte vorher den Leseindex")
                    .contains(LESEINDEX);
        }

        MigrateResult spaet = flyway().load().migrate();
        assertThat(spaet.migrations).extracting(m -> m.version).containsExactly(VERSION);

        assertThat(indizes(LESEINDEX)).as("nachher: nirgends mehr").isEmpty();
        for (String name : BLEIBEN) {
            assertThat(indizes(name)).as(name + " bleibt überall").hasSize(chunks + 1);
        }
        Set<String> chunkNamen = Set.copyOf(zeilen("SELECT chunk_name FROM timescaledb_information.chunks "
                + "WHERE hypertable_name = 'device_measurement_sample'"));
        List<String> verstoesse = new ArrayList<>();
        List<String> nutztenLeseindex = new ArrayList<>();
        for (Abfrage a : abfragen) {
            for (Rolle r : a.rollen()) {
                String name = a.name() + " / " + r;
                String planVorher = vorher.get(name);
                String planNachher = plan(r, a.sql(), false);
                boolean leseindexVorher = planVorher.contains(LESEINDEX);
                if (leseindexVorher) {
                    nutztenLeseindex.add(name);
                }
                List<String> fehler = new ArrayList<>();
                int zugriffe = pruefe(JSON.readTree(plan(r, a.sql(), true)), chunkNamen, fehler,
                        a.streng() || leseindexVorher);
                if (zugriffe == 0) {
                    fehler.add("kein Index-Zugriff auf device_measurement_sample im Plan");
                }
                if (!leseindexVorher && !planNachher.equals(planVorher)) {
                    fehler.add("der Plan hat sich geändert, obwohl er den Leseindex nicht nutzte");
                }
                fehler.forEach(f -> verstoesse.add(name + ": " + f));
                ausfuehren(r, a.sql());
                belege.append("\n=== ").append(name).append(leseindexVorher ? " (nutzte den Leseindex)" : "")
                        .append("\n--- vorher\n").append(planVorher)
                        .append("--- nachher").append(planNachher.equals(planVorher) ? " (unverändert)" : "")
                        .append("\n").append(planNachher);
            }
        }
        belege.insert(0, "Den Leseindex nutzten vorher: "
                + (nutztenLeseindex.isEmpty() ? "keine der heutigen Abfragen" : nutztenLeseindex) + "\n");
        for (Abfrage a : alteFormen) {
            String name = a.name() + " / ADMIN";
            List<String> fehler = new ArrayList<>();
            pruefe(JSON.readTree(plan(Rolle.ADMIN, a.sql(), true)), chunkNamen, fehler, true);
            assertThat(fehler).as(name + ": ohne tenant_id fände sie nachher keinen passenden Index").isNotEmpty();
            belege.append("\n=== ").append(name).append(" (alte Form, nur zum Vergleich)\n--- vorher\n")
                    .append(vorher.get(name)).append("--- nachher\n").append(plan(Rolle.ADMIN, a.sql(), false));
        }
        Files.createDirectories(BELEGE.getParent());
        Files.writeString(BELEGE, belege.toString(), StandardCharsets.UTF_8);
        assertThat(verstoesse).as("Zugriffe ohne Geräte-/Reihen-Bedingung im Index (Pläne in " + BELEGE + ")")
                .isEmpty();
    }

    @Test
    void einZweiterLaufDerselbenMigrationAendertNichts() throws Exception {
        flyway().load().migrate();
        exec(new String(getClass().getResourceAsStream(MIGRATION).readAllBytes(), StandardCharsets.UTF_8));
        assertThat(indizes(LESEINDEX)).isEmpty();
        assertThat(indizes("idx_device_measurement_sample_tenant")).isNotEmpty();
    }

    /**
     * Die Zwillinge stehen so in der Quelle: je Zwilling ein Stück Bedingungs-Text, das die Quelldatei wörtlich
     * enthält (Java-Verkettungen und Zeilenumbrüche herausgerechnet). Ändert jemand eine dieser Abfragen, zeigt
     * dieser Test, welcher Zwilling nachzuziehen ist.
     */
    @Test
    void dieZwillingeStehenSoInDerQuelle() throws Exception {
        Map<String, List<String>> stellen = new LinkedHashMap<>();
        stellen.put("src/main/java/com/voltpilot/api/measurement/MeasurementHistoryService.java", List.of(
                "SELECT EXISTS(SELECT 1 FROM device_measurement_sample WHERE tenant_id=? AND site_id=? AND device_id=? AND ",
                " AND quality='good' AND edge_entity_id IS NULL AND time>=? AND time<=? AND (raw_numeric IS NOT NULL OR raw_text IS NOT NULL))",
                "previous_numeric FROM device_measurement_sample WHERE tenant_id=? AND site_id=? AND device_id=? AND ",
                " AND quality='good' AND edge_entity_id IS NULL AND time>=? AND time<=?),",
                "FROM device_measurement_sample WHERE tenant_id=? AND site_id=? AND device_id=? AND ",
                "AND quality='good' AND edge_entity_id IS NULL AND time<? ORDER BY time DESC,edge_sequence DESC LIMIT 1"));
        stellen.put("src/main/java/com/voltpilot/api/uems/MessstelleRegisterRepository.java", List.of(
                "FROM device_measurement_sample s JOIN site st ON st.id = s.site_id WHERE s.device_id = l.device_id AND s.point_key = l.kanal AND s.quality = 'good' AND s.time >= l.ab AND s.time <= ? ORDER BY s.time DESC LIMIT 1",
                "FROM device_measurement_sample s JOIN site st ON st.id = s.site_id WHERE s.device_id = l.device_id AND s.point_key = l.kanal AND s.time >= l.ab AND s.time <= ? LIMIT 1"));
        stellen.put("src/main/java/com/voltpilot/api/uems/MessstelleWerteService.java", List.of(
                "WHERE EXISTS (SELECT 1 FROM device_measurement_sample s JOIN site st ON st.id = s.site_id WHERE s.device_id = d.device_id AND s.point_key = b.kanal AND s.quality = 'good' AND s.time >= b.von AND s.time < b.bis)"));
        stellen.put("src/main/java/com/voltpilot/api/uems/MessstelleFormelWerteRepository.java", List.of(
                "WHERE tenant_id = ? AND site_id = k.site AND device_id = k.device AND point_key = k.pk AND (edge_entity_id IS NULL OR edge_entity_id = k.e) AND quality = 'good' AND COALESCE(decoded_numeric, raw_numeric) IS NOT NULL ORDER BY time DESC, edge_sequence DESC LIMIT 1",
                "WHERE tenant_id = ? AND site_id = ? AND device_id = ? AND point_key = ? AND (edge_entity_id IS NULL OR edge_entity_id = ?) AND quality = 'good' AND COALESCE(decoded_numeric, raw_numeric) IS NOT NULL ORDER BY time DESC, edge_sequence DESC LIMIT 1",
                "WHERE tenant_id = ? AND site_id = ? AND device_id = ? AND point_key = ? AND edge_entity_id = ? AND quality = 'good' AND time >= ? AND time < ?)"));
        stellen.put("src/main/java/com/voltpilot/api/erzeuger/VorgabenLaufRepository.java", List.of(
                "AND EXISTS (SELECT 1 FROM device_measurement_sample d WHERE d.tenant_id = ? AND d.entity_id = ? AND d.device_id = e.device_id AND d.time > ? AND d.time <= ?)"));
        stellen.put("src/main/java/com/voltpilot/api/entities/WechselrichterUntergrenzeRepository.java", List.of(
                "FROM device_measurement_sample WHERE tenant_id = ? AND device_id = ? AND point_key = ? AND (entity_id IS NULL OR entity_id = ?) AND role IS DISTINCT FROM 'spiegel' AND time >= ? ORDER BY time DESC LIMIT ?"));
        stellen.put("../timescale-writer/src/main/java/com/voltpilot/writer/MeasurementWriteRepository.java", List.of(
                "quality FROM device_measurement_sample WHERE tenant_id=? AND site_id=? AND device_id=? AND point_key=? AND (time<? OR (time=? AND edge_sequence<?)) ",
                "(reihe == null ? \"\" : \"AND entity_id=? \")",
                "ORDER BY time DESC,edge_sequence DESC LIMIT 1"));
        stellen.put("src/main/java/com/voltpilot/api/uems/LueckenMelder.java", List.of(
                "SELECT min(s.received_at) AS x FROM device_measurement_sample s WHERE s.tenant_id = ? AND s.device_id = ? AND s.time >= ? AND s.time < ? AND s.delivery = 'nachgeliefert'",
                "FROM device_measurement_sample s JOIN measurement_point mp ON mp.id = s.entity_id AND mp.tenant_id = s.tenant_id WHERE s.tenant_id = ? AND s.device_id = ? AND mp.data_source_id = ? AND s.time >= ? AND s.time < ? AND s.delivery = 'nachgeliefert' AND %s",
                "SPUR = \"s.entity_id IS NOT NULL AND s.role IS DISTINCT FROM 'spiegel'\""));
        stellen.put("src/main/java/com/voltpilot/api/uems/KanalbindungLauf.java", List.of(
                "(SELECT 1 FROM device_measurement_sample w WHERE w.tenant_id=? AND w.entity_id=? AND w.point_key=? AND w.device_id=e.device_id AND w.time>=? AND w.time<=?)"));
        List<String> fehlt = new ArrayList<>();
        for (Map.Entry<String, List<String>> e : stellen.entrySet()) {
            String quelle = normalisiert(Files.readString(Path.of(e.getKey()), StandardCharsets.UTF_8));
            for (String stueck : e.getValue()) {
                if (!quelle.contains(normalisiert(stueck))) {
                    fehlt.add(e.getKey() + ": " + stueck);
                }
            }
        }
        assertThat(fehlt).as("Zwilling und Quelle laufen auseinander").isEmpty();
    }

    // ---- Die Abfragen -----------------------------------------------------------------------------------------

    /** Jede Leseabfrage auf device_measurement_sample mit device_id in der Bedingung, mit festen Werten. */
    private static List<Abfrage> abfragen(Instant von, Instant bis) throws Exception {
        Set<Rolle> beide = Set.of(Rolle.APP, Rolle.ADMIN);
        Set<Rolle> app = Set.of(Rolle.APP);
        String v = "'" + von + "'::timestamptz";
        String b = "'" + bis + "'::timestamptz";
        String box = "tenant_id='" + T_A + "' AND site_id='" + S_A + "' AND device_id='" + D_A1 + "'";
        List<Abfrage> a = new ArrayList<>();
        // MeasurementHistoryService (Messwert-Verlauf je Box, app)
        a.add(new Abfrage("MeasurementHistoryService: Rohwerte vorhanden", beide,
                "SELECT EXISTS(SELECT 1 FROM device_measurement_sample WHERE " + box + " AND point_key='pt.2'"
                        + " AND quality='good' AND edge_entity_id IS NULL AND time>=" + v + " AND time<=" + b
                        + " AND (raw_numeric IS NOT NULL OR raw_text IS NOT NULL))"));
        a.add(new Abfrage("MeasurementHistoryService: Rohwerte", beide,
                "SELECT time, lag(COALESCE(decoded_numeric,raw_numeric)) OVER (PARTITION BY tenant_id,site_id,"
                        + "device_id,point_key ORDER BY time,edge_sequence) previous_numeric"
                        + " FROM device_measurement_sample WHERE " + box + " AND point_key='pt.2'"
                        + " AND quality='good' AND edge_entity_id IS NULL AND time>=" + v + " AND time<=" + b));
        a.add(new Abfrage("MeasurementHistoryService: Rohwerte mit Muster", beide,
                "SELECT time FROM device_measurement_sample WHERE " + box + " AND point_key LIKE 'pt.%' ESCAPE '\\'"
                        + " AND quality='good' AND edge_entity_id IS NULL AND time>=" + v + " AND time<=" + b));
        a.add(new Abfrage("MeasurementHistoryService: Stand vor dem Fenster", beide,
                "SELECT COALESCE(decoded_numeric,raw_numeric) FROM device_measurement_sample WHERE " + box
                        + " AND point_key='pt.2' AND quality='good' AND edge_entity_id IS NULL AND time<" + v
                        + " ORDER BY time DESC,edge_sequence DESC LIMIT 1"));
        // MessstelleRegisterRepository.WERTE (app, Mandant nur über RLS): beide LATERAL-Zugriffe
        a.add(new Abfrage("MessstelleRegisterRepository.WERTE: jüngster Wert", app,
                "SELECT s.time AS zeit FROM device_measurement_sample s JOIN site st ON st.id = s.site_id"
                        + " WHERE s.device_id = '" + D_A1 + "' AND s.point_key = 'pt.1' AND s.quality = 'good'"
                        + " AND s.time >= " + v + " AND s.time <= " + b + " ORDER BY s.time DESC LIMIT 1"));
        a.add(new Abfrage("MessstelleRegisterRepository.WERTE: je ein Wert", app,
                "SELECT true AS gab_es FROM device_measurement_sample s JOIN site st ON st.id = s.site_id"
                        + " WHERE s.device_id = '" + D_A1 + "' AND s.point_key = 'pt.1'"
                        + " AND s.time >= " + v + " AND s.time <= " + b + " LIMIT 1"));
        // MessstelleWerteService (app, Mandant nur über RLS)
        a.add(new Abfrage("MessstelleWerteService: Lücke trotz Werten", app,
                "SELECT EXISTS (SELECT 1 FROM device_measurement_sample s JOIN site st ON st.id = s.site_id"
                        + " WHERE s.device_id = '" + D_A1 + "' AND s.point_key = 'pt.1' AND s.quality = 'good'"
                        + " AND s.time >= " + v + " AND s.time < " + b + ")"));
        // MessstelleFormelWerteRepository (app)
        String formel = " AND site_id = '" + S_A + "' AND device_id = '" + D_A1 + "' AND point_key = 'pt.6'";
        a.add(new Abfrage("MessstelleFormelWerteRepository: jüngste Werte (LATERAL)", beide,
                "SELECT COALESCE(decoded_numeric, raw_numeric) AS wert, time FROM device_measurement_sample"
                        + " WHERE tenant_id = '" + T_A + "'" + formel
                        + " AND (edge_entity_id IS NULL OR edge_entity_id = '" + K_A1 + "')"
                        + " AND quality = 'good' AND COALESCE(decoded_numeric, raw_numeric) IS NOT NULL"
                        + " ORDER BY time DESC, edge_sequence DESC LIMIT 1"));
        a.add(new Abfrage("MessstelleFormelWerteRepository: Verlauf 15 min", beide,
                "SELECT time, lag(COALESCE(decoded_numeric, raw_numeric)) OVER (ORDER BY time, edge_sequence)"
                        + " FROM device_measurement_sample WHERE tenant_id = '" + T_A + "'" + formel
                        + " AND edge_entity_id = '" + K_A1 + "' AND quality = 'good' AND time >= " + v
                        + " AND time < " + b));
        // VorgabenLaufRepository.datenluecken
        a.add(new Abfrage("VorgabenLaufRepository: Datenlücken", beide,
                "SELECT EXISTS (SELECT 1 FROM device_measurement_sample d WHERE d.tenant_id = '" + T_A + "'"
                        + " AND d.entity_id = '" + E_A1 + "' AND d.device_id = '" + D_A1 + "'"
                        + " AND d.time > " + v + " AND d.time <= " + b + ")"));
        // WechselrichterUntergrenzeRepository
        a.add(new Abfrage("WechselrichterUntergrenzeRepository: jüngste Lesungen", beide,
                "SELECT time, coalesce(decoded_numeric, raw_numeric) AS pct, quality FROM device_measurement_sample"
                        + " WHERE tenant_id = '" + T_A + "' AND device_id = '" + D_A1 + "' AND point_key = 'pt.1'"
                        + " AND (entity_id IS NULL OR entity_id = '" + E_A1 + "')"
                        + " AND role IS DISTINCT FROM 'spiegel' AND time >= " + v + " ORDER BY time DESC LIMIT 20"));
        // timescale-writer: der Vorwert je Übergang (app)
        String vorwert = "SELECT decoded_numeric,decoded_text,raw_numeric,raw_text,quality"
                + " FROM device_measurement_sample WHERE " + box + " AND point_key='pt.1'"
                + " AND (time<" + b + " OR (time=" + b + " AND edge_sequence<5)) ";
        a.add(new Abfrage("MeasurementWriteRepository: Vorwert", beide,
                vorwert + "ORDER BY time DESC,edge_sequence DESC LIMIT 1"));
        a.add(new Abfrage("MeasurementWriteRepository: Vorwert der Reihe", beide,
                vorwert + "AND entity_id='" + E_A1 + "' ORDER BY time DESC,edge_sequence DESC LIMIT 1"));
        // LueckenMelder (admin)
        a.add(new Abfrage("LueckenMelder: nachgeliefert an der Box", beide,
                "SELECT min(s.received_at) AS x FROM device_measurement_sample s WHERE s.tenant_id = '" + T_A
                        + "' AND s.device_id = '" + D_A1 + "' AND s.time >= " + v + " AND s.time < " + b
                        + " AND s.delivery = 'nachgeliefert'"));
        a.add(new Abfrage("LueckenMelder: nachgeliefert an der Quelle", beide,
                "SELECT min(s.received_at) FROM device_measurement_sample s"
                        + " JOIN measurement_point mp ON mp.id = s.entity_id AND mp.tenant_id = s.tenant_id"
                        + " WHERE s.tenant_id = '" + T_A + "' AND s.device_id = '" + D_A1 + "'"
                        + " AND mp.data_source_id = 'c6000000-0000-4000-8000-0000000000a1'"
                        + " AND s.time >= " + v + " AND s.time < " + b + " AND s.delivery = 'nachgeliefert'"
                        + " AND s.entity_id IS NOT NULL AND s.role IS DISTINCT FROM 'spiegel'"));
        // KanalbindungLauf (admin)
        a.add(new Abfrage("KanalbindungLauf: Datenlücken", beide,
                "SELECT EXISTS (SELECT 1 FROM device_measurement_sample w WHERE w.tenant_id='" + T_A + "'"
                        + " AND w.entity_id='" + E_A1 + "' AND w.point_key='pt.1' AND w.device_id='" + D_A1 + "'"
                        + " AND w.time>=" + v + " AND w.time<=" + b + ")"));
        // Die beiden Admin-Abfragen ohne Mandant: der echte Text
        a.add(new Abfrage("BoxBefundSql (Box lösen, admin und app)", beide, boxBefund(), true));
        a.add(new Abfrage("BoxDatenBestand (Box-Akte, admin)", Set.of(Rolle.ADMIN),
                BoxDatenBestand.abfrage() + " WHERE d.id = '" + D_A1 + "'", true));
        return a;
    }

    /** Box-Befund und Box-Datenbestand, wie sie bis V20261212100100 lauteten: ohne tenant_id. */
    private static List<Abfrage> alteFormen() throws Exception {
        String befund = boxBefund().replace("dm.tenant_id = d.tenant_id AND ", "");
        String bestand = (BoxDatenBestand.abfrage() + " WHERE d.id = '" + D_A1 + "'")
                .replace("x.tenant_id = d.tenant_id AND ", "");
        assertThat(befund).isNotEqualTo(boxBefund());
        assertThat(bestand).isNotEqualTo(BoxDatenBestand.abfrage() + " WHERE d.id = '" + D_A1 + "'");
        return List.of(new Abfrage("BoxBefundSql ohne tenant_id", Set.of(Rolle.ADMIN), befund),
                new Abfrage("BoxDatenBestand ohne tenant_id", Set.of(Rolle.ADMIN), bestand));
    }

    private static String boxBefund() throws Exception {
        return "SELECT " + feld("FELDER") + feld("VON") + " WHERE d.id = '" + D_A1 + "'";
    }

    private static String feld(String name) throws Exception {
        Field f = BoxBefundSql.class.getDeclaredField(name);
        f.setAccessible(true);
        return (String) f.get(null);
    }

    // ---- Bestand ----------------------------------------------------------------------------------------------

    /** Zwei Mandanten, drei Boxen, je sechs Messpunkte über fünf Tage im 2-min-Takt. */
    private void bestand() throws Exception {
        exec("INSERT INTO tenant (id, name) VALUES ('" + T_A + "', 'Kunde A'), ('" + T_B + "', 'Kunde B')");
        exec("INSERT INTO site (id, tenant_id, name) VALUES ('" + S_A + "', '" + T_A + "', 'Anlage A'), ('"
                + S_B + "', '" + T_B + "', 'Anlage B')");
        exec("INSERT INTO device (id, tenant_id, site_id, external_ref, kind, status) VALUES "
                + "('" + D_A1 + "', '" + T_A + "', '" + S_A + "', 'ref-lese-a1', 'inverter', 'claimed'),"
                + "('" + D_A2 + "', '" + T_A + "', '" + S_A + "', 'ref-lese-a2', 'inverter', 'claimed'),"
                + "('" + D_B1 + "', '" + T_B + "', '" + S_B + "', 'ref-lese-b1', 'inverter', 'claimed')");
        exec("INSERT INTO measurement_point (id, tenant_id, site_id, role, label, entity_type) VALUES "
                + "('" + E_A1 + "', '" + T_A + "', '" + S_A + "', 'grid-meter', 'Netz A1', 'grid-meter'),"
                + "('" + E_A2 + "', '" + T_A + "', '" + S_A + "', 'grid-meter', 'Netz A2', 'grid-meter'),"
                + "('" + E_B1 + "', '" + T_B + "', '" + S_B + "', 'grid-meter', 'Netz B1', 'grid-meter')");
        exec("INSERT INTO device_measurement_sample (time, received_at, tenant_id, site_id, device_id, point_key,"
                + " raw_numeric, decoded_numeric, quality, catalog_version, edge_sequence, aggregation_kind,"
                + " long_term_cadence_s, gap, dropped_samples, entity_id, role, delivery, delay_s, edge_entity_id)"
                + " SELECT g, g + interval '3 seconds', b.t, b.s, b.d, 'pt.' || p, k % 100, k % 100, 'good',"
                + " '2026.12.12.1', k, 'gauge', 300, false, 0,"
                + " CASE WHEN p <= 3 THEN b.e END, CASE WHEN p <= 3 THEN 'fuehrend' END,"
                + " CASE WHEN k % 50 = 0 THEN 'nachgeliefert' ELSE 'direkt' END, CASE WHEN k % 50 = 0 THEN 600 ELSE 3 END,"
                + " CASE WHEN p = 6 THEN b.komp END"
                + " FROM (VALUES ('" + T_A + "'::uuid, '" + S_A + "'::uuid, '" + D_A1 + "'::uuid, '" + E_A1
                + "'::uuid, '" + K_A1 + "'::uuid), ('" + T_A + "', '" + S_A + "', '" + D_A2 + "', '" + E_A2
                + "', NULL), ('" + T_B + "', '" + S_B + "', '" + D_B1 + "', '" + E_B1 + "', NULL))"
                + " AS b(t, s, d, e, komp),"
                + " generate_series(1, 6) p,"
                + " generate_series(date_trunc('minute', now()) - interval '5 days', now(), interval '2 minutes') g,"
                + " LATERAL (SELECT (extract(epoch FROM g) / 120)::bigint AS k) n");
        exec("ANALYZE device_measurement_sample");
    }

    // ---- Pläne ------------------------------------------------------------------------------------------------

    /**
     * Zählt die Index-Zugriffe auf device_measurement_sample und sammelt die Verstöße: ein Seq Scan auf die
     * Tabelle oder einen ihrer Chunks, ein Zugriff über den entfernten Leseindex und - {@code streng} - ein
     * Index-Zugriff, dessen Bedingung die führenden Spalten eines Index je Gerät oder Reihe nicht nennt.
     */
    private static int pruefe(JsonNode knoten, Set<String> chunkNamen, List<String> fehler, boolean streng) {
        int zugriffe = 0;
        if (knoten.isArray()) {
            for (JsonNode k : knoten) {
                zugriffe += pruefe(k, chunkNamen, fehler, streng);
            }
            return zugriffe;
        }
        if (knoten.has("Plan")) {
            return pruefe(knoten.get("Plan"), chunkNamen, fehler, streng);
        }
        String art = knoten.path("Node Type").asText();
        String relation = knoten.path("Relation Name").asText("");
        String index = knoten.path("Index Name").asText("");
        if (art.equals("Seq Scan")
                && (relation.equals("device_measurement_sample") || chunkNamen.contains(relation))) {
            fehler.add("Seq Scan auf " + relation);
        }
        if (index.contains("device_measurement_sample")) {
            zugriffe++;
            String bedingung = knoten.path("Index Cond").asText("");
            List<String> spalten = FUEHRENDE_SPALTEN.get(index.replaceFirst("^_hyper_[0-9]+_[0-9]+_chunk_", ""));
            if (index.contains(LESEINDEX)) {
                fehler.add(art + " über den entfernten " + index);
            } else if (!streng) {
                // Nicht streng: der Plan ist derselbe wie vorher (siehe Aufrufer).
            } else if (spalten == null) {
                fehler.add(art + " über " + index + ": der Index trägt keinen Zugriff je Gerät oder Reihe");
            } else if (!spalten.stream().allMatch(bedingung::contains)) {
                fehler.add(art + " über " + index + " ohne Bedingung auf " + spalten + ": '" + bedingung + "'");
            }
        }
        for (JsonNode kind : knoten.path("Plans")) {
            zugriffe += pruefe(kind, chunkNamen, fehler, streng);
        }
        return zugriffe;
    }

    private String plan(Rolle rolle, String sql, boolean json) throws Exception {
        try (Connection c = verbindung(rolle); Statement s = c.createStatement()) {
            s.execute("SET enable_seqscan = off");
            StringBuilder out = new StringBuilder();
            try (ResultSet rs = s.executeQuery("EXPLAIN (COSTS OFF" + (json ? ", FORMAT JSON" : "") + ") " + sql)) {
                while (rs.next()) {
                    out.append(rs.getString(1)).append('\n');
                }
            }
            return out.toString();
        }
    }

    private void ausfuehren(Rolle rolle, String sql) throws Exception {
        try (Connection c = verbindung(rolle); Statement s = c.createStatement()) {
            s.execute("SET enable_seqscan = off");
            try (ResultSet rs = s.executeQuery(sql)) {
                while (rs.next()) {
                    rs.getObject(1);
                }
            }
        }
    }

    private Connection verbindung(Rolle rolle) throws Exception {
        if (rolle == Rolle.ADMIN) {
            return DriverManager.getConnection(POSTGRES.getJdbcUrl(), "voltpilot_admin", "voltpilot_admin_test_pw");
        }
        Connection c = DriverManager.getConnection(POSTGRES.getJdbcUrl(), "voltpilot_app", "voltpilot_app_test_pw");
        try (Statement s = c.createStatement()) {
            s.execute("SELECT set_config('app.tenant_id', '" + T_A + "', false)");
        }
        return c;
    }

    // ---- Werkzeug ---------------------------------------------------------------------------------------------

    private static String normalisiert(String text) {
        return text.replaceAll("\"\\s*\\+\\s*\"", "").replaceAll("\\s+", " ");
    }

    private static Instant jetzt() {
        return Instant.now().truncatedTo(ChronoUnit.MINUTES);
    }

    private static <T> List<T> concat(List<T> a, List<T> b) {
        List<T> alle = new ArrayList<>(a);
        alle.addAll(b);
        return alle;
    }

    private List<String> indizes(String name) throws Exception {
        return zeilen("SELECT indexname FROM pg_indexes WHERE indexname ~ '^(_hyper_[0-9]+_[0-9]+_chunk_)?"
                + name + "$' ORDER BY 1");
    }

    /** Jede Migrationsdatei außer denen dieser Version, mit ihr fällt auch ihre {@code .conf}. */
    private static Path ohneDieseMigration(Path ziel) throws Exception {
        try (var dateien = Files.list(Path.of("src", "main", "resources", "db", "migration"))) {
            for (Path datei : dateien.toList()) {
                if (!datei.getFileName().toString().startsWith("V" + VERSION + "__")) {
                    Files.copy(datei, ziel.resolve(datei.getFileName()));
                }
            }
        }
        return ziel;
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
