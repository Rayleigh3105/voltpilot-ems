package com.voltpilot.api.phasenschutz;

import com.voltpilot.api.zugriff.Geltungsbereich;
import java.time.Instant;
import java.util.UUID;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Phasenschutz am Hausanschluss; Lesen wie die Anlage selbst. */
@RestController
@RequestMapping("/api/v1/sites/{siteId}/phase-protection")
public class PhaseProtectionController {

    private final PhaseProtectionRepository repo;
    private final Geltungsbereich geltungsbereich;

    PhaseProtectionController(PhaseProtectionRepository repo, Geltungsbereich geltungsbereich) {
        this.repo = repo;
        this.geltungsbereich = geltungsbereich;
    }

    @GetMapping
    @Transactional(readOnly = true)
    public PhaseProtectionDto get(@PathVariable UUID siteId) {
        geltungsbereich.requireSite(siteId);
        return new PhaseProtectionDto(
                repo.hoechstwerte(siteId, PhaseProtectionIngest.tag(Instant.now()).minusDays(29)),
                repo.boxen(siteId));
    }
}
