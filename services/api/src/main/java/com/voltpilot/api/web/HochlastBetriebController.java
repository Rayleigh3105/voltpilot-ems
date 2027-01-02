package com.voltpilot.api.web;

import com.voltpilot.api.hochlast.HochlastBetriebDto;
import com.voltpilot.api.hochlast.HochlastBetriebService;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Das laufende Betriebsmodell „Hochlastzeiten meiden“ und seine Fristen. */
@RestController
@RequestMapping("/api/v1")
public class HochlastBetriebController {

    private final HochlastBetriebService service;

    public HochlastBetriebController(HochlastBetriebService service) {
        this.service = service;
    }

    /** 204, solange das Betriebsmodell an dieser Anlage nicht läuft; 404 für eine Anlage außerhalb der Sicht. */
    @GetMapping("/sites/{siteId}/hochlast-betrieb")
    public ResponseEntity<HochlastBetriebDto.Ansicht> ansicht(@PathVariable UUID siteId) {
        HochlastBetriebDto.Ansicht ansicht = service.ansicht(siteId);
        return ansicht == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(ansicht);
    }

    @GetMapping("/hochlast-fristen")
    public List<HochlastBetriebDto.Frist> fristen() {
        return service.fristen();
    }
}
