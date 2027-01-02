package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** Freigabe, Stand beim Einschalten und die Fenster des Betriebsmodells; alles außer der Freigabe unter RLS. */
@Repository
public class HochlastBetriebRepository {

    public record Betrieb(UUID siteId, String anlage, LocalDate seit, int erstesJahr, int jahr, BigDecimal grenzeKw,
            int messJahr, BigDecimal jahresspitzeKw, BigDecimal hochlastspitzeKw, String netzbetreiber,
            String netzebene) {}

    public record Speicher(Double kapazitaetKwh, Double entladeKw, Double wirkungsgradPct, Double socMinPct,
            Double socMaxPct, Double reservePct) {}

    private static final RowMapper<Betrieb> BETRIEB = (rs, i) -> new Betrieb(rs.getObject("site_id", UUID.class),
            rs.getString("anlage"), rs.getDate("seit").toLocalDate(), rs.getInt("erstes_jahr"), rs.getInt("jahr"),
            rs.getBigDecimal("grenze_kw"), rs.getInt("mess_jahr"), rs.getBigDecimal("jahresspitze_kw"),
            rs.getBigDecimal("hochlastspitze_kw"), rs.getString("netzbetreiber"), rs.getString("netzebene"));

    private static final String BETRIEB_SQL = "SELECT b.*, s.name AS anlage FROM site_hochlast_betrieb b "
            + "JOIN site s ON s.id = b.site_id";

    private final JdbcTemplate jdbc;
    private final JdbcTemplate adminJdbc;

    public HochlastBetriebRepository(JdbcTemplate jdbc, @Qualifier("adminJdbcTemplate") JdbcTemplate adminJdbc) {
        this.jdbc = jdbc;
        this.adminJdbc = adminJdbc;
    }

    public boolean freigegeben(UUID siteId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM site_hochlast_freigabe WHERE site_id = ?)", Boolean.class, siteId));
    }

    /** Nur für die Verwaltung: {@code false}, wenn es die Anlage nicht gibt. */
    public boolean freigeben(UUID siteId, String von) {
        adminJdbc.update("INSERT INTO site_hochlast_freigabe (site_id, tenant_id, freigegeben_von) "
                + "SELECT id, tenant_id, ? FROM site WHERE id = ? ON CONFLICT (site_id) DO NOTHING", von, siteId);
        return freigegebenVerwaltung(siteId);
    }

    public boolean freigegebenVerwaltung(UUID siteId) {
        return Boolean.TRUE.equals(adminJdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM site_hochlast_freigabe WHERE site_id = ?)", Boolean.class, siteId));
    }

    public void sperren(UUID siteId) {
        adminJdbc.update("DELETE FROM site_hochlast_freigabe WHERE site_id = ?", siteId);
    }

    public Optional<UUID> kundenbereich(UUID siteId) {
        return adminJdbc.queryForList("SELECT tenant_id FROM site WHERE id = ?", UUID.class, siteId)
                .stream().findFirst();
    }

    public Optional<Betrieb> betrieb(UUID siteId) {
        return jdbc.query(BETRIEB_SQL + " WHERE b.site_id = ?", BETRIEB, siteId).stream().findFirst();
    }

    /** Alle Anlagen des Kundenbereichs, auf denen das Betriebsmodell eingeschaltet ist. */
    public List<Betrieb> betriebe() {
        return jdbc.query(BETRIEB_SQL + " ORDER BY s.name, b.site_id", BETRIEB);
    }

    public void speichern(UUID tenantId, Betrieb b) {
        jdbc.update("INSERT INTO site_hochlast_betrieb (site_id, tenant_id, seit, erstes_jahr, jahr, grenze_kw, "
                + "mess_jahr, jahresspitze_kw, hochlastspitze_kw, netzbetreiber, netzebene) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (site_id) DO UPDATE SET "
                + "jahr = EXCLUDED.jahr, grenze_kw = EXCLUDED.grenze_kw, mess_jahr = EXCLUDED.mess_jahr, "
                + "jahresspitze_kw = EXCLUDED.jahresspitze_kw, hochlastspitze_kw = EXCLUDED.hochlastspitze_kw, "
                + "netzbetreiber = EXCLUDED.netzbetreiber, netzebene = EXCLUDED.netzebene",
                b.siteId(), tenantId, Date.valueOf(b.seit()), b.erstesJahr(), b.jahr(), b.grenzeKw(), b.messJahr(),
                b.jahresspitzeKw(), b.hochlastspitzeKw(), b.netzbetreiber(), b.netzebene());
    }

    public void beenden(UUID siteId) {
        jdbc.update("DELETE FROM site_hochlast_betrieb WHERE site_id = ?", siteId);
    }

    /** Alle Fenster, die noch nicht vorbei sind - auch das laufende. */
    public void fensterStreichen(UUID siteId, Instant jetzt) {
        jdbc.update("DELETE FROM site_hochlast_fenster WHERE site_id = ? AND ende > ?", siteId,
                Timestamp.from(jetzt));
    }

    public void fensterSetzen(UUID tenantId, UUID siteId, HochlastBetriebRegel.Zeitraum f, BigDecimal grenzeKw) {
        jdbc.update("INSERT INTO site_hochlast_fenster (site_id, beginn, ende, tenant_id, grenze_kw) "
                + "VALUES (?, ?, ?, ?, ?) ON CONFLICT (site_id, beginn) DO UPDATE SET ende = EXCLUDED.ende, "
                + "grenze_kw = EXCLUDED.grenze_kw",
                siteId, Timestamp.from(f.beginn()), Timestamp.from(f.ende()), tenantId, grenzeKw);
    }

    public Optional<Speicher> speicher(UUID siteId) {
        return jdbc.query("SELECT a.capacity_kwh, a.max_discharge_kw, a.roundtrip_efficiency_pct, a.soc_min_pct, "
                + "a.soc_max_pct, s.backup_reserve_soc_pct FROM asset a JOIN site s ON s.id = a.site_id "
                + "WHERE a.site_id = ? AND a.type = 'battery' AND a.is_primary",
                (rs, i) -> new Speicher(zahl(rs.getBigDecimal(1)), zahl(rs.getBigDecimal(2)),
                        zahl(rs.getBigDecimal(3)), zahl(rs.getBigDecimal(4)), zahl(rs.getBigDecimal(5)),
                        zahl(rs.getBigDecimal(6))),
                siteId).stream().findFirst();
    }

    private static Double zahl(BigDecimal wert) {
        return wert == null ? null : wert.doubleValue();
    }
}
