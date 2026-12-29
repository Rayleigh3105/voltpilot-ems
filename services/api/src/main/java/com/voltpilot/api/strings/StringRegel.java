package com.voltpilot.api.strings;

import com.voltpilot.api.pvbefund.PvBefundRegel;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;

/**
 * Die Regeln für „Strings und Anomalien“ (docs/contracts/v2/string-befund.md), ohne Datenbank und ohne Uhr; die
 * Vektoren in {@code string-befund-vectors.json} liest {@code StringRegelTest}.
 *
 * <p>Ein Eingang wird gegen seinen eigenen gelernten Anteil bewertet, bei Leistung, Strom und Spannung: nur so
 * bleiben ein Ost-West-Dach und verschieden lange Strings still. Sofort gilt nur, was ohne Lernen eindeutig ist (kein
 * Strom, keine Spannung). Ein Wert, den ein Eingang nicht liefert, fehlt und ist nie 0.
 */
public final class StringRegel {

    /**
     * Genug Sonne: die Summe aller Eingänge erreicht diesen Teil der Nennleistung; ohne bekannte Nennleistung der
     * höchsten gesehenen Summe.
     */
    public static final double SONNE_ANTEIL = 0.2;
    public static final double SONNE_MIN_KW = 0.5;
    /** Ein Tag zählt erst mit so viel Zeit bei genug Sonne. */
    public static final int TAG_MIN_MINUTEN = 60;
    public static final int LERN_TAGE = 14;
    public static final int LERN_MIN_TAGE = 7;
    /** Darunter ist ein Eingang nicht belegt. */
    public static final double BELEGT_AB = 0.03;
    public static final int SCHWACH_TAGE = 3;
    /** Strom: unter diesem Teil des Gelernten gilt er als niedrig, ab {@link #STROM_ERHOLT_AB} wieder als gut. */
    public static final double STROM_UNTER = 0.8;
    public static final double STROM_ERHOLT_AB = 0.9;
    /** Spannung: mehr als 4 % unter dem Gelernten ist niedrig; darunter zählt auch „normale Spannung“ nicht mehr. */
    public static final double SPANNUNG_UNTER = 0.96;
    public static final double SPANNUNG_ERHOLT_AB = 0.98;
    /** Sofort: so viele Fenster in Folge. */
    public static final int SOFORT_FENSTER = 3;
    /** Darunter fließt an einem Eingang kein Strom. */
    public static final double OHNE_STROM_A = 0.1;
    /** So viel Strom müssen die anderen führen, damit „kein Strom“ etwas sagt. */
    public static final double ANDERE_AB_A = 1.0;
    /** Unter diesem Teil der Spannung der anderen ist es keine Spannung mehr. */
    public static final double KURZ_UNTER = 0.1;
    public static final double ERWARTET_MIN_KW = 0.1;
    public static final double LEBT_AB = 0.2;
    /** So oft werden Tagesfaktor und Eingangsanteil gegeneinander nachgerechnet, bis beide stehen. */
    private static final int ANTEIL_RUNDEN = 20;

    private StringRegel() {
    }

    /** Arten eines Befunds: {@link #OFFEN} und {@link #KURZ} sofort, {@link #STROM} und {@link #SPANNUNG} nach Tagen. */
    public static final String OFFEN = "offen";
    public static final String KURZ = "kurzschluss";
    public static final String STROM = "strom";
    public static final String SPANNUNG = "spannung";

    public static boolean ausfall(String art) {
        return OFFEN.equals(art) || KURZ.equals(art);
    }

    /** Ein Zeitfenster: kW, Volt und Ampere je Eingang; ein Eingang ohne Wert fehlt in der jeweiligen Zuordnung. */
    public record Fenster(Map<Integer, Double> kw, Map<Integer, Double> u, Map<Integer, Double> i) {}

    /**
     * Die Summen je Eingang über die Fenster eines Tages mit genug Sonne: Leistung, Strom, Spannung. {@code strom} und
     * {@code spannung} sind {@code null}, wo eine ältere Zeile sie noch nicht kennt.
     */
    public record Tag(LocalDate datum, Map<Integer, Double> energie, Map<Integer, Double> strom,
            Map<Integer, Double> spannung, int fenster, double maxKw) {
        public boolean gueltig() {
            return fenster > 0;
        }
    }

    /** Ein auffälliger Eingang: wie viel weniger (0..1) und seit welchem Tag ununterbrochen. */
    public record Schwach(double defizit, LocalDate seit) {
    }

