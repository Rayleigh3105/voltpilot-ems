package com.voltpilot.api.web;

import com.voltpilot.api.anliegen.AnliegenRepository.Anliegen;
import com.voltpilot.api.anliegen.AnliegenService;
import com.voltpilot.api.modul.ModulAkteur;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die Kundenseite der Anliegen (VOE-165): die eigenen offenen lesen und eines melden. Der Mandant kommt aus der
 * Sitzung, nie aus der Anfrage. Die Plattform-Verwaltung meldet nie im Namen eines Kunden.
 */
@RestController
@RequestMapping("/api/v1/anliegen")
@PreAuthorize("!hasRole('platform-admin')")
@Validated
public class AnliegenController {

    public record Meldung(@Size(max = 120) String bezug, @Size(max = 500) String notiz) {
    }

    private final AnliegenService anliegen;

    public AnliegenController(AnliegenService anliegen) {
        this.anliegen = anliegen;
    }

    @GetMapping
    public List<Anliegen> offene() {
        return anliegen.offene();
    }

    @PostMapping("/{art}")
    public List<Anliegen> melden(@PathVariable String art, @RequestBody(required = false) Meldung meldung,
            @AuthenticationPrincipal Jwt caller) {
        Meldung m = meldung == null ? new Meldung(null, null) : meldung;
        return anliegen.melden(art, m.bezug(), m.notiz(), caller.getSubject(), ModulAkteur.name(caller));
    }
}
