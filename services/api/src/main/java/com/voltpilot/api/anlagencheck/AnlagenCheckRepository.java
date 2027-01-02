package com.voltpilot.api.anlagencheck;

import java.math.BigDecimal;
import com.voltpilot.api.repo.StandardSpeicher;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was der Anlagen-Check liest (Bedienkonzept vp-privatkunde-bedienkonzept §6.6). RLS-gebunden wie jede Kunden-Route;
 * jede Abfrage auf Messdaten geht über {@code site} (Standort-Zaun, {@code SiteScopeArchitekturTest}), der Service
 * prüft die Anlage vorher ({@code geltungsbereich.requireSite}).
 */
@Repository
public class AnlagenCheckRepository {

    /** Der Vortagsvergleich - derselbe Vorlauf wie das Blatt „Rückblick". */
    static final int LEAD_DAYS = 1;

    private final JdbcTemplate jdbc;

    public AnlagenCheckRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Ort und Stammzahlen der Anlage; {@code null}, wenn sie (für diesen Mandanten) nicht da ist. */
    public record Stamm(Double breite, Double laenge, Double pvKwp, Double speicherKwh) {}

    public Stamm stamm(UUID siteId) {
        List<Stamm> rows = jdbc.query(
                "SELECT s.latitude, s.longitude, "
                        + "(SELECT a.pv_capacity_kwp FROM asset a WHERE a.site_id = s.id AND a.type = 'pv' "
                        + "  AND a.is_primary ORDER BY a.created_at DESC LIMIT 1) AS pv_kwp, "
                        + "coalesce((SELECT a.capacity_kwh FROM asset a WHERE a.site_id = s.id AND a.type = 'battery' "
                        + "  AND a.is_primary ORDER BY a.created_at DESC LIMIT 1), "
                        + " (SELECT sum(re.speicher_kwh) FROM register_einheit re WHERE re.site_id = s.id "
                        + "  AND re.art = 'speicher' AND re.bestaetigt_am IS NOT NULL)) AS speicher_kwh "
                        + "FROM site s WHERE s.id = ?",
                (rs, i) -> new Stamm(dbl(rs.getBigDecimal("latitude")), dbl(rs.getBigDecimal("longitude")),
                        dbl(rs.getBigDecimal("pv_kwp")), dbl(rs.getBigDecimal("speicher_kwh"))),
                siteId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** Eine bestätigte PV-Einheit. */
    public record Einheit(UUID id, String bezeichnung, LocalDate inbetriebnahme, Double kwp) {}

    public List<Einheit> pvEinheiten(UUID siteId) {
        return jdbc.query(
                "SELECT re.id, re.bezeichnung, re.inbetriebnahme, re.leistung_kwp FROM register_einheit re "
                        + "WHERE re.site_id = ? AND re.art = 'pv' AND re.bestaetigt_am IS NOT NULL "
                        + "ORDER BY re.inbetriebnahme NULLS LAST, re.created_at, re.id",
                (rs, i) -> new Einheit(rs.getObject("id", UUID.class), rs.getString("bezeichnung"),
                        rs.getObject("inbetriebnahme", LocalDate.class), dbl(rs.getBigDecimal("leistung_kwp"))),
                siteId);
    }

    /**
     * Ein zugeordnetes Gerät mit dem Schlüssel seiner Messreihe ({@code telemetry_v2.entity_id}): ein Messpunkt ist
     * selbst die Komponente; eine Erzeugungseinheit der Anlagensteuerung über die Komponente, die sie gerade speist.
     * {@code entityId == null}: das Gerät hat keine eigene Messreihe.
     */
    public record Zuordnung(UUID einheitId, String entityId, String name) {}

    public List<Zuordnung> zuordnungen(UUID siteId) {
        return jdbc.query(
                "SELECT eg.einheit_id, coalesce(mp.id::text, gk.entity_id::text) AS entity_id, "
                        + "coalesce(mp.label, mp.brand || ' ' || mp.model, gt.bezeichnung, gt.typ_bild, "
                        + "  'Erzeugungseinheit ' || gt.te_nr) AS name "
                        + "FROM einheit_geraet eg "
                        + "JOIN register_einheit re ON re.id = eg.einheit_id AND re.site_id = ? "
                        + "LEFT JOIN measurement_point mp ON mp.id = eg.measurement_point_id "
                        + "LEFT JOIN geraet_teil gt ON gt.id = eg.geraet_teil_id "
                        + "LEFT JOIN LATERAL (SELECT k.entity_id FROM geraet_komponente k WHERE k.teil_id = gt.id "
                        + "  AND k.gueltig_bis IS NULL ORDER BY k.gueltig_ab DESC LIMIT 1) gk ON TRUE "
                        + "ORDER BY eg.created_at, eg.id",
                (rs, i) -> new Zuordnung(rs.getObject("einheit_id", UUID.class), rs.getString("entity_id"),
                        rs.getString("name")),
                siteId);
    }

    /** Die Erwartung je Einheit und Tag des Modells (A1, {@code solar_erwartung_einheit}). */
    public Map<UUID, Map<LocalDate, Double>> erwartung(UUID siteId, String model, LocalDate von, LocalDate bis) {
        Map<UUID, Map<LocalDate, Double>> out = new HashMap<>();
        jdbc.query(
                "SELECT einheit_id, day, erwartet_kwh FROM solar_erwartung_einheit "
                        + "WHERE site_id = ? AND model = ? AND lead_days = ? AND day >= ? AND day <= ?",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    out.computeIfAbsent(rs.getObject("einheit_id", UUID.class), k -> new HashMap<>())
                            .put(rs.getObject("day", LocalDate.class), rs.getBigDecimal("erwartet_kwh").doubleValue());
                },
                siteId, model, LEAD_DAYS, von, bis);
        return out;
    }

    /** Die Stundenmittel der PV-Leistung (kW = kWh der Stunde) je Messreihe in [from, to). */
    public Map<String, Map<Instant, Double>> pvStunden(UUID siteId, List<String> entityIds, Instant from,
            Instant to) {
        Map<String, Map<Instant, Double>> out = new HashMap<>();
        if (entityIds.isEmpty()) {
            return out;
        }
        jdbc.query(
                "SELECT r.entity_id, r.bucket, r.avg_value FROM telemetry_v2_rollup_1h r "
                        + "JOIN site s ON s.id = r.site_id "
                        + "WHERE r.site_id = ? AND r.entity_id = ANY (?) AND r.channel = 'pv_power_kw' "
                        + "AND r.bucket >= ? AND r.bucket < ? AND r.avg_value IS NOT NULL",
                ps -> {
                    ps.setObject(1, siteId);
                    ps.setArray(2, ps.getConnection().createArrayOf("text", entityIds.toArray()));
                    ps.setTimestamp(3, Timestamp.from(from));
                    ps.setTimestamp(4, Timestamp.from(to));
                },
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    out.computeIfAbsent(rs.getString("entity_id"), k -> new HashMap<>())
                            .put(rs.getTimestamp("bucket").toInstant(), rs.getDouble("avg_value"));
                });
        return out;
    }