    /**
     * Ein Tag aus seinen Fenstern. Ein Fenster zählt nur, wenn jeder an diesem Tag gemeldete Eingang darin eine
     * Leistung hat und die Summe für {@link #SONNE_ANTEIL} der Nennleistung reicht; ohne bekannte Nennleistung
     * ({@code nennKw == null}) gilt die höchste gesehene Summe. Fenster am {@link #amMaximum Maximum} zählen nicht. Die
     * Spannung zählt nur, wo alle Eingänge Strom führen:
     * eine Leerlaufspannung sagt nichts über die Module. Ein Eingang ohne Strom in mindestens der Hälfte der Fenster
     * bleibt aus dem Spannungsvergleich.
     */
    public static Tag tag(LocalDate datum, List<Fenster> fenster, Double nennKw, double bezugMaxKw,
            int fensterMinuten) {
        Set<Integer> eingaenge = new TreeSet<>();
        double max = 0;
        for (Fenster f : fenster) {
            eingaenge.addAll(f.kw().keySet());
        }
        for (Fenster f : fenster) {
            if (f.kw().keySet().containsAll(eingaenge)) {
                max = Math.max(max, summe(f.kw()));
            }
        }
        double hoechste = Math.max(bezugMaxKw, max);
        double schwelle = sonneAb(nennKw != null ? nennKw : hoechste);
        List<Fenster> sonnig = fenster.stream()
                .filter(f -> !f.kw().isEmpty() && f.kw().keySet().containsAll(eingaenge) && summe(f.kw()) >= schwelle
                        && !amMaximum(f.kw(), hoechste))
                .toList();
        if (sonnig.size() * fensterMinuten < TAG_MIN_MINUTEN) {
            return new Tag(datum, Map.of(), Map.of(), Map.of(), 0, max);
        }
        Map<Integer, Double> energie = new TreeMap<>();
        sonnig.forEach(f -> f.kw().forEach((e, kw) -> energie.merge(e, Math.max(0, kw), Double::sum)));
        Map<Integer, Double> strom = summen(sonnig.stream().filter(f -> f.i().keySet().containsAll(eingaenge))
                .map(Fenster::i).toList(), eingaenge, fensterMinuten);
        Set<Integer> fuehrt = new TreeSet<>(eingaenge);
        fuehrt.removeIf(e -> {
            List<Double> a = sonnig.stream().map(f -> f.i().get(e)).filter(x -> x != null).toList();
            return a.isEmpty() || a.stream().filter(x -> x < OHNE_STROM_A).count() * 2 >= a.size();
        });
        Map<Integer, Double> spannung = summen(sonnig.stream()
                .filter(f -> f.u().keySet().containsAll(fuehrt)
                        && fuehrt.stream().allMatch(e -> f.i().getOrDefault(e, 0.0) >= OHNE_STROM_A))
                .map(Fenster::u).toList(), fuehrt, fensterMinuten);
        return new Tag(datum, energie, strom, spannung, sonnig.size(), max);
    }

    private static Map<Integer, Double> summen(List<Map<Integer, Double>> fenster, Set<Integer> eingaenge,
            int fensterMinuten) {
        Map<Integer, Double> out = new TreeMap<>();
        if (fenster.size() * fensterMinuten < TAG_MIN_MINUTEN) {
            return out;
        }
        fenster.forEach(f -> eingaenge.forEach(e -> out.merge(e, Math.max(0, f.get(e)), Double::sum)));
        return out;
    }

    /**
     * Die belegten Eingänge: im Median der Tage mindestens {@link #BELEGT_AB} der Tagessumme. Auch ein einziger Eingang
     * zählt, anders als bei den {@link #anteile Anteilen}, die einen Vergleich brauchen.
     */
    public static Set<Integer> belegt(List<Tag> tage) {
        Map<Integer, List<Double>> je = new TreeMap<>();
        for (Tag t : tage) {
            double s = t.gueltig() ? summe(t.energie()) : 0;
            if (s > 0) {
                t.energie().forEach((e, kwh) -> je.computeIfAbsent(e, k -> new ArrayList<>()).add(kwh / s));
            }
        }
        je.values().removeIf(l -> median(l) < BELEGT_AB);
        return je.keySet();
    }

    /**
     * Nahe an der höchsten Summe der letzten Wochen begrenzt der Wechselrichter selbst; dann verschieben sich Strom und
     * Spannung der Eingänge ungleich.
     */
    public static boolean amMaximum(Map<Integer, Double> kw, double hoechsteKw) {
        return hoechsteKw > 0 && summe(kw) >= PvBefundRegel.MAXIMUM_ANTEIL * hoechsteKw;
    }

    /**
     * Der übliche Anteil je belegtem Eingang, gelernt am Verhältnis zum Median der anderen am selben Tag. Ein Eingang
     * ohne {@code mindestTage} solcher Tage fehlt.
     */
    public static Map<Integer, Double> anteile(List<Tag> lern, int mindestTage) {
        return anteile(lern, Tag::energie, mindestTage);
    }

