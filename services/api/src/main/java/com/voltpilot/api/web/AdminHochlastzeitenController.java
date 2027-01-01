package com.voltpilot.api.web;

import com.voltpilot.api.hochlast.HochlastzeitenDto;
import com.voltpilot.api.hochlast.HochlastzeitenPflege;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** VoltPilots Liste der Hochlastzeiten; jede Antwort ist die neue Übersicht. */
@RestController
@RequestMapping("/api/v1/admin")
@PreAuthorize("hasRole('platform-admin')")
public class AdminHochlastzeitenController {

    private final HochlastzeitenPflege pflege;

    public AdminHochlastzeitenController(HochlastzeitenPflege pflege) {
        this.pflege = pflege;
    }

    @GetMapping("/hochlastzeiten")
    public HochlastzeitenDto.AdminUebersicht uebersicht() {
        return pflege.uebersicht();
    }

    @PostMapping("/netzbetreiber")
    @ResponseStatus(HttpStatus.CREATED)
    public HochlastzeitenDto.AdminUebersicht anlegen(@RequestBody HochlastzeitenDto.NeuerNetzbetreiber neu,
            Authentication auth) {
        pflege.anlegen(neu, auth.getName());
        return pflege.uebersicht();
    }

    /** Legt die Veröffentlichung für Netzebene und Jahr an oder ersetzt sie. */
    @PutMapping("/netzbetreiber/{id}/hochlastzeiten")
    public HochlastzeitenDto.AdminUebersicht speichern(@PathVariable UUID id,
            @RequestBody HochlastzeitenDto.Veroeffentlichung veroeffentlichung, Authentication auth) {
        pflege.speichern(id, veroeffentlichung, auth.getName());
        return pflege.uebersicht();
    }

    @DeleteMapping("/netzbetreiber/{id}/hochlastzeiten/{netzebene}/{jahr}")
    public HochlastzeitenDto.AdminUebersicht loeschen(@PathVariable UUID id, @PathVariable String netzebene,
            @PathVariable int jahr) {
        pflege.loeschen(id, netzebene, jahr);
        return pflege.uebersicht();
    }
}
