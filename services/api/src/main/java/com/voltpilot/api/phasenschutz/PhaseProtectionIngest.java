package com.voltpilot.api.phasenschutz;

import com.fasterxml.jackson.databind.JsonNode;
import com.voltpilot.api.repo.DeviceRepository;
import com.voltpilot.api.tenant.TenantContext;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * Nimmt den Block {@code phase_protection} eines Status-Herzschlags an. Er ist unabhängig vom Block
 * {@code chargers}: die Tageshöchstwerte kommen auch von Anlagen ohne Ladepunkt.
 */
@Component
public class PhaseProtectionIngest {

    /** Die Box datiert ihre Tageswerte in dieser Zone. */
    private static final ZoneId ZONE = ZoneId.of("Europe/Berlin");

    private final DeviceRepository devices;
    private final PhaseProtectionRepository repo;

    public PhaseProtectionIngest(DeviceRepository devices, PhaseProtectionRepository repo) {
        this.devices = devices;
        this.repo = repo;
    }

    static LocalDate tag(Instant zeit) {
        return LocalDate.ofInstant(zeit, ZONE);
    }

    public void handle(String topic, JsonNode json, Instant empfangen) {
        String[] parts = topic.split("/");
        if (parts.length != 5 || json == null) {
            return;
        }
        UUID tenantId;
        UUID siteId;
        UUID deviceId;
        try {
            tenantId = UUID.fromString(parts[1]);
            siteId = UUID.fromString(parts[2]);
            deviceId = UUID.fromString(parts[3]);
        } catch (IllegalArgumentException e) {
            return;
        }
        if (!tenantId.toString().equals(json.path("tenant_id").asText())
                || !siteId.toString().equals(json.path("site_id").asText())
                || !deviceId.toString().equals(json.path("device_id").asText())) {
            return;
        }
        JsonNode block = json.path("phase_protection");
        // Nur der volle Herzschlag (mit control_source) sagt durch das Weglassen "nichts mehr zu melden";
        // die Update-Meldung auf demselben Topic trägt den Block nie.
        if (!block.isObject() && !json.has("control_source")) {
            return;
        }
        TenantContext.set(tenantId);
        try {
            if (!block.isObject()) {
                repo.vergessen(deviceId);
                return;
            }
            if (devices.findById(deviceId).filter(d -> siteId.equals(d.siteId())).isEmpty()) {
                return;
            }
            PhaseProtectionStatus status = PhaseProtectionStatus.aus(block);
            if (status == null) {
                repo.vergessen(deviceId);
            } else {
                repo.merken(deviceId, siteId, status, empfangen);
            }
            tageshoechstwert(deviceId, siteId, block.path("peak"), empfangen);
            tageshoechstwert(deviceId, siteId, block.path("previous_peak"), empfangen);
        } finally {
            TenantContext.clear();
        }
    }

    private void tageshoechstwert(UUID deviceId, UUID siteId, JsonNode peak, Instant empfangen) {
        List<Double> ampere = PhaseProtectionStatus.jePhase(peak.path("import_a"));
        if (ampere == null) {
            return;
        }
        ampere.replaceAll(a -> a == null || a < 0 ? null : a);
        if (ampere.stream().allMatch(a -> a == null)) {
            return;
        }
        LocalDate tag;
        try {
            tag = LocalDate.parse(peak.path("day").asText(""));
        } catch (DateTimeParseException e) {
            return;
        }
        // Eine falsch gestellte Box-Uhr darf die 30-Tage-Auskunft nicht auf Dauer füllen.
        if (!tag.isAfter(tag(empfangen).plusDays(1))) {
            repo.tageshoechstwert(deviceId, siteId, tag, ampere);
        }
    }
}
