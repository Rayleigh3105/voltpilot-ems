package com.voltpilot.api.anlagencheck;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Die Gesundheit des Speichers - rein und rahmenfrei: wie viel der eingetragenen Größe noch nutzbar ist und wie
 * sicher der Wert ist. Vertrag und Vektoren: {@code docs/contracts/speicher-gesundheit.md},
 * {@code speicher-gesundheit-vectors.json}.
 *
 * <p>Laden und Entladen werden getrennt gerechnet und geometrisch gemittelt; der angenommene Wirkungsgrad kürzt
 * sich dabei heraus. Das Fenster reicht {@link #FENSTER_MIN_TAGE} Tage zurück, bei Bedarf bis
 * {@link #FENSTER_MAX_TAGE}, bis beide Richtungen {@link #MIN_PUNKTE} Prozentpunkte tragen.
 *
 * <p>Der erste Datentag jeder Box zählt nicht (Einbautag: Energien und Ladestand passen dort nicht zusammen).
 */
public final class SpeicherGesundheitRegel {

    public static final int FENSTER_MIN_TAGE = 30;
    public static final int FENSTER_MAX_TAGE = 90;
    /** 10 Vollzyklen je Richtung. */
    public static final double MIN_PUNKTE = 1000.0;
    /** Schwelle einer arbeitenden Viertelstunde als Anteil der eingetragenen Größe. */
    public static final double SCHWELLE_ANTEIL = 0.01;
    public static final int SICHER_BIS = 3;
    public static final int SPRUENGE_AB = 3;
    public static final int ABFALL_ZUM_VORJAHR = 8;
    public static final int ABFALL_ZUM_QUARTAL = 15;
    /** Bis zu diesem Abstand in Punkten gilt ein früherer Monat als derselbe Stand. */
    public static final int STABIL_BIS = 3;
    private static final double ETA = Math.sqrt(0.92);
    private static final int BLOECKE = 10;

    private SpeicherGesundheitRegel() {
    }

    /** Ein Berliner Tag: je Richtung AC-Energien (kWh) und die Prozentpunkte, beide positiv gezählt. */
    public record Tag(LocalDate tag, double ladeLaden, double ladeEntladen, double ladePunkte,
            double entladeLaden, double entladeEntladen, double entladePunkte, int spruenge) {}

    public enum Zustand { SICHER, UNSICHER, ABFALL, WENIG, PRUEFEN }

    /**
     * @param anteil nutzbare je eingetragene Größe, {@code null} bei {@code WENIG} und {@code PRUEFEN}
     * @param zyklen gesammelte Vollzyklen der knapperen Richtung
     * @param stand letzter Tag mit Messwert im Fenster
     * @param vergleich der frühere Anteil, gegen den {@code ABFALL} gemessen ist
     * @param vorJahr ob {@code vergleich} vom selben Monat des Vorjahres stammt
     * @param stabilSeit erster Monat der ununterbrochenen Reihe auf heutigem Stand
     */
    public record Gesundheit(Zustand zustand, Double anteil, Double kwh, double nennKwh, Integer plusMinus,
            int zyklen, LocalDate stand, boolean springt, Double vergleich, boolean vorJahr, YearMonth stabilSeit,
            List<Monat> verlauf) {}

    /** {@code anteil == null}: in diesem Monat kein sicherer Wert. */
    public record Monat(YearMonth monat, Double anteil) {}

    private record Fenster(List<Tag> tage, double ladePunkte, double entladePunkte) {
        boolean genug() {
            return ladePunkte >= MIN_PUNKTE && entladePunkte >= MIN_PUNKTE;
        }

        int zyklen() {
            return (int) Math.floor(Math.max(0, Math.min(ladePunkte, entladePunkte)) / 100.0);
        }
    }

    private record Wert(double kwh, int plusMinus, boolean springt) {}

    /**
     * @param tage aufsteigend, je Tag höchstens einer
     * @param ersteTage die Tage, die nicht zählen
     * @param heute der Berliner Tag heute - das Fenster endet gestern
     */
    public static Gesundheit gesundheit(List<Tag> tage, Set<LocalDate> ersteTage, double nennKwh, LocalDate heute) {
        List<Tag> zaehlen = tage.stream().filter(t -> !ersteTage.contains(t.tag())).toList();
        YearMonth laufend = YearMonth.from(heute);
        // 24 Monate: der Abfall vergleicht die letzten zwei Monate mit denen des Vorjahres.
        List<Monat> alle = new ArrayList<>();
        for (int i = 24; i >= 1; i--) {
            YearMonth m = laufend.minusMonths(i);
            Double anteil = null;
            if (zaehlen.stream().anyMatch(t -> YearMonth.from(t.tag()).equals(m))) {
                Fenster f = fenster(zaehlen, m.atEndOfMonth());
                Wert w = f.genug() ? wert(f, nennKwh) : null;
                if (w != null && w.plusMinus <= SICHER_BIS && !w.springt && !ueber(w.kwh, nennKwh)) {
                    anteil = w.kwh / nennKwh;
                }
            }
            alle.add(new Monat(m, anteil));
        }
        List<Monat> verlauf = List.copyOf(alle.subList(12, 24));

        Fenster f = fenster(zaehlen, heute.minusDays(1));
        LocalDate stand = f.tage.isEmpty() ? null : f.tage.get(f.tage.size() - 1).tag();
        Wert w = f.genug() ? wert(f, nennKwh) : null;
        if (w == null) {
            return new Gesundheit(Zustand.WENIG, null, null, nennKwh, null, f.zyklen(), stand, false, null, false,
                    null, verlauf);
        }
        if (ueber(w.kwh, nennKwh)) {
            return new Gesundheit(Zustand.PRUEFEN, null, w.kwh, nennKwh, w.plusMinus, f.zyklen(), stand,
                    w.springt, null, false, null, verlauf);
        }
        double anteil = w.kwh / nennKwh;
        if (w.springt || w.plusMinus > SICHER_BIS) {
            return new Gesundheit(Zustand.UNSICHER, anteil, w.kwh, nennKwh, w.plusMinus, f.zyklen(), stand,
                    w.springt, null, false, null, verlauf);
        }
        // Zwei Monate bestätigen den Abfall gegen das Vorjahr.
        Double jetzt1 = alle.get(23).anteil();
        Double jetzt2 = alle.get(22).anteil();
        Double damals1 = alle.get(11).anteil();
        Double damals2 = alle.get(10).anteil();
        if (jetzt1 != null && jetzt2 != null && damals1 != null && damals2 != null
                && faellt(damals1, jetzt1, ABFALL_ZUM_VORJAHR) && faellt(damals2, jetzt2, ABFALL_ZUM_VORJAHR)
                && faellt(damals1, anteil, ABFALL_ZUM_VORJAHR)) {
            return new Gesundheit(Zustand.ABFALL, anteil, w.kwh, nennKwh, w.plusMinus, f.zyklen(), stand, false,
                    damals1, true, null, verlauf);
        }
        List<Double> quartal = alle.subList(21, 24).stream().map(Monat::anteil).filter(a -> a != null).toList();
        if (quartal.size() == 3) {
            double mittel = quartal.stream().mapToDouble(Double::doubleValue).average().orElseThrow();
            if (faellt(mittel, anteil, ABFALL_ZUM_QUARTAL)) {
                return new Gesundheit(Zustand.ABFALL, anteil, w.kwh, nennKwh, w.plusMinus, f.zyklen(), stand, false,
                        mittel, false, null, verlauf);
            }
        }
        YearMonth seit = null;
        int monate = 0;
        for (int i = 23; i >= 12; i--) {
            Double a = alle.get(i).anteil();
            if (a == null || Math.abs(a - anteil) * 100 > STABIL_BIS) {
                break;
            }
            seit = alle.get(i).monat();
            monate++;
        }
        return new Gesundheit(Zustand.SICHER, anteil, w.kwh, nennKwh, w.plusMinus, f.zyklen(), stand, false, null,
                false, monate >= 3 ? seit : null, verlauf);
    }

    /** Erst was gerundet über 100 % liegt, ist mehr als eingetragen. */
    private static boolean ueber(double kwh, double nennKwh) {
        return Math.round(kwh / nennKwh * 100) > 100;
    }

    private static boolean faellt(double vorher, double nachher, int punkte) {
        return Math.round((vorher - nachher) * 100) >= punkte;
    }

    private static Fenster fenster(List<Tag> tage, LocalDate bis) {
        List<Tag> drin = new ArrayList<>();
        double lade = 0;
        double entlade = 0;
        int i = tage.size() - 1;
        while (i >= 0 && tage.get(i).tag().isAfter(bis)) {
            i--;
        }
        for (int laenge = FENSTER_MIN_TAGE; laenge <= FENSTER_MAX_TAGE; laenge++) {
            LocalDate von = bis.minusDays(laenge - 1L);
            while (i >= 0 && !tage.get(i).tag().isBefore(von)) {
                Tag t = tage.get(i--);
                drin.add(0, t);
                lade += t.ladePunkte();
                entlade += t.entladePunkte();
            }
            if (lade >= MIN_PUNKTE && entlade >= MIN_PUNKTE) {
                break;
            }
        }
        return new Fenster(drin, lade, entlade);
    }

    /** {@code null}, wenn eine Richtung keine Bewegung oder keine positive Energie trägt. */
    static Double kwh(List<Tag> tage) {
        double lade = 0;
        double entlade = 0;
        double ladeP = 0;
        double entladeP = 0;
        for (Tag t : tage) {
            lade += ETA * t.ladeLaden() - t.ladeEntladen() / ETA;
            entlade += t.entladeEntladen() / ETA - ETA * t.entladeLaden();
            ladeP += t.ladePunkte();
            entladeP += t.entladePunkte();
        }
        if (!(lade > 0 && entlade > 0 && ladeP > 0 && entladeP > 0)) {
            return null;
        }
        return Math.sqrt(100 * lade / ladeP * 100 * entlade / entladeP);
    }

    /**
     * Die Unsicherheit ist der doppelte Jackknife-Fehler über zusammenhängende Tagesblöcke, mindestens 2 Punkte
     * unter 15 Vollzyklen und 1 Punkt darüber (der Rundungsfehler des Ladestands in ganzen Prozent).
     */
    private static Wert wert(Fenster f, double nennKwh) {
        Double alle = kwh(f.tage);
        int b = Math.min(BLOECKE, f.tage.size());
        if (alle == null || b < 2) {
            return null;
        }
        double[] ohne = new double[b];
        double mittel = 0;
        for (int k = 0; k < b; k++) {
            List<Tag> rest = new ArrayList<>(f.tage);
            rest.subList(k * f.tage.size() / b, (k + 1) * f.tage.size() / b).clear();
            Double x = kwh(rest);
            if (x == null) {
                return null;
            }
            ohne[k] = x;
            mittel += x / b;
        }
        double quadrate = 0;
        for (double x : ohne) {
            quadrate += (x - mittel) * (x - mittel);
        }
        double zweiSigma = 2 * Math.sqrt((b - 1.0) / b * quadrate) / nennKwh * 100;
        int boden = f.zyklen() < 15 ? 2 : 1;
        int spruenge = f.tage.stream().mapToInt(Tag::spruenge).sum();
        return new Wert(alle, Math.max(boden, (int) Math.ceil(zweiSigma)), spruenge >= SPRUENGE_AB);
    }
}
