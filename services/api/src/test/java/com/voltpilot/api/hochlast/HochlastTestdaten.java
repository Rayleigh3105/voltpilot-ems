package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/** Der gemessene Lastgang „institut“ für Tests außerhalb des Pakets: Beginn der Viertelstunde und kW. */
public final class HochlastTestdaten {
    private HochlastTestdaten() {}

    public static Map<Instant, BigDecimal> institut(int jahr) {
        Map<Instant, BigDecimal> werte = new LinkedHashMap<>();
        GemesseneLast.jahr("institut", jahr).forEach(v -> werte.put(v.beginn(), v.kw()));
        return werte;
    }
}
