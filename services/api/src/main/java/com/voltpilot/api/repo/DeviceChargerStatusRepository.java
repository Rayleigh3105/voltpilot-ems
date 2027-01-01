package com.voltpilot.api.repo;

import com.voltpilot.api.chargers.QuellenEcho;
import com.voltpilot.api.web.dto.SiteChargingDto;
import com.voltpilot.api.web.dto.SiteChargingDto.ChargeConnectorDto;
import com.voltpilot.api.web.dto.SiteChargingDto.ChargePointDto;
import com.voltpilot.api.web.dto.SiteChargingDto.ChargingBudgetDto;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Der edge-gemeldete Ist der OCPP-Ladepunkte (Migration V20260828000000):
 * das Standort-Budget, die Säulen und ihre Stecker, geschrieben von
 * {@link com.voltpilot.api.chargers.ChargerStatusListener} aus dem
 * {@code chargers}-Block des Herzschlags und gelesen von der Portal-Fläche.
 * RLS-gefenced wie jede geräte-eigene Tabelle.
 *
 * <p>⚠ Je Herzschlag wird der ganze Satz eines Geräts ERSETZT: der Herzschlag
 * trägt das vollständige Ist, ein Merge hinterließe Geister (eine entfernte
 * Säule bliebe für immer in der Liste stehen). Genau die
 * {@code device_source_status}-Disziplin.
 */
@Repository
public class DeviceChargerStatusRepository {

    /** Das Standort-Budget einer Box, so wie sie es gemeldet hat. */
    public record BudgetRow(boolean enabled, boolean controlEnabled, String controlNote,
            Double gridLimitKw, Double marginPct, Double minPowerKw, Double budgetKw,
            Double allocatedKw, Double reservedKw, Double measuredKw, Double siteLoadKw,
            Double siteGridKw, String budgetMode, String budgetNote, boolean budgetBlind,
            Double effLimitKw, Double safeDefaultKw, String safeDefaultNote,
            Boolean safeDefaultHolds, Double safeWorstCaseKw, Double maxHouseLoadKw,
            int connectorCount, String surplusPolicy, String storagePriority,
            boolean surplusActive, Double surplusKw, String surplusMode, String surplusNote,
            boolean surplusBlind, Double surplusTotalKw, Double surplusBatteryKw,
            Double sourceAllocatedKw,
            // ⚠ Port und Pfad des OCPP-Servers sind DREIWERTIG: null heisst
            // "eine aeltere Box meldet es nicht" ODER "der Server lauscht gerade
            // nicht" - nie Port 0. Eine Flaeche, die einen Port nennt, auf dem
            // niemand antwortet, ist schlimmer als eine, die nichts nennt.
            Integer ocppPort, String ocppUrlPath,
            // „Sonne + Speicher" (06.10.2026); null = die Box meldet keine Stufe.
            SiteChargingDto.StorageReleaseDto storageRelease) {}

    /** Eine gemeldete Ladesäule. */
    public record ChargePointRow(String chargePointId, String label, boolean priority,
            boolean connected, String vendor, String model, String firmware, String serial, boolean ready,
            String note, String noteCode, Instant lastSeen,
            /*
             * connection = WO die Saeule laut BOX haengt ("haus"/"eigen",
             * Cockpit Phase 1 / C1). null = eine aeltere Box meldet es nicht -
             * NIE "eigen", und auch nicht "haus": erst eine Meldung belegt,
             * dass die Unterscheidung dort angekommen ist.
             */
            String connection,
            /*
             * Das ECHO der Bahn, die die Box fuer diese Saeule faehrt (Konzept
             * k1 Regel 4, Vertrag ladepunkt-quelle-echo.md). null = eine aeltere
             * Box meldet es nicht - nie eine geratene Bahn.
             */
            QuellenEcho.Echo quelle,
            List<ConnectorRow> connectors) {}

    /** Ein gemeldeter Stecker. */
    public record ConnectorRow(int connectorId, String status, boolean charging, Double allocatedKw,
            String reason, String reasonText, Instant nextTurn, Double powerKw, Double energyKwh,
            Double socPct, String commandStatus, String readback, String readbackNote,
            Instant sessionSince, Double sessionKwh, Instant meteredAt, boolean boost,
            /*
             * tagRef = das PSEUDONYM der Ladekarte dieses Ladevorgangs (P7).
             * null = kein Ladevorgang, keine Karte, oder ein aelterer Box-Stand.
             */
            String tagRef,
            // needKw: nur neben reason "kein_ueberschuss"; null = nicht gemeldet, nie 0.
            Double needKw,
            // limitIgnored: die Box misst dauerhaft mehr als die Ladegrenze (ocpp-chargers-gruende.md).
            boolean limitIgnored) {}