    /** Ein Tag der ganzen Anlage aus {@code forecast_rueckblick}. */
    public record AnlageTag(LocalDate tag, double erwartetKwh, double gemessenKwh) {}

    public List<AnlageTag> anlageTage(UUID siteId, String model, LocalDate von, LocalDate bis) {
        return jdbc.query(
                "SELECT day, erwartet_kwh, gemessen_kwh FROM forecast_rueckblick "
                        + "WHERE site_id = ? AND kind = 'pv' AND model = ? AND lead_days = ? AND day >= ? AND day <= ? "
                        + "ORDER BY day",
                (rs, i) -> new AnlageTag(rs.getObject("day", LocalDate.class),
                        rs.getBigDecimal("erwartet_kwh").doubleValue(), rs.getBigDecimal("gemessen_kwh").doubleValue()),
                siteId, model, LEAD_DAYS, von, bis);
    }

    /** Was der Speicher vor {@code vor} je abgegeben hat (v1-Tagesrollup) - für „Vollzyklen seit Beginn". */
    public double herausVor(UUID siteId, Instant vor) {
        BigDecimal v = jdbc.queryForObject(
                "SELECT sum(r.battery_discharge_kwh) FROM telemetry_rollup_1d r JOIN site s ON s.id = r.site_id "
                        + "WHERE r.site_id = ? AND r.bucket < ?",
                BigDecimal.class, siteId, Timestamp.from(vor));
        return v == null ? 0 : v.doubleValue();
    }

