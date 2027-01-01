package com.voltpilot.api.wind;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Zwilling des Go-Lesers {@code edge-app/core/internal/windbild} für das Wind-Bild v1
 * ({@code docs/contracts/v2/wind-bild.md}). Beide lesen dieselben Vektoren; hier liegt nur, was der Server braucht:
 * Feldtabelle, Lesen eines Bilds und das Fähigkeitswort.
 */
public final class WindBild {
    /** Nur eine Box mit diesem Wort in supports[] bekommt Wind (edge-supports.md). */
    public static final String FAEHIGKEIT = "wind_bild";
    public static final String SCHLUESSEL_PRAEFIX = "wind.";
    /** Die Anlagenart des Erzeuger-Registerbilds, die nur eine Box mit dem Wort kennt. */
    public static final String ANLAGENART = "wind";

    public static final int BASIS = 4000;
    public static final int KOPF_WOERTER = 10;
    public static final int PARK_START = 4010, PARK_WOERTER = 20;
    public static final int RAD_START = 4030, RAD_BLOCK = 16, MAX_WINDRAEDER = 20;

    public enum Typ {
        U16(1, 0xFFFFL), U32(2, 0xFFFFFFFFL), S32(2, 0x7FFFFFFFL);
        final int woerter;
        final long ungueltig;

        Typ(int woerter, long ungueltig) {
            this.woerter = woerter;
            this.ungueltig = ungueltig;
        }
    }

    /** Ein Feld des Bilds; {@code vokabular} ist null, wo das Feld keins hat. */
    public record Feld(String abschnitt, String name, int versatz, Typ typ, String art, String einheit, double skala,
            int kadenzS, String decktDurch, Set<Long> vokabular, boolean beiAenderung) {
        /** {@code n} zählt die Windräder ab 1; der Park hat keine Nummer. */
        public String punkt(int n) {
            return "park".equals(abschnitt) ? "wind.park." + name : "wind.rad[" + n + "]." + name;
        }

        public String vorlage() {
            return "park".equals(abschnitt) ? "wind.park." + name : "wind.rad[*]." + name;
        }

        int adresse(int n) {
            return "park".equals(abschnitt) ? PARK_START + versatz : RAD_START + RAD_BLOCK * (n - 1) + versatz;
        }
    }

    private static final List<String> PARK_BITS = List.of("werte_gueltig", "energie_gueltig",
            "vorgabe_netzbetreiber_gueltig", "vorgabe_direktvermarkter_gueltig");
    private static final List<String> RAD_BITS = List.of("werte_gueltig", "zustand_gueltig", "stoerung_gueltig",
            "energie_gueltig");
    private static final int RAD_BIT_WORT = 11;
    /** 0 ist absichtlich kein Zustand: ein genullter Block liest sich nie als einer. */
    private static final Set<Long> ZUSTAENDE = Set.of(1L, 2L, 3L, 4L, 5L, 6L, 7L);
    private static final Set<Long> GRUENDE = Set.of(0L, 1L, 2L, 3L, 4L, 5L, 6L, 7L);

    /** Die eine Feldtabelle, in der Reihenfolge der Vektordatei. */
    public static final List<Feld> FELDER = List.of(
            new Feld("park", "leistung", 0, Typ.S32, "gauge", "W", 1, 60, "werte_gueltig", null, false),
            new Feld("park", "moegliche_leistung", 2, Typ.U32, "gauge", "W", 1, 60, "werte_gueltig", null, false),
            new Feld("park", "wind", 4, Typ.U16, "gauge", "m/s", 0.1, 60, "werte_gueltig", null, false),
            new Feld("park", "vorgabe_netzbetreiber", 5, Typ.U16, "gauge", "%", 0.1, 60,
                    "vorgabe_netzbetreiber_gueltig", null, false),
            new Feld("park", "vorgabe_direktvermarkter", 6, Typ.U16, "gauge", "%", 0.1, 60,
                    "vorgabe_direktvermarkter_gueltig", null, false),
            new Feld("park", "energie", 8, Typ.U32, "counter", "kWh", 10, 300, "energie_gueltig", null, false),
            new Feld("rad", "leistung", 0, Typ.S32, "gauge", "W", 1, 60, "werte_gueltig", null, false),
            new Feld("rad", "moegliche_leistung", 2, Typ.U32, "gauge", "W", 1, 60, "werte_gueltig", null, false),
            new Feld("rad", "wind", 4, Typ.U16, "gauge", "m/s", 0.1, 60, "werte_gueltig", null, false),
            new Feld("rad", "zustand", 5, Typ.U16, "state", null, 1, 60, "zustand_gueltig", ZUSTAENDE, true),
            new Feld("rad", "stoerung", 6, Typ.U32, "state", null, 1, 60, "stoerung_gueltig", null, true),
            new Feld("rad", "energie", 8, Typ.U32, "counter", "kWh", 10, 300, "energie_gueltig", null, false),
            new Feld("rad", "grund", 10, Typ.U16, "state", null, 1, 300, "zustand_gueltig", GRUENDE, true));

