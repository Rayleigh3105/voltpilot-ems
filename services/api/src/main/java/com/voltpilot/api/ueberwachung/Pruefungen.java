package com.voltpilot.api.ueberwachung;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Welche abschaltbaren Prüfungen laufen - dieselben Schalter, an denen ihre Läufer hängen. Ein Ereignis, dessen
 * Prüfung aus ist, gilt nicht als verfügbar: es stünde sonst auf „an“ und meldete nie.
 */
@Component
public class Pruefungen {

    private final Map<String, Boolean> laeuft = new LinkedHashMap<>();

    public Pruefungen(@Value("${voltpilot.pv-befund.enabled:true}") boolean pv,
            @Value("${voltpilot.strings.enabled:true}") boolean strings,
            @Value("${voltpilot.biogas-befund.enabled:true}") boolean biogas,
            @Value("${voltpilot.geraete-stoerung.enabled:true}") boolean geraete) {
        laeuft.put("pv_befund", pv);
        laeuft.put("string_befund", strings);
        laeuft.put("biogas_befund", biogas);
        laeuft.put("geraet_meldet", geraete);
    }

    /** Je Leserart, die eine abschaltbare Prüfung liest, ob diese läuft. */
    Map<String, Boolean> abschaltbare() {
        return laeuft;
    }

    boolean verfuegbar(WerteKatalog.Eintrag eintrag) {
        return laeuft.getOrDefault(eintrag.leser().art(), true);
    }
}
