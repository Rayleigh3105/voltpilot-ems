package com.voltpilot.api.strings;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Die Regeln für „Strings und Anomalien“ (docs/contracts/v2/string-befund.md), ohne Datenbank und ohne Uhr; die
 * Vektoren in {@code string-befund-vectors.json} liest {@code StringRegelTest}.
 *
 * <p>Verglichen wird nie ein Eingang mit einem anderen, sondern mit seinem eigenen üblichen Anteil an der Summe: nur
 * so bleibt ein Ost-West-Dach still. Ein Fenster ist eine Zuordnung Eingang → mittlere Leistung in kW; ein Eingang
 * ohne Messwert fehlt darin und ist nie 0.
 */
public final class StringRegel {

    /** Genug Sonne: die Summe aller Eingänge erreicht diesen Teil der höchsten Summe des Lernzeitraums. */
    public static final double SONNE_ANTEIL = 0.2;
    public static final double SONNE_MIN_KW = 0.5;
    /** Ein Tag zählt erst mit so viel Zeit bei genug Sonne. */
    public static final int TAG_MIN_MINUTEN = 60;
    public static final int LERN_TAGE = 14;
    public static final int LERN_MIN_TAGE = 7;
    /** Darunter ist ein Eingang nicht belegt. */
    public static final double BELEGT_AB = 0.03;
    public static final int SCHWACH_TAGE = 3;
    public static final double SCHWACH_UNTER = 0.8;
    public static final double ERHOLT_AB = 0.9;
    /** Tot: so viele Fenster in Folge unter {@link #TOT_UNTER} der erwarteten Leistung. */
    public static final int TOT_FENSTER = 3;
    public static final double TOT_UNTER = 0.02;
    public static final double TOT_ERWARTET_MIN_KW = 0.1;
    public static final double LEBT_AB = 0.2;

    private StringRegel() {
    }

    /** Die Energie je Eingang (Summe der Fensterleistungen) über die Fenster eines Tages mit genug Sonne. */
    public record Tag(LocalDate datum, Map<Integer, Double> energie, int fenster, double maxKw) {
        public boolean gueltig() {
            return fenster > 0;
        }
    }

    /** Ein schwacher Eingang: wie viel weniger (0..1) und seit welchem Tag ununterbrochen. */
    public record Schwach(double defizit, LocalDate seit) {
    }

    /**
     * Ein Tag aus seinen Fenstern. Ein Fenster zählt nur, wenn jeder an diesem Tag gemeldete Eingang darin einen Wert
     * hat und die Summe für {@link #SONNE_ANTEIL} der höchsten Summe reicht.
     */
    public static Tag tag(LocalDate datum, List<Map<Integer, Double>> fenster, double bezugMaxKw, int fensterMinuten) {
        Set<Integer> eingaenge = new TreeSet<>();
        double max = 0;
        for (Map<Integer, Double> f : fenster) {
            eingaenge.addAll(f.keySet());
        }
        for (Map<Integer, Double> f : fenster) {
            if (f.keySet().containsAll(eingaenge)) {
                max = Math.max(max, summe(f));
            }
        }
        double schwelle = sonneAb(Math.max(bezugMaxKw, max));
        Map<Integer, Double> energie = new TreeMap<>();
        int zahl = 0;
        for (Map<Integer, Double> f : fenster) {
            if (f.isEmpty() || !f.keySet().containsAll(eingaenge) || summe(f) < schwelle) {
                continue;
            }
            f.forEach((e, kw) -> energie.merge(e, Math.max(0, kw), Double::sum));
            zahl++;
        }
        if (zahl * fensterMinuten < TAG_MIN_MINUTEN) {
            return new Tag(datum, Map.of(), 0, max);
        }
        return new Tag(datum, energie, zahl, max);
    }

    /**
     * Der übliche Anteil je belegtem Eingang: der Median der Tagesanteile. Leer, solange weniger als
     * {@code mindestTage} Tage vorliegen.
     */
    public static Map<Integer, Double> anteile(List<Tag> lern, int mindestTage) {
        List<Tag> gueltig = lern.stream().filter(Tag::gueltig).toList();
        Map<Integer, Double> out = new TreeMap<>();
        if (gueltig.size() < Math.max(1, mindestTage)) {
            return out;
        }
        Map<Integer, List<Double>> je = new TreeMap<>();
        for (Tag t : gueltig) {
            double s = summe(t.energie());
            if (s <= 0) {
                continue;
            }
            t.energie().forEach((e, kwh) -> je.computeIfAbsent(e, k -> new ArrayList<>()).add(kwh / s));
        }
        je.forEach((e, l) -> {
            double m = median(l);
            if (m >= BELEGT_AB) {
                out.put(e, m);
            }
        });
        return out;
    }