    /**
     * The row {@code s} was reported by a box that takes part in operation (UEMS AP-07 IP-11): not
     * ausgebaut, and still there. These tables have no FK on {@code device}, so the rows of an
     * unclaimed box stay - as history, never as the site's current state.
     */
    private static final String BOX_AKTIV =
            "EXISTS (SELECT 1 FROM device d WHERE d.id = s.device_id AND d.ausgebaut_am IS NULL)";

    private final JdbcTemplate jdbc;

    public DeviceChargerStatusRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void replaceOcppControlStatus(UUID deviceId, String state) {
        jdbc.update("UPDATE device_charging_budget SET ocpp_control_status = ?::jsonb WHERE device_id = ?", state, deviceId);
    }

    public List<Map<String, Object>> ocppControlStatus(UUID siteId) {
        return jdbc.query("SELECT s.device_id, s.reported_at, s.ocpp_control_status::text FROM device_charging_budget s "
                + "WHERE s.site_id = ? AND s.ocpp_control_status IS NOT NULL AND " + BOX_AKTIV
                + " ORDER BY s.device_id", (rs, n) -> {
            try {
                return Map.<String, Object>of("deviceId", rs.getObject("device_id", UUID.class),
                        "reportedAt", rs.getTimestamp("reported_at").toInstant(), "state",
                        new com.fasterxml.jackson.databind.ObjectMapper().readTree(rs.getString("ocpp_control_status")));
            } catch (com.fasterxml.jackson.core.JsonProcessingException e) { throw new IllegalStateException(e); }
        }, siteId);
    }

    private static final String BUDGET_COLUMNS = "device_id, tenant_id, site_id, enabled, "
            + "control_enabled, control_note, grid_limit_kw, margin_pct, min_power_kw, "
            + "budget_kw, allocated_kw, reserved_kw, measured_kw, site_load_kw, "
            + "site_grid_kw, budget_mode, budget_note, budget_blind, eff_limit_kw, "
            + "safe_default_kw, safe_default_note, safe_default_holds, "
            + "safe_worst_case_kw, max_house_load_kw, connector_count, "
            + "surplus_policy, storage_priority, surplus_active, surplus_kw, "
            + "surplus_mode, surplus_note, surplus_blind, surplus_total_kw, "
            + "surplus_battery_kw, source_allocated_kw, ocpp_port, ocpp_url_path, "
            + "reported_at, storage_release_active, storage_release_kw, "
            + "storage_release_floor_soc_pct, storage_release_soc_pct, "
            + "storage_release_mode, storage_release_note";

    /**
     * Upsert des Budgets: jede Spalte außer dem Schlüssel wird überschrieben, und
     * {@code ocpp_control_status} wird auf NULL gesetzt - wie das frühere DELETE+INSERT
     * (der OCPP-Zuhörer schreibt den Stand nach jedem Herzschlag neu). {@code RETURNING}
     * liefert nur dann eine Zeile, wenn dieser Bericht nicht älter ist als der gespeicherte.
     */
    private static final String BUDGET_UPSERT;

    static {
        String[] cols = BUDGET_COLUMNS.split(", ");
        StringBuilder set = new StringBuilder();
        for (int i = 1; i < cols.length; i++) {
            set.append(cols[i]).append(" = EXCLUDED.").append(cols[i]).append(", ");
        }
        BUDGET_UPSERT = "INSERT INTO device_charging_budget (" + BUDGET_COLUMNS + ") VALUES ("
                + "?, ".repeat(cols.length - 1) + "?) ON CONFLICT (device_id) DO UPDATE SET "
                + set + "ocpp_control_status = NULL "
                + "WHERE device_charging_budget.reported_at <= EXCLUDED.reported_at "
                + "RETURNING device_id";
    }

