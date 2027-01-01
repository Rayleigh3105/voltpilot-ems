package com.voltpilot.api.repo;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Die Bezugsgrenze in Hochlastzeiten ({@code site_hochlast_fenster}) und was die Box dazu im Herzschlag-Block
 * {@code hochlast} meldet ({@code device_hochlast_stand}).
 */
@Repository
public class HochlastStandRepository {

    /** Die Zustandswörter des Kerns ({@code edge-app/core/internal/guards/hochlast.go}). */
    public static final Set<String> ZUSTAENDE =
            Set.of("haelt", "knapp", "gerissen", "nicht_aktiv", "unbekannt", "wartet");

    public record Stand(String zustand, Instant beginn, Instant ende, double grenzeKw, Instant gemeldetAm) {}

    private final JdbcTemplate jdbc;

    public HochlastStandRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** RLS' WITH CHECK legt die Zeile in den Mandanten der Sitzung (der Listener setzt ihn aus dem Topic). */
    public void upsert(UUID deviceId, UUID siteId, Stand stand) {
        jdbc.update(
                "INSERT INTO device_hochlast_stand (device_id, tenant_id, site_id, state, window_start, "
                        + "window_end, limit_kw, reported_at) "
                        + "VALUES (?, NULLIF(current_setting('app.tenant_id', true), '')::uuid, ?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (device_id) DO UPDATE SET site_id = EXCLUDED.site_id, "
                        + "state = EXCLUDED.state, window_start = EXCLUDED.window_start, "
                        + "window_end = EXCLUDED.window_end, limit_kw = EXCLUDED.limit_kw, "
                        + "reported_at = EXCLUDED.reported_at",
                deviceId, siteId, stand.zustand(), Timestamp.from(stand.beginn()), Timestamp.from(stand.ende()),
                stand.grenzeKw(), Timestamp.from(stand.gemeldetAm()));
    }

    public List<Stand> staende(UUID siteId) {
        return jdbc.query(
                "SELECT state, window_start, window_end, limit_kw, reported_at FROM device_hochlast_stand "
                        + "WHERE site_id = ?",
                (rs, i) -> new Stand(rs.getString("state"), rs.getTimestamp("window_start").toInstant(),
                        rs.getTimestamp("window_end").toInstant(), rs.getDouble("limit_kw"),
                        rs.getTimestamp("reported_at").toInstant()),
                siteId);
    }
}
