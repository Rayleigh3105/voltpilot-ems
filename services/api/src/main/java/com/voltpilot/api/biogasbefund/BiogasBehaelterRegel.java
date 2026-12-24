package com.voltpilot.api.biogasbefund;

import com.voltpilot.api.biogasbefund.BiogasBefundRegel.Grund;
import java.util.List;

/**
 * Die Regeln der Stufe 2 der Biogas-Befunde (VOE-293 Teil behaelter-antriebe), rein: keine Datenbank, keine Uhr.
 * Behälter zu warm oder zu kalt gegen den üblichen Bereich der eigenen letzten sieben Tage, Rührwerk oder Pumpe gestört
 * oder länger aus als sonst, Behälter fast voll. Die Vektoren stehen in {@code docs/contracts/biogas-befund-vectors.json}
 * ({@code BiogasBefundRegelTest}). Wer nicht urteilen kann, sagt es mit einem {@link Grund}: ein unbekannter Wert ist
 * keine Null, und was VoltPilot noch lernt (Probewoche), ist kein Befund. Die Regeln lesen nur; kein Wert geht an einen
 * Antrieb zurück.
 */
public final class BiogasBehaelterRegel {

    private BiogasBehaelterRegel() {
    }

    /** So viele Minuten hintereinander muss die Temperatur außerhalb stehen („2 h"). */
    public static final int TEMPERATUR_MINUTEN = 120;
    /** Von {@link #TEMPERATUR_MINUTEN} Minuten müssen mindestens so viele einen Wert haben, sonst ist es eine Datenlücke. */
    public static final int TEMPERATUR_MINDEST_WERTE = 100;
    /**
     * Der Fühler löst 0,1 °C auf und ein geregelter Fermenter hält die Temperatur oft auf ein Zehntel genau: ohne
     * Spielraum wäre der übliche Bereich eine Linie. Außerhalb heißt deshalb mehr als so viel Kelvin neben dem Bereich.
     */
    public static final double TEMPERATUR_SPIELRAUM_K = 0.5;
    /** Wie lange VoltPilot lernt, bevor es die Temperatur eines Behälters bewertet (die Probewoche). */
    public static final int LERNEN_TAGE = 7;
    /** Wie viele Minuten hintereinander ein Antrieb in Störung sein muss. */
    public static final int STOERUNG_MINUTEN = 5;
    /** Ein Stillstand unter so vielen Minuten ist nie „länger als sonst“. */
    public static final int STILLSTAND_MINDEST_MIN = 30;
    /** Länger als dieser Faktor mal der längste Stillstand der letzten sieben Tage ist „länger als sonst“. */
    public static final double STILLSTAND_FAKTOR = 1.5;
    /** So viele abgeschlossene Stillstände braucht es, um zu wissen, was „sonst“ ist. */
    public static final int STILLSTAENDE_MINDEST = 3;
    /** Ab diesem Füllstand (%) ist ein Behälter fast voll. */
    public static final double VOLL_PROZENT = 95;
    /** Ein offener Befund schließt erst unter diesem Füllstand (%). */
    public static final double VOLL_SCHLIESSEN_PROZENT = 92;
    /** Voll in weniger als so vielen Tagen bei gleichem Anstieg ist ein Hinweis. */
    public static final int VOLL_IN_TAGE = 28;
    /** Ein offener Befund schließt erst, wenn „voll in“ mindestens so viele Tage entfernt ist. */
    public static final int VOLL_IN_SCHLIESSEN_TAGE = 32;

    /** Zustände eines Antriebs im Biogas-Bild. */
    static final int AUS = 0, LAEUFT = 1, PAUSE = 2, STOERUNG = 3, HAND = 4;

    /** Der übliche Bereich der letzten sieben Tage (5. bis 95. Perzentil); {@code null} = VoltPilot lernt noch. */
    public record Bereich(double von, double bis) {}

