package com.voltpilot.api.consumers;

import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Append-only audit trail of consumer-policy lifecycle actions (§16: "Jede
 * Änderung, Aktivierung, Pause ... wird auditiert"). RLS-scoped like every
 * consumer table; the app role holds INSERT+SELECT only - rows are never
 * updated or deleted through the app.
 */
@Repository
public class ConsumerAuditRepository {

    public record AuditRow(long id, UUID entityId, String eventType, UUID policyId,
            Integer policyVersion, String actor, String detail, Instant occurredAt) {}

    private final JdbcTemplate jdbc;

    public ConsumerAuditRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void append(UUID siteId, UUID entityId, String eventType, UUID policyId,
            Integer policyVersion, String actor, String detail) {
        // Der Urheber im Akteur-Vokabular (AP-03 IP-7) — nur, wenn actor der Aufrufer der Anfrage ist.
        ProtokollAkteur wer = ProtokollAkteur.angemeldetAls(actor).orElse(null);
        jdbc.update(
                "INSERT INTO consumer_audit_event (tenant_id, site_id, entity_id, event_type, "
                        + "policy_id, policy_version, actor, detail, actor_sub, actor_name, actor_rolle, actor_art) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                TenantContext.get(), siteId, entityId, eventType, policyId, policyVersion,
                actor, detail, wer == null ? null : wer.sub(), wer == null ? null : wer.name(),
                wer == null ? null : wer.rolle(), wer == null ? null : wer.art());
    }

    private static final org.springframework.jdbc.core.RowMapper<AuditRow> ZEILE = (rs, n) -> new AuditRow(
            rs.getLong("id"),
            rs.getObject("entity_id", UUID.class),
            rs.getString("event_type"),
            rs.getObject("policy_id", UUID.class),
            (Integer) rs.getObject("policy_version"),
            rs.getString("actor"),
            rs.getString("detail"),
            rs.getObject("occurred_at", java.time.OffsetDateTime.class).toInstant());

    /** Newest first, per consumer (support/diagnosis read). */
    public List<AuditRow> forConsumer(UUID siteId, UUID entityId, int limit) {
        return jdbc.query(
                "SELECT id, entity_id, event_type, policy_id, policy_version, actor, detail, "
                        + "occurred_at FROM consumer_audit_event "
                        + "WHERE site_id = ? AND entity_id = ? ORDER BY occurred_at DESC, id DESC "
                        + "LIMIT ?",
                ZEILE,
                siteId, entityId, limit);
    }

    /** Handeingriffe und Pausen einer Anlage im Fenster {@code [von, bis)}, älteste zuerst. */
    public List<AuditRow> handeingriffe(UUID siteId, Instant von, Instant bis) {
        return jdbc.query(
                "SELECT id, entity_id, event_type, policy_id, policy_version, actor, detail, "
                        + "occurred_at FROM consumer_audit_event "
                        + "WHERE site_id = ? AND occurred_at >= ? AND occurred_at < ? "
                        + "AND event_type IN ('device_override_started', 'device_override_cleared', "
                        + "'automation_paused') ORDER BY occurred_at, id",
                ZEILE,
                siteId, java.sql.Timestamp.from(von), java.sql.Timestamp.from(bis));
    }

    /** Die Einträge eines Verbrauchers im Fenster {@code [von, bis)}, älteste zuerst. */
    public List<AuditRow> imFenster(UUID siteId, UUID entityId, Instant von, Instant bis) {
        return jdbc.query(
                "SELECT id, entity_id, event_type, policy_id, policy_version, actor, detail, "
                        + "occurred_at FROM consumer_audit_event "
                        + "WHERE site_id = ? AND entity_id = ? AND occurred_at >= ? AND occurred_at < ? "
                        + "ORDER BY occurred_at, id",
                ZEILE,
                siteId, entityId, java.sql.Timestamp.from(von), java.sql.Timestamp.from(bis));
    }
}
