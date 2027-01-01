package com.voltpilot.api.repo;

import com.voltpilot.api.uems.ProtokollAkteur;
import com.voltpilot.api.web.dto.DeviceDto;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Devices for the current tenant (RLS-scoped, see migration V2). */
@Repository
public class DeviceRepository {

    private final JdbcTemplate jdbc;

    public DeviceRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * last_seen = newest status-heartbeat ARRIVAL ({@code device_status_seen_at},
     * UEMS AP-06 IP-15, one per box). Until an existing box has sent its first
     * heartbeat, telemetry arrival remains the compatibility fallback:
     * newest telemetry ARRIVAL of this box (received_at, not the
     * observation time: a reconnecting edge replays buffered samples with old
     * observation timestamps, so arrival is the only correct liveness signal -
     * see migration V20260703000000). RLS-scoped like the device rows; null
     * until the first sample arrives.
     *
     * <p>BOTH pipes count: the v1 inverter telemetry AND the v2 entity
     * telemetry. A box without an inverter (e.g. only an I/O module that
     * switches consumers) never writes a v1 row - taking only v1 left such a
     * box „wartet auf die ersten Daten" forever while it was reading and
     * reporting just fine. Both lookups are bounded to 7 days of observation
     * time so they stay on a few recent chunks; a box without a heartbeat and
     * silent for longer than that reads as not yet reported.
     */
    static String lastSeen(String alias) {
        return "coalesce(" + alias + ".device_status_seen_at, GREATEST("
                + "(SELECT max(t.received_at) FROM telemetry t WHERE t.device_id = " + alias
                + ".id AND t.time >= now() - interval '7 days'), "
                + "(SELECT max(v.received_at) FROM telemetry_v2 v WHERE v.site_id = " + alias
                + ".site_id AND v.device_id = " + alias + ".id AND v.time >= now() - interval '7 days')))";
    }

    /**
     * Anmeldung (vp-box-verbinden-konzept S2): the box's own enrollment
     * moments, by scalar subquery against the global, pre-claim
     * {@code device_enrollment} table keyed on the row's OWN
     * {@code external_ref} - never a join that could leak another tenant's
     * reference. {@code refExpr} is a SQL expression for that ref (a column
     * reference such as {@code "d.external_ref"}, or {@code "?"} bound
     * alongside the caller's own parameters).
     *
     * <p>N1 (vp-box-rueckkehr-diagnose, Abschnitt 6): {@code issued_at} is
     * additionally scoped to {@code deviceIdExpr} - the issuance belongs to
     * exactly the device row it was issued to, like {@link
     * com.voltpilot.api.geraete.BoxBefundSql}. Without that, a box that
     * reconnects under a new device row (same external_ref, new id after
     * ausbauen/lösen) kept showing the OLD row's issuance, so the setup path
     * measured its 75s-Datensperre from a certificate fetched hours or days
     * earlier. {@code csr_updated_at} stays unscoped by device_id on
     * purpose: it is the box's own enroll-loop upload, which happens before
     * any device row exists at all.
     *
     * <p>{@code zuletzt_abgefragt_am} (vp-einrichtung-verbunden-keine-wahl): the box's own
     * certificate-poll heartbeat ({@link com.voltpilot.api.enrollment.EnrollmentRepository#notierAbfrage}),
     * unscoped by device id like {@code csr_updated_at} - a box polls before any device row
     * for it exists, and keeps polling across a claim. It is the only sign of life a freshly
     * claimed box without a status heartbeat yet can give; the portal uses it (alongside
     * {@code csr_updated_at}) to skip asking "wie soll Ihre Box ins Internet?" for a box that
     * is demonstrably already online.
     */
    static String anmeldungColumns(String refExpr, String deviceIdExpr) {
        return "(SELECT e.csr_updated_at FROM device_enrollment e WHERE e.external_ref = " + refExpr
                + ") AS anmeldung_angefragt_am, "
                + "(SELECT e.issued_at FROM device_enrollment e WHERE e.external_ref = " + refExpr
                + " AND e.device_id = " + deviceIdExpr + ") AS anmeldung_abgeholt_am, "
                + "(SELECT e.zuletzt_abgefragt_am FROM device_enrollment e WHERE e.external_ref = " + refExpr
                + ") AS anmeldung_zuletzt_abgefragt_am";
    }

