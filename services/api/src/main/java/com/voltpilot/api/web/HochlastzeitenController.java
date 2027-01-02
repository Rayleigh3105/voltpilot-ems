package com.voltpilot.api.web;

import com.voltpilot.api.hochlast.HochlastBetriebService;
import com.voltpilot.api.hochlast.HochlastzeitenDto;
import com.voltpilot.api.hochlast.HochlastzeitenService;
import com.voltpilot.api.tenant.TenantContext;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Netzbetreiber und Netzebene einer Anlage und die Prüfung ihrer Hochlastzeiten; ein fremder Mandant bekommt 404. */
@RestController
public class HochlastzeitenController {

    private static final String PLATTFORM = "ROLE_platform-admin";

    private final HochlastzeitenService dienst;

    private final HochlastBetriebService betrieb;

    public HochlastzeitenController(HochlastzeitenService dienst, HochlastBetriebService betrieb) {
        this.dienst = dienst;
        this.betrieb = betrieb;
    }

    /** Recht: heute lesend — die Liste trägt nur öffentliche Namen. */
    @GetMapping("/api/v1/netzbetreiber")
    public List<HochlastzeitenDto.Netzbetreiber> netzbetreiber() {
        return dienst.netzbetreiber();
    }

    /** Recht: heute lesend — öffentliche Veröffentlichung, ohne Kundenbezug. */
    @GetMapping("/api/v1/netzbetreiber/{id}/hochlastzeiten")
    public HochlastzeitenDto.Vorschau vorschau(@PathVariable UUID id, @RequestParam String netzebene) {
        return dienst.vorschau(id, netzebene);
    }

    /** Recht: heute lesend — Zaun über RLS der Anlage. */
    @GetMapping("/api/v1/sites/{siteId}/netzbetreiber")
    public HochlastzeitenDto.AnlageWahl wahl(@PathVariable UUID siteId) {
        return dienst.wahl(siteId);
    }

    /** Recht: {@code netzanschluss.verwalten}. Beide Felder zusammen; {@code null} entfernt die Wahl. */
    @PutMapping("/api/v1/sites/{siteId}/netzbetreiber")
    @Recht(value = "netzanschluss.verwalten", ziel = RechtZiel.ANLAGE)
    public HochlastzeitenDto.AnlageWahl waehlen(@PathVariable UUID siteId, @RequestBody HochlastzeitenDto.Wahl wahl) {
        HochlastzeitenDto.AnlageWahl gewaehlt = dienst.waehlen(siteId, wahl);
        // Die Box darf eine Grenze der alten Wahl nicht bis zum nächsten Lauf behalten.
        betrieb.nachziehen(TenantContext.get(), siteId);
        return gewaehlt;
    }

    /** Recht: heute lesend — Zaun über RLS der Anlage. Die Euro-Rechnung bekommt nur die Plattform. */
    @GetMapping("/api/v1/sites/{siteId}/hochlastzeiten")
    public HochlastzeitenDto.Pruefung pruefung(@PathVariable UUID siteId, Authentication auth) {
        return dienst.pruefung(siteId,
                auth.getAuthorities().stream().anyMatch(a -> PLATTFORM.equals(a.getAuthority())));
    }
}
