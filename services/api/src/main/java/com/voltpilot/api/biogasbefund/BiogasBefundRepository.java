package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was der Biogas-Befund-Dienst an Befunden liest und schreibt. RLS-gebunden wie jede Kundenabfrage (der Lauf setzt den
 * {@link com.voltpilot.api.tenant.TenantContext}). Die Messwerte der Anlagensteuerung liest der Dienst über
 * {@link com.voltpilot.api.erzeuger.AnlagensteuerungRepository}, dieselbe Quelle wie die Werte-Fläche der Anlagensteuerung.
 */
@Repository
public class BiogasBefundRepository {

    private final JdbcTemplate jdbc;

    public BiogasBefundRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Ein Befund, wie Meldung und Kachel ihn lesen; {@code einheitNr == null} bei Befunden der Anlage. */
    public record Befund(UUID id, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant bewertetAm, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh, Zahlen zahlen) {
        public Befund(UUID id, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
                Instant bewertetAm, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
                Double verlustKwh) {
            this(id, siteId, art, einheitNr, einheitName, seit, bewertetAm, sollKw, fuellstandPct, vollInMin,
                    motorSteht, verlustKwh, Zahlen.LEER);
        }
    }

    /**
     * Die Zahlen der Befunde zu Druck, Fackel und Gasqualität; jedes Feld {@code null}, wo die Art es nicht trägt oder
     * der Wert unbekannt ist (nie 0). {@code gruende}: kommagetrennt aus h2s, methan, sauerstoff.
     */
    public record Zahlen(Double druckMbar, Double fackelStunden, Double methanPct, Double sauerstoffPct, Double h2sPpm,
            Integer h2sGrenzePpm, String gruende) {
        public static final Zahlen LEER = new Zahlen(null, null, null, null, null, null, null);
    }

    /** Der jüngste gute Wert eines Punkts und wann ihn die Box lieferte. */
    public record Probe(Instant zeit, Double zahl) {}