    public List<DeviceDto> findAll() {
        // Only boxes that take part in operation: an ausgebaut box (UEMS AP-07
        // IP-11) keeps its row and its recordings, but is no device of the
        // tenant anymore - no list, no scope, no route reaches it.
        return jdbc.query(
                "SELECT d.id, d.site_id, d.external_ref, d.kind, d.name, d.status, d.created_at, "
                        + "d.lan_host, d.lan_seen_at, d.lan_source, "
                        + "d.link_kind, d.signal_dbm, d.link_seen_at, d.link_weak_since, "
                        + lastSeen("d") + " AS last_seen, " + anmeldungColumns("d.external_ref", "d.id") + " "
                        + "FROM device d WHERE d.ausgebaut_am IS NULL ORDER BY d.created_at",
                DeviceRepository::mapDevice);
    }

    /**
     * Die angenommenen, nicht ausgebauten Boxen EINER Anlage des aktuellen Mandanten - genau die Zeilen, die
     * {@link #findAll()} gefiltert auf {@code siteId} und {@code status = 'claimed'} ergäbe, mit derselben
     * {@code last_seen}-Ableitung und in derselben Reihenfolge. Für Leser, die je Anlage fragen (Überwachung
     * „Box erreichbar“, alle 15 s je Anlage): {@code findAll()} las dort je Anlage alle Geräte des Mandanten samt
     * „zuletzt gesehen“ - quadratisch in der Anlagenzahl (Lasttest vp-lasttest, Befund B3).
     */
    public List<DeviceDto> findClaimedForSite(UUID siteId) {
        return jdbc.query(
                "SELECT d.id, d.site_id, d.external_ref, d.kind, d.name, d.status, d.created_at, "
                        + "d.lan_host, d.lan_seen_at, d.lan_source, "
                        + "d.link_kind, d.signal_dbm, d.link_seen_at, d.link_weak_since, "
                        + lastSeen("d") + " AS last_seen, " + anmeldungColumns("d.external_ref", "d.id") + " "
                        + "FROM device d WHERE d.site_id = ? AND d.status = 'claimed' AND d.ausgebaut_am IS NULL "
                        + "ORDER BY d.created_at",
                DeviceRepository::mapDevice, siteId);
    }

    /** The current tenant's active device, or empty when RLS hides it or it is ausgebaut (=> 404). */
    public Optional<DeviceDto> findById(UUID deviceId) {
        return jdbc.query(
                "SELECT d.id, d.site_id, d.external_ref, d.kind, d.name, d.status, d.created_at, "
                        + "d.lan_host, d.lan_seen_at, d.lan_source, "
                        + "d.link_kind, d.signal_dbm, d.link_seen_at, d.link_weak_since, "
                        + lastSeen("d") + " AS last_seen, " + anmeldungColumns("d.external_ref", "d.id") + " "
                        + "FROM device d WHERE d.id = ? AND d.ausgebaut_am IS NULL",
                DeviceRepository::mapDevice, deviceId).stream().findFirst();
    }

    /**
     * The current tenant's device with this external ref, if it has one. RLS
     * hides other tenants' devices, so a hit always means "already claimed by
     * the caller's own account".
     */
    public Optional<DeviceDto> findByExternalRef(String externalRef) {
        return jdbc.query(
                "SELECT d.id, d.site_id, d.external_ref, d.kind, d.name, d.status, d.created_at, "
                        + "d.lan_host, d.lan_seen_at, d.lan_source, "
                        + "d.link_kind, d.signal_dbm, d.link_seen_at, d.link_weak_since, "
                        + lastSeen("d") + " AS last_seen, "
                        + anmeldungColumns("d.external_ref", "d.id") + " "
                        + "FROM device d "
                        + "WHERE d.external_ref = ? AND d.ausgebaut_am IS NULL",
                DeviceRepository::mapDevice,
                externalRef).stream().findFirst();
    }

