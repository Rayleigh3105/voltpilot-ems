package com.voltpilot.api.measurement;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.TestDatenbank;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationVersion;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * {@code V20261218190000}: der Katalog schlägt für das Erzeuger-Registerbild 60 s (schnell, Zustand) und
 * 300 s (Kopf, Energiezähler) statt 5 s; Vorgaben-Zähler und „seit“ 60 s vor (Auftrag „Registerbild nur bei Änderung senden"). Eine Auswahl und eine
 * Fassung der erwarteten Kadenz, die noch den ALTEN Vorschlag tragen, halten die Kette
 * ({@link com.voltpilot.api.uems.KadenzRegeln}) bei 5 s - die Box schickte weiter alle 5 s, der Lückenmelder
 * erwartete es. Der Bestand ist wie vor der Migration geschrieben (Revision 4, Fassung 1 von VoltPilot).
 */
@Testcontainers(disabledWithoutDocker = true)
class ErzeugerRegisterbildTaktMigrationTest {

    private static final String DIESE = "20261218190000";
    private static final String DATEI = "V20261218190000__erzeuger_registerbild_takt.sql";
    private static final String APP_USER = "voltpilot_app";
    private static final String APP_PW = "voltpilot_app_test_pw";
    private static final String ADMIN_USER = "voltpilot_admin";
    private static final String ADMIN_PW = "voltpilot_admin_test_pw";

    @Container
    static final TestDatenbank POSTGRES = new TestDatenbank();

    private static JdbcTemplate root;
    private static UUID tenant;
    private static UUID site;
    private static UUID boxA;
    private static UUID boxB;
    private static UUID komponenteA;
    private static UUID komponenteB;
    private static UUID bindungBestand;
    private static UUID bindungBestandEinheit;
    private static UUID bindungEintrag;
    private static UUID bindungFremd;
    private static Instant vorMigration;
    private static Instant nachMigration;

    @BeforeAll
    static void bestandUndMigration() {
        root = new JdbcTemplate(ds(POSTGRES.getUsername(), POSTGRES.getPassword()));
        flyway().target(letzteFassungVorDieser()).load().migrate();
        saeBestand();
        vorMigration = Instant.now();
        flyway().target(DIESE).load().migrate();
        nachMigration = Instant.now();
        flyway().load().migrate();
    }

    @Test
    void dieAuswahlZiehtNurDenAltenVorschlagNachUndBekommtEineNeueRevision() {
        assertThat(kadenz(boxA, komponenteA, "erzeuger.a.p_erzeugung_w")).isEqualTo(60);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.te[2].t_p_ist_w")).isEqualTo(60);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.te[*].t_p_soll_w")).isEqualTo(60);
        // Kopf: alter Vorschlag 60 s, neuer 300 s.
        assertThat(kadenz(boxA, komponenteA, "erzeuger.nb.n_zaehler")).as("Vorgaben-Zähler bleiben bei 60 s").isEqualTo(60);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.kopf.te_anzahl")).isEqualTo(300);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.nb.n_seit_s")).as("seit: 5 s -> 60 s").isEqualTo(60);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.dv.d_seit_s")).as("seit bei 60 s bleibt").isEqualTo(60);
        // Eine Zahl, die jemand anders gewählt hat, bleibt - auch die 5 s eines Zählers.
        assertThat(kadenz(boxA, komponenteA, "erzeuger.a.a_gueltig")).isEqualTo(12);
        assertThat(kadenz(boxA, komponenteA, "erzeuger.dv.d_zaehler")).isEqualTo(5);
        // Ein Punkt, der nicht zum Registerbild gehört, auch bei 5 s.
        assertThat(kadenz(boxA, komponenteA, "power_kw")).isEqualTo(5);
        // Eine abgewählte Zeile bleibt, wie sie ist.
        assertThat(kadenz(boxA, komponenteA, "erzeuger.a.a_bits")).isEqualTo(5);
    }

    @Test
    void jedeBetroffeneBoxBekommtGenauEineRevisionMitEinemEreignis() {
        long rev = root.queryForObject("SELECT max(desired_revision) FROM device_measurement_selection "
                + "WHERE device_id = ?", Long.class, boxA);
        assertThat(rev).isEqualTo(5L);
        assertThat(root.queryForList("SELECT desired_revision FROM device_measurement_selection "
                + "WHERE device_id = ? AND desired_revision = 5 AND point_key IN ('erzeuger.a.p_erzeugung_w', "
                + "'erzeuger.te[2].t_p_ist_w', 'erzeuger.te[*].t_p_soll_w', 'erzeuger.nb.n_seit_s', "
                + "'erzeuger.kopf.te_anzahl')", Long.class, boxA)).hasSize(5);
        // Was nicht nachzog, behält seine Revision - die Box liest den Soll-Stand je Revision.
        assertThat(root.queryForObject("SELECT desired_revision FROM device_measurement_selection "
                + "WHERE device_id = ? AND point_key = 'power_kw'", Long.class, boxA)).isEqualTo(4L);
        List<Map<String, Object>> ereignisse = root.queryForList("SELECT * FROM device_measurement_selection_event "
                + "WHERE device_id = ? AND desired_revision = 5", boxA);
        assertThat(ereignisse).hasSize(1);
        assertThat(ereignisse.get(0)).containsEntry("event_kind", "selection_requested")
                .containsEntry("apply_status", "pending_edge")
                .containsEntry("requested_enabled", true);
        // Der Reconciler liefert jede Revision aus, die über der bestätigten liegt.
        assertThat(root.queryForObject("SELECT COALESCE(max(desired_revision), 0) FROM "
                + "device_measurement_selection_event WHERE device_id = ?", Long.class, boxA))
                .isGreaterThan(root.queryForObject("SELECT COALESCE(max(desired_revision), 0) FROM "
                        + "device_measurement_selection_event WHERE device_id = ? AND event_kind = 'edge_ack'",
                        Long.class, boxA));
        assertThat(root.queryForList("SELECT apply_status FROM device_measurement_selection WHERE device_id = ? "
                + "AND desired_revision = 5", String.class, boxA)).containsOnly("pending_edge");
    }

    @Test
    void eineBoxOhneAltenVorschlagBleibtUnberuehrt() {
        assertThat(root.queryForObject("SELECT max(desired_revision) FROM device_measurement_selection "
                + "WHERE device_id = ?", Long.class, boxB)).isEqualTo(2L);
        assertThat(root.queryForObject("SELECT count(*) FROM device_measurement_selection_event "
                + "WHERE device_id = ? AND desired_revision > 2", Long.class, boxB)).isZero();
        assertThat(kadenz(boxB, komponenteB, "erzeuger.a.p_erzeugung_w")).isEqualTo(30);
    }

    @Test
    void dieFassungVonVoltPilotEndetZurMinuteUndDieNeueGiltAbDa() {
        for (UUID bindung : List.of(bindungBestand, bindungBestandEinheit)) {
            List<Map<String, Object>> f = fassungen(bindung);
            assertThat(f).hasSize(2);
            Timestamp schnitt = (Timestamp) f.get(0).get("gueltig_bis");
            assertThat(schnitt).isNotNull();
            assertThat(f.get(1).get("gueltig_ab")).isEqualTo(schnitt);
            assertThat(f.get(1).get("gueltig_bis")).isNull();
            assertThat(f.get(1)).containsEntry("herkunft", "bestand").containsEntry("rueckwirkend", false);
            // zur vollen Minute, in dem Fenster, in dem die Migration lief
            assertThat(schnitt.toInstant().getEpochSecond() % 60).isZero();
            assertThat(schnitt.toInstant()).isBetween(vorMigration.minusSeconds(60), nachMigration);
        }
        assertThat(fassungen(bindungBestand).get(0)).containsEntry("erwartet_s", 5);
        assertThat(fassungen(bindungBestand).get(1)).containsEntry("erwartet_s", 60);
        // Die Vergangenheit behält ihre alte Erwartung, nur ihr Ende kam dazu.
        assertThat(fassungen(bindungBestand).get(0).get("gueltig_ab"))
                .isEqualTo(Timestamp.from(Instant.parse("2026-01-01T00:00:00Z")));
        assertThat(fassungen(bindungBestandEinheit).get(1)).containsEntry("erwartet_s", 300);
    }

    @Test
    void einVonHandEingetragenerWertUndEinFremderKanalBleiben() {
        List<Map<String, Object>> eintrag = fassungen(bindungEintrag);
        assertThat(eintrag).hasSize(1);
        assertThat(eintrag.get(0)).containsEntry("erwartet_s", 5).containsEntry("herkunft", "eintrag");
        assertThat(eintrag.get(0).get("gueltig_bis")).isNull();
        List<Map<String, Object>> fremd = fassungen(bindungFremd);
        assertThat(fremd).hasSize(1);
        assertThat(fremd.get(0)).containsEntry("erwartet_s", 5);
        assertThat(fremd.get(0).get("gueltig_bis")).isNull();
    }

    @Test
    void einErneuterLaufAendertNichts() throws IOException {
        Object auswahl = root.queryForList("SELECT * FROM device_measurement_selection ORDER BY device_id, "
                + "point_key").toString();
        Object ereignisse = root.queryForList("SELECT id FROM device_measurement_selection_event ORDER BY id")
                .toString();
        Object fassungen = root.queryForList("SELECT id, gueltig_bis FROM quelle_kadenz ORDER BY id").toString();
        String sql;
        try (InputStream in = ErzeugerRegisterbildTaktMigrationTest.class.getResourceAsStream(
                "/db/migration/" + DATEI)) {
            sql = new String(Objects.requireNonNull(in, DATEI).readAllBytes(), StandardCharsets.UTF_8);
        }
        root.execute(sql);
        assertThat(root.queryForList("SELECT * FROM device_measurement_selection ORDER BY device_id, point_key")
                .toString()).isEqualTo(auswahl);
        assertThat(root.queryForList("SELECT id FROM device_measurement_selection_event ORDER BY id").toString())
                .isEqualTo(ereignisse);
        assertThat(root.queryForList("SELECT id, gueltig_bis FROM quelle_kadenz ORDER BY id").toString())
                .isEqualTo(fassungen);
    }

    // ---- Bestand -------------------------------------------------------------------------

    private static void saeBestand() {
        tenant = root.queryForObject("INSERT INTO tenant (name) VALUES ('Takt-Bestand') RETURNING id", UUID.class);
        site = root.queryForObject("INSERT INTO site (tenant_id, name) VALUES (?, 'Halle') RETURNING id",
                UUID.class, tenant);
        boxA = box("VP-TAKT-A");
        boxB = box("VP-TAKT-B");
        komponenteA = komponente(boxA, "Steuerung A");
        komponenteB = komponente(boxB, "Steuerung B");

        // Box A: Revision 4. Je eine Zeile pro Fall der Regel.
        auswahl(boxA, komponenteA, "erzeuger.a.p_erzeugung_w", 5, 4, true);
        auswahl(boxA, komponenteA, "erzeuger.te[2].t_p_ist_w", 5, 4, true);
        auswahl(boxA, komponenteA, "erzeuger.te[*].t_p_soll_w", 5, 3, true);
        auswahl(boxA, komponenteA, "erzeuger.nb.n_zaehler", 60, 3, true);
        auswahl(boxA, komponenteA, "erzeuger.kopf.te_anzahl", 60, 1, true);
        // "seit": der alte Katalog schlug 5 s vor, nicht 60 s (so steht es in jeder automatisch gewählten Auswahl).
        auswahl(boxA, komponenteA, "erzeuger.nb.n_seit_s", 5, 3, true);
        auswahl(boxA, komponenteA, "erzeuger.dv.d_seit_s", 60, 3, true);
        auswahl(boxA, komponenteA, "erzeuger.a.a_gueltig", 12, 2, true);
        auswahl(boxA, komponenteA, "erzeuger.dv.d_zaehler", 5, 2, true);
        auswahl(boxA, komponenteA, "power_kw", 5, 4, true);
        auswahl(boxA, komponenteA, "erzeuger.a.a_bits", 5, 1, false);
        ereignis(boxA, komponenteA, "erzeuger.a.p_erzeugung_w", 4);
        // Box B: nur eine eigene Zahl.
        auswahl(boxB, komponenteB, "erzeuger.a.p_erzeugung_w", 30, 2, true);
        ereignis(boxB, komponenteB, "erzeuger.a.p_erzeugung_w", 2);

        bindungBestand = bindung(komponenteA, "erzeuger.a.p_erzeugung_w", "bestand", 5, "MS-0001");
        bindungBestandEinheit = bindung(komponenteA, "erzeuger.te[2].t_e", "bestand", 60, "MS-0002");
        bindungEintrag = bindung(komponenteA, "erzeuger.a.p_nvp_w", "eintrag", 5, "MS-0003");
        bindungFremd = bindung(komponenteA, "power_kw", "bestand", 5, "MS-0004");
    }

    private static UUID box(String ref) {
        return root.queryForObject("INSERT INTO device (tenant_id, site_id, external_ref) VALUES (?, ?, ?) "
                + "RETURNING id", UUID.class, tenant, site, ref);
    }

    private static UUID komponente(UUID box, String name) {
        return root.queryForObject("INSERT INTO measurement_point (tenant_id, site_id, role, label, "
                + "entity_type, device_id, communication, connection_json, created_at) VALUES "
                + "(?, ?, 'grid-meter', ?, 'grid-meter', ?, 'modbus_tcp', '{\"ip\":\"10.0.0.9\",\"unit_id\":1}'::jsonb, "
                + "'2024-03-12T00:00:00Z') RETURNING id", UUID.class, tenant, site, name, box);
    }

    private static void auswahl(UUID box, UUID komponente, String punkt, int kadenz, long revision,
            boolean an) {
        root.update("INSERT INTO device_measurement_selection (tenant_id, site_id, device_id, entity_id, point_key, "
                + "enabled, cadence_s, desired_revision, enabled_at, disabled_at, catalog_version, changed_by, "
                + "apply_status, applied_at, retention_class, long_term_strategy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, "
                + "CASE WHEN ? THEN now() END, CASE WHEN ? THEN NULL ELSE now() END, '2026.10.21.1', 'test', "
                + "'applied', now(), 'live_power', 'fifteen_minute')",
                tenant, site, box, komponente, punkt, an, kadenz, revision, an, an);
    }

    private static void ereignis(UUID box, UUID komponente, String punkt, long revision) {
        root.update("INSERT INTO device_measurement_selection_event (tenant_id, site_id, device_id, entity_id, "
                + "point_key, desired_revision, event_kind, idempotency_key, requested_enabled, "
                + "requested_cadence_s, enabled_at, catalog_version, actor, apply_status, applied_at, "
                + "retention_class, long_term_strategy) VALUES (?, ?, ?, ?, ?, ?, 'selection_requested', ?, true, "
                + "5, now(), '2026.10.21.1', 'test', 'applied', now(), 'live_power', 'fifteen_minute')",
                tenant, site, box, komponente, punkt, revision, UUID.randomUUID());
        root.update("INSERT INTO device_measurement_selection_event (tenant_id, site_id, device_id, entity_id, "
                + "point_key, desired_revision, event_kind, requested_enabled, requested_cadence_s, enabled_at, "
                + "catalog_version, actor, apply_status, applied_at, retention_class, long_term_strategy) "
                + "VALUES (?, ?, ?, ?, ?, ?, 'edge_ack', true, 5, now(), '2026.10.21.1', 'test', 'applied', now(), "
                + "'live_power', 'fifteen_minute')", tenant, site, box, komponente, punkt, revision);
    }

    private static UUID bindung(UUID komponente, String kanal, String herkunft, int erwartet, String kennzeichen) {
        UUID messstelle = root.queryForObject("INSERT INTO messstelle (tenant_id, kennzeichen, name, art, medium, "
                + "groesse, richtung, einheit, wertart) VALUES (?, ?, ?, 'gemessen', 'Strom', 'Wirkleistung', "
                + "'Bezug', 'kW', 'Momentanwert') RETURNING id", UUID.class, tenant, kennzeichen, kennzeichen);
        UUID geraet = root.queryForObject("SELECT geraet_id FROM geraet_komponente WHERE entity_id = ? "
                + "AND gueltig_bis IS NULL", UUID.class, komponente);
        UUID id = root.queryForObject("INSERT INTO messstelle_quelle (tenant_id, messstelle_id, groesse, richtung, "
                + "entity_id, geraet_id, kanal, kanal_wertart, herleitung, rolle, gueltig_ab, rueckwirkend, "
                + "eingetragen_am, actor_sub, actor_name, actor_art) VALUES (?, ?, 'Wirkleistung', 'Bezug', ?, ?, ?, "
                + "'gauge', 'momentanwert', 'fuehrend', '2026-01-01T00:00:00Z', false, now(), 'sub', 'Probe', 'kunde') "
                + "RETURNING id", UUID.class, tenant, messstelle, komponente, geraet, kanal);
        if ("bestand".equals(herkunft)) {
            root.update("INSERT INTO quelle_kadenz (tenant_id, messstelle_quelle_id, erwartet_s, herkunft, "
                    + "gueltig_ab, rueckwirkend, actor_name, actor_art) VALUES (?, ?, ?, 'bestand', "
                    + "'2026-01-01T00:00:00Z', false, 'VoltPilot', 'voltpilot')", tenant, id, erwartet);
        } else {
            root.update("INSERT INTO quelle_kadenz (tenant_id, messstelle_quelle_id, erwartet_s, herkunft, "
                    + "gueltig_ab, rueckwirkend, actor_sub, actor_name, actor_art) VALUES (?, ?, ?, 'eintrag', "
                    + "'2026-01-01T00:00:00Z', false, 'sub', 'Probe', 'kunde')", tenant, id, erwartet);
        }
        return id;
    }

    private static int kadenz(UUID box, UUID komponente, String punkt) {
        return root.queryForObject("SELECT cadence_s FROM device_measurement_selection WHERE device_id = ? "
                + "AND entity_id = ? AND point_key = ?", Integer.class, box, komponente, punkt);
    }

    private static List<Map<String, Object>> fassungen(UUID bindung) {
        return root.queryForList("SELECT * FROM quelle_kadenz WHERE messstelle_quelle_id = ? ORDER BY gueltig_ab",
                bindung);
    }

    private static String letzteFassungVorDieser() {
        MigrationVersion diese = MigrationVersion.fromVersion(DIESE);
        return Arrays.stream(flyway().load().info().all())
                .map(MigrationInfo::getVersion)
                .filter(v -> v != null && v.compareTo(diese) < 0)
                .max(Comparator.naturalOrder())
                .orElseThrow()
                .getVersion();
    }

    private static FluentConfiguration flyway() {
        return Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .placeholders(Map.of("appDbUser", APP_USER, "appDbPassword", APP_PW,
                        "adminDbUser", ADMIN_USER, "adminDbPassword", ADMIN_PW));
    }

    private static DataSource ds(String user, String password) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setUrl(POSTGRES.getJdbcUrl());
        ds.setUser(user);
        ds.setPassword(password);
        return ds;
    }
}