    /**
     * Ersetzt den ganzen gemeldeten Satz eines Geräts durch die Sicht EINES Herzschlags.
     *
     * <p><b>Gleichzeitige Schreiber: der jüngste Bericht gewinnt.</b> Zwei Herzschläge
     * derselben Box können gleichzeitig ankommen (zweite API-Instanz am selben Topic,
     * Wiederzustellung). Das frühere {@code DELETE} + {@code INSERT} verlor das Rennen: das
     * DELETE sieht die nicht eingecheckten Zeilen der anderen Transaktion nicht, das INSERT
     * scheitert nach deren Commit am Primärschlüssel. Jetzt ist jede Zeile ein
     * {@code ON CONFLICT}-Upsert, der nur eine Zeile überschreibt, die nicht JÜNGER ist als
     * dieser Bericht ({@code reported_at}, die Berichtszeit der Box). Die Budget-Zeile (eine je
     * Gerät) wird zuerst geschrieben und ist der Serialisierungspunkt: der zweite Schreiber
     * wartet dort, prüft nach dem Commit des ersten die Zeitgrenze neu und kehrt bei einem
     * älteren Bericht ohne weitere Schreibvorgänge zurück. Säulen und Anschlüsse folgen in
     * fester Reihenfolge (Kennung, Anschluss), verschwundene Zeilen gehen über dieselbe Grenze.
     */
    @Transactional
    public void replaceForDevice(UUID deviceId, UUID tenantId, UUID siteId, Instant reportedAt,
            BudgetRow budget, List<ChargePointRow> chargers) {
        // ⚠ Die Komponenten-Bindung überlebt das Ersetzen: sie ist eine
        // Zuordnung der PLATTFORM, keine Meldung des Geräts. Das Upsert lässt
        // entity_id unberührt; neue Säulen bekommen die gelesene Bindung (falls
        // vorhanden), so muss der Zuhörer die Komponente nicht bei jedem
        // Herzschlag neu erfinden.
        Map<String, UUID> entityIds = entityIdsByChargePoint(deviceId);
        List<UUID> written = jdbc.queryForList(BUDGET_UPSERT, UUID.class,
                deviceId, tenantId, siteId, budget.enabled(), budget.controlEnabled(),
                budget.controlNote(), budget.gridLimitKw(), budget.marginPct(), budget.minPowerKw(),
                budget.budgetKw(), budget.allocatedKw(), budget.reservedKw(), budget.measuredKw(),
                budget.siteLoadKw(), budget.siteGridKw(), budget.budgetMode(), budget.budgetNote(),
                budget.budgetBlind(), budget.effLimitKw(), budget.safeDefaultKw(),
                budget.safeDefaultNote(), budget.safeDefaultHolds(), budget.safeWorstCaseKw(),
                budget.maxHouseLoadKw(), budget.connectorCount(), budget.surplusPolicy(),
                budget.storagePriority(), budget.surplusActive(), budget.surplusKw(),
                budget.surplusMode(), budget.surplusNote(), budget.surplusBlind(),
                budget.surplusTotalKw(), budget.surplusBatteryKw(), budget.sourceAllocatedKw(),
                budget.ocppPort(), budget.ocppUrlPath(),
                Timestamp.from(reportedAt),
                budget.storageRelease() != null && budget.storageRelease().active(),
                budget.storageRelease() == null ? null : budget.storageRelease().kw(),
                budget.storageRelease() == null ? null : budget.storageRelease().floorSocPct(),
                budget.storageRelease() == null ? null : budget.storageRelease().socPct(),
                budget.storageRelease() == null ? null : budget.storageRelease().mode(),
                budget.storageRelease() == null ? null : budget.storageRelease().note());
        if (written.isEmpty()) {
            return; // ein jüngerer Bericht ist schon gespeichert: dieser ist überholt
        }
        Timestamp reported = Timestamp.from(reportedAt);
        List<ChargePointRow> orderedChargers = chargers.stream()
                .sorted(java.util.Comparator.comparing(ChargePointRow::chargePointId)).toList();
        List<String> keptPoints = new java.util.ArrayList<>();
        List<String> keptConnectorPoints = new java.util.ArrayList<>();
        List<Integer> keptConnectorIds = new java.util.ArrayList<>();
        for (ChargePointRow c : orderedChargers) {
            keptPoints.add(c.chargePointId());
            jdbc.update(
                    "INSERT INTO device_charge_point (device_id, charge_point_id, tenant_id, "
                            + "site_id, label, priority, connected, vendor, model, firmware, "
                            + "ready, note, note_code, last_seen, connection, entity_id, reported_at, "
                            + "applied_source, applied_min_kw, applied_storage_release, serial) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                            + "ON CONFLICT (device_id, charge_point_id) DO UPDATE SET "
                            + "tenant_id = EXCLUDED.tenant_id, site_id = EXCLUDED.site_id, "
                            + "label = EXCLUDED.label, priority = EXCLUDED.priority, "
                            + "connected = EXCLUDED.connected, vendor = EXCLUDED.vendor, "
                            + "model = EXCLUDED.model, firmware = EXCLUDED.firmware, "
                            + "ready = EXCLUDED.ready, note = EXCLUDED.note, note_code = EXCLUDED.note_code, "
                            + "last_seen = EXCLUDED.last_seen, connection = EXCLUDED.connection, "
                            + "reported_at = EXCLUDED.reported_at, "
                            + "applied_source = EXCLUDED.applied_source, "
                            + "applied_min_kw = EXCLUDED.applied_min_kw, "
                            + "applied_storage_release = EXCLUDED.applied_storage_release, "
                            // ⚠ Eine ältere Box meldet keine Seriennummer: ihr Schweigen löscht keine bekannte.
                            + "serial = COALESCE(EXCLUDED.serial, device_charge_point.serial) "
                            + "WHERE device_charge_point.reported_at <= EXCLUDED.reported_at",
                    deviceId, c.chargePointId(), tenantId, siteId, c.label(), c.priority(),
                    c.connected(), c.vendor(), c.model(), c.firmware(), c.ready(), c.note(), c.noteCode(),
                    ts(c.lastSeen()), c.connection(), entityIds.get(c.chargePointId()),
                    reported,
                    c.quelle() == null ? null : c.quelle().source(),
                    c.quelle() == null ? null : c.quelle().minKw(),
                    c.quelle() == null ? null : c.quelle().storageRelease(),
                    c.serial());
            List<ConnectorRow> orderedConnectors = c.connectors().stream()
                    .sorted(java.util.Comparator.comparingInt(ConnectorRow::connectorId)).toList();
            for (ConnectorRow con : orderedConnectors) {
                keptConnectorPoints.add(c.chargePointId());
                keptConnectorIds.add(con.connectorId());
                jdbc.update(
                        "INSERT INTO device_charge_connector (device_id, charge_point_id, "
                                + "connector_id, tenant_id, site_id, status, charging, "
                                + "allocated_kw, reason, reason_text, next_turn, power_kw, "
                                + "energy_kwh, soc_pct, command_status, readback, readback_note, "
                                + "session_since, session_kwh, metered_at, boost, tag_ref, "
                                + "reported_at, need_kw, limit_ignored) "
                                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "
                                + "?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                                + "ON CONFLICT (device_id, charge_point_id, connector_id) "
                                + "DO UPDATE SET tenant_id = EXCLUDED.tenant_id, "
                                + "site_id = EXCLUDED.site_id, status = EXCLUDED.status, "
                                + "charging = EXCLUDED.charging, "
                                + "allocated_kw = EXCLUDED.allocated_kw, reason = EXCLUDED.reason, "
                                + "reason_text = EXCLUDED.reason_text, "
                                + "next_turn = EXCLUDED.next_turn, power_kw = EXCLUDED.power_kw, "
                                + "energy_kwh = EXCLUDED.energy_kwh, soc_pct = EXCLUDED.soc_pct, "
                                + "command_status = EXCLUDED.command_status, "
                                + "readback = EXCLUDED.readback, "
                                + "readback_note = EXCLUDED.readback_note, "
                                + "session_since = EXCLUDED.session_since, "
                                + "session_kwh = EXCLUDED.session_kwh, "
                                + "metered_at = EXCLUDED.metered_at, boost = EXCLUDED.boost, "
                                + "tag_ref = EXCLUDED.tag_ref, reported_at = EXCLUDED.reported_at, "
                                + "need_kw = EXCLUDED.need_kw, "
                                + "limit_ignored = EXCLUDED.limit_ignored "
                                + "WHERE device_charge_connector.reported_at <= EXCLUDED.reported_at",
                        deviceId, c.chargePointId(), con.connectorId(), tenantId, siteId,
                        con.status(), con.charging(), con.allocatedKw(), con.reason(),
                        con.reasonText(), ts(con.nextTurn()), con.powerKw(), con.energyKwh(),
                        con.socPct(), con.commandStatus(), con.readback(), con.readbackNote(),
                        ts(con.sessionSince()), con.sessionKwh(), ts(con.meteredAt()),
                        con.boost(), con.tagRef(), reported, con.needKw(),
                        con.limitIgnored());
            }
        }
        // Was der Bericht nicht (mehr) nennt, verschwindet - aber nur, was nicht jünger ist.
        jdbc.update(con -> {
            java.sql.PreparedStatement ps = con.prepareStatement(
                    "DELETE FROM device_charge_connector WHERE device_id = ? AND reported_at <= ? "
                            + "AND NOT EXISTS (SELECT 1 FROM unnest(?::text[], ?::int[]) "
                            + "AS k(cp, c) WHERE k.cp = charge_point_id AND k.c = connector_id)");
            ps.setObject(1, deviceId);
            ps.setTimestamp(2, reported);
            ps.setArray(3, con.createArrayOf("text", keptConnectorPoints.toArray()));
            ps.setArray(4, con.createArrayOf("int4", keptConnectorIds.toArray()));
            return ps;
        });
        jdbc.update(con -> {
            java.sql.PreparedStatement ps = con.prepareStatement(
                    "DELETE FROM device_charge_point WHERE device_id = ? AND reported_at <= ? "
                            + "AND NOT (charge_point_id = ANY (?))");
            ps.setObject(1, deviceId);
            ps.setTimestamp(2, reported);
            ps.setArray(3, con.createArrayOf("text", keptPoints.toArray()));
            return ps;
        });
    }

