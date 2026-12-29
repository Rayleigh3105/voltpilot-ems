package com.voltpilot.api.strings;

import com.voltpilot.api.history.HistoryRange;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import org.springframework.stereotype.Service;

/** Was die Geräteseite zu den Eingängen eines Wechselrichters zeigt. Nur lesend. */
@Service
public class StringAnsicht {

    public static final String EINGAENGE = "eingaenge";
    public static final String NUR_SUMME = "nur_summe";
    public static final String WARTET = "wartet";
    static final int VERLAUF_TAGE = 7;

    /** {@code art} ist die des offenen Befunds am Eingang, sonst {@code null}. */
    public record Eingang(int nr, Double kw, Double a, Double v, boolean auffaellig, String art) {}

    /** Ein Tag im Vergleich: Prozent des Werts, den die anderen erwarten lassen; {@code null} ohne genug Sonne. */
    public record VerlaufTag(LocalDate tag, Integer prozent) {}

    public record Befund(int eingang, String art, Instant seit, double defizitProzent, List<VerlaufTag> verlauf) {}

    public record Geraet(java.util.UUID entityId, String geraetId, String name, String wort, String stand,
            Instant gemessenAm, Double summeKw, List<Eingang> eingaenge, boolean lernt, List<Befund> befunde) {}

    private final StringRepository repo;
    private final StringWerte werte;
    private final StringDienst dienst;

    public StringAnsicht(StringRepository repo, StringWerte werte, StringDienst dienst) {
        this.repo = repo;
        this.werte = werte;
        this.dienst = dienst;
    }

    /** {@code null}, wo weder Eingänge noch „nur eine Summe“ etwas zu sagen haben. */
    public Geraet geraet(StringRepository.Komponente k, Instant jetzt) {
        StringVertrag v = StringVertrag.vertrag();
        StringVertrag.Familie f = v.familie(k.familie());
        // SunSpec nennt je Eingang nur, was Modell 160 hat; ohne das Modell bleibt die Summe.
        if (f == null && !v.nurSumme(k.familie())) {
            return null;
        }
        if (f == null || f.anzahl().stream().anyMatch(p -> p.startsWith("sunspec.") && repo.abgelehnt(k, p))) {
            return new Geraet(k.entityId(), k.geraetId(), k.name(), "Eingang", NUR_SUMME, null, null, List.of(), false,
                    List.of());
        }
        LocalDate heute = jetzt.atZone(HistoryRange.ZONE).toLocalDate();
        List<StringRegel.Tag> tage = repo.tage(k.entityId(), heute.minusDays(StringDienst.LERN_SUCHE_TAGE));
        List<StringRepository.Befund> offen = repo.befunde(k.entityId(), jetzt).stream()
                .filter(b -> b.behobenAm() == null).toList();
        List<StringWerte.Leistung> l = werte.leistungen(k, jetzt.minus(StringWerte.FRISCH), jetzt.plusSeconds(60), 1);
        StringWerte.Leistung letzte = l.isEmpty() ? null : l.get(l.size() - 1);
        Map<Integer, Double> anteile = StringRegel
                .anteile(StringDienst.lerntage(tage, offen, heute, StringDienst.STROM_ARTEN), 1);

        // Ein Eingang, der nie etwas geliefert hat, ist unbelegt und bekommt keinen leeren Balken.
        TreeSet<Integer> belegt = new TreeSet<>(anteile.keySet());
        offen.forEach(b -> belegt.add(b.eingang()));
        if (letzte != null) {
            letzte.kw().forEach((n, kw) -> {
                if (kw > 0.05) {
                    belegt.add(n);
                }
            });
            if (belegt.isEmpty()) {
                belegt.addAll(letzte.kw().keySet());
            }
        }
        if (belegt.isEmpty()) {
            return new Geraet(k.entityId(), k.geraetId(), k.name(), f.wort(), WARTET, null, null, List.of(), false,
                    List.of());
        }
        List<Eingang> eingaenge = new ArrayList<>();
        Double summe = null;
        for (int n : belegt) {
            Double kw = letzte == null ? null : letzte.kw().get(n);
            if (kw != null) {
                summe = (summe == null ? 0 : summe) + kw;
            }
            String art = offen.stream().filter(b -> b.eingang() == n).map(StringRepository.Befund::art).findFirst()
                    .orElse(null);
            eingaenge.add(new Eingang(n, kw, letzte == null ? null : letzte.i().get(n),
                    letzte == null ? null : letzte.u().get(n), art != null, art));
        }
        List<Befund> befunde = offen.isEmpty() ? List.of() : befunde(k, offen, tage, heute, jetzt);
        boolean lernt = tage.stream().filter(StringRegel.Tag::gueltig).count() < StringRegel.LERN_MIN_TAGE;
        return new Geraet(k.entityId(), k.geraetId(), k.name(), f.wort(), EINGAENGE,
                letzte == null ? null : letzte.beginn(), summe, eingaenge, lernt, befunde);
    }

    private List<Befund> befunde(StringRepository.Komponente k, List<StringRepository.Befund> offen,
            List<StringRegel.Tag> tage, LocalDate heute, Instant jetzt) {
        List<StringRegel.Tag> woche = new ArrayList<>(tage.stream()
                .filter(t -> !t.datum().isBefore(heute.minusDays(VERLAUF_TAGE - 1L)) && t.datum().isBefore(heute))
                .toList());
        woche.add(dienst.tag(k, repo.lage(k.siteId()), heute, jetzt, dienst.nennKw(k), StringDienst.bezug(tage)));
        return offen.stream().map(b -> {
            List<VerlaufTag> verlauf = new ArrayList<>();
            for (LocalDate d = heute.minusDays(VERLAUF_TAGE - 1L); !d.isAfter(heute); d = d.plusDays(1)) {
                LocalDate tag = d;
                verlauf.add(new VerlaufTag(tag, woche.stream()
                        .filter(t -> t.datum().equals(tag) && t.gueltig()).findFirst()
                        .map(t -> verhaeltnis(t, b))
                        .map(x -> (int) Math.round(x * 100)).orElse(null)));
            }
            return new Befund(b.eingang(), b.art(), b.seit(), b.defizitProzent(), verlauf);
        }).toList();
    }

    /** Verglichen wird die Größe, um die es im Befund geht: Strom, Spannung oder bei einem Ausfall die Leistung. */
    private static Double verhaeltnis(StringRegel.Tag t, StringRepository.Befund b) {
        Map<Integer, Double> werte = switch (b.art()) {
            case StringRegel.STROM -> t.strom();
            case StringRegel.SPANNUNG -> t.spannung();
            default -> t.energie();
        };
        if (werte == null) {
            return null;
        }
        Map<Integer, Double> gelernt = switch (b.art()) {
            case StringRegel.STROM -> b.stromAnteile();
            case StringRegel.SPANNUNG -> b.spannungAnteile();
            default -> b.anteile();
        };
        return gelernt == null ? null : StringRegel.verhaeltnisse(werte, gelernt).get(b.eingang());
    }
}