    /** Die Antwort einer Anfrage: die Wörter ab {@code ab}. */
    public record Segment(int ab, int[] woerter) {}

    public record Kopf(int versionHaupt, int versionNeben, int windraeder, int herzschlag) {}

    /** Ein Wert: {@code roh} null heißt unbekannt (Grund). */
    public record Wert(String punkt, Long roh, String grund) {}

    /** {@code grund} null heißt lesbar. */
    public record Lesung(String grund, Kopf kopf, List<Wert> werte) {}

    private WindBild() {}

    private static Integer wortAn(List<Segment> segs, int adr) {
        for (Segment s : segs) {
            if (adr >= s.ab() && adr < s.ab() + s.woerter().length) return s.woerter()[adr - s.ab()];
        }
        return null;
    }

    private static boolean hat(List<Segment> segs, int ab, int n) {
        for (int a = ab; a < ab + n; a++) if (wortAn(segs, a) == null) return false;
        return true;
    }

    private static int w(List<Segment> segs, int adr) {
        Integer x = wortAn(segs, adr);
        return x == null ? 0 : x;
    }

    private static Lesung nicht(String grund, Kopf kopf) {
        return new Lesung(grund, kopf, List.of());
    }

    /** Beurteilt Rohwörter in der Reihenfolge des Vertrags §8; nie ein halbes Bild. */
    public static Lesung lies(List<Segment> segs) {
        if (!hat(segs, BASIS, KOPF_WOERTER)) return nicht("zu_wenig_woerter", null);
        if (w(segs, BASIS) != 0x5650 || w(segs, BASIS + 1) != 0x5749) return nicht("signatur_fremd", null);
        int version = w(segs, BASIS + 4);
        if (version >> 8 != 1) return nicht("version_fremd", null);
        if (w(segs, BASIS + 2) != 0x0102 || w(segs, BASIS + 3) != 0x0304) return nicht("wortfolge_falsch", null);
        int n = w(segs, BASIS + 5);
        if (n > MAX_WINDRAEDER) return nicht("anzahl_ungueltig", null);
        Kopf kopf = new Kopf(version >> 8, version & 0xFF, n, w(segs, BASIS + 8));
        if (!hat(segs, BASIS, KOPF_WOERTER + PARK_WOERTER) || !hat(segs, RAD_START, RAD_BLOCK * n)) {
            return nicht("zu_wenig_woerter", kopf);
        }
        List<Wert> werte = new ArrayList<>();
        for (Feld f : FELDER) if (f.abschnitt().equals("park")) werte.add(lies1(segs, f, 0));
        for (int k = 1; k <= n; k++) {
            for (Feld f : FELDER) if (f.abschnitt().equals("rad")) werte.add(lies1(segs, f, k));
        }
        return new Lesung(null, kopf, werte);
    }

    private static Wert lies1(List<Segment> segs, Feld f, int n) {
        long roh = 0;
        for (int i = 0; i < f.typ().woerter; i++) roh = roh << 16 | w(segs, f.adresse(n) + i);
        if (f.typ() == Typ.S32 && roh >= 1L << 31) roh -= 1L << 32;
        boolean park = f.abschnitt().equals("park");
        int bitWort = park ? w(segs, BASIS + 9) : w(segs, RAD_START + RAD_BLOCK * (n - 1) + RAD_BIT_WORT);
        int bit = (park ? PARK_BITS : RAD_BITS).indexOf(f.decktDurch());
        String grund = null;
        // Ein Gültig-Wort auf dem Typ-Maximum deckt nichts.
        if (bitWort == 0xFFFF || ((bitWort >> bit) & 1) == 0) grund = "gueltigkeit";
        else if (roh == f.typ().ungueltig) grund = "ungueltig";
        else if (f.vokabular() != null && !f.vokabular().contains(roh)) grund = "fremd";
        return new Wert(f.punkt(n), grund == null ? roh : null, grund);
    }

    /** Die Wörter der Zustände und Gründe, wie die Vektordatei sie nennt. */
    public static final Map<Long, String> ZUSTAND_WOERTER = Map.of(1L, "laeuft", 2L, "wartet_auf_wind",
            3L, "begrenzt", 4L, "wartung", 5L, "geplanter_halt", 6L, "stoerung", 7L, "keine_daten");
    public static final Map<Long, String> GRUND_WOERTER = Map.of(0L, "keiner", 1L, "schattenwurf",
            2L, "fledermaus", 3L, "eis", 4L, "sturm", 5L, "netzbetreiber", 6L, "direktvermarkter", 7L, "sonstiger");
}