    // ---- Gesundheit des Speichers ---------------------------------------------------------------------

    /**
     * Der Speicher der Anlage, wenn es genau einer ist.
     *
     * @param kommunikation der Leseweg der gültigen Komponentenfassung, {@code null} ohne Fassung
     * @param ausSpannung der Ladestand ist aus der Spannung geschätzt ({@code soc_from_voltage})
     * @param nennKwh die eingetragene Größe, {@code null} ohne Eintrag
     */
    public record Speicher(UUID geraetId, String kommunikation, boolean ausSpannung, Double nennKwh,
            boolean umgezogenAufV2) {}

    public Speicher einzigerSpeicher(UUID siteId) {
        List<Speicher> rows = jdbc.query(
                "SELECT mp.device_id, cd.communication, "
                        + "coalesce(jsonb_exists(cd.connection_json, 'soc_from_voltage'), false) AS aus_spannung, "
                        + "(SELECT a.capacity_kwh FROM asset a WHERE a.site_id = s.id AND a.type = 'battery' "
                        + "  AND a.is_primary ORDER BY a.created_at DESC LIMIT 1) AS nenn, "
                        + "s.v2_history_cutover_at IS NOT NULL AS v2, "
                        + "(SELECT count(*) FROM asset a WHERE a.site_id = s.id AND a.type = 'battery') AS anlagen "
                        + "FROM measurement_point mp JOIN site s ON s.id = mp.site_id "
                        + "LEFT JOIN LATERAL (SELECT c.communication, c.connection_json FROM component_definition c "
                        + "  WHERE c.entity_id = mp.id ORDER BY c.version DESC LIMIT 1) cd ON TRUE "
                        + "WHERE mp.site_id = ? AND mp.entity_type = 'battery-hybrid'",
                (rs, i) -> rs.getInt("anlagen") > 1 ? null : new Speicher(rs.getObject("device_id", UUID.class),
                        rs.getString("communication"), rs.getBoolean("aus_spannung"), dbl(rs.getBigDecimal("nenn")),
                        rs.getBoolean("v2")),
                siteId);
        return rows.size() == 1 ? rows.get(0) : null;
    }

    /** Je Box der Berliner Tag ihres ersten Messwerts an dieser Anlage - auch der ausgebauten. */
    public List<LocalDate> ersteDatentage(UUID siteId) {
        return jdbc.query(
                "SELECT (e.time AT TIME ZONE 'Europe/Berlin')::date AS tag FROM device d "
                        + "JOIN site s ON s.id = ? "
                        + "CROSS JOIN LATERAL (SELECT t.time FROM telemetry t WHERE t.device_id = d.id "
                        + "  AND t.site_id = s.id ORDER BY t.time LIMIT 1) e",
                (rs, i) -> rs.getObject("tag", LocalDate.class), siteId);
    }