    /**
     * Hersteller und Seriennummer, mit denen sich die Säule dieser Kennung zuletzt gemeldet hat
     * ({vendor, serial}); leer, wenn sie nie eine Seriennummer genannt hat.
     */
    public Optional<String[]> identityOf(UUID siteId, String chargePointId) {
        return jdbc.query("SELECT vendor, serial FROM device_charge_point WHERE site_id = ? AND charge_point_id = ? "
                + "AND serial IS NOT NULL AND vendor IS NOT NULL ORDER BY reported_at DESC LIMIT 1",
                (rs, n) -> new String[] {rs.getString(1), rs.getString(2)}, siteId, chargePointId)
                .stream().findFirst();
    }

    /** Die Komponenten-Bindungen eines Geräts (charge_point_id -> entity_id). */
    public Map<String, UUID> entityIdsByChargePoint(UUID deviceId) {
        Map<String, UUID> out = new LinkedHashMap<>();
        jdbc.query("SELECT charge_point_id, entity_id FROM device_charge_point "
                + "WHERE device_id = ? AND entity_id IS NOT NULL", rs -> {
                    out.put(rs.getString("charge_point_id"), rs.getObject("entity_id", UUID.class));
                }, deviceId);
        return out;
    }

    /**
     * WO die Ladepunkte einer Anlage hängen, je KOMPONENTE (entity_id ->
     * {@code haus}|{@code eigen}) - die Eingabe, die die Topologie-Rolle
     * {@code charging} von {@code charging-own} trennt (Cockpit Phase 1 / C2).
     *
     * <p><b>⚠ Das ist der IST der BOX, nicht der SOLL des Kunden.</b> Die
     * Topologie beschreibt, was GEMESSEN wird; die Wahl des Kunden steht in
     * {@code site_charge_point_allowlist} und erreicht die Anlage erst über das
     * retained Dokument. Eine Säule, deren Box (noch) nichts meldet, fehlt hier
     * schlicht - und eine fehlende Angabe liest sich als {@code haus}, die
     * sichere Richtung. Damit sagen Ladepunkt-Liste und Flussbild dasselbe: die
     * Kundenfläche liest denselben IST. Eine ausgebaute Box meldet keinen IST mehr:
     * ihre Zeilen bleiben, zählen hier aber nicht (UEMS AP-07 IP-11).
     */
    public Map<UUID, String> connectionsByEntity(UUID siteId) {
        Map<UUID, String> out = new LinkedHashMap<>();
        jdbc.query("SELECT s.entity_id, s.connection FROM device_charge_point s "
                + "WHERE s.site_id = ? AND s.entity_id IS NOT NULL AND s.connection IS NOT NULL AND " + BOX_AKTIV,
                rs -> {
                    out.put(rs.getObject("entity_id", UUID.class), rs.getString("connection"));
                }, siteId);
        return out;
    }

