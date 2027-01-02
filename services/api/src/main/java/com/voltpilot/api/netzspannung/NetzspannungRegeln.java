package com.voltpilot.api.netzspannung;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Grenzen und Quellen der Netzspannung (Vertrag {@code docs/contracts/netzspannung-v1.md}); die Grenzen sind an
 * {@code netzspannung-vectors.json} gebunden.
 */
final class NetzspannungRegeln {

    static final int TAKT_S = 60;

    private NetzspannungRegeln() {}

    /** {@code null}: keine Messung. Bewertet wird die ganze Zahl, die das Portal zeigt. */
    static String stufe(Double volt) {
        if (volt == null || volt <= 0 || volt > 500) {
            return null;
        }
        long v = Math.round(volt);
        if (v < 207) return "sehr_niedrig";
        if (v < 218) return "niedrig";
        if (v <= 242) return "normal";
        return v <= 253 ? "hoch" : "sehr_hoch";
    }

    /** Beste zuerst. */
    enum Quelle {
        NETZZAEHLER, HYBRID, SOLAR;

        String wort() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    /** Je Phase L1..L3 die Punkte, die sie tragen können (bei SunSpec Ganzzahl- und Gleitkomma-Modell). */
    record Punkte(List<String> l1, List<String> l2, List<String> l3) {
        List<List<String>> jePhase() {
            return List.of(l1, l2, l3);
        }

        List<String> alle() {
            List<String> out = new ArrayList<>(l1);
            out.addAll(l2);
            out.addAll(l3);
            return out;
        }
    }

    private static final Punkte DEYE_NETZSEITE = new Punkte(List.of("deye.hybrid_3p.grid.grid-l1-voltage"),
            List.of("deye.hybrid_3p.grid.grid-l2-voltage"), List.of("deye.hybrid_3p.grid.grid-l3-voltage"));

    private static final Punkte SHELLY = new Punkte(List.of("shelly.gen2plus.em[*].a_voltage"),
            List.of("shelly.gen2plus.em[*].b_voltage"), List.of("shelly.gen2plus.em[*].c_voltage"));

    private static Punkte sunspec(int ganzzahl, int gleitkomma) {
        return new Punkte(
                List.of("sunspec.model_" + ganzzahl + ".phvpha", "sunspec.model_" + gleitkomma + ".phvpha"),
                List.of("sunspec.model_" + ganzzahl + ".phvphb", "sunspec.model_" + gleitkomma + ".phvphb"),
                List.of("sunspec.model_" + ganzzahl + ".phvphc", "sunspec.model_" + gleitkomma + ".phvphc"));
    }

    /** Die Kanäle, unter denen ein Gerät seine Netzspannung selbst meldet (Geräteprofil, SMA Energy Meter). */
    static final Punkte EIGENE_KANAELE = new Punkte(List.of("grid_voltage_l1_v"), List.of("grid_voltage_l2_v"),
            List.of("grid_voltage_l3_v"));

    /**
     * Die WAGO-Energiekarte 750-495 an Stelle {@code index} im Registerbild. Bei der 750-494 ist die Skala der
     * Spannung im Katalog unbelegt, sie liefert deshalb keine.
     */
    static Punkte wago495(int index) {
        String karte = "wago.pm495.karte[" + index + "].voltage_l";
        return new Punkte(List.of(karte + 1), List.of(karte + 2), List.of(karte + 3));
    }

    /** Wozu die Komponente gehört: {@code null}, wenn ihr Geräteprofil keine Netzspannung liefert. */
    static Punkte punkte(Quelle quelle, Set<String> familien) {
        boolean sunspec = familien.stream().anyMatch(f -> f.startsWith("sunspec"));
        if (quelle == Quelle.NETZZAEHLER) {
            if (familien.contains("shelly_em_triphase") || familien.contains("shelly.gen2plus")) return SHELLY;
            return sunspec ? sunspec(203, 213) : null;
        }
        if (familien.contains("hybrid_3p")) return DEYE_NETZSEITE;
        return sunspec ? sunspec(103, 113) : null;
    }
}