    /**
     * Der jüngste gute Wert dieses Punkts der Anlagensteuerung der Anlage; {@code null} = nie. Ein Punkt ohne Sample ist
     * unbekannt (Gültig-Bit 0 oder Biogas-Bild nicht gelesen), und die Meldung sagt dann nie „in Ordnung".
     */
    public Probe letzterWert(UUID siteId, String pointKey) {
        List<Probe> l = jdbc.query("SELECT l.time, l.zahl FROM measurement_point m CROSS JOIN LATERAL "
                + "(SELECT d.time, coalesce(d.decoded_numeric, d.raw_numeric) AS zahl FROM device_measurement_sample d WHERE d.tenant_id = m.tenant_id "
                + "AND d.entity_id = m.id AND d.point_key = ? AND d.quality = 'good' "
                + "AND d.role IS DISTINCT FROM 'spiegel' ORDER BY d.time DESC LIMIT 1) l "
                + "WHERE m.site_id = ? AND m.entity_type = '" + AnlagensteuerungRepository.ENTITY_TYPE + "' "
                + "ORDER BY l.time DESC LIMIT 1",
                (rs, n) -> new Probe(rs.getTimestamp(1).toInstant(),
                        rs.getBigDecimal(2) == null ? null : rs.getBigDecimal(2).doubleValue()),
                pointKey, siteId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Die Motorgrenze für Schwefelwasserstoff (ppm) der Anlagensteuerung; {@code null} = nicht eingetragen. */
    public Integer h2sGrenzePpm(UUID geraetId) {
        List<Integer> l = jdbc.query("SELECT biogas_h2s_grenze_ppm FROM geraet WHERE id = ?",
                (rs, n) -> (Integer) rs.getObject(1), geraetId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Die eingetragenen Namen des Biogas-Bilds als JSON-Text; {@code null} = nichts eingetragen. */
    public String biogasNamen(UUID geraetId) {
        List<String> l = jdbc.query("SELECT biogas_namen::text FROM geraet WHERE id = ?",
                (rs, n) -> rs.getString(1), geraetId);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Trägt Motorgrenze und Namen ein; {@code null} löscht den jeweiligen Eintrag. */
    public void biogasEinrichten(UUID geraetId, Integer h2sGrenzePpm, String namenJson) {
        jdbc.update("UPDATE geraet SET biogas_h2s_grenze_ppm = ?, biogas_namen = ?::jsonb WHERE id = ?",
                h2sGrenzePpm, namenJson, geraetId);
    }

    /**
     * Die mittleren 90 % (5. bis 95. Perzentil) der guten Werte je Punkt seit {@code von}; ein Punkt mit weniger als
     * {@code mindestens} Werten fehlt in der Antwort (zu wenig gelernt, nie ein Bereich aus drei Werten).
     */
    public java.util.Map<String, BiogasLageDienst.Ueblich> ueblich(UUID tenantId, UUID entityId, List<String> keys,
            Instant von, int mindestens) {
        java.util.Map<String, BiogasLageDienst.Ueblich> out = new java.util.HashMap<>();
        if (keys.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT d.point_key, count(*) AS n, percentile_cont(0.05) WITHIN GROUP (ORDER BY w.z) AS lo, "
                + "percentile_cont(0.95) WITHIN GROUP (ORDER BY w.z) AS hi FROM device_measurement_sample d "
                + "CROSS JOIN LATERAL (SELECT coalesce(d.decoded_numeric, d.raw_numeric) AS z) w "
                + "WHERE d.tenant_id = ? AND d.entity_id = ? AND d.point_key = ANY(?::text[]) AND d.time >= ? "
                + "AND d.quality = 'good' AND d.role IS DISTINCT FROM 'spiegel' AND w.z IS NOT NULL "
                + "GROUP BY d.point_key HAVING count(*) >= ?",
                rs -> {
                    out.put(rs.getString("point_key"),
                            new BiogasLageDienst.Ueblich(rs.getDouble("lo"), rs.getDouble("hi")));
                },
                tenantId, entityId, keys.toArray(String[]::new), Timestamp.from(von), mindestens);
        return out;
    }

    /** Anlagen mit einer eingebauten Anlagensteuerung, an der ein BHKW-Motor steckt. */
    public List<UUID> anlagenMitBhkw() {
        return jdbc.queryForList("SELECT DISTINCT g.site_id FROM geraet g JOIN geraet_teil t ON t.geraet_id = g.id "
                + "WHERE g.geraeteart = 'controller' AND g.ausgebaut_am IS NULL "
                + "AND t.teilart = 'erzeugungseinheit' AND t.einheit_art = 'bhkw_motor' "
                + "AND t.eingebaut_am <= now() AND (t.ausgebaut_am IS NULL OR t.ausgebaut_am > now())", UUID.class);
    }

    /** Wer die Anlagensteuerung der Anlage eingerichtet hat; leer, wenn es nicht von einer Person kam. */
    public record Einrichtung(String person) {}

    public Einrichtung einrichtung(UUID siteId) {
        List<Einrichtung> l = jdbc.query("SELECT created_by FROM geraet WHERE site_id = ? "
                + "AND geraeteart = 'controller' AND created_by IS NOT NULL AND btrim(created_by) <> '' "
                + "ORDER BY created_at, id LIMIT 1",
                (rs, n) -> new Einrichtung(rs.getString("created_by")),
                siteId);
        return l.isEmpty() ? null : l.get(0);
    }

    // ---------------------------------------------------------------------------------------------- Befunde

    private static final String SPALTEN = "b.id, b.site_id, b.art, b.einheit_nr, b.einheit_name, b.seit, "
            + "b.bewertet_am, b.soll_kw, b.fuellstand_pct, b.voll_in_min, b.motor_steht, b.verlust_kwh, b.druck_mbar, "
            + "b.fackel_stunden, b.methan_pct, b.sauerstoff_pct, b.h2s_ppm, b.h2s_grenze_ppm, b.gruende";

    private static Befund befund(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        return new Befund(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class), rs.getString("art"),
                (Integer) rs.getObject("einheit_nr"), rs.getString("einheit_name"),
                rs.getTimestamp("seit").toInstant(), rs.getTimestamp("bewertet_am").toInstant(),
                dbl(rs.getBigDecimal("soll_kw")), dbl(rs.getBigDecimal("fuellstand_pct")),
                (Integer) rs.getObject("voll_in_min"), rs.getBoolean("motor_steht"),
                dbl(rs.getBigDecimal("verlust_kwh")),
                new Zahlen(dbl(rs.getBigDecimal("druck_mbar")), dbl(rs.getBigDecimal("fackel_stunden")),
                        dbl(rs.getBigDecimal("methan_pct")), dbl(rs.getBigDecimal("sauerstoff_pct")),
                        dbl(rs.getBigDecimal("h2s_ppm")), (Integer) rs.getObject("h2s_grenze_ppm"),
                        rs.getString("gruende")));
    }

    /** Die offenen Befunde einer Anlage, bestätigt seit {@code bestaetigtSeit}; der älteste zuerst. */
    public List<Befund> offene(UUID siteId, Instant bestaetigtSeit) {
        return jdbc.query("SELECT " + SPALTEN + " FROM biogas_befund b WHERE b.site_id = ? AND b.zustand = 'offen' "
                + "AND b.bewertet_am >= ? ORDER BY b.seit, b.id", BiogasBefundRepository::befund, siteId,
                Timestamp.from(bestaetigtSeit));
    }

    public Befund offener(UUID siteId, String art, Integer einheitNr) {
        List<Befund> l = jdbc.query("SELECT " + SPALTEN + " FROM biogas_befund b WHERE b.site_id = ? AND b.art = ? "
                + "AND b.einheit_key = coalesce(?, 0) AND b.zustand = 'offen'", BiogasBefundRepository::befund,
                siteId, art, einheitNr);
        return l.isEmpty() ? null : l.get(0);
    }

    public void oeffnen(UUID tenantId, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh) {
        oeffnen(tenantId, siteId, art, einheitNr, einheitName, seit, jetzt, sollKw, fuellstandPct, vollInMin,
                motorSteht, verlustKwh, Zahlen.LEER);
    }

    public void oeffnen(UUID tenantId, UUID siteId, String art, Integer einheitNr, String einheitName, Instant seit,
            Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin, boolean motorSteht,
            Double verlustKwh, Zahlen z) {
        jdbc.update("INSERT INTO biogas_befund (tenant_id, site_id, art, einheit_nr, einheit_name, seit, "
                + "bewertet_am, soll_kw, fuellstand_pct, voll_in_min, motor_steht, verlust_kwh, druck_mbar, "
                + "fackel_stunden, methan_pct, sauerstoff_pct, h2s_ppm, h2s_grenze_ppm, gruende) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", tenantId, siteId, art,
                einheitNr, einheitName, Timestamp.from(seit), Timestamp.from(jetzt), sollKw, fuellstandPct,
                vollInMin, motorSteht, verlustKwh, z.druckMbar(), z.fackelStunden(), z.methanPct(),
                z.sauerstoffPct(), z.h2sPpm(), z.h2sGrenzePpm(), z.gruende());
    }

    public void bestaetigen(UUID id, Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin,
            boolean motorSteht, Double verlustKwh) {
        bestaetigen(id, jetzt, sollKw, fuellstandPct, vollInMin, motorSteht, verlustKwh, Zahlen.LEER);
    }

    public void bestaetigen(UUID id, Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin,
            boolean motorSteht, Double verlustKwh, Zahlen z) {
        jdbc.update("UPDATE biogas_befund SET bewertet_am = ?, soll_kw = ?, fuellstand_pct = ?, voll_in_min = ?, "
                + "motor_steht = ?, verlust_kwh = ?, druck_mbar = ?, fackel_stunden = ?, methan_pct = ?, "
                + "sauerstoff_pct = ?, h2s_ppm = ?, h2s_grenze_ppm = ?, gruende = ? WHERE id = ?",
                Timestamp.from(jetzt), sollKw, fuellstandPct, vollInMin, motorSteht, verlustKwh, z.druckMbar(),
                z.fackelStunden(), z.methanPct(), z.sauerstoffPct(), z.h2sPpm(), z.h2sGrenzePpm(), z.gruende(), id);
    }

    public void schliessen(UUID id, Instant jetzt) {
        jdbc.update("UPDATE biogas_befund SET zustand = 'behoben', behoben_am = ? WHERE id = ? AND zustand = 'offen'",
                Timestamp.from(jetzt), id);
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }
}