    /** Bindet eine Säule an die Komponente, die die Plattform für sie komponiert hat. */
    public void bindEntity(UUID deviceId, String chargePointId, UUID entityId) {
        jdbc.update("UPDATE device_charge_point SET entity_id = ? "
                + "WHERE device_id = ? AND charge_point_id = ?", entityId, deviceId, chargePointId);
    }

    /**
     * Die Säulen einer Anlage, die noch KEINE Komponente haben (Geräte-Id + Kennung + Name).
     *
     * <p>⚠ Ohne die ZURÜCKGENOMMENEN Kennungen (Grabstein in {@code site_charge_point_allowlist},
     * vp-ladepunkte-doppelt): ein Herzschlag, den die Box noch vor der Rücknahme geschrieben hat, legt
     * die gelöschte Zeile ehrlich wieder an - aus ihr darf aber keine neue Komponente werden, sonst
     * stünde die entfernte Säule als namenloser „Ladepunkt" unter Laden und bliebe dort liegen, sobald
     * die Box sie nicht mehr meldet. Wer die Kennung wieder einträgt, belebt sie; dann entsteht die
     * Komponente beim nächsten Herzschlag wie beim ersten Mal.
     */
    public List<UnboundCharger> unbound(UUID siteId) {
        return jdbc.query(
                "SELECT c.device_id, c.charge_point_id, c.label FROM device_charge_point c "
                        + "WHERE c.site_id = ? AND c.entity_id IS NULL AND NOT EXISTS ("
                        + "SELECT 1 FROM site_charge_point_allowlist a WHERE a.site_id = c.site_id "
                        + "AND a.charge_point_id = c.charge_point_id AND a.removed_at IS NOT NULL) "
                        + "ORDER BY c.device_id, c.charge_point_id",
                (rs, n) -> new UnboundCharger(rs.getObject("device_id", UUID.class),
                        rs.getString("charge_point_id"), rs.getString("label")),
                siteId);
    }

    /** Eine Säule ohne Komponente. */
    public record UnboundCharger(UUID deviceId, String chargePointId, String label) {}

    /**
     * Die Komponenten, an die eine Kennung dieser Anlage gebunden ist - je Box höchstens eine
     * (vp-ladepunkte-doppelt: die Rücknahme räumt sie mit der gemeldeten Zeile ab).
     */
    public List<UUID> entityIdsOf(UUID siteId, String chargePointId) {
        return jdbc.query("SELECT DISTINCT entity_id FROM device_charge_point "
                + "WHERE site_id = ? AND charge_point_id = ? AND entity_id IS NOT NULL ORDER BY 1",
                (rs, n) -> rs.getObject("entity_id", UUID.class), siteId, chargePointId);
    }

