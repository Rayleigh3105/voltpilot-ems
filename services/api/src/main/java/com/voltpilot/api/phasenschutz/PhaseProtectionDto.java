package com.voltpilot.api.phasenschutz;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** {@code GET /api/v1/sites/{siteId}/phase-protection}: Messwerte; Schalter und Sicherung stehen in charging-config. */
public record PhaseProtectionDto(Peak peak30d, List<Box> boxes) {

    /**
     * Der höchste Bezugsstrom je Phase der letzten 30 Tage (heute eingeschlossen) und wie viele Tage davon gemessen
     * sind. Ein Eintrag {@code null} heißt: diese Phase wurde nie gemessen.
     */
    public record Peak(int days, List<Double> importA) {}

    /** Was eine Box in ihrem letzten Herzschlag meldete; {@code reportedAt} ist die Uhr der API beim Empfang. */
    public record Box(UUID deviceId, Instant reportedAt, PhaseProtectionStatus status) {}
}
