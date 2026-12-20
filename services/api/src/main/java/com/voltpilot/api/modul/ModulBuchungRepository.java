package com.voltpilot.api.modul;

import java.util.Map;
import java.util.HashMap;
import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Schreibt und liest {@code tenant_modul} über die Admin-Verbindung ({@code BYPASSRLS}), immer ausdrücklich je Kunde
 * nach Kennung: gebucht wird allein von VoltPilot (die App-Rolle hat auf der Tabelle nur SELECT), und Läufer,
 * Auftragsversand und Optimierer-Anbindung haben keinen Anfrage-Kontext. Die Anfrage-Wege lesen dieselbe Tabelle über
 * {@link ModulRepository} mit der Zeilensicherheit des Kunden.
 */
@Repository
public class ModulBuchungRepository {

    public record Buchung(UUID id, String modul, LocalDate gebuchtAb, LocalDate endetAm, String gebuchtVon,
            Instant angelegtAt) {
    }


    /**
     * Segment des Kunden und seine Module: heute gebucht, bis heute je gebucht gewesen und je Modul mit beendeter
     * Buchung deren letzter Tag.
     */
    public record Kunde(String segment, Set<String> gebucht, Set<String> jemals, Map<String, LocalDate> zuletzt) {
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

    /** Der Entitätstyp eines Geräts (Admin-Verbindung, für Läufer und Versand ohne Anfrage-Kontext); leer, wenn es das Gerät nicht gibt. */
    public Optional<String> entitaetstyp(UUID entitaet) {
        return jdbc.queryForList("SELECT entity_type FROM measurement_point WHERE id = ?", String.class, entitaet)
                .stream().findFirst();
    }

    /** Leer, wenn es den Kunden nicht gibt. {@code endet_am} ist der letzte Tag und zählt noch mit. */
    public Optional<Kunde> kunde(UUID kundenbereich, LocalDate tag) {
        Optional<String> segment = jdbc.queryForList("SELECT segment FROM tenant WHERE id = ?", String.class,
                kundenbereich).stream().findFirst();
        if (segment.isEmpty()) {
            return Optional.empty();
        }
        Set<String> gebucht = new LinkedHashSet<>();
        Set<String> jemals = new LinkedHashSet<>();
        Map<String, LocalDate> zuletzt = new HashMap<>();
        jdbc.query("SELECT modul, gebucht_ab, endet_am FROM tenant_modul WHERE tenant_id = ?", rs -> {
            String modul = rs.getString("modul");
            Date ab = rs.getDate("gebucht_ab");
            Date ende = rs.getDate("endet_am");
            if (!ab.toLocalDate().isAfter(tag)) {
                jemals.add(modul);
                if (ende == null || !ende.toLocalDate().isBefore(tag)) {
                    gebucht.add(modul);
                } else {
                    zuletzt.merge(modul, ende.toLocalDate(), (a, b) -> a.isAfter(b) ? a : b);
                }
            }
        }, kundenbereich);
        return Optional.of(new Kunde(segment.get(), Set.copyOf(gebucht), Set.copyOf(jemals), Map.copyOf(zuletzt)));
    }

    /** Alle Kundenbereiche (Admin-Verbindung). */
    public List<UUID> kundenbereiche() {
        return jdbc.queryForList("SELECT id FROM tenant ORDER BY id", UUID.class);
    }

    /** Die Anlagen eines Kunden (Admin-Verbindung). */
    public List<UUID> anlagen(UUID kundenbereich) {
        return jdbc.queryForList("SELECT id FROM site WHERE tenant_id = ? ORDER BY id", UUID.class, kundenbereich);
    }
}