    public record TemperaturUrteil(Grund grund, boolean warm, boolean kalt) {
        static TemperaturUrteil nicht(Grund g) {
            return new TemperaturUrteil(g, false, false);
        }
    }

    /**
     * @param minuten  Temperatur am Ende der letzten {@link #TEMPERATUR_MINUTEN} Minuten, älteste zuerst, {@code null} = fehlt
     * @param bereich  der übliche Bereich; {@code null}, solange die Probewoche läuft oder zu wenig Werte vorliegen
     * @param offenWarm ein Befund „zu warm“ dieses Behälters ist offen; {@code offenKalt} entsprechend
     */
    public static TemperaturUrteil temperatur(boolean lageAktuell, List<Double> minuten, Bereich bereich,
            boolean offenWarm, boolean offenKalt) {
        if (!lageAktuell) {
            return TemperaturUrteil.nicht(Grund.LAGE);
        }
        if (bereich == null) {
            return TemperaturUrteil.nicht(Grund.LERNT);
        }
        List<Double> reihe = minuten == null ? List.of() : minuten;
        Double jetzt = null;
        for (int i = reihe.size() - 1; i >= Math.max(0, reihe.size() - 3) && jetzt == null; i--) {
            jetzt = reihe.get(i);
        }
        if (jetzt == null) {
            return TemperaturUrteil.nicht(Grund.DATEN);
        }
        double hoch = bereich.bis() + TEMPERATUR_SPIELRAUM_K;
        double tief = bereich.von() - TEMPERATUR_SPIELRAUM_K;
        if (offenWarm || offenKalt) {
            // Ein offener Befund endet beim ersten Wert zurück im Bereich und bleibt sonst stehen.
            boolean warm = offenWarm && jetzt > bereich.bis();
            boolean kalt = offenKalt && jetzt < bereich.von();
            return new TemperaturUrteil(null, warm, kalt);
        }
        List<Double> werte = reihe.stream().filter(v -> v != null).toList();
        if (reihe.size() < TEMPERATUR_MINUTEN || werte.size() < TEMPERATUR_MINDEST_WERTE) {
            return TemperaturUrteil.nicht(Grund.DATEN);
        }
        return new TemperaturUrteil(null, werte.stream().allMatch(v -> v > hoch), werte.stream().allMatch(v -> v < tief));
    }

    public record StoerungUrteil(Grund grund, boolean gestoert) {}

    /**
     * Ein Rührwerk oder eine Pumpe meldet {@link #STOERUNG_MINUTEN} Minuten hintereinander Störung.
     *
     * @param minuten Zustand am Ende der letzten {@link #STOERUNG_MINUTEN} Minuten, älteste zuerst, {@code null} = fehlt
     */
    public static StoerungUrteil stoerung(boolean lageAktuell, List<Integer> minuten, boolean offen) {
        if (!lageAktuell) {
            return new StoerungUrteil(Grund.LAGE, false);
        }
        if (minuten == null || minuten.isEmpty() || minuten.get(minuten.size() - 1) == null) {
            return new StoerungUrteil(Grund.DATEN, false);
        }
        int jetzt = minuten.get(minuten.size() - 1);
        if (jetzt != STOERUNG) {
            return new StoerungUrteil(null, false);
        }
        if (offen) {
            return new StoerungUrteil(null, true);
        }
        List<Integer> letzte = minuten.subList(Math.max(0, minuten.size() - STOERUNG_MINUTEN), minuten.size());
        if (letzte.size() < STOERUNG_MINUTEN || letzte.stream().anyMatch(z -> z == null)) {
            return new StoerungUrteil(Grund.DATEN, false);
        }
        return new StoerungUrteil(null, letzte.stream().allMatch(z -> z == STOERUNG));
    }