    /** Die Komponente der Zeile dieser Kennung an einer installierten Box (die, die Laden zeigt); sonst leer. */
    public Optional<UUID> entityIdAmInstalliertenBox(UUID siteId, String chargePointId) {
        return jdbc.query("SELECT s.entity_id FROM device_charge_point s WHERE s.site_id = ? AND s.charge_point_id = ? "
                + "AND s.entity_id IS NOT NULL AND " + BOX_AKTIV + " ORDER BY s.reported_at DESC, s.device_id LIMIT 1",
                (rs, n) -> rs.getObject(1, UUID.class), siteId, chargePointId).stream().findFirst();
    }

    /** Die Boxen, die diese Kennung gemeldet haben (auch ausgebaute): jede muss ihre Rücknahme hören. */
    public List<UUID> deviceIdsOf(UUID siteId, String chargePointId) {
        return jdbc.query("SELECT DISTINCT device_id FROM device_charge_point WHERE site_id = ? AND charge_point_id = ?",
                (rs, n) -> rs.getObject(1, UUID.class), siteId, chargePointId);
    }

    /** Ob noch irgendeine gemeldete Säule (gleich welcher Box) diese Komponente trägt. */
    public boolean isBound(UUID entityId) {
        Boolean gebunden = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM device_charge_point WHERE entity_id = ?)",
                Boolean.class, entityId);
        return Boolean.TRUE.equals(gebunden);
    }

    /**
     * Löscht die GEMELDETE ZEILE einer Kennung (Aufbau und Ladesäulen-Seite lesen beide von hier) -
     * das Gegenstück zur Rücknahme in der Allowlist ({@code ChargingConfigService.remove}, vp-ladesaeule-entfernen).
     *
     * <p>⚠ Diese Tabelle ist das ECHO der Box, kein Bestand des Portals: ohne diesen Aufruf bliebe eine
     * zurückgenommene oder nie eingetragene Kennung hier für immer als Geist stehen, denn eine abgewiesene
     * Wiederverbindung meldet die Box gar nicht erst - der normale Aufräumweg über {@link #replaceForDevice}
     * (Herzschlag ersetzt den ganzen Satz eines Geräts) greift dann nie. Verbindet sich dieselbe Säule noch
     * im selben Herzschlag-Intervall mit einer WIRKLICH laufenden Sitzung, schreibt der nächste Herzschlag die
     * Zeile ehrlich zurück - das ist kein Geist, sondern die Wahrheit über einen Ladevorgang, der laut Dialog
     * genau deshalb nicht endet.
     *
     * @return true, wenn an dieser Anlage eine Zeile dieser Kennung stand
     */
    @Transactional
    public boolean deleteChargePoint(UUID siteId, String chargePointId) {
        jdbc.update("DELETE FROM device_charge_connector WHERE site_id = ? AND charge_point_id = ?",
                siteId, chargePointId);
        return jdbc.update("DELETE FROM device_charge_point WHERE site_id = ? AND charge_point_id = ?",
                siteId, chargePointId) > 0;
    }

    /** Jede Wallbox-Kennung, die an irgendeiner Box der Anlage steht, auch an einer ausgebauten. */
    public List<String> chargePointIdsOfSite(UUID siteId) {
        return jdbc.queryForList("SELECT DISTINCT charge_point_id FROM device_charge_point WHERE site_id = ?",
                String.class, siteId);
    }

    /** Die LAN-Adresse einer Box, die sich geändert hat: vorher, jetzt, wann die Cloud es zuerst sah. */
    public record LanWechsel(String vorher, String jetzt, Instant am) {}

    /** Der letzte Adresswechsel der Box; leer, solange ihre Adresse nie wechselte. */
    public Optional<LanWechsel> lanWechsel(UUID deviceId) {
        return jdbc.query("SELECT lan_host_vorher, lan_host, lan_host_gewechselt_am FROM device "
                + "WHERE id = ? AND lan_host_vorher IS NOT NULL AND lan_host_gewechselt_am IS NOT NULL",
                (rs, n) -> new LanWechsel(rs.getString(1), rs.getString(2),
                        instant(rs.getTimestamp(3))), deviceId).stream().findFirst();
    }

    /**
     * Die ganze Ladepunkt-Sicht einer Anlage. {@code budget} ist null, solange
     * kein Gerät den Block gemeldet hat - der ehrliche Zustand einer Anlage
     * ohne Ladesäulen, nie ein Budget von 0.
     *
     * <p>Nur Boxen, die am Betrieb teilnehmen (UEMS AP-07 IP-11): Säulen, Stecker und Budget einer
     * ausgebauten Box bleiben gespeichert, sind aber nicht der Stand der Anlage - sonst stünde ein
     * Ladepunkt doppelt da, ein eingefrorener Stecker „lädt" mit seiner Karte für immer, und das
     * Budget ({@code get(0)} nach Box-Kennung) könnte aus der alten Box stammen.
     */
    public SiteChargingDto forSite(UUID siteId) {
        List<ChargePointDto> points = new ArrayList<>();
        Map<String, List<ChargeConnectorDto>> byPoint = new LinkedHashMap<>();
        jdbc.query("SELECT s.device_id, s.charge_point_id, s.connector_id, s.status, s.charging, "
                + "s.allocated_kw, s.reason, s.reason_text, s.next_turn, s.power_kw, s.energy_kwh, s.soc_pct, "
                + "s.command_status, s.readback, s.readback_note, s.session_since, s.session_kwh, "
                + "s.metered_at, s.boost, s.tag_ref, s.need_kw, s.limit_ignored "
                + "FROM device_charge_connector s WHERE s.site_id = ? AND " + BOX_AKTIV
                + " ORDER BY s.device_id, s.charge_point_id, s.connector_id", rs -> {
                    byPoint.computeIfAbsent(key(rs.getObject("device_id", UUID.class),
                            rs.getString("charge_point_id")), k -> new ArrayList<>())
                            .add(mapConnector(rs));
                }, siteId);
        jdbc.query("SELECT cp.device_id, cp.charge_point_id, "
                + "CASE WHEN cp.entity_id IS NULL THEN cp.label ELSE mp.label END AS display_label, "
                + "cp.priority, cp.connected, cp.vendor, cp.model, cp.firmware, cp.ready, cp.note, "
                + "cp.last_seen, cp.connection, cp.entity_id, cp.reported_at, cp.note_code, "
                + "kontakt.last_seen AS kontakt_am, kontakt.device_id AS kontakt_box, "
                + "CASE WHEN kd.ausgebaut_am > kontakt.last_seen THEN kd.ausgebaut_am END AS tausch_am, "
                + "cp.applied_source, cp.applied_min_kw, cp.applied_storage_release, "
                + "al.source AS wunsch_source, al.min_kw AS wunsch_min_kw, "
                + "al.storage_release AS wunsch_storage_release, al.frueher_kennungen AS frueher "
                + "FROM device_charge_point cp "
                + "LEFT JOIN measurement_point mp ON mp.id = cp.entity_id "
                // Der letzte Kontakt dieser WALLBOX: dieselbe Kennung an jeder Box der Anlage, auch einer ausgebauten.
                + "LEFT JOIN LATERAL (SELECT x.last_seen, x.device_id FROM device_charge_point x "
                + "WHERE x.site_id = cp.site_id AND x.last_seen IS NOT NULL "
                + "AND x.charge_point_id = cp.charge_point_id "
                + "ORDER BY x.last_seen DESC LIMIT 1) kontakt ON TRUE "
                + "LEFT JOIN device kd ON kd.id = kontakt.device_id "
                // Die WAHL je Säule (Soll) neben dem ECHO der Box (Ist) - erst der
                // Vergleich sagt „Box hat übernommen" (QuellenEcho).
                + "LEFT JOIN site_charge_point_allowlist al ON al.site_id = cp.site_id "
                + "AND al.charge_point_id = cp.charge_point_id "
                + "WHERE cp.site_id = ? AND EXISTS (SELECT 1 FROM device d WHERE d.id = cp.device_id "
                + "AND d.ausgebaut_am IS NULL) ORDER BY cp.device_id, cp.charge_point_id", rs -> {
                    UUID deviceId = rs.getObject("device_id", UUID.class);
                    String id = rs.getString("charge_point_id");
                    points.add(new ChargePointDto(deviceId, id, rs.getString("display_label"),
                            rs.getBoolean("priority"), rs.getBoolean("connected"),
                            rs.getString("vendor"), rs.getString("model"), rs.getString("firmware"),
                            rs.getBoolean("ready"), rs.getString("note"),
                            instant(rs.getTimestamp("last_seen")),
                            rs.getString("connection"),
                            rs.getObject("entity_id", UUID.class),
                            instant(rs.getTimestamp("reported_at")),
                            quelleEcho(rs), uebernommen(rs),
                            byPoint.getOrDefault(key(deviceId, id), List.of()),
                            rs.getString("note_code"), null,
                            instant(rs.getTimestamp("kontakt_am")),
                            rs.getObject("kontakt_box", UUID.class),
                            instant(rs.getTimestamp("tausch_am")),
                            frueher(rs)));
                }, siteId);
        List<ChargingBudgetDto> budgets = jdbc.query(
                "SELECT s.* FROM device_charging_budget s WHERE s.site_id = ? AND " + BOX_AKTIV
                        + " ORDER BY s.device_id",
                DeviceChargerStatusRepository::mapBudget, siteId);
        return new SiteChargingDto(budgets.isEmpty() ? null : budgets.get(0), points, budgets);
    }

    private static List<String> frueher(java.sql.ResultSet rs) throws java.sql.SQLException {
        java.sql.Array a = rs.getArray("frueher");
        return a == null ? List.of() : List.of((String[]) a.getArray());
    }

    /** Das gespeicherte Echo der Box; null, wenn sie keine Bahn gemeldet hat. */
    static QuellenEcho.Echo quelleEcho(ResultSet rs) throws SQLException {
        String source = rs.getString("applied_source");
        if (source == null) {
            return null;
        }
        return new QuellenEcho.Echo(source, dbl(rs.getObject("applied_min_kw")),
                (Boolean) rs.getObject("applied_storage_release"));
    }

    private static Boolean uebernommen(ResultSet rs) throws SQLException {
        String source = rs.getString("wunsch_source");
        QuellenEcho.Wunsch wunsch = source == null ? null
                : new QuellenEcho.Wunsch(source, dbl(rs.getObject("wunsch_min_kw")),
                        Boolean.TRUE.equals(rs.getObject("wunsch_storage_release")));
        return QuellenEcho.uebernommen(wunsch, quelleEcho(rs));
    }

    private static String key(UUID deviceId, String chargePointId) {
        return deviceId + "#" + chargePointId;
    }

    // Paketsichtbar für den Test: eine NUMERIC-Spalte (session_kwh) kommt als
    // BigDecimal und darf die Ladepunkt-Sicht nicht mit HTTP 500 sprengen.
    static ChargeConnectorDto mapConnector(ResultSet rs) throws SQLException {
        return new ChargeConnectorDto(rs.getInt("connector_id"), rs.getString("status"),
                rs.getBoolean("charging"), dbl(rs.getObject("allocated_kw")),
                rs.getString("reason"), rs.getString("reason_text"),
                instant(rs.getTimestamp("next_turn")), dbl(rs.getObject("power_kw")),
                dbl(rs.getObject("energy_kwh")), dbl(rs.getObject("soc_pct")),
                rs.getString("command_status"), rs.getString("readback"),
                rs.getString("readback_note"), instant(rs.getTimestamp("session_since")),
                dbl(rs.getObject("session_kwh")), instant(rs.getTimestamp("metered_at")),
                rs.getBoolean("boost"), rs.getString("tag_ref"), dbl(rs.getObject("need_kw")),
                rs.getBoolean("limit_ignored"));
    }

    private static ChargingBudgetDto mapBudget(ResultSet rs, int rowNum) throws SQLException {
        return new ChargingBudgetDto(rs.getObject("device_id", UUID.class),
                rs.getBoolean("enabled"), rs.getBoolean("control_enabled"),
                rs.getString("control_note"), dbl(rs.getObject("grid_limit_kw")),
                dbl(rs.getObject("margin_pct")), dbl(rs.getObject("min_power_kw")),
                dbl(rs.getObject("budget_kw")), dbl(rs.getObject("allocated_kw")),
                dbl(rs.getObject("reserved_kw")), dbl(rs.getObject("measured_kw")),
                dbl(rs.getObject("site_load_kw")), dbl(rs.getObject("site_grid_kw")),
                rs.getString("budget_mode"), rs.getString("budget_note"),
                rs.getBoolean("budget_blind"), dbl(rs.getObject("eff_limit_kw")),
                dbl(rs.getObject("safe_default_kw")), rs.getString("safe_default_note"),
                (Boolean) rs.getObject("safe_default_holds"),
                dbl(rs.getObject("safe_worst_case_kw")),
                dbl(rs.getObject("max_house_load_kw")), rs.getInt("connector_count"),
                rs.getString("surplus_policy"), rs.getString("storage_priority"),
                rs.getBoolean("surplus_active"), dbl(rs.getObject("surplus_kw")),
                rs.getString("surplus_mode"), rs.getString("surplus_note"),
                rs.getBoolean("surplus_blind"), dbl(rs.getObject("surplus_total_kw")),
                dbl(rs.getObject("surplus_battery_kw")),
                dbl(rs.getObject("source_allocated_kw")),
                (Integer) rs.getObject("ocpp_port"), rs.getString("ocpp_url_path"),
                instant(rs.getTimestamp("reported_at")),
                rs.getString("storage_release_mode") == null ? null
                        : new SiteChargingDto.StorageReleaseDto(
                                rs.getBoolean("storage_release_active"),
                                dbl(rs.getObject("storage_release_kw")),
                                dbl(rs.getObject("storage_release_floor_soc_pct")),
                                dbl(rs.getObject("storage_release_soc_pct")),
                                rs.getString("storage_release_mode"),
                                rs.getString("storage_release_note")));
    }

    private static Timestamp ts(Instant i) {
        return i == null ? null : Timestamp.from(i);
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }

    /**
     * Eine Zahl aus der Datenbank - egal ob DOUBLE PRECISION (Double) oder
     * NUMERIC (BigDecimal, z. B. {@code session_kwh}). Ein blinder
     * {@code (Double)}-Cast wirft bei NUMERIC eine ClassCastException und
     * lässt die ganze Ladepunkt-Sicht (Steuerung, Ladevorgänge) mit HTTP 500
     * scheitern, sobald ein Ladevorgang mit Zählerstand läuft.
     */
    static Double dbl(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof BigDecimal b) {
            return b.doubleValue();
        }
        return ((Number) v).doubleValue();
    }
}
