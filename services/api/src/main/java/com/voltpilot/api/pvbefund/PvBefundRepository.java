package com.voltpilot.api.pvbefund;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Was der PV-Befund-Dienst liest und schreibt. RLS-gebunden wie jede Kundenabfrage (der Lauf setzt den
 * {@link com.voltpilot.api.tenant.TenantContext}); jede Abfrage auf Messdaten geht über {@code site}
 * ({@code SiteScopeArchitekturTest}).
 */
@Repository
public class PvBefundRepository {

    private final JdbcTemplate jdbc;

    public PvBefundRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Ein Befund, wie ihn Meldung und Kachel lesen. {@code verlustKwh} gilt seit {@code seit}, über alle Tage;
     * {@code verlustFrueherKwh} ist sein Teil vor der Strecke, die die letzte Bewertung bestätigte.
     */
    public record Befund(UUID id, UUID siteId, UUID einheitId, String einheitName, String entityId, String art,
            Instant seit, Instant bewertetAm, Double erwartetKw, Double verlustKwh, double verlustFrueherKwh,
            Double verlustEur, List<String> ursachen) {}

    /** Anlagen, an denen mindestens eine bestätigte PV-Einheit hängt. */
    public List<UUID> anlagenMitPvEinheiten() {
        return jdbc.queryForList("SELECT DISTINCT site_id FROM register_einheit "
                + "WHERE art = 'pv' AND bestaetigt_am IS NOT NULL", UUID.class);
    }