    /**
     * Was VoltPilot über die Stillstände eines Antriebs in den letzten sieben Tagen weiß.
     *
     * @param zustand       der jüngste Zustand, {@code null} = unbekannt
     * @param aktuellMin    wie lange der Antrieb schon aus oder in der Pause ist; {@code null}, wenn er es nicht ist
     * @param laengsteMin   der längste abgeschlossene Stillstand; {@code null} ohne einen
     * @param abgeschlossen Zahl der abgeschlossenen Stillstände
     * @param gelernt       die Messreihe ist mindestens {@link #LERNEN_TAGE} Tage alt
     */
    public record Stillstand(Integer zustand, Integer aktuellMin, Integer laengsteMin, int abgeschlossen,
            boolean gelernt) {}

    public record StillstandUrteil(Grund grund, boolean stehtLang, Integer minuten, Integer laengsteMin) {
        static StillstandUrteil nicht(Grund g) {
            return new StillstandUrteil(g, false, null, null);
        }
    }

    /**
     * Ein Antrieb steht länger als sonst: aus oder in der Pause, mindestens {@link #STILLSTAND_MINDEST_MIN} Minuten und
     * mehr als {@link #STILLSTAND_FAKTOR} mal der längste Stillstand der letzten sieben Tage. Läuft er, endet der
     * Befund; bei Störung gilt der Befund „gestört“, bei Handbetrieb wird nicht bewertet.
     */
    public static StillstandUrteil stehtLang(boolean lageAktuell, Stillstand s) {
        if (!lageAktuell) {
            return StillstandUrteil.nicht(Grund.LAGE);
        }
        if (s.zustand() == null) {
            return StillstandUrteil.nicht(Grund.DATEN);
        }
        if (s.zustand() == HAND) {
            return StillstandUrteil.nicht(Grund.HAND);
        }
        if (s.zustand() != AUS && s.zustand() != PAUSE) {
            return new StillstandUrteil(null, false, null, null);
        }
        if (!s.gelernt() || s.abgeschlossen() < STILLSTAENDE_MINDEST || s.laengsteMin() == null) {
            return StillstandUrteil.nicht(Grund.LERNT);
        }
        if (s.aktuellMin() == null) {
            return StillstandUrteil.nicht(Grund.DATEN);
        }
        boolean lang = s.aktuellMin() >= STILLSTAND_MINDEST_MIN && s.aktuellMin() > STILLSTAND_FAKTOR * s.laengsteMin();
        return new StillstandUrteil(null, lang, s.aktuellMin(), s.laengsteMin());
    }

    /**
     * @param fuellstand   aktueller Füllstand in %, {@code null} = unbekannt
     * @param anstiegProTag Prozentpunkte je Tag aus den letzten sieben Tagen; {@code null} = nicht zu sagen (Probewoche oder zu wenig Werte)
     */
    public record Fuellung(Double fuellstand, Double anstiegProTag, boolean offen) {}

    public record VollUrteil(Grund grund, boolean fastVoll, Integer vollInTagen) {}

    /** Behälter fast voll: ab {@link #VOLL_PROZENT} oder voll in weniger als {@link #VOLL_IN_TAGE} Tagen; Füllstände sind ungenau, „voll in“ heißt immer „etwa“. */
    public static VollUrteil fastVoll(boolean lageAktuell, Fuellung f) {
        if (!lageAktuell) {
            return new VollUrteil(Grund.LAGE, false, null);
        }
        if (f.fuellstand() == null) {
            return new VollUrteil(Grund.DATEN, false, null);
        }
        Integer tage = f.anstiegProTag() == null || f.anstiegProTag() <= 0 || f.fuellstand() >= 100 ? null
                : (int) Math.ceil((100 - f.fuellstand()) / f.anstiegProTag());
        if (f.fuellstand() >= (f.offen() ? VOLL_SCHLIESSEN_PROZENT : VOLL_PROZENT)) {
            return new VollUrteil(null, true, tage);
        }
        int grenze = f.offen() ? VOLL_IN_SCHLIESSEN_TAGE : VOLL_IN_TAGE;
        boolean bald = tage != null && tage < grenze;
        return new VollUrteil(null, bald, bald ? tage : null);
    }
}
