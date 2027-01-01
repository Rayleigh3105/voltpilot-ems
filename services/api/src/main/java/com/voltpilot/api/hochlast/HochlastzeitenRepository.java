package com.voltpilot.api.hochlast;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** Die Lese- und Schreibwege des Kunden (App-Rolle, RLS): Liste, Wahl der Anlage, gemessene Viertelstunden. */
@Repository
public class HochlastzeitenRepository {

    private static final TypeReference<List<Fenster>> FENSTER = new TypeReference<>() {};

    static final String VEROEFFENTLICHUNG_SPALTEN =
            "netzebene, jahr, fenster::text AS fenster, quelle_url, veroeffentlicht_am, geprueft_am";

    /** {@code leistungspreisEurKw} und {@code abrechnung} gehören zur Anlage; {@code messung} zum Netzanschluss heute. */
    public record Anlage(UUID netzbetreiberId, String netzbetreiber, String netzebene, String messung,
            BigDecimal leistungspreisEurKw, String abrechnung) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public HochlastzeitenRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public List<HochlastzeitenDto.Netzbetreiber> netzbetreiber() {
        return jdbc.query("SELECT id, name FROM netz_betreiber ORDER BY lower(name)",
                (rs, n) -> new HochlastzeitenDto.Netzbetreiber(rs.getObject("id", UUID.class), rs.getString("name")));
    }

    public boolean netzbetreiberBekannt(UUID id) {
        return !jdbc.queryForList("SELECT 1 FROM netz_betreiber WHERE id = ?", id).isEmpty();
    }

    public Optional<Anlage> anlage(UUID siteId, LocalDate heute) {
        return jdbc.query("SELECT s.netzbetreiber_id, g.name, s.netzebene, n.messung, s.leistungspreis_eur_kw, "
                + "s.abrechnung_leistung FROM site s "
                + "LEFT JOIN netz_betreiber g ON g.id = s.netzbetreiber_id "
                + "LEFT JOIN anlage_netzanschluss b ON b.site_id = s.id AND b.aufgehoben_am IS NULL "
                + "AND b.gueltig_ab <= ? AND (b.gueltig_bis IS NULL OR b.gueltig_bis >= ?) "
                + "LEFT JOIN netzanschluss n ON n.id = b.netzanschluss_id AND n.tenant_id = b.tenant_id "
                + "WHERE s.id = ?",
                (rs, n) -> new Anlage(rs.getObject("netzbetreiber_id", UUID.class), rs.getString("name"),
                        rs.getString("netzebene"), rs.getString("messung"), rs.getBigDecimal("leistungspreis_eur_kw"),
                        rs.getString("abrechnung_leistung")),
                heute, heute, siteId).stream().findFirst();
    }

    public void waehlen(UUID siteId, UUID netzbetreiberId, String netzebene) {
        jdbc.update("UPDATE site SET netzbetreiber_id = ?, netzebene = ? WHERE id = ?", netzbetreiberId, netzebene,
                siteId);
    }

    public Optional<HochlastzeitenDto.Veroeffentlichung> veroeffentlichung(UUID netzbetreiberId, String netzebene,
            int jahr) {
        return jdbc.query("SELECT " + VEROEFFENTLICHUNG_SPALTEN + " FROM netz_hochlastzeit "
                + "WHERE netz_betreiber_id = ? AND netzebene = ? AND jahr = ?", veroeffentlichungen(json),
                netzbetreiberId, netzebene, jahr).stream().findFirst();
    }

    /** Die gemessenen Viertelstunden (Netzbezug als Leistungsmittel) in [von, bis). */
    public List<HochlastzeitenRegel.Viertelstunde> viertelstunden(UUID siteId, Instant von, Instant bis) {
        // JOIN site (Standort-Zaun-Architekturtest): telemetry_rollup_15m trägt nur den Mandanten-Zaun.
        return jdbc.query("SELECT r.bucket, GREATEST(r.grid_import_kwh, 0) * 4 AS kw FROM telemetry_rollup_15m r "
                + "JOIN site s ON s.id = r.site_id "
                + "WHERE r.site_id = ? AND r.bucket >= ? AND r.bucket < ? AND r.grid_import_kwh IS NOT NULL",
                (rs, n) -> new HochlastzeitenRegel.Viertelstunde(rs.getTimestamp("bucket").toInstant(),
                        rs.getBigDecimal("kw")),
                siteId, Timestamp.from(von), Timestamp.from(bis));
    }

    static RowMapper<HochlastzeitenDto.Veroeffentlichung> veroeffentlichungen(ObjectMapper json) {
        return (rs, n) -> veroeffentlichung(rs, json);
    }

    private static HochlastzeitenDto.Veroeffentlichung veroeffentlichung(ResultSet rs, ObjectMapper json)
            throws SQLException {
        try {
            return new HochlastzeitenDto.Veroeffentlichung(rs.getString("netzebene"), rs.getInt("jahr"),
                    json.readValue(rs.getString("fenster"), FENSTER), rs.getString("quelle_url"),
                    rs.getObject("veroeffentlicht_am", LocalDate.class),
                    rs.getObject("geprueft_am", LocalDate.class));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("netz_hochlastzeit.fenster ist nicht lesbar", e);
        }
    }
}
