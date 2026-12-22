package com.voltpilot.api.web;

import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Die Karte „Das Gerät meldet“ einer Komponente. Mandantenschutz wie die Messwerte-API: ein fremdes Gerät ist 404,
 * nie 403. Nur lesend.
 */
@RestController
@RequestMapping("/api/v1/devices/{deviceId}/geraet-meldet")
public class DeviceGeraeteMeldungenController {

    private final GeraeteMeldungenService meldungen;

    public DeviceGeraeteMeldungenController(GeraeteMeldungenService meldungen) {
        this.meldungen = meldungen;
    }

    /**
     * Was der Wechselrichter einer Komponente über seine Stör- und Zustandswörter meldet, in Klartext, mit
     * Zeiträumen der letzten sieben Tage.
     *
     * <p>Recht: {@code messwerte.ansehen}.
     */
    @GetMapping
    public GeraeteMeldungenService.Antwort lesen(@PathVariable UUID deviceId, @RequestParam UUID entityId) {
        return meldungen.lesen(deviceId, entityId);
    }
}
