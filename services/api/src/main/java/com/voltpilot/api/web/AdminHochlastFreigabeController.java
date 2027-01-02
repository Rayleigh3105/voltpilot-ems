package com.voltpilot.api.web;

import com.voltpilot.api.hochlast.HochlastBetriebDto;
import com.voltpilot.api.hochlast.HochlastBetriebRepository;
import com.voltpilot.api.hochlast.HochlastBetriebService;
import com.voltpilot.api.tenant.TenantContext;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** VoltPilot gibt „Hochlastzeiten meiden“ je Anlage frei oder sperrt es wieder. */
@RestController
@RequestMapping("/api/v1/admin/sites/{siteId}/hochlast-freigabe")
@PreAuthorize("hasRole('platform-admin')")
public class AdminHochlastFreigabeController {

    private final HochlastBetriebRepository repo;
    private final HochlastBetriebService service;

    public AdminHochlastFreigabeController(HochlastBetriebRepository repo, HochlastBetriebService service) {
        this.repo = repo;
        this.service = service;
    }

    @GetMapping
    public HochlastBetriebDto.Freigabe stand(@PathVariable UUID siteId) {
        return new HochlastBetriebDto.Freigabe(repo.freigegebenVerwaltung(siteId));
    }

    @PutMapping
    public HochlastBetriebDto.Freigabe freigeben(@PathVariable UUID siteId, Authentication auth) {
        if (!repo.freigeben(siteId, auth.getName())) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Anlage nicht gefunden.");
        }
        nachziehen(siteId);
        return new HochlastBetriebDto.Freigabe(true);
    }

    /** Ohne Freigabe hält die Box keine Grenze mehr: die Fenster gehen sofort, nicht erst beim nächsten Takt. */
    @DeleteMapping
    public HochlastBetriebDto.Freigabe sperren(@PathVariable UUID siteId) {
        repo.sperren(siteId);
        nachziehen(siteId);
        return new HochlastBetriebDto.Freigabe(false);
    }

    private void nachziehen(UUID siteId) {
        UUID tenant = repo.kundenbereich(siteId).orElse(null);
        if (tenant == null) {
            return;
        }
        UUID vorher = TenantContext.get();
        try {
            TenantContext.set(tenant);
            service.nachziehen(tenant, siteId);
        } finally {
            if (vorher == null) {
                TenantContext.clear();
            } else {
                TenantContext.set(vorher);
            }
        }
    }
}