    /**
     * Die Fünfminutenmittel der PV-Leistung (kW) je Messreihe: Fenster {@code i} ist [von + i·5 min, von + (i+1)·5 min).
     * Ein Fenster ohne Messwert fehlt in der Reihe ({@code null}); es wird nie zu 0.
     */
    public Map<String, List<Double>> fuenfMinutenMittel(UUID siteId, List<String> entityIds, Instant von,
            int fenster) {
        Map<String, List<Double>> out = new HashMap<>();
        for (String id : entityIds) {
            List<Double> leer = new ArrayList<>(fenster);
            for (int i = 0; i < fenster; i++) {
                leer.add(null);
            }
            out.put(id, leer);
        }
        if (entityIds.isEmpty() || fenster <= 0) {
            return out;
        }
        Instant bis = von.plusSeconds(300L * fenster);
        jdbc.query(
                "SELECT t.entity_id, floor(extract(epoch FROM (t.time - ?::timestamptz)) / 300)::int AS fenster, "
                        + "avg(t.value) AS kw FROM telemetry_v2 t JOIN site s ON s.id = t.site_id "
                        + "WHERE t.site_id = ? AND t.entity_id = ANY (?) AND t.channel = 'pv_power_kw' "
                        + "AND t.time >= ? AND t.time < ? GROUP BY 1, 2",
                ps -> {
                    ps.setTimestamp(1, Timestamp.from(von));
                    ps.setObject(2, siteId);
                    ps.setArray(3, ps.getConnection().createArrayOf("text", entityIds.toArray()));
                    ps.setTimestamp(4, Timestamp.from(von));
                    ps.setTimestamp(5, Timestamp.from(bis));
                },
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    int i = rs.getInt("fenster");
                    if (i >= 0 && i < fenster) {
                        out.get(rs.getString("entity_id")).set(i, rs.getDouble("kw"));
                    }
                });
        return out;
    }

    /** Was der Wetterdienst zur Stunde sagt: Globalstrahlung (W/m²) und die tiefste Lufttemperatur der letzten 12 Stunden. */
    public record Wetter(Double strahlungWm2, Double minTemperaturC) {}

    public Wetter wetter(UUID siteId, Instant jetzt) {
        Instant stunde = jetzt.truncatedTo(java.time.temporal.ChronoUnit.HOURS);
        List<Double> ghi = jdbc.query(
                "SELECT w.ghi_w_m2 FROM weather_forecast w JOIN site s ON s.id = w.site_id "
                        + "WHERE w.site_id = ? AND w.time = ? AND w.ghi_w_m2 IS NOT NULL "
                        + "ORDER BY w.run_at DESC LIMIT 1",
                (rs, i) -> rs.getBigDecimal("ghi_w_m2").doubleValue(), siteId, Timestamp.from(stunde));
        List<Double> temp = jdbc.query(
                "SELECT min(x.temperature_c) AS t FROM (SELECT DISTINCT ON (w.time) w.temperature_c "
                        + "FROM weather_forecast w JOIN site s ON s.id = w.site_id "
                        + "WHERE w.site_id = ? AND w.time > ? AND w.time <= ? AND w.temperature_c IS NOT NULL "
                        + "ORDER BY w.time, w.run_at DESC) x",
                (rs, i) -> {
                    BigDecimal t = rs.getBigDecimal("t");
                    return t == null ? null : t.doubleValue();
                }, siteId, Timestamp.from(jetzt.minusSeconds(12 * 3600L)), Timestamp.from(stunde));
        return new Wetter(ghi.isEmpty() ? null : ghi.get(0), temp.isEmpty() ? null : temp.get(0));
    }

    /** Die Stunden mit Frost ({@link PvBefundRegel#SCHNEE_BIS_GRAD_C}), je Stunde nach dem jüngsten Lauf. */
    public List<Instant> frostStunden(UUID siteId, Instant von, Instant bis) {
        return jdbc.query("SELECT x.time FROM (SELECT DISTINCT ON (w.time) w.time, w.temperature_c "
                + "FROM weather_forecast w JOIN site s ON s.id = w.site_id "
                + "WHERE w.site_id = ? AND w.time > ? AND w.time <= ? AND w.temperature_c IS NOT NULL "
                + "ORDER BY w.time, w.run_at DESC) x WHERE x.temperature_c <= ?",
                (rs, i) -> rs.getTimestamp("time").toInstant(), siteId, Timestamp.from(von), Timestamp.from(bis),
                PvBefundRegel.SCHNEE_BIS_GRAD_C);
    }

    /** Die Referenz der Box, wenn die Anlage genau eine eingebaute hat - sonst {@code null}. */
    public String einzigeBoxRef(UUID siteId) {
        List<String> refs = jdbc.queryForList("SELECT external_ref FROM device WHERE site_id = ? "
                + "AND ausgebaut_am IS NULL", String.class, siteId);
        return refs.size() == 1 ? refs.get(0) : null;
    }

    // ---------------------------------------------------------------------------------------------- Befunde

    private static final String SPALTEN = "b.id, b.site_id, b.einheit_id, b.entity_id, b.art, b.seit, b.bewertet_am, "
            + "b.erwartet_kw, b.verlust_kwh, b.verlust_frueher_kwh, b.verlust_eur, b.ursachen::text AS ursachen, "
            + "coalesce(nullif(re.bezeichnung, ''), 'PV-Einheit') AS name";

    private static Befund befund(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        return new Befund(rs.getObject("id", UUID.class), rs.getObject("site_id", UUID.class),
                rs.getObject("einheit_id", UUID.class), rs.getString("name"), rs.getString("entity_id"),
                rs.getString("art"), rs.getTimestamp("seit").toInstant(), rs.getTimestamp("bewertet_am").toInstant(),
                dbl(rs.getBigDecimal("erwartet_kw")), dbl(rs.getBigDecimal("verlust_kwh")),
                rs.getBigDecimal("verlust_frueher_kwh").doubleValue(), dbl(rs.getBigDecimal("verlust_eur")),
                ursachen(rs.getString("ursachen")));
    }

    /** Die offenen Befunde einer Anlage, gleich wann zuletzt bestätigt; der älteste zuerst. */
    public List<Befund> offene(UUID siteId) {
        return jdbc.query("SELECT " + SPALTEN + " FROM pv_befund b LEFT JOIN register_einheit re ON re.id = b.einheit_id "
                + "WHERE b.site_id = ? AND b.zustand = 'offen' ORDER BY b.seit, b.id",
                PvBefundRepository::befund, siteId);
    }

    public Befund offener(UUID siteId, String art, UUID einheitId) {
        List<Befund> l = jdbc.query("SELECT " + SPALTEN + " FROM pv_befund b "
                + "LEFT JOIN register_einheit re ON re.id = b.einheit_id "
                + "WHERE b.site_id = ? AND b.art = ? AND b.einheit_id = ? AND b.zustand = 'offen'",
                PvBefundRepository::befund, siteId, art, einheitId);
        return l.isEmpty() ? null : l.get(0);
    }

    public void oeffnen(UUID tenantId, UUID siteId, UUID einheitId, String entityId, String art, Instant seit,
            Instant jetzt, Double erwartetKw, Double verlustKwh, Double verlustEur, List<String> ursachen) {
        jdbc.update("INSERT INTO pv_befund (tenant_id, site_id, einheit_id, entity_id, art, seit, bewertet_am, "
                + "erwartet_kw, verlust_kwh, verlust_eur, ursachen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)",
                tenantId, siteId, einheitId, entityId, art, Timestamp.from(seit), Timestamp.from(jetzt), erwartetKw,
                verlustKwh, verlustEur, json(ursachen));
    }

    public void bestaetigen(UUID id, Instant seit, Instant jetzt, Double erwartetKw, Double verlustKwh,
            double verlustFrueherKwh, Double verlustEur) {
        jdbc.update("UPDATE pv_befund SET seit = least(seit, ?), bewertet_am = ?, erwartet_kw = ?, verlust_kwh = ?, "
                + "verlust_frueher_kwh = ?, verlust_eur = ? WHERE id = ?", Timestamp.from(seit),
                Timestamp.from(jetzt), erwartetKw, verlustKwh, verlustFrueherKwh, verlustEur, id);
    }

    public void schliessen(UUID id, Instant jetzt) {
        jdbc.update("UPDATE pv_befund SET zustand = 'behoben', behoben_am = ? WHERE id = ? AND zustand = 'offen'",
                Timestamp.from(jetzt), id);
    }

    private static Double dbl(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }

    private static String json(List<String> l) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < l.size(); i++) {
            sb.append(i == 0 ? "" : ",").append('"').append(l.get(i).replace("\"", "")).append('"');
        }
        return sb.append(']').toString();
    }

    private static List<String> ursachen(String json) {
        List<String> out = new ArrayList<>();
        if (json == null) {
            return out;
        }
        for (String s : json.replaceAll("[\\[\\]\"\\s]", "").split(",")) {
            if (!s.isEmpty()) {
                out.add(s);
            }
        }
        return out;
    }
}
