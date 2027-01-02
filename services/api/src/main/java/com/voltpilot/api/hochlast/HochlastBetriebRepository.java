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

    /** {@code grenzeKw} gilt seit {@code grenzeSeit}; {@code beendet} ist der Tag des Ausschaltens, sonst null. */
    public record Betrieb(UUID siteId, String anlage, LocalDate seit, int erstesJahr, int jahr, BigDecimal grenzeKw,
            LocalDate grenzeSeit, UUID netzbetreiberId, String netzebene, Nachweis nachweis, LocalDate beendet) {}

    /** Die Grundlage des ersten Jahres, für Anzeige und Nachweis. */
    public record Nachweis(BigDecimal grenzeKw, int messJahr, BigDecimal jahresspitzeKw, BigDecimal hochlastspitzeKw,
            UUID netzbetreiberId, String netzbetreiber, String netzebene) {}

    public record Speicher(Double kapazitaetKwh, Double entladeKw, Double wirkungsgradPct, Double socMinPct,
            Double socMaxPct, Double reservePct) {}

    private static final RowMapper<Betrieb> BETRIEB = (rs, i) -> new Betrieb(rs.getObject("site_id", UUID.class),
            rs.getString("anlage"), rs.getDate("seit").toLocalDate(), rs.getInt("erstes_jahr"), rs.getInt("jahr"),
            rs.getBigDecimal("grenze_kw"), rs.getDate("grenze_seit").toLocalDate(),
            rs.getObject("netzbetreiber_id", UUID.class), rs.getString("netzebene"),
            new Nachweis(rs.getBigDecimal("nachweis_grenze_kw"), rs.getInt("mess_jahr"),
                    rs.getBigDecimal("jahresspitze_kw"), rs.getBigDecimal("hochlastspitze_kw"),
                    rs.getObject("nachweis_netzbetreiber_id", UUID.class), rs.getString("nachweis_netzbetreiber"),
                    rs.getString("nachweis_netzebene")),
            rs.getDate("beendet") == null ? null : rs.getDate("beendet").toLocalDate());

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

    /** Alle Anlagen des Kundenbereichs mit eingeschaltetem Betriebsmodell, dazu beendete mit ausstehendem Nachweis. */
    public List<Betrieb> betriebe() {
        return jdbc.query(BETRIEB_SQL + " ORDER BY s.name, b.site_id", BETRIEB);
    }

    public void speichern(UUID tenantId, Betrieb b) {
        Nachweis n = b.nachweis();
        jdbc.update("INSERT INTO site_hochlast_betrieb (site_id, tenant_id, seit, erstes_jahr, jahr, grenze_kw, "
                + "grenze_seit, netzbetreiber_id, netzebene, nachweis_grenze_kw, mess_jahr, jahresspitze_kw, "
                + "hochlastspitze_kw, nachweis_netzbetreiber_id, nachweis_netzbetreiber, nachweis_netzebene, beendet) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (site_id) DO UPDATE SET "
                + "seit = EXCLUDED.seit, erstes_jahr = EXCLUDED.erstes_jahr, jahr = EXCLUDED.jahr, "
                + "grenze_kw = EXCLUDED.grenze_kw, grenze_seit = EXCLUDED.grenze_seit, "
                + "netzbetreiber_id = EXCLUDED.netzbetreiber_id, netzebene = EXCLUDED.netzebene, "
                + "nachweis_grenze_kw = EXCLUDED.nachweis_grenze_kw, mess_jahr = EXCLUDED.mess_jahr, "
                + "jahresspitze_kw = EXCLUDED.jahresspitze_kw, hochlastspitze_kw = EXCLUDED.hochlastspitze_kw, "
                + "nachweis_netzbetreiber_id = EXCLUDED.nachweis_netzbetreiber_id, "
                + "nachweis_netzbetreiber = EXCLUDED.nachweis_netzbetreiber, "
                + "nachweis_netzebene = EXCLUDED.nachweis_netzebene, beendet = EXCLUDED.beendet",
                b.siteId(), tenantId, Date.valueOf(b.seit()), b.erstesJahr(), b.jahr(), b.grenzeKw(),
                Date.valueOf(b.grenzeSeit()), b.netzbetreiberId(), b.netzebene(), n.grenzeKw(), n.messJahr(),
                n.jahresspitzeKw(), n.hochlastspitzeKw(), n.netzbetreiberId(), n.netzbetreiber(), n.netzebene(),
                b.beendet() == null ? null : Date.valueOf(b.beendet()));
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

    /**
     * Die Box, an die der Optimierer die Fenster gibt ({@code publisher_v2.plan_je_box}): mit scharfer Gemeinsamer
     * Steuerung die führende, sonst die des Speichers.
     */
    public Optional<UUID> zielBox(UUID siteId) {
        return jdbc.queryForList("SELECT COALESCE((SELECT f.device_id FROM steuerungsverbund v "
                + "JOIN steuerungsverbund_mitglied f ON f.steuerungsverbund_id = v.id AND f.tenant_id = v.tenant_id "
                + "AND f.rolle = 'fuehrt' AND f.aufgehoben_am IS NULL AND f.gueltig_ab <= now() "
                + "AND (f.gueltig_bis IS NULL OR f.gueltig_bis > now()) "
                + "WHERE v.site_id = s.id AND v.stufe = 'anteile_aktiv' AND EXISTS (SELECT 1 "
                + "FROM steuerungsverbund_mitglied m WHERE m.steuerungsverbund_id = v.id "
                + "AND m.rolle = 'steuert_mit' AND m.aufgehoben_am IS NULL AND m.gueltig_ab <= now() "
                + "AND (m.gueltig_bis IS NULL OR m.gueltig_bis > now()))), "
                + "(SELECT a.device_id FROM asset a WHERE a.site_id = s.id AND a.type = 'battery' AND a.is_primary)) "
                + "FROM site s WHERE s.id = ?", UUID.class, siteId).stream()
                .filter(java.util.Objects::nonNull).findFirst();
    }

    /** Ob diese Box den Speicher nach Fahrplan steuern darf, laut ihrer letzten Rückmeldung. */
    public boolean nachFahrplanFreigegeben(UUID siteId, UUID deviceId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM device_control_status c "
                + "JOIN device d ON d.id = c.device_id AND d.ausgebaut_am IS NULL "
                + "WHERE c.site_id = ? AND c.device_id = ? AND c.control_enabled AND c.certified)",
                Boolean.class, siteId, deviceId));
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
