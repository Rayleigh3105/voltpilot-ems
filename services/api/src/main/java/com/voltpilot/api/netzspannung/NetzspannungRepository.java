package com.voltpilot.api.netzspannung;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** RLS-gebunden; jede Abfrage auf Messwerte nennt Anlage und Box. */
@Repository
class NetzspannungRepository {

    /** {@code zusammengesetzt}: kein eigenes Gerät, die Werte kommen aus dem Wechselrichter. */
    record Komponente(UUID entityId, String art, boolean zusammengesetzt) {}

    record Wert(double volt, Instant zeit) {}

    private final JdbcTemplate jdbc;

    NetzspannungRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    List<UUID> anlagen(boolean auchBestand) {
        return jdbc.queryForList("SELECT id FROM site WHERE ? OR NOT netzspannung_bestand ORDER BY id", UUID.class,
                auchBestand);
    }

    List<Komponente> komponenten(UUID siteId) {
        return jdbc.query("""
                SELECT id, entity_type,
                       (source_kind = 'composed' OR (family IS NULL
                           AND coalesce(nullif(edge_source_id, ''), 'inverter') = 'inverter')) AS zusammengesetzt
                  FROM measurement_point
                 WHERE site_id = ? AND entity_type IN ('grid-meter', 'battery-hybrid', 'producer')
                 ORDER BY id
                """, (rs, n) -> new Komponente(rs.getObject("id", UUID.class), rs.getString("entity_type"),
                        rs.getBoolean("zusammengesetzt")), siteId);
    }

    /**
     * Die Bedingung auf die Komponente: eine Probe nennt sie nur an einem Punkt, den sich mehrere Komponenten der Box
     * teilen; ohne Nennung gehört sie der einzigen, die den Punkt ausgewählt hat.
     */
    private static final String DER_KOMPONENTE = """
             s.tenant_id = (SELECT tenant_id FROM site WHERE id = ?) AND s.site_id = ? AND s.device_id = ?
             AND s.point_key = ANY (?) AND s.quality = 'good' AND s.decoded_numeric > 0 AND s.decoded_numeric <= 500
             AND (s.edge_entity_id = ? OR (s.edge_entity_id IS NULL AND NOT EXISTS (
                   SELECT 1 FROM device_measurement_selection a
                    WHERE a.device_id = s.device_id AND a.enabled AND a.entity_id <> ?
                      AND a.point_key = ANY (?))))
            """;

    /** {@code punkte}: die Namen in den Proben; {@code auswahl}: die Namen in der Messauswahl. */
    record Lesestelle(UUID siteId, UUID deviceId, UUID entityId, List<String> punkte, List<String> auswahl) {}

    private <T> List<T> lesen(String sql, Lesestelle l, org.springframework.jdbc.core.RowMapper<T> mapper,
            Object... danach) {
        return jdbc.query(con -> {
            var ps = con.prepareStatement(sql);
            List<Object> werte = new ArrayList<>(List.of(l.siteId(), l.siteId(), l.deviceId(),
                    con.createArrayOf("text", l.punkte().toArray()), l.entityId(), l.entityId(),
                    con.createArrayOf("text", l.auswahl().toArray())));
            werte.addAll(List.of(danach));
            for (int i = 0; i < werte.size(); i++) {
                ps.setObject(i + 1, werte.get(i));
            }
            return ps;
        }, mapper);
    }

    Wert letzter(Lesestelle l, Instant seit) {
        List<Wert> rows = lesen("SELECT s.decoded_numeric, s.time FROM device_measurement_sample s WHERE "
                + DER_KOMPONENTE + " AND s.time >= ? ORDER BY s.time DESC LIMIT 1", l,
                (rs, n) -> new Wert(rs.getDouble(1), rs.getTimestamp(2).toInstant()), Timestamp.from(seit));
        return rows.isEmpty() ? null : rows.get(0);
    }

    private static final String DER_KANAELE = "FROM telemetry_v2 WHERE site_id = ? AND entity_id = ? "
            + "AND channel = ANY (?) AND value > 0 AND value <= 500 AND time >= ?";

    /** Der jüngste Wert, den die Komponente selbst gemeldet hat ({@code telemetry_v2}). */
    Wert letzterKanal(UUID siteId, UUID entityId, List<String> kanaele, Instant seit) {
        List<Wert> rows = kanaele("SELECT value, time " + DER_KANAELE + " ORDER BY time DESC LIMIT 1",
                siteId, entityId, kanaele, seit);
        return rows.isEmpty() ? null : rows.get(0);
    }

    List<Wert> hoechsteKanaele(UUID siteId, UUID entityId, List<String> kanaele, Instant seit) {
        return kanaele("SELECT max(value), time_bucket(INTERVAL '15 minutes', time) AS beginn " + DER_KANAELE
                + " GROUP BY beginn ORDER BY beginn", siteId, entityId, kanaele, seit);
    }

    private List<Wert> kanaele(String sql, UUID siteId, UUID entityId, List<String> kanaele, Instant seit) {
        return jdbc.query(con -> {
            var ps = con.prepareStatement(sql);
            ps.setObject(1, siteId);
            ps.setString(2, entityId.toString());
            ps.setArray(3, con.createArrayOf("text", kanaele.toArray()));
            ps.setTimestamp(4, Timestamp.from(seit));
            return ps;
        }, (rs, n) -> new Wert(rs.getDouble(1), rs.getTimestamp(2).toInstant()));
    }

    /** Je Viertelstunde der höchste Wert ab {@code seit}. */
    List<Wert> hoechste(Lesestelle l, Instant seit) {
        return lesen("SELECT max(s.decoded_numeric), time_bucket(INTERVAL '15 minutes', s.time) AS beginn "
                + "FROM device_measurement_sample s WHERE " + DER_KOMPONENTE
                + " AND s.time >= ? GROUP BY beginn ORDER BY beginn", l,
                (rs, n) -> new Wert(rs.getDouble(1), rs.getTimestamp(2).toInstant()), Timestamp.from(seit));
    }
}