    /**
     * Claim a device into a site for the current tenant - a single insert. RLS'
     * WITH CHECK enforces {@code tenant_id = app.tenant_id}; the global unique
     * index on {@code external_ref} makes claiming another tenant's device fail
     * with a duplicate-key error (surfaced as HTTP 409).
     */
    public DeviceDto claim(UUID tenantId, UUID siteId, String externalRef, String kind) {
        return claim(tenantId, siteId, externalRef, kind, null);
    }

    /**
     * Wie {@link #claim(UUID, UUID, String, String)}, mit dem Urheber (L5, Nebenbefund N7): heute nennt
     * das Verbinden keinen Akteur, nur {@code created_at}. {@code akteur} additiv - {@code null} bleibt
     * {@code null} in beiden Spalten (ein Aufrufer ohne {@link ProtokollAkteur}, etwa ein Test).
     */
    public DeviceDto claim(UUID tenantId, UUID siteId, String externalRef, String kind, ProtokollAkteur akteur) {
        lockReference(externalRef);
        lockTopology(siteId);
        jdbc.query("SELECT id FROM site WHERE id = ? FOR UPDATE", (rs, n) -> rs.getObject(1), siteId);
        // N1: issued_at is scoped to THIS device row (anmeldungColumns), which the INSERT
        // has not generated yet - so claim via a plain INSERT...RETURNING id, then read the
        // full row back through findById (same tenant, same transaction, RLS already let the
        // insert through).
        UUID id = jdbc.queryForObject(
                "INSERT INTO device (tenant_id, site_id, external_ref, kind, status, "
                        + "verbunden_von_sub, verbunden_von_name) "
                        + "VALUES (?, ?, ?, ?, 'claimed', ?, ?) RETURNING id",
                (rs, n) -> rs.getObject("id", UUID.class),
                tenantId, siteId, externalRef, kind == null || kind.isBlank() ? "inverter" : kind,
                akteur == null ? null : akteur.sub(), akteur == null ? null : akteur.name());
        return findById(id).orElseThrow(() -> new IllegalStateException("claimed device vanished: " + id));
    }

    /**
     * Update the editable device fields (kind + label). The external_ref is the
     * device's identity and deliberately NOT updatable. Returns the updated
     * device, or empty when RLS hides it (=> 404).
     */
    public Optional<DeviceDto> update(UUID deviceId, String kind, String name) {
        return jdbc.query(
                "UPDATE device SET kind = ?, name = ? WHERE id = ? AND ausgebaut_am IS NULL "
                        + "RETURNING id, site_id, external_ref, kind, name, status, created_at, "
                        + "lan_host, lan_seen_at, lan_source, "
                        + "link_kind, signal_dbm, link_seen_at, link_weak_since, "
                        + lastSeen("device") + " AS last_seen, "
                        + anmeldungColumns("device.external_ref", "device.id"),
                DeviceRepository::mapDevice, kind, name, deviceId).stream().findFirst();
    }

