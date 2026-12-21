package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulAkteur;
import com.voltpilot.api.modul.ModulAnfrageService;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die Kundenseite von „Interesse melden“ (VOE-156): eigene offene Anfragen lesen, Interesse an einem buchbaren
 * Modul melden, ein Angebot für sich ausblenden. Der Mandant kommt aus der Sitzung, nie aus der Anfrage. Die
 * Plattform-Verwaltung meldet nie im Namen eines Kunden Interesse: sie bucht selbst.
 */
@RestController
@RequestMapping("/api/v1/module")
@PreAuthorize("!hasRole('platform-admin')")
public class ModulAnfrageController {

    private final ModulAnfrageService anfragen;

    public ModulAnfrageController(ModulAnfrageService anfragen) {
        this.anfragen = anfragen;
    }

    @GetMapping("/anfragen")
    public ModulAnfrageService.KundeSicht sicht(@AuthenticationPrincipal Jwt caller) {
        return anfragen.sicht(caller.getSubject());
    }

    /**
     * Ohne Matrix-Recht, mit Grund in {@code RechtRoutenArchitekturTest.OHNE_RECHT}: die Anfrage bucht nichts, VoltPilot
     * entscheidet. Wer sie auf eine Rolle beschränken will, braucht zuerst eine Zeile in der Rechte-Matrix.
     */
    @PostMapping("/{modul}/interesse")
    public ModulAnfrageService.KundeSicht interesse(@PathVariable String modul, @AuthenticationPrincipal Jwt caller) {
        return anfragen.interesse(modul, caller.getSubject(), ModulAkteur.name(caller));
    }

    /**
     * Recht: {@code konto.eigenes} - das Ausblenden gilt nur für die aufrufende Person (Subject aus dem Token), nie für
     * den Kundenbereich, und nie für „Ihr Paket“.
     */
    @PostMapping("/{modul}/ausblenden")
    @Recht(value = "konto.eigenes", ziel = RechtZiel.UNTERNEHMEN)
    public ModulAnfrageService.KundeSicht ausblenden(@PathVariable String modul, @AuthenticationPrincipal Jwt caller) {
        return anfragen.ausblenden(modul, caller.getSubject());
    }
}
