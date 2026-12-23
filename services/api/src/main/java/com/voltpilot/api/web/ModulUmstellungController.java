package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulAkteur;
import com.voltpilot.api.modul.ModulUmstellungService;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die Karte "Umstellung auf Pakete" in der Plattform-Verwaltung (VOE-156, Teil umstellung). Nur {@code platform-admin};
 * der Kunde sieht nie, was andere Kunden nutzen.
 */
@RestController
@RequestMapping("/api/v1/admin/modul-umstellung")
@PreAuthorize("hasRole('platform-admin')")
public class ModulUmstellungController {

    private final ModulUmstellungService umstellung;

    public ModulUmstellungController(ModulUmstellungService umstellung) {
        this.umstellung = umstellung;
    }

    @GetMapping
    public ModulUmstellungService.Uebersicht uebersicht() {
        return umstellung.uebersicht();
    }

    /** Schaltet die Durchsetzung ein; 409, solange ein Kunde nicht entschieden ist oder sie schon an ist. */
    @PostMapping("/start")
    public ModulUmstellungService.Uebersicht starten(@AuthenticationPrincipal Jwt caller) {
        return umstellung.starten(ModulAkteur.name(caller));
    }

    /** Schaltet sie wieder aus: danach gilt der Stand von vor der Umstellung. */
    @PostMapping("/zuruecknehmen")
    public ModulUmstellungService.Uebersicht zuruecknehmen(@AuthenticationPrincipal Jwt caller) {
        return umstellung.zuruecknehmen(ModulAkteur.name(caller));
    }

    /** "Basis genügt": die Verwaltung nimmt das Ende dessen hin, was der Kunde nutzt und nicht gebucht hat. */
    @PostMapping("/kunden/{tenantId}/basis-genuegt")
    public ModulUmstellungService.Uebersicht basisGenuegt(@PathVariable UUID tenantId,
            @AuthenticationPrincipal Jwt caller) {
        return umstellung.basisGenuegt(tenantId, ModulAkteur.name(caller));
    }

    @DeleteMapping("/kunden/{tenantId}/basis-genuegt")
    public ModulUmstellungService.Uebersicht entscheidungZurueck(@PathVariable UUID tenantId) {
        return umstellung.entscheidungZurueck(tenantId);
    }
}
