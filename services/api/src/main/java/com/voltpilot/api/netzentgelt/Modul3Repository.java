package com.voltpilot.api.netzentgelt;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Die Wahl „Netzentgelt nach Uhrzeit“ einer Anlage und die Stufen ihres Netzbetreibers. RLS-begrenzt. */
@Repository
public class Modul3Repository {

    /** Die heutige Wahl aus {@code site}; {@code eigen} ist das gespeicherte JSON oder {@code null}. */
    public record Anlage(boolean gewaehlt, String eigen, UUID netzbetreiberId, String netzbetreiber,
            boolean leistungsmessung, boolean jeGewaehlt, BigDecimal ustPct, String anschlussNetzbetreiber,
            UUID vorschlagNetzbetreiberId, boolean festerPreis) {}

    public record Quartal(int jahr, int quartal, boolean aktiv, BigDecimal htCt, BigDecimal stCt, BigDecimal ntCt,
            String htFenster, String ntFenster, String status, String stand, String preisblattUrl) {}

    /** Eine Wahl, die erst ab einem Tag nach heute gilt. */
    public record Geplant(LocalDate gueltigAb, boolean gewaehlt) {}

    private final JdbcTemplate jdbc;

    public Modul3Repository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Anlage> anlage(UUID siteId) {
        return jdbc.query(
                "SELECT s.netzentgelt_modul3, s.netzentgelt_modul3_eigen::text AS eigen, s.netzbetreiber_id, g.name,"
                        + " anlage_leistungsmessung_ab(s.id) IS NOT NULL AS leistungsmessung,"
                        + " EXISTS (SELECT 1 FROM anlage_preisfassung f WHERE f.site_id = s.id AND f.modul3) AS je,"
                        + " (SELECT pf.ust_pct FROM anlage_preiszeitraum pf WHERE pf.site_id = s.id"
                        + " AND now() >= pf.von AND now() < pf.bis) AS ust, a.netzbetreiber AS anschluss,"
                        + " (SELECT v.id FROM netz_betreiber v WHERE lower(btrim(v.name)) = lower(btrim(a.netzbetreiber)) LIMIT 1)"
                        + " AS vorschlag, s.tarif_art = 'fest' AS fest FROM site s "
                        + "LEFT JOIN netz_betreiber g ON g.id = s.netzbetreiber_id "
                        + "LEFT JOIN LATERAL (SELECT n.netzbetreiber FROM anlage_netzanschluss b "
                        + "JOIN netzanschluss n ON n.id = b.netzanschluss_id AND n.tenant_id = b.tenant_id "
                        + "WHERE b.site_id = s.id AND b.aufgehoben_am IS NULL AND b.gueltig_ab <= (now() AT TIME ZONE 'Europe/Berlin')::date "
                        + "AND (b.gueltig_bis IS NULL OR b.gueltig_bis >= (now() AT TIME ZONE 'Europe/Berlin')::date) "
                        + "LIMIT 1) a ON TRUE "
                        + "WHERE s.id = ?",
                (rs, n) -> new Anlage(rs.getBoolean("netzentgelt_modul3"), rs.getString("eigen"),
                        rs.getObject("netzbetreiber_id", UUID.class), rs.getString("name"),
                        rs.getBoolean("leistungsmessung"), rs.getBoolean("je"),
                        Optional.ofNullable(rs.getBigDecimal("ust")).orElse(BigDecimal.valueOf(19)),
                        rs.getString("anschluss"), rs.getObject("vorschlag", UUID.class), rs.getBoolean("fest")),
                siteId).stream().findFirst();
    }

    /** Die Quartale des jüngsten Jahres bis {@code jahr}: fehlt ein Jahr, gilt das alte weiter. */
    public List<Quartal> quartale(UUID netzbetreiberId, int jahr) {
        return jdbc.query(
                "SELECT jahr, quartal, aktiv, ht_ct, st_ct, nt_ct, ht_fenster, nt_fenster, status, stand,"
                        + " preisblatt_url FROM netz_modul3 WHERE netz_betreiber_id = ? AND jahr = "
                        + "(SELECT max(jahr) FROM netz_modul3 WHERE netz_betreiber_id = ? AND jahr <= ?) "
                        + "ORDER BY quartal",
                (rs, n) -> new Quartal(rs.getInt("jahr"), rs.getInt("quartal"), rs.getBoolean("aktiv"),
                        rs.getBigDecimal("ht_ct"), rs.getBigDecimal("st_ct"), rs.getBigDecimal("nt_ct"),
                        rs.getString("ht_fenster"), rs.getString("nt_fenster"), rs.getString("status"),
                        rs.getString("stand"), rs.getString("preisblatt_url")),
                netzbetreiberId, netzbetreiberId, jahr);
    }

    public List<Geplant> geplant(UUID siteId) {
        return jdbc.query(
                "SELECT gueltig_ab, modul3 FROM (SELECT gueltig_ab, modul3, von, modul3 IS DISTINCT FROM "
                        + "lag(modul3) OVER (ORDER BY von) AS neu FROM anlage_preiszeitraum WHERE site_id = ?) f "
                        + "WHERE neu AND von > now() ORDER BY von",
                (rs, n) -> new Geplant(rs.getObject("gueltig_ab", LocalDate.class), rs.getBoolean("modul3")),
                siteId);
    }

    /** Schreibt die Wahl in die Preisfassungen ab {@code ab} ({@code null} = von Anfang an). */
    public void abTag(UUID siteId, LocalDate ab, boolean gewaehlt, UUID netzbetreiberId, String eigen) {
        jdbc.queryForList("SELECT anlage_preisfassung_modul3_setzen(?, ?, ?, ?, ?::jsonb)",
                siteId, ab, gewaehlt, gewaehlt ? netzbetreiberId : null, eigen);
    }

    /** Die heutige Wahl an der Anlage. */
    public void heute(UUID siteId, boolean gewaehlt, String eigen) {
        jdbc.update("UPDATE site SET netzentgelt_modul3 = ?, netzentgelt_modul3_eigen = ?::jsonb WHERE id = ?",
                gewaehlt, eigen, siteId);
    }
}
