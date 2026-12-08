package com.voltpilot.api.ausstattung;

import com.voltpilot.api.entities.EntityRegistryRepository;
import com.voltpilot.api.profile.UsageProfileService;
import java.sql.Array;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Die Angabe der Ausstattung ({@code site.ausstattung}, {@code site.ausstattung_angegeben_am}, Migration
 * V20261208140000) und die vorhandenen Daten, aus denen eine Anlage ohne Angabe ihre Ausstattung beim Lesen
 * bekommt (Vertrag {@code anlage-ausstattung-v1.md} §4, AK-8 A).
 *
 * <p>Transparent RLS-begrenzt wie jede Anlagen-Abfrage: eine fremde Anlage liefert keine Zeile und lässt sich nicht
 * beschreiben. Liest {@code asset}, {@code registerbild_fassung} und die Komponenten nur; geschrieben werden
 * ausschließlich die zwei Spalten an {@code site}.
 */
@Repository
public class AusstattungRepository {

    /** Die gespeicherte Angabe; {@code arten == null} = keine Angabe. */
    public record Angabe(List<String> arten, Instant angegebenAm) {}

    private final JdbcTemplate jdbc;
    private final EntityRegistryRepository entities;
    private final UsageProfileService profile;

    public AusstattungRepository(JdbcTemplate jdbc, EntityRegistryRepository entities, UsageProfileService profile) {
        this.jdbc = jdbc;
        this.entities = entities;
        this.profile = profile;
    }

    /** Die Angabe der Anlage, leer, wenn die Anfrage die Anlage nicht sieht. */
    public Optional<Angabe> angabe(UUID siteId) {
        return jdbc.query("SELECT ausstattung, ausstattung_angegeben_am FROM site WHERE id = ?",
                (rs, n) -> {
                    Timestamp am = rs.getTimestamp("ausstattung_angegeben_am");
                    return new Angabe(arten(rs.getArray("ausstattung")), am == null ? null : am.toInstant());
                }, siteId).stream().findFirst();
    }

    /**
     * Schreibt die normalisierte Angabe ({@code null} = zurücknehmen). {@code ausstattung_angegeben_am} wandert nur,
     * wenn sich die Angabe ändert; eine wiederholte gleiche Angabe lässt den Zeitpunkt stehen.
     *
     * @return {@code false}, wenn die Anfrage die Anlage nicht sieht
     */
    public boolean setzen(UUID siteId, List<String> arten) {
        if (arten == null) {
            return jdbc.update("UPDATE site SET ausstattung = NULL, ausstattung_angegeben_am = NULL WHERE id = ?",
                    siteId) == 1;
        }
        String[] werte = arten.toArray(String[]::new);
        return jdbc.update(con -> {
            var ps = con.prepareStatement("UPDATE site SET ausstattung = ?, ausstattung_angegeben_am = "
                    + "CASE WHEN ausstattung IS NOT DISTINCT FROM ? THEN ausstattung_angegeben_am ELSE now() END "
                    + "WHERE id = ?");
            ps.setArray(1, con.createArrayOf("text", werte));
            ps.setArray(2, con.createArrayOf("text", werte));
            ps.setObject(3, siteId);
            return ps;
        }) == 1;
    }

    /** Die vorhandenen Daten der Anlage je Beleg (§4); liest nur. */
    public AusstattungRegel.Bestand bestand(UUID siteId) {
        List<String> asset = jdbc.queryForList(
                "SELECT DISTINCT type FROM asset WHERE site_id = ? ORDER BY type", String.class, siteId);
        // Die laufende Fassung je eingebauter Steuerung (wie AnlagensteuerungRepository.fassung).
        List<String> registerbild = jdbc.queryForList(
                "SELECT DISTINCT f.anlagenart FROM registerbild_fassung f "
                        + "JOIN geraet g ON g.id = f.geraet_id "
                        + "WHERE f.site_id = ? AND f.gueltig_ab <= now() "
                        + "AND (f.gueltig_bis IS NULL OR f.gueltig_bis > now()) "
                        + "AND (g.ausgebaut_am IS NULL OR g.ausgebaut_am > now()) ORDER BY f.anlagenart",
                String.class, siteId);
        Set<String> messung = new LinkedHashSet<>();
        Set<String> geraet = new LinkedHashSet<>();
        for (EntityRegistryRepository.EntityRow row : entities.entitiesForSite(siteId)) {
            geraet.add(row.entityType());
            // Dieselbe Regel wie hasPv/hasStorage (capability-basiert, MIG §4) - keine zweite Ableitung.
            messung.addAll(profile.measuredRoles(row));
        }
        return new AusstattungRegel.Bestand(asset, registerbild, List.copyOf(messung), List.copyOf(geraet));
    }

    private static List<String> arten(Array a) throws SQLException {
        if (a == null) {
            return null;
        }
        return Arrays.stream((Object[]) a.getArray()).map(String::valueOf).toList();
    }
}
