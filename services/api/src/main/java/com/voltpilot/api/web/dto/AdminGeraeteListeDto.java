package com.voltpilot.api.web.dto;

import java.time.Instant;
import java.util.List;

/**
 * Eine Box im Lebenslauf (Lücke L7) - die eine Geräte-Liste über alle Lebensabschnitte. {@code benutzer} ist nur
 * bei {@code kunde} gefüllt; {@code linkKind}/{@code signalDbm}/{@code linkWeakSince} sind null, solange die Box
 * ihre Verbindung nicht meldet.
 */
public record AdminGeraeteListeDto(String externalRef, String lebensabschnitt, Instant seit,
        String deviceId, String siteId, String tenantId, String tenantName, String name, boolean ausWerkstatt,
        List<Benutzer> benutzer, String linkKind, Integer signalDbm, Instant linkWeakSince) {

    public record Benutzer(String name, String email) {
    }

    public record Liste(List<AdminGeraeteListeDto> geraete) {
    }
}
