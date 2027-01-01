package com.voltpilot.api.netzspannung;

import com.voltpilot.api.measurement.MeasurementSelectionService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Legt je Anlage die Spannungspunkte der besten Quelle in den Messplan - nur lesend, je Minute, unter der weichen
 * Grenze der Box. Eine Abwahl von Hand bleibt stehen.
 */
@Service
class NetzspannungMessplan {

    static final String AKTEUR = "system:netzspannung";

    private static final Logger log = LoggerFactory.getLogger(NetzspannungMessplan.class);

    private final NetzspannungRepository repo;
    private final NetzspannungQuellen quellen;
    private final MeasurementSelectionService selections;
    private final boolean bestand;

    NetzspannungMessplan(NetzspannungRepository repo, NetzspannungQuellen quellen,
            MeasurementSelectionService selections,
            @Value("${voltpilot.netzspannung.bestand-einschalten:false}") boolean bestand) {
        this.repo = repo;
        this.quellen = quellen;
        this.selections = selections;
        this.bestand = bestand;
    }

    /** Der Kundenbereich im {@code TenantContext}; wirft nie je Anlage. */
    void abgleichen() {
        for (UUID siteId : repo.anlagen(bestand)) {
            try {
                List<NetzspannungQuellen.Lieferant> lieferanten = quellen.der(siteId);
                if (lieferanten.isEmpty()) {
                    continue;
                }
                // Jede Quelle, nicht nur die beste: auch eine frühere beste behält sonst ihre abgelehnte Hälfte.
                lieferanten.forEach(l -> selections.ohneTreiberAbwaehlen(l.deviceId(), l.entityId(), AKTEUR));
                var beste = lieferanten.get(0);
                Map<String, Integer> punkte = new LinkedHashMap<>();
                beste.punkte().alle().forEach(p -> punkte.put(p, NetzspannungRegeln.TAKT_S));
                var ergebnis = selections.eingaengeErgaenzen(beste.deviceId(), beste.entityId(), punkte, AKTEUR);
                if (ergebnis.ausgefuehrt() || !ergebnis.ausgelassen().isEmpty()) {
                    log.info("Netzspannung: Messplan {}: {}", beste.entityId(), ergebnis);
                }
            } catch (RuntimeException e) {
                log.warn("Netzspannung: Messplan für Anlage {} nicht abgeglichen: {}", siteId, e.toString());
            }
        }
    }
}