    /**
     * Die arbeitenden Viertelstunden je Berliner Tag, Laden und Entladen getrennt. Dieselbe Messabfrage wie der
     * Erlösvergleich ({@link StandardSpeicher#viertelstundenSql}), hier mit der Schwelle der Anlagengröße. Ein
     * Sprung ist eine Viertelstunde, in der sich der Ladestand um 10 Punkte oder mehr bewegt, ohne dass dafür
     * auch nur ein Viertel der Energie geflossen ist.
     */
    public List<SpeicherGesundheitRegel.Tag> ladestandsTage(UUID siteId, Instant von, Instant bis,
            double schwelleKwh, double nennKwh) {
        String arbeitet = "abs(q.laden - q.entladen) >= ?";
        String laedt = arbeitet + " AND q.richtung > 0";
        String entlaedt = arbeitet + " AND q.richtung < 0";
        return jdbc.query(
                "SELECT (q.bucket AT TIME ZONE 'Europe/Berlin')::date AS tag,"
                        + " coalesce(sum(q.laden) FILTER (WHERE " + laedt + "), 0) AS l_laden,"
                        + " coalesce(sum(q.entladen) FILTER (WHERE " + laedt + "), 0) AS l_entladen,"
                        + " coalesce(sum(q.prozent) FILTER (WHERE " + laedt + "), 0) AS l_prozent,"
                        + " coalesce(sum(q.laden) FILTER (WHERE " + entlaedt + "), 0) AS e_laden,"
                        + " coalesce(sum(q.entladen) FILTER (WHERE " + entlaedt + "), 0) AS e_entladen,"
                        + " coalesce(-sum(q.prozent) FILTER (WHERE " + entlaedt + "), 0) AS e_prozent,"
                        + " count(*) FILTER (WHERE abs(q.prozent) >= 10"
                        + "   AND abs(q.laden - q.entladen) < 0.25 * abs(q.prozent) / 100 * ?) AS spruenge "
                        + "FROM (" + StandardSpeicher.viertelstundenSql(" AND r.site_id = ?") + ") q "
                        + "WHERE q.bucket >= ? AND q.abstand = interval '15 minutes' AND q.prozent IS NOT NULL "
                        + "GROUP BY 1 ORDER BY 1",
                (rs, i) -> new SpeicherGesundheitRegel.Tag(rs.getObject("tag", LocalDate.class),
                        rs.getDouble("l_laden"), rs.getDouble("l_entladen"), rs.getDouble("l_prozent"),
                        rs.getDouble("e_laden"), rs.getDouble("e_entladen"), rs.getDouble("e_prozent"),
                        rs.getInt("spruenge")),
                schwelleKwh, schwelleKwh, schwelleKwh, schwelleKwh, schwelleKwh, schwelleKwh, nennKwh,
                Timestamp.from(von.minus(Duration.ofMinutes(15))), Timestamp.from(bis), siteId,
                Timestamp.from(von));
    }

    /** Der jüngste Wert, den der Speicher selbst als Gesundheit meldet (Anteil), nicht älter als {@code seit}. */
    public Double vomGeraet(UUID siteId, UUID geraetId, Instant seit) {
        List<BigDecimal> rows = jdbc.query(
                "SELECT r.last_numeric FROM device_measurement_rollup_15m r JOIN site s ON s.id = r.site_id "
                        + "WHERE r.site_id = ? AND r.device_id = ? AND r.bucket >= ? AND r.last_numeric > 0 "
                        + "AND r.last_numeric <= 100 AND r.point_key ~ '[.]battery(-1)?-soh$' "
                        + "ORDER BY r.bucket DESC LIMIT 1",
                (rs, i) -> rs.getBigDecimal(1), siteId, geraetId, Timestamp.from(seit));
        return rows.isEmpty() ? null : rows.get(0).doubleValue() / 100.0;
    }

    public static List<String> entityIds(List<Zuordnung> z) {
        List<String> ids = new ArrayList<>();
        for (Zuordnung x : z) {
            if (x.entityId() != null && !ids.contains(x.entityId())) {
                ids.add(x.entityId());
            }
        }
        return ids;
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }
}
