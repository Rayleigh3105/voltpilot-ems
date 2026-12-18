package com.voltpilot.api.modul;

import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Schreibt und liest {@code tenant_modul} über die Admin-Verbindung (BYPASSRLS): gebucht wird allein von
 * VoltPilot, die App-Rolle hat auf der Tabelle nur SELECT.
 */
@Repository
public class ModulBuchungRepository {

    public record Buchung(UUID id, String modul, LocalDate gebuchtAb, LocalDate endetAm, String gebuchtVon,
            Instant angelegtAt) {
    }

    private final JdbcTemplate jdbc;

    public ModulBuchungRepository(@Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbcTemplate) {
        this.jdbc = adminJdbcTemplate;
    }

    /** Alle Zeiträume des Kunden, auch beendete: der Verlauf liegt in der Tabelle selbst. */
    public List<Buchung> liste(UUID tenantId) {
        return jdbc.query(
                "SELECT id, modul, gebucht_ab, endet_am, gebucht_von, angelegt_at FROM tenant_modul"
                        + " WHERE tenant_id = ? ORDER BY gebucht_ab, modul, angelegt_at",
                (rs, i) -> new Buchung(rs.getObject("id", UUID.class), rs.getString("modul"),
                        rs.getObject("gebucht_ab", LocalDate.class), rs.getObject("endet_am", LocalDate.class),
                        rs.getString("gebucht_von"), rs.getTimestamp("angelegt_at").toInstant()),
                tenantId);
    }

    public void buchen(UUID tenantId, String modul, LocalDate ab, String von) {
        jdbc.update("INSERT INTO tenant_modul (tenant_id, modul, gebucht_ab, gebucht_von) VALUES (?, ?, ?, ?)",
                tenantId, modul, Date.valueOf(ab), von);
    }

    /** Setzt den letzten Tag der Buchung, die an {@code tag} noch läuft oder erst danach endet; 0 = keine. */
    public int beenden(UUID tenantId, String modul, LocalDate tag, LocalDate endetAm) {
        return jdbc.update(
                "UPDATE tenant_modul SET endet_am = ? WHERE tenant_id = ? AND modul = ? AND gebucht_ab <= ?"
                        + " AND (endet_am IS NULL OR endet_am >= ?)",
                Date.valueOf(endetAm), tenantId, modul, Date.valueOf(endetAm), Date.valueOf(tag));
    }
}
