package com.voltpilot.api.phasenschutz;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** {@code device_phase_protection} und {@code device_phase_peak}; RLS zieht den Mandanten-Zaun. */
@Repository
public class PhaseProtectionRepository {

    /** Ein ausgebauter Leser erscheint auf keiner Live-Fläche; seine Messtage zählen weiter. */
    private static final String BOX_AKTIV =
            "EXISTS (SELECT 1 FROM device d WHERE d.id = s.device_id AND d.ausgebaut_am IS NULL)";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;

    public PhaseProtectionRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** RLS' WITH CHECK legt die Zeile in den Mandanten der Sitzung (der Listener setzt ihn aus dem Topic). */
    public void merken(UUID deviceId, UUID siteId, PhaseProtectionStatus status, Instant gemeldetAm) {
        String json;
        try {
            json = JSON.writeValueAsString(status);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
        jdbc.update("INSERT INTO device_phase_protection (device_id, tenant_id, site_id, status, reported_at) "
                + "VALUES (?, NULLIF(current_setting('app.tenant_id', true), '')::uuid, ?, ?::jsonb, ?) "
                + "ON CONFLICT (device_id) DO UPDATE SET site_id = EXCLUDED.site_id, status = EXCLUDED.status, "
                + "reported_at = EXCLUDED.reported_at",
                deviceId, siteId, json, Timestamp.from(gemeldetAm));
    }

    public void vergessen(UUID deviceId) {
        jdbc.update("DELETE FROM device_phase_protection WHERE device_id = ?", deviceId);
    }

    /** {@code GREATEST} übergeht NULL: ein Neustart der Box senkt den Tageswert nicht, unbekannt wird nie 0. */
    public void tageshoechstwert(UUID deviceId, UUID siteId, LocalDate tag, List<Double> ampere) {
        jdbc.update("INSERT INTO device_phase_peak (device_id, site_id, day, tenant_id, l1_a, l2_a, l3_a) "
                + "VALUES (?, ?, ?, NULLIF(current_setting('app.tenant_id', true), '')::uuid, ?, ?, ?) "
                + "ON CONFLICT (device_id, site_id, day) DO UPDATE SET "
                + "l1_a = GREATEST(device_phase_peak.l1_a, EXCLUDED.l1_a), "
                + "l2_a = GREATEST(device_phase_peak.l2_a, EXCLUDED.l2_a), "
                + "l3_a = GREATEST(device_phase_peak.l3_a, EXCLUDED.l3_a)",
                deviceId, siteId, Date.valueOf(tag), ampere.get(0), ampere.get(1), ampere.get(2));
    }

    PhaseProtectionDto.Peak hoechstwerte(UUID siteId, LocalDate ab) {
        return jdbc.queryForObject("SELECT max(l1_a) AS l1, max(l2_a) AS l2, max(l3_a) AS l3, "
                + "count(DISTINCT day) AS days FROM device_phase_peak WHERE site_id = ? AND day >= ?",
                (rs, n) -> new PhaseProtectionDto.Peak(rs.getInt("days"), Arrays.asList(
                        rs.getObject("l1", Double.class), rs.getObject("l2", Double.class),
                        rs.getObject("l3", Double.class))),
                siteId, Date.valueOf(ab));
    }

    List<PhaseProtectionDto.Box> boxen(UUID siteId) {
        return jdbc.query("SELECT s.device_id, s.reported_at, s.status::text AS status "
                + "FROM device_phase_protection s WHERE s.site_id = ? AND " + BOX_AKTIV + " ORDER BY s.device_id",
                (rs, n) -> {
                    try {
                        return new PhaseProtectionDto.Box(rs.getObject("device_id", UUID.class),
                                rs.getTimestamp("reported_at").toInstant(),
                                JSON.readValue(rs.getString("status"), PhaseProtectionStatus.class));
                    } catch (JsonProcessingException e) {
                        throw new IllegalStateException(e);
                    }
                },
                siteId);
    }
}