    /**
     * Wie {@link #anteile(List, int)}, für Strom oder Spannung. Ein Anteil an der Tagessumme ginge nicht: er springt,
     * sobald ein Eingang dazukommt oder wegfällt. Deshalb wechseln sich Tagesfaktor (Median über die Eingänge) und
     * Eingangsanteil (Median über die Tage) ab; das hängt nicht davon ab, welche Eingänge an welchem Tag liefen.
     */
    public static Map<Integer, Double> anteile(List<Tag> lern, Function<Tag, Map<Integer, Double>> groesse,
            int mindestTage) {
        List<Map<Integer, Double>> tage = new ArrayList<>();
        Map<Integer, Integer> anzahl = new TreeMap<>();
        for (Tag t : lern) {
            Map<Integer, Double> werte = t.gueltig() ? groesse.apply(t) : null;
            if (werte == null) {
                continue;
            }
            double s = summe(werte);
            Map<Integer, Double> belegt = new TreeMap<>();
            werte.forEach((e, w) -> {
                if (w > 0 && w >= BELEGT_AB * s) {
                    belegt.put(e, w);
                }
            });
            // Ein Eingang allein sagt nichts über sein Verhältnis zu den anderen.
            if (belegt.size() < 2) {
                continue;
            }
            tage.add(belegt);
            belegt.keySet().forEach(e -> anzahl.merge(e, 1, Integer::sum));
        }
        Map<Integer, Double> je = new TreeMap<>();
        anzahl.keySet().forEach(e -> je.put(e, 1.0));
        for (int runde = 0; runde < ANTEIL_RUNDEN; runde++) {
            List<Double> faktoren = tage.stream()
                    .map(t -> median(t.entrySet().stream().map(x -> x.getValue() / je.get(x.getKey())).toList()))
                    .toList();
            for (var x : je.entrySet()) {
                List<Double> l = new ArrayList<>();
                for (int i = 0; i < tage.size(); i++) {
                    Double w = tage.get(i).get(x.getKey());
                    if (w != null) {
                        l.add(w / faktoren.get(i));
                    }
                }
                x.setValue(median(l));
            }
        }
        je.keySet().removeIf(e -> anzahl.get(e) < Math.max(1, mindestTage));
        double s = summe(je);
        je.replaceAll((e, a) -> a / s);
        je.values().removeIf(a -> a < BELEGT_AB);
        return je;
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
     * Strom niedrig bei normaler Spannung: an den letzten {@link #SCHWACH_TAGE} Tagen mit Stromwerten unter
     * {@link #STROM_UNTER} des eigenen Anteils, und die Spannung nachweislich nicht niedrig (sonst sagt der Strom nichts
     * Eigenes). {@code ausgeschlossen} (Eingänge mit Ausfall) zählen im Vergleich nicht mit.
     */
    public static Map<Integer, Schwach> stromNiedrig(List<Tag> tage, Map<Integer, Double> stromAnteile,
            Map<Integer, Double> spannungAnteile, Set<Integer> ausgeschlossen) {
        List<Tag> gueltig = tage.stream().filter(t -> t.gueltig() && t.strom() != null && !t.strom().isEmpty())
                .toList();
        return strecke(gueltig, stromAnteile.keySet(), t -> {
            Map<Integer, Double> strom = verhaeltnisse(ohne(t.strom(), ausgeschlossen), stromAnteile);
            Map<Integer, Double> spannung = verhaeltnisse(ohne(t.spannung(), ausgeschlossen), spannungAnteile);
            Map<Integer, Double> out = new TreeMap<>();
            strom.forEach((e, v) -> {
                if (v < STROM_UNTER && spannung.getOrDefault(e, 0.0) >= SPANNUNG_UNTER) {
                    out.put(e, 1 - v);
                }
            });
            return out;
        });
    }

    /**
     * Spannung niedrig: an den letzten {@link #SCHWACH_TAGE} Tagen mit Spannungswerten mehr als 4 % unter dem eigenen
     * gelernten Verhältnis zu den anderen. Ein kürzerer String hat sein eigenes Verhältnis und bleibt still.
     */
    public static Map<Integer, Schwach> spannungNiedrig(List<Tag> tage, Map<Integer, Double> spannungAnteile,
            Set<Integer> ausgeschlossen) {
        List<Tag> gueltig = tage.stream().filter(t -> t.gueltig() && t.spannung() != null && !t.spannung().isEmpty())
                .toList();
        return strecke(gueltig, spannungAnteile.keySet(), t -> {
            Map<Integer, Double> out = new TreeMap<>();
            verhaeltnisse(ohne(t.spannung(), ausgeschlossen), spannungAnteile).forEach((e, v) -> {
                if (v < SPANNUNG_UNTER) {
                    out.put(e, 1 - v);
                }
            });
            return out;
        });
    }

    /** {@code seit} läuft so weit zurück, wie die Strecke reicht; das Defizit ist der Median der letzten Tage. */
    private static Map<Integer, Schwach> strecke(List<Tag> gueltig, Set<Integer> eingaenge,
            Function<Tag, Map<Integer, Double>> defizite) {
        Map<Integer, Schwach> out = new TreeMap<>();
        if (gueltig.size() < SCHWACH_TAGE) {
            return out;
        }
        List<Map<Integer, Double>> je = gueltig.stream().map(defizite).toList();
        for (Integer e : eingaenge) {
            int i = je.size() - 1;
            while (i >= 0 && je.get(i).containsKey(e)) {
                i--;
            }
            if (je.size() - 1 - i < SCHWACH_TAGE) {
                continue;
            }
            List<Double> letzte = je.subList(je.size() - SCHWACH_TAGE, je.size()).stream().map(m -> m.get(e)).toList();
            out.put(e, new Schwach(median(letzte), gueltig.get(i + 1).datum()));
        }
        return out;
    }

    public static Map<Integer, Double> ohne(Map<Integer, Double> werte, Set<Integer> ausgeschlossen) {
        Map<Integer, Double> out = new TreeMap<>(werte == null ? Map.of() : werte);
        out.keySet().removeAll(ausgeschlossen);
        return out;
    }

    /**
     * Ausfälle in den letzten {@link #SOFORT_FENSTER} Fenstern: belegt, die anderen führen bei genug Sonne Strom, und
     * der Eingang hat in jedem Fenster entweder keine Spannung ({@link #KURZ}) oder Spannung ohne Strom
     * ({@link #OFFEN}). Eingänge mit Ausfall ({@code ausgefallen}) sind weder Vergleich noch neuer Fund.
     */
    public static Map<Integer, String> sofort(List<Fenster> fenster, Map<Integer, Double> anteile,
            Set<Integer> ausgefallen, double bezugMaxKw) {
        Map<Integer, String> out = new TreeMap<>();
        if (fenster.size() < SOFORT_FENSTER) {
            return out;
        }
        for (Integer e : anteile.keySet()) {
            if (ausgefallen.contains(e)) {
                continue;
            }
            Set<String> arten = new TreeSet<>();
            for (Fenster f : fenster.subList(fenster.size() - SOFORT_FENSTER, fenster.size())) {
                arten.add(art(f, anteile.keySet(), ausgefallen, e, bezugMaxKw));
            }
            if (arten.size() == 1 && !arten.contains("")) {
                out.put(e, arten.iterator().next());
            }
        }
        return out;
    }

    /** Die Ausfallart eines Eingangs in einem Fenster; leer, wenn keine belegt ist. */
    private static String art(Fenster f, Set<Integer> belegt, Set<Integer> ausgefallen, int eingang,
            double bezugMaxKw) {
        List<Double> spannungen = new ArrayList<>();
        List<Double> stroeme = new ArrayList<>();
        double summeKw = 0;
        for (Integer a : belegt) {
            if (a != eingang && !ausgefallen.contains(a) && f.u().containsKey(a) && f.i().containsKey(a)
                    && f.kw().containsKey(a)) {
                spannungen.add(f.u().get(a));
                stroeme.add(f.i().get(a));
                summeKw += f.kw().get(a);
            }
        }
        Double u = f.u().get(eingang);
        Double i = f.i().get(eingang);
        if (u == null || i == null || spannungen.isEmpty() || summeKw < sonneAb(bezugMaxKw)
                || median(stroeme) < ANDERE_AB_A || median(spannungen) <= 0) {
            return "";
        }
        if (u < KURZ_UNTER * median(spannungen)) {
            return KURZ;
        }
        return i < OHNE_STROM_A ? OFFEN : "";
    }

    /** Liefert der Eingang in einem der letzten Fenster mit genug Sonne wieder? */
    public static boolean lebtWieder(List<Fenster> fenster, Map<Integer, Double> anteile, int eingang,
            double bezugMaxKw) {
        for (Fenster f : fenster) {
            Double erwartet = erwartet(f.kw(), anteile, eingang, bezugMaxKw);
            Double ist = f.kw().get(eingang);
            if (erwartet != null && ist != null && ist >= LEBT_AB * erwartet
                    && f.i().getOrDefault(eingang, 0.0) >= OHNE_STROM_A) {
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
        return erwartet >= ERWARTET_MIN_KW ? erwartet : null;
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