    /** Shared transaction-scoped lock used by every topology writer. */
    public void lockTopology(UUID siteId) {
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (rs, n) -> null,
                "site-topology:" + siteId);
    }

    /** Global ref scope, shared with delayed provisioning cleanup after a box succession. */
    public void lockReference(String externalRef) {
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", (rs, n) -> null,
                "device-ref:" + externalRef);
    }

    /**
     * Unclaim = the box is ausgebaut (UEMS AP-07 E8, AP-06 E7): the row stays with its
     * identity, so every recording keeps naming the box that read it; the sticker ref is
     * claimable again (the unique index only covers boxes that are not ausgebaut). Final -
     * a trigger refuses to undo it. False when RLS hides the box or it is ausgebaut already
     * (=> 404).
     */
    public boolean ausbauen(UUID deviceId) {
        jdbc.queryForList("SELECT id FROM device WHERE id=? FOR UPDATE", UUID.class, deviceId);
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM data_source_assignment "
                + "WHERE device_id = ? AND zurueckgenommen_am IS NULL "
                + "AND (effective_to IS NULL OR effective_to > now()))",
                Boolean.class, deviceId))) {
            throw new com.voltpilot.api.uems.BoxKonflikt("box_hat_zustaendigkeiten",
                    "Diese Box liest noch Datenquellen oder hat geplante Zuständigkeiten.");
        }
        return jdbc.update("UPDATE device SET status = 'ausgebaut', ausgebaut_am = now() "
                + "WHERE id = ? AND ausgebaut_am IS NULL", deviceId) > 0;
    }

    /**
     * What the foreign keys {@code ON DELETE SET NULL} did when unclaim still deleted the row:
     * components, assets, the entity registry state and the site's stored lead box no longer
     * point at an ausgebaut box, so no push, command or gateway choice reaches it. Same
     * transaction as {@link #ausbauen}, RLS-scoped.
     */
    public void ausDerTopologieLoesen(UUID deviceId) {
        jdbc.update("UPDATE measurement_point SET device_id = NULL WHERE device_id = ?", deviceId);
        jdbc.update("UPDATE asset SET device_id = NULL WHERE device_id = ?", deviceId);
        jdbc.update("UPDATE entity_registry_state SET device_id = NULL WHERE device_id = ?", deviceId);
        jdbc.update("UPDATE site SET lead_device_id = NULL WHERE lead_device_id = ?", deviceId);
    }

    /**
     * „Vom Kunden lösen" (L1, B1=A): die Verknüpfung verschwindet, ALS WÄRE SIE NIE GEWESEN - anders
     * als {@link #ausbauen} bleibt keine Zeile. Der Aufrufer ({@code BoxLoesenService}) hat die Regel
     * (nie gemeldet, {@code docs/contracts/box-loesen-vectors.json}) vorher unter {@link #lockReference}
     * geprüft und die Topologie über {@link #ausDerTopologieLoesen} gelöst.
     *
     * <p>Die Messwert-Tabellen verweisen mit {@code ON DELETE RESTRICT} auf {@code device}
     * (V20260913150000): fände sich doch eine Zeile, lehnt DIESES Statement selbst ab (23503) - der
     * Aufrufer übersetzt das in denselben 409, nichts ist geändert. False heißt: RLS verbirgt die Box
     * oder sie ist schon weg (=> 404).
     */
    public boolean loesen(UUID deviceId) {
        return jdbc.update("DELETE FROM device WHERE id = ? AND ausgebaut_am IS NULL", deviceId) > 0;
    }

    /**
     * „Endgültig löschen" einer AUSGEBAUTEN Box, die nie Daten geliefert hat (vierter Löschweg,
     * vp-box-endgueltig-loeschen) - das Gegenstück zu {@link #loesen}: hier MUSS die Box ausgebaut
     * sein. Der Aufrufer ({@code BoxEndgueltigLoeschenService}) hat {@code BoxDatenBestand} und die
     * Beleg-Regeln vorher unter {@link #lockReference} geprüft; die RESTRICT-Fremdschlüssel
     * (V20260913150000) lehnen sonst dieses Statement selbst ab (23503). False heißt: RLS verbirgt
     * die Box oder sie ist schon weg (=> 404).
     */
    public boolean endgueltigLoeschen(UUID deviceId) {
        return jdbc.update("DELETE FROM device WHERE id = ? AND ausgebaut_am IS NOT NULL", deviceId) > 0;
    }

    /**
     * Stamp the purge watermark (migration V20260706000000): the timescale-writer
     * refuses telemetry whose OBSERVATION time is at or before this instant, so
     * replayed old samples can never resurrect purged history. Deliberately its
     * own auto-committed statement, run BEFORE the series delete transaction:
     * once committed, nothing older than the watermark can be written anymore,
     * and the delete then sweeps whatever raced in. DevicePurgeService holds a
     * database-wide per-device session lock across both commits; OCPP ingest
     * takes the same key before re-reading this value. False when RLS hides the
     * device (=> 404).
     */
    public boolean setDataPurgedBefore(UUID deviceId, java.time.Instant purgedBefore) {
        return jdbc.update("UPDATE device SET data_purged_before = ? WHERE id = ?",
                java.sql.Timestamp.from(purgedBefore), deviceId) > 0;
    }

    /**
     * The committed purge watermark for replay guards. This deliberately stays
     * a separate lookup instead of becoming part of the public DeviceDto: it
     * is an ingestion safety boundary, not customer-facing device state.
     */
    public Optional<java.time.Instant> dataPurgedBefore(UUID deviceId) {
        return jdbc.query("SELECT data_purged_before FROM device "
                        + "WHERE id = ? AND data_purged_before IS NOT NULL",
                (rs, n) -> rs.getTimestamp(1).toInstant(), deviceId).stream().findFirst();
    }

    /**
     * Records the box's OWN reachability (Anlagen-Zentrale Stufe 2, D5) - the
     * one fact the box reports about ITSELF. Replaced on every heartbeat that
     * carries it; a heartbeat WITHOUT the block never reaches this method, so
     * a stored address survives a silent stretch instead of vanishing.
     *
     * <p>RLS-scoped like every other write here - the listener sets the topic's
     * tenant first, so a fabricated identity updates zero rows.
     */
    public boolean setLanAddress(UUID deviceId, String host, java.time.Instant seenAt,
            String source) {
        return jdbc.update(
                // Der Wechsel wird im selben Statement gemerkt: die rechte Seite sieht noch die alte Adresse.
                "UPDATE device SET lan_host_vorher = CASE WHEN lan_host IS NOT NULL AND lan_host <> ? "
                        + "THEN lan_host ELSE lan_host_vorher END, "
                        + "lan_host_gewechselt_am = CASE WHEN lan_host IS NOT NULL AND lan_host <> ? "
                        + "THEN now() ELSE lan_host_gewechselt_am END, "
                        + "lan_host = ?, lan_seen_at = ?, lan_source = ? WHERE id = ?",
                host, host, host, seenAt == null ? null : java.sql.Timestamp.from(seenAt), source,
                deviceId) > 0;
    }

    /**
     * The weak-signal threshold Edge Light is measured against (Bericht
     * vp-edge-light-wlan-konzept, Abschnitt 0.1/4.2): -70 dBm or better is
     * "reicht". Lives here, next to the one write path that evaluates it.
     */
    public static final int SIGNAL_SCHWACH_DBM = -70;

    /**
     * Records how Edge Light currently reaches the customer's router
     * (Konzept vp-edge-light-wlan, E1=B) - "kabel" or "wlan" - and, for wlan,
     * the signal it measured itself. Replaced on every heartbeat that carries
     * it, same discipline as {@link #setLanAddress}: a heartbeat without the
     * fact leaves the stored one untouched rather than wiping it.
     *
     * <p>{@code linkWeakSince} is maintained HERE, not by the caller: it is
     * the moment the signal last fell below {@link #SIGNAL_SCHWACH_DBM}
     * WITHOUT an intervening recovery. A streak that is still running is kept
     * ({@code COALESCE(link_weak_since, ?)}); a cable, an unknown link, or a
     * signal back at or above the threshold clears it. Computing it in one
     * statement avoids a read-modify-write race between two heartbeats.
     *
     * <p>RLS-scoped like every other write here.
     */
    public boolean setLinkStatus(UUID deviceId, String kind, Integer signalDbm,
            java.time.Instant seenAt) {
        java.sql.Timestamp seenAtTs = seenAt == null ? null : java.sql.Timestamp.from(seenAt);
        return jdbc.update(
                "UPDATE device SET link_kind = ?, signal_dbm = ?, link_seen_at = ?, "
                        + "link_weak_since = CASE WHEN ? = 'wlan' AND ? < ? "
                        + "THEN COALESCE(link_weak_since, ?) ELSE NULL END "
                        + "WHERE id = ?",
                kind, signalDbm, seenAtTs, kind, signalDbm, SIGNAL_SCHWACH_DBM, seenAtTs,
                deviceId) > 0;
    }

    /**
     * Records what the box itself reports about its key fetcher of the
     * maintenance tunnel (heartbeat block {@code network.wartung}, migration
     * V20261208213000): when the API took it in, the last valid answer of the
     * maintenance server ({@code null} = none since the box started), the box
     * start and the fetcher's reason for the last failed request
     * ({@code null} = the last one worked). Same discipline as
     * {@link #setLinkStatus}: a heartbeat without the block leaves the stored
     * values untouched; readers judge their age by {@code gemeldetAm}.
     *
     * <p>Display only - nothing in the maintenance target state reads it.
     * RLS-scoped like every other write here.
     */
    public boolean setWartungStand(UUID deviceId, java.time.Instant gemeldetAm,
            java.time.Instant antwortAm, java.time.Instant boxStartAm, String grund) {
        return jdbc.update(
                "UPDATE device SET wartung_gemeldet_am = ?, wartung_antwort_am = ?, "
                        + "wartung_box_start_am = ?, wartung_grund = ? WHERE id = ?",
                ts(gemeldetAm), ts(antwortAm), ts(boxStartAm), grund, deviceId) > 0;
    }

    private static java.sql.Timestamp ts(java.time.Instant i) {
        return i == null ? null : java.sql.Timestamp.from(i);
    }

    /**
     * Records the cloud ARRIVAL of a valid status heartbeat. The listener has
     * already checked topic/payload identity and selected the tenant in
     * {@link com.voltpilot.api.tenant.TenantContext}; RLS therefore keeps a
     * forged or cross-tenant id from refreshing another box.
     */
    public boolean markStatusSeen(UUID deviceId) {
        return jdbc.update("UPDATE device SET device_status_seen_at = now() "
                + "WHERE id = ? AND ausgebaut_am IS NULL", deviceId) > 0;
    }

    /** Active devices at a site (for the site-delete guard/preview), RLS-scoped; an ausgebaut box does not count. */
    public int countForSite(UUID siteId) {
        Integer count = jdbc.queryForObject(
                "SELECT count(*) FROM device WHERE site_id = ? AND ausgebaut_am IS NULL", Integer.class, siteId);
        return count == null ? 0 : count;
    }

    private static DeviceDto mapDevice(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        java.sql.Timestamp lastSeen = rs.getTimestamp("last_seen");
        java.sql.Timestamp createdAt = rs.getTimestamp("created_at");
        java.sql.Timestamp lanSeen = rs.getTimestamp("lan_seen_at");
        java.sql.Timestamp linkSeen = rs.getTimestamp("link_seen_at");
        java.sql.Timestamp linkWeakSince = rs.getTimestamp("link_weak_since");
        int signalDbmRaw = rs.getInt("signal_dbm");
        boolean signalDbmNull = rs.wasNull();
        return new DeviceDto(
                rs.getObject("id", UUID.class),
                rs.getObject("site_id", UUID.class),
                rs.getString("external_ref"),
                rs.getString("kind"),
                rs.getString("name"),
                rs.getString("status"),
                lastSeen == null ? null : lastSeen.toInstant(),
                createdAt == null ? null : createdAt.toInstant(),
                rs.getString("lan_host"),
                lanSeen == null ? null : lanSeen.toInstant(),
                rs.getString("lan_source"),
                null,
                anmeldung(rs),
                rs.getString("link_kind"),
                signalDbmNull ? null : signalDbmRaw,
                linkSeen == null ? null : linkSeen.toInstant(),
                linkWeakSince == null ? null : linkWeakSince.toInstant());
    }

    /**
     * Null when the box has never requested a certificate since being
     * claimed ("nie angemeldet") rather than two null instants - see
     * {@link AnmeldungDto}.
     */
    private static com.voltpilot.api.web.dto.AnmeldungDto anmeldung(java.sql.ResultSet rs)
            throws java.sql.SQLException {
        java.sql.Timestamp angefragt = rs.getTimestamp("anmeldung_angefragt_am");
        java.sql.Timestamp abgeholt = rs.getTimestamp("anmeldung_abgeholt_am");
        java.sql.Timestamp zuletztAbgefragt = rs.getTimestamp("anmeldung_zuletzt_abgefragt_am");
        if (angefragt == null && abgeholt == null && zuletztAbgefragt == null) {
            return null;
        }
        return new com.voltpilot.api.web.dto.AnmeldungDto(
                angefragt == null ? null : angefragt.toInstant(),
                abgeholt == null ? null : abgeholt.toInstant(),
                zuletztAbgefragt == null ? null : zuletztAbgefragt.toInstant());
    }
}
