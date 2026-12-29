package com.voltpilot.api.strings;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Die Leistung je Messeingang aus {@code device_measurement_sample}: gemessen, wo das Gerät sie liefert, sonst
 * Spannung mal Strom desselben Fensters. Eingänge sind die Nummern, die der Kunde liest (ab 1).
 *
 * <p>Als Quelle der Überwachung heißt der Messkanal eines Eingangs {@code eingang_<n>_kw}.
 */
@Component
public class StringWerte {

    /** Ein älterer Wert ist unbekannt, nie 0. */
    public static final Duration FRISCH = Duration.ofMinutes(10);
    private static final Pattern KANAL = Pattern.compile("^eingang_(\\d{1,2})_kw$");

    private final StringRepository repo;

    public StringWerte(StringRepository repo) {
        this.repo = repo;
    }

    public static Integer eingangDesKanals(String kanal) {
        Matcher m = KANAL.matcher(kanal == null ? "" : kanal);
        return m.matches() ? Integer.parseInt(m.group(1)) : null;
    }

    /** Ein Fenster: Beginn und je Eingang kW, Volt, Ampere; ein Eingang ohne Wert fehlt. */
    public record Leistung(Instant beginn, Map<Integer, Double> kw, Map<Integer, Double> u, Map<Integer, Double> i) {
        public StringRegel.Fenster fenster() {
            return new StringRegel.Fenster(kw, u, i);
        }
    }

    /**
     * Die rohen Nummern der Eingänge, die die Komponente nennt. Wo die Familie einen Zählpunkt hat, gibt es vor dessen
     * erstem Wert keine; ohne Zählpunkt gilt der Vertrag.
     */
    List<Integer> rohe(StringRepository.Komponente k, StringVertrag.Familie f, Instant jetzt) {
        Integer bis = f.bis() != null ? f.bis() : f.ohneAnzahlBis();
        if (!f.anzahl().isEmpty()) {
            Integer anzahl = anzahl(k, f, jetzt);
            bis = anzahl == null ? null : f.von() + anzahl - 1;
            if (bis != null && f.bis() != null) {
                bis = Math.min(bis, f.bis());
            }
        }
        return bis == null ? List.of() : IntStream.rangeClosed(f.von(), bis).boxed().toList();
    }

    /** Was der Zählpunkt des Geräts zuletzt nannte (der erste der Liste, der etwas sagt). */
    private Integer anzahl(StringRepository.Komponente k, StringVertrag.Familie f, Instant jetzt) {
        // Auch ein später gelesener Wert gilt: nachgerechnete Tage liegen vor dem ersten Zählwert.
        List<StringRepository.Fenster> l = repo.fenster(k, f.anzahl(), jetzt.minus(Duration.ofDays(7)),
                jetzt.plus(Duration.ofDays(StringDienst.NACHRECHNEN_TAGE)), 1440);
        for (int i = l.size() - 1; i >= 0; i--) {
            for (String punkt : f.anzahl()) {
                Double v = l.get(i).werte().get(punkt);
                if (v != null && v >= 1) {
                    return (int) Math.floor(v);
                }
            }
        }
        return null;
    }

    public List<Leistung> leistungen(StringRepository.Komponente k, Instant von, Instant bis, int minuten) {
        StringVertrag.Familie f = StringVertrag.vertrag().familie(k.familie());
        if (f == null) {
            return List.of();
        }
        List<Integer> rohe = rohe(k, f, bis);
        Map<String, Integer> punkte = new LinkedHashMap<>();
        for (int n : rohe) {
            if (f.leistung() != null) {
                punkte.put(f.punkt(f.leistung(), n), n);
            }
            punkte.put(f.punkt(f.spannung(), n), n);
            punkte.put(f.punkt(f.strom(), n), n);
        }
        return repo.fenster(k, List.copyOf(punkte.keySet()), von, bis, minuten).stream()
                .map(x -> new Leistung(x.beginn(), jeEingang(f, rohe, x.werte()),
                        groesse(f, rohe, x.werte(), f.spannung()), groesse(f, rohe, x.werte(), f.strom())))
                .filter(x -> !x.kw().isEmpty()).toList();
    }

    private static Map<Integer, Double> groesse(StringVertrag.Familie f, List<Integer> rohe,
            Map<String, Double> werte, String muster) {
        Map<Integer, Double> out = new TreeMap<>();
        for (int n : rohe) {
            Double w = werte.get(f.punkt(muster, n));
            if (w != null) {
                out.put(f.nummer(n), w);
            }
        }
        return out;
    }

    private static Map<Integer, Double> jeEingang(StringVertrag.Familie f, List<Integer> rohe,
            Map<String, Double> werte) {
        Map<Integer, Double> out = new TreeMap<>();
        for (int n : rohe) {
            Double watt = null;
            if (f.leistung() != null) {
                watt = werte.get(f.punkt(f.leistung(), n));
            }
            if (watt == null) {
                Double u = werte.get(f.punkt(f.spannung(), n));
                Double i = werte.get(f.punkt(f.strom(), n));
                watt = u == null || i == null ? null : u * i;
            }
            if (watt != null) {
                out.put(f.nummer(n), watt / 1000);
            }
        }
        return out;
    }

    /** Der jüngste Wert eines Eingangs, höchstens {@link #FRISCH} alt; sonst {@code null}. */
    public Map.Entry<Instant, Double> aktuell(UUID entityId, int eingang, Instant jetzt) {
        StringRepository.Komponente k = repo.eine(entityId);
        if (k == null) {
            return null;
        }
        List<Leistung> l = leistungen(k, jetzt.minus(FRISCH), jetzt.plusSeconds(60), 1);
        for (int i = l.size() - 1; i >= 0; i--) {
            Double v = l.get(i).kw().get(eingang);
            if (v != null) {
                return Map.entry(l.get(i).beginn(), v);
            }
        }
        return null;
    }
}
