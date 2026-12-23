package com.voltpilot.api.biogasbefund;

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
            Double verlustKwh) {}

    /** Anlagen mit einer eingebauten Anlagensteuerung, an der ein BHKW-Motor steckt. */
    public List<UUID> anlagenMitBhkw() {
        return jdbc.queryForList("SELECT DISTINCT g.site_id FROM geraet g JOIN geraet_teil t ON t.geraet_id = g.id "
                + "WHERE g.geraeteart = 'controller' AND g.ausgebaut_am IS NULL "
                + "AND t.teilart = 'erzeugungseinheit' AND t.einheit_art = 'bhkw_motor' "
                + "AND t.eingebaut_am <= now() AND (t.ausgebaut_am IS NULL OR t.ausgebaut_am > now())", UUID.class);
    }

    /** Wer die Anlagensteuerung der Anlage eingerichtet hat und wann; leer, wenn es nicht von einer Person kam. */
    public record Einrichtung(String person, Instant am) {}

    public Einrichtung einrichtung(UUID siteId) {
        List<Einrichtung> l = jdbc.query("SELECT created_by, created_at FROM geraet WHERE site_id = ? "
                + "AND geraeteart = 'controller' AND created_by IS NOT NULL AND btrim(created_by) <> '' "
                + "ORDER BY created_at, id LIMIT 1",
                (rs, n) -> new Einrichtung(rs.getString("created_by"), rs.getTimestamp("created_at").toInstant()),
                siteId);
        return l.isEmpty() ? null : l.get(0);
    }

    // ---------------------------------------------------------------------------------------------- Befunde

    private static final String SPALTEN = "b.id, b.site_id, b.art, b.einheit_nr, b.einheit_name, b.seit, "
            + "b.bewertet_am, b.soll_kw, b.fuellstand_pct, b.voll_in_min, b.motor_steht, b.verlust_kwh";

    private static Befund befund(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        return new Befund(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class), rs.getString("art"),
                (Integer) rs.getObject("einheit_nr"), rs.getString("einheit_name"),
                rs.getTimestamp("seit").toInstant(), rs.getTimestamp("bewertet_am").toInstant(),
                dbl(rs.getBigDecimal("soll_kw")), dbl(rs.getBigDecimal("fuellstand_pct")),
                (Integer) rs.getObject("voll_in_min"), rs.getBoolean("motor_steht"),
                dbl(rs.getBigDecimal("verlust_kwh")));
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
        jdbc.update("INSERT INTO biogas_befund (tenant_id, site_id, art, einheit_nr, einheit_name, seit, "
                + "bewertet_am, soll_kw, fuellstand_pct, voll_in_min, motor_steht, verlust_kwh) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", tenantId, siteId, art, einheitNr, einheitName,
                Timestamp.from(seit), Timestamp.from(jetzt), sollKw, fuellstandPct, vollInMin, motorSteht,
                verlustKwh);
    }

    public void bestaetigen(UUID id, Instant jetzt, Double sollKw, Double fuellstandPct, Integer vollInMin,
            boolean motorSteht, Double verlustKwh) {
        jdbc.update("UPDATE biogas_befund SET bewertet_am = ?, soll_kw = ?, fuellstand_pct = ?, voll_in_min = ?, "
                + "motor_steht = ?, verlust_kwh = ? WHERE id = ?", Timestamp.from(jetzt), sollKw, fuellstandPct,
                vollInMin, motorSteht, verlustKwh, id);
    }

    public void schliessen(UUID id, Instant jetzt) {
        jdbc.update("UPDATE biogas_befund SET zustand = 'behoben', behoben_am = ? WHERE id = ? AND zustand = 'offen'",
                Timestamp.from(jetzt), id);
    }

    /** Offene Befunde, die seit {@code vor} nicht mehr bestätigt wurden (die Steuerung liest nicht mehr, niemand sah sie wieder). */
    public int veraltetSchliessen(UUID siteId, Instant vor, Instant jetzt) {
        return jdbc.update("UPDATE biogas_befund SET zustand = 'behoben', behoben_am = ? "
                + "WHERE site_id = ? AND zustand = 'offen' AND bewertet_am < ?", Timestamp.from(jetzt), siteId,
                Timestamp.from(vor));
    }

    /** Die Referenz der Box, wenn die Anlage genau eine eingebaute hat - sonst {@code null}. */
    public String einzigeBoxRef(UUID siteId) {
        List<String> refs = jdbc.queryForList("SELECT external_ref FROM device WHERE site_id = ? "
                + "AND ausgebaut_am IS NULL", String.class, siteId);
        return refs.size() == 1 ? refs.get(0) : null;
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }
}