    /**
     * Wie ein Eingang an diesem Tag gegen die anderen steht, gemessen an den üblichen Anteilen: 1 ist wie immer, 0,62
     * heißt 38 % weniger. Vergleich ist der mittlere Wert (Median) der anderen; mit nur einem Eingang gibt es keinen.
     */
    public static Map<Integer, Double> verhaeltnisse(Map<Integer, Double> werte, Map<Integer, Double> anteile) {
        Map<Integer, Double> je = new LinkedHashMap<>();
        anteile.forEach((e, a) -> {
            Double w = werte.get(e);
            if (w != null) {
                je.put(e, w / a);
            }
        });
        Map<Integer, Double> out = new TreeMap<>();
        for (var x : je.entrySet()) {
            List<Double> andere = je.entrySet().stream().filter(y -> !y.getKey().equals(x.getKey()))
                    .map(Map.Entry::getValue).toList();
            if (andere.isEmpty()) {
                continue;
            }
            double m = median(andere);
            if (m > 0) {
                out.put(x.getKey(), x.getValue() / m);
            }
        }
        return out;
    }

    /**
     * Schwach ist ein Eingang, der an den letzten {@link #SCHWACH_TAGE} gültigen Tagen unter {@link #SCHWACH_UNTER}
     * liegt. {@code tage} ist aufsteigend sortiert und darf länger sein; {@code seit} läuft so weit zurück, wie die
     * Strecke reicht.
     */
    public static Map<Integer, Schwach> schwach(List<Tag> tage, Map<Integer, Double> anteile) {
        List<Tag> gueltig = tage.stream().filter(Tag::gueltig).toList();
        Map<Integer, Schwach> out = new TreeMap<>();
        if (gueltig.size() < SCHWACH_TAGE) {
            return out;
        }
        List<Map<Integer, Double>> verh = gueltig.stream().map(t -> verhaeltnisse(t.energie(), anteile)).toList();
        for (Integer e : anteile.keySet()) {
            int i = verh.size() - 1;
            while (i >= 0 && verh.get(i).containsKey(e) && verh.get(i).get(e) < SCHWACH_UNTER) {
                i--;
            }
            int strecke = verh.size() - 1 - i;
            if (strecke < SCHWACH_TAGE) {
                continue;
            }
            List<Double> letzte = new ArrayList<>();
            for (int k = verh.size() - SCHWACH_TAGE; k < verh.size(); k++) {
                letzte.add(verh.get(k).get(e));
            }
            out.put(e, new Schwach(1 - median(letzte), gueltig.get(i + 1).datum()));
        }
        return out;
    }

    /**
     * Tote Eingänge in den letzten Fenstern: belegt, die anderen liefern bei genug Sonne, und der Eingang misst in
     * jedem Fenster unter {@link #TOT_UNTER} dessen, was er nach seinem Anteil liefern müsste.
     */
    public static Set<Integer> tot(List<Map<Integer, Double>> fenster, Map<Integer, Double> anteile, double bezugMaxKw) {
        Set<Integer> out = new TreeSet<>();
        if (fenster.size() < TOT_FENSTER) {
            return out;
        }
        for (Integer e : anteile.keySet()) {
            boolean tot = true;
            for (Map<Integer, Double> f : fenster.subList(fenster.size() - TOT_FENSTER, fenster.size())) {
                Double erwartet = erwartet(f, anteile, e, bezugMaxKw);
                Double ist = f.get(e);
                if (erwartet == null || ist == null || ist > TOT_UNTER * erwartet) {
                    tot = false;
                    break;
                }
            }
            if (tot) {
                out.add(e);
            }
        }
        return out;
    }

    /** Liefert der Eingang in einem der letzten Fenster mit genug Sonne wieder? */
    public static boolean lebtWieder(List<Map<Integer, Double>> fenster, Map<Integer, Double> anteile, int eingang,
            double bezugMaxKw) {
        for (Map<Integer, Double> f : fenster) {
            Double erwartet = erwartet(f, anteile, eingang, bezugMaxKw);
            Double ist = f.get(eingang);
            if (erwartet != null && ist != null && ist >= LEBT_AB * erwartet) {
                return true;
            }
        }
        return false;
    }

    /** Die erwartete Leistung eines Eingangs aus den anderen; {@code null} ohne genug Sonne oder ohne Vergleich. */
    private static Double erwartet(Map<Integer, Double> fenster, Map<Integer, Double> anteile, int eingang,
            double bezugMaxKw) {
        List<Double> andere = new ArrayList<>();
        double summeAndere = 0;
        for (var a : anteile.entrySet()) {
            Double w = fenster.get(a.getKey());
            if (a.getKey() != eingang && w != null) {
                andere.add(w / a.getValue());
                summeAndere += w;
            }
        }
        Double anteil = anteile.get(eingang);
        if (anteil == null || andere.isEmpty() || summeAndere < sonneAb(bezugMaxKw)) {
            return null;
        }
        double erwartet = anteil * median(andere);
        return erwartet >= TOT_ERWARTET_MIN_KW ? erwartet : null;
    }

    public static double sonneAb(double bezugMaxKw) {
        return Math.max(SONNE_MIN_KW, SONNE_ANTEIL * bezugMaxKw);
    }

    private static double summe(Map<Integer, Double> m) {
        double s = 0;
        for (double v : m.values()) {
            s += v;
        }
        return s;
    }

    static double median(List<Double> l) {
        double[] a = l.stream().mapToDouble(Double::doubleValue).sorted().toArray();
        int n = a.length;
        return n % 2 == 1 ? a[n / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
    }
}
