package com.voltpilot.api.web;

import com.voltpilot.api.modul.ModulZiel;
import com.voltpilot.api.modul.ZielArt;
import com.voltpilot.api.erzeuger.LeistungsgrenzeService;
import com.voltpilot.api.web.dto.LeistungsgrenzeDto;
import com.voltpilot.api.zugriff.Recht;
import com.voltpilot.api.zugriff.RechtZiel;
import java.security.Principal;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * „Leistung begrenzen“ an einer Anlagensteuerung. Eine fremde oder umzäunte Steuerung ist 404, nie 403. Die Arbeit macht
 * {@link LeistungsgrenzeService}.
 */
@RestController
public class LeistungsgrenzeController {

    private final LeistungsgrenzeService service;

    public LeistungsgrenzeController(LeistungsgrenzeService service) {
        this.service = service;
    }

    /** Recht: {@code messwerte.ansehen}. Regler, Sperre, laufende Grenze mit Person und Antwort der Steuerung. */
    @GetMapping("/api/v1/sites/{siteId}/anlagensteuerungen/{geraetId}/leistungsgrenze")
    public LeistungsgrenzeDto.Stand stand(@PathVariable UUID siteId, @PathVariable UUID geraetId) {
        return service.stand(siteId, geraetId);
    }

    /**
     * Recht: {@code handeingriff.setzen}. Setzt oder ändert die Grenze - auf Zeit (15 Minuten bis 24 Stunden) oder bis
     * jemand sie aufhebt. 409, solange der Netzbetreiber begrenzt oder abgeschaltet hat, solange unbekannt ist, ob er es
     * tut, und ohne Freigabe; ab 100 % hebt sie die Grenze auf.
     */
    @PutMapping("/api/v1/sites/{siteId}/anlagensteuerungen/{geraetId}/leistungsgrenze")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.ERZEUGER)
    public LeistungsgrenzeDto.Stand setzen(@PathVariable UUID siteId, @PathVariable UUID geraetId,
            @RequestBody(required = false) LeistungsgrenzeDto.Anfrage anfrage, Principal actor) {
        return service.setzen(siteId, geraetId, anfrage, actor.getName());
    }

    /** Recht: {@code handeingriff.setzen}. Hebt die Grenze auf; geht immer, auch während der Netzbetreiber begrenzt. */
    @DeleteMapping("/api/v1/sites/{siteId}/anlagensteuerungen/{geraetId}/leistungsgrenze")
    @Recht(value = "handeingriff.setzen", ziel = RechtZiel.ANLAGE)
    @ModulZiel(ZielArt.IMMER)
    public LeistungsgrenzeDto.Stand aufheben(@PathVariable UUID siteId, @PathVariable UUID geraetId, Principal actor) {
        return service.aufheben(siteId, geraetId, actor.getName());
    }

    /**
     * Recht: {@code freigabe.erteilen}. Die Mindestlast des Motors und die Bestätigung, dass er bei 0 kW sauber
     * abstellt; erst mit einer der beiden Angaben lässt sich ein Motor begrenzen.
     */
    @PutMapping("/api/v1/geraete/{id}/betriebsgrenzen")
    @Recht(value = "freigabe.erteilen", ziel = RechtZiel.GERAET)
    @ModulZiel(ZielArt.ERZEUGER)
    public LeistungsgrenzeDto.Stand betriebsgrenzen(@PathVariable UUID id,
            @RequestBody(required = false) LeistungsgrenzeDto.BetriebsgrenzenAnfrage anfrage, Principal actor) {
        return service.betriebsgrenzen(id, anfrage, actor.getName());
    }
}
