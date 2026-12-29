package com.voltpilot.api.strings;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.entry;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;

/**
 * Die Regeln aus docs/contracts/v2/string-befund.md an gemessenen Reihen: Sammelkasten-Ströme
 * (string-befund-vectors.json) und Gleichspannung mit Strom je Wechselrichtereingang (string-spannung-vectors.json).
 * Verglichen wird jeder String mit seinem eigenen üblichen Anteil; kein Strom und keine Spannung melden sich sofort.
 * Die erwarteten Werte stehen aus den Reihen abgelesen hier.
 */
class StringRegelTest {

    private static final JsonNode VEKTOREN = lies("string-befund-vectors.json");
    private static final JsonNode MIT_SPANNUNG = lies("string-spannung-vectors.json");

    /** Am Sammelkasten liegen alle Strings an derselben Spannung. */
    private static final double KASTEN_VOLT = 600;

    private static JsonNode lies(String datei) {
        try {
            return new ObjectMapper().readTree(Files.readString(Path.of("../../docs/contracts/v2/" + datei)));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Ein gemessener Tag: je Viertelstunde kW, Volt und Ampere je Eingang. */
    private record Reihe(LocalDate datum, Map<String, StringRegel.Fenster> fenster) {}

    private static JsonNode fall(JsonNode vektoren, String name) {
        for (JsonNode f : vektoren.path("faelle")) {
            if (name.equals(f.path("name").asText())) {
                return f;
            }
        }
        throw new IllegalArgumentException(name);
    }

    private static List<Reihe> reihen(String name) {
        JsonNode f = fall(VEKTOREN, name);
        double kwJeA = VEKTOREN.path("kw_je_a").asDouble();
        List<Reihe> out = new ArrayList<>();
        for (JsonNode t : f.path("tage")) {
            Map<String, StringRegel.Fenster> fenster = new LinkedHashMap<>();
            for (JsonNode x : t.path("fenster")) {
                Map<Integer, Double> kw = new TreeMap<>();
                Map<Integer, Double> u = new TreeMap<>();
                Map<Integer, Double> i = new TreeMap<>();
                for (int k = 0; k < f.path("eingaenge").size(); k++) {
                    int n = f.path("eingaenge").get(k).asInt();
                    i.put(n, x.get(k + 1).asDouble());
                    u.put(n, KASTEN_VOLT);
                    kw.put(n, i.get(n) * kwJeA);
                }
                fenster.put(x.get(0).asText(), new StringRegel.Fenster(kw, u, i));
            }
            out.add(new Reihe(LocalDate.parse(t.path("tag").asText()), fenster));
        }
        return out;
    }

    /** Die Reihen mit Spannung; {@code laenge} skaliert einen Eingang zu einem entsprechend kürzeren String. */
    private static List<Reihe> reihenMitSpannung(String name, Map<Integer, Double> laenge) {
        JsonNode f = fall(MIT_SPANNUNG, name);
        List<Reihe> out = new ArrayList<>();
        for (JsonNode t : f.path("tage")) {
            Map<String, StringRegel.Fenster> fenster = new LinkedHashMap<>();
            for (JsonNode x : t.path("fenster")) {
                Map<Integer, Double> kw = new TreeMap<>();
                Map<Integer, Double> u = new TreeMap<>();
                Map<Integer, Double> i = new TreeMap<>();
                for (int k = 0; k < f.path("eingaenge").size(); k++) {
                    int n = f.path("eingaenge").get(k).asInt();
                    if (x.get(2 * k + 1).isNull() || x.get(2 * k + 2).isNull()) {
                        continue;
                    }
                    u.put(n, x.get(2 * k + 1).asDouble() * laenge.getOrDefault(n, 1.0));
                    i.put(n, x.get(2 * k + 2).asDouble());
                    kw.put(n, u.get(n) * i.get(n) / 1000);
                }
                fenster.put(x.get(0).asText(), new StringRegel.Fenster(kw, u, i));
            }
            out.add(new Reihe(LocalDate.parse(t.path("tag").asText()), fenster));
        }
        return out;
    }

    private static List<StringRegel.Tag> tage(List<Reihe> reihen, Double nennKw) {
        List<StringRegel.Tag> out = new ArrayList<>();
        double max = 0;
        for (Reihe r : reihen) {
            StringRegel.Tag t = StringRegel.tag(r.datum(), List.copyOf(r.fenster().values()), nennKw, max, 15);
            max = Math.max(max, t.maxKw());
            out.add(t);
        }
        return out;
    }

    private static List<StringRegel.Tag> tage(String name) {
        return tage(reihen(name), null);
    }

    private static List<StringRegel.Tag> zwischen(List<StringRegel.Tag> tage, String von, String bis) {
        return tage.stream().filter(t -> !t.datum().isBefore(LocalDate.parse(von))
                && !t.datum().isAfter(LocalDate.parse(bis))).toList();
    }

    private static Map<Integer, Double> gelernt(String fall, String von, String bis) {
        return StringRegel.anteile(zwischen(tage(fall), von, bis), StringRegel.LERN_MIN_TAGE);
    }

    private static Map<Integer, Double> stromGelernt(List<StringRegel.Tag> lern) {
        return StringRegel.anteile(lern, StringRegel.Tag::strom, StringRegel.LERN_MIN_TAGE);
    }

    private static Map<Integer, Double> spannungGelernt(List<StringRegel.Tag> lern) {
        return StringRegel.anteile(lern, StringRegel.Tag::spannung, StringRegel.LERN_MIN_TAGE);
    }

    /** Je Eingang der erste Tag, an dem drei Fenster in Folge einen Ausfall zeigen, mit seiner Art. */
    private static Map<Integer, String> ersterAusfall(List<Reihe> reihen, double nennKw) {
        Map<Integer, String> out = new TreeMap<>();
        List<StringRegel.Tag> davor = new ArrayList<>();
        for (Reihe r : reihen) {
            Map<Integer, Double> anteile = StringRegel.anteile(davor, 1);
            List<StringRegel.Fenster> f = List.copyOf(r.fenster().values());
            for (int k = StringRegel.SOFORT_FENSTER; k <= f.size(); k++) {
                StringRegel.sofort(f.subList(k - StringRegel.SOFORT_FENSTER, k), anteile, Set.of(), nennKw)
                        .forEach((e, art) -> out.putIfAbsent(e, art + " " + r.datum()));
            }
            davor.add(StringRegel.tag(r.datum(), f, nennKw, 0, 15));
        }
        return out;
    }

    /** Die Hinweise am Ende jedes Tages, gelernt aus den 14 Tagen vor der Strecke; je Tag „art eingang seit“. */
    private static Map<String, List<String>> hinweise(List<Reihe> reihen, double nennKw) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        List<StringRegel.Tag> tage = new ArrayList<>();
        for (Reihe r : reihen) {
            tage.add(StringRegel.tag(r.datum(), List.copyOf(r.fenster().values()), nennKw, 0, 15));
            List<StringRegel.Tag> gueltig = tage.stream().filter(StringRegel.Tag::gueltig).toList();
            if (gueltig.size() < StringRegel.SCHWACH_TAGE + StringRegel.LERN_MIN_TAGE) {
                continue;
            }
            List<StringRegel.Tag> vorher = gueltig.subList(0, gueltig.size() - StringRegel.SCHWACH_TAGE);
            List<StringRegel.Tag> lern = vorher.subList(Math.max(0, vorher.size() - StringRegel.LERN_TAGE),
                    vorher.size());
            List<String> funde = new ArrayList<>();
            StringRegel.stromNiedrig(gueltig, stromGelernt(lern), spannungGelernt(lern), Set.of())
                    .forEach((e, s) -> funde.add("strom " + e + " " + s.seit()));
            StringRegel.spannungNiedrig(gueltig, spannungGelernt(lern), Set.of())
                    .forEach((e, s) -> funde.add("spannung " + e + " " + s.seit()));
            if (!funde.isEmpty()) {
                out.put(r.datum().toString(), funde);
            }
        }
        return out;
    }

    private static double nennKw(String name) {
        return fall(MIT_SPANNUNG, name).path("nenn_kwp").asDouble();
    }

    @Test
    void nurTageMitGenugSonneZaehlen() {
        List<StringRegel.Tag> t = tage("einzelner_trueber_tag");

        // 08.12.2017 höchstens 0,4 A je Kasten, die Tage ab dem 12.01.2018 ohne Strom.
        assertThat(zwischen(t, "2017-12-08", "2017-12-08")).allMatch(x -> !x.gueltig());
        assertThat(zwischen(t, "2018-01-12", "2018-01-14")).noneMatch(StringRegel.Tag::gueltig);
        assertThat(zwischen(t, "2017-12-09", "2017-12-09")).allMatch(StringRegel.Tag::gueltig);
    }

    @Test
    void unterSiebenTagenIstNochNichtsGelernt() {
        List<StringRegel.Tag> t = tage("toter_eingang");

        assertThat(StringRegel.anteile(zwischen(t, "2020-03-25", "2020-03-30"), StringRegel.LERN_MIN_TAGE)).isEmpty();
        assertThat(StringRegel.anteile(zwischen(t, "2020-03-25", "2020-03-31"), StringRegel.LERN_MIN_TAGE))
                .containsOnlyKeys(5, 6, 7, 8, 11, 12);
    }

    @Test
    void einEinzelnerSchwacherTagMeldetNichts() {
        List<StringRegel.Tag> alle = tage("einzelner_trueber_tag");
        List<StringRegel.Tag> lern = zwischen(alle, "2017-12-09", "2017-12-28");
        List<StringRegel.Tag> t = zwischen(alle, "2018-01-15", "2018-01-19");

        // Der Tag selbst liegt unter der Schwelle, die Strecke von drei Tagen fehlt.
        assertThat(StringRegel.verhaeltnisse(t.stream().filter(x -> x.datum().getDayOfMonth() == 17).findFirst()
                .orElseThrow().strom(), stromGelernt(lern)).get(6)).isBetween(0.72, 0.80);
        for (int bis = 17; bis <= 19; bis++) {
            assertThat(StringRegel.stromNiedrig(zwischen(t, "2018-01-15", "2018-01-" + bis), stromGelernt(lern),
                    spannungGelernt(lern), Set.of())).isEmpty();
        }
    }

    @Test
    void einEingangOhneStromMeldetSichNachDreiFenstern() {
        Map<Integer, Double> anteile = gelernt("toter_eingang", "2020-03-30", "2020-04-12");
        Reihe tag = reihen("toter_eingang").stream()
                .filter(r -> r.datum().equals(LocalDate.parse("2020-04-13"))).findFirst().orElseThrow();
        List<StringRegel.Fenster> mittags = List.of(tag.fenster().get("11:30"), tag.fenster().get("11:45"),
                tag.fenster().get("12:00"));
        double bezug = tage("toter_eingang").stream().mapToDouble(StringRegel.Tag::maxKw).max().orElseThrow();

        assertThat(StringRegel.sofort(mittags.subList(0, 2), anteile, Set.of(), bezug)).isEmpty();
        assertThat(StringRegel.sofort(mittags, anteile, Set.of(), bezug)).containsExactly(entry(12, StringRegel.OFFEN));
        assertThat(StringRegel.lebtWieder(mittags, anteile, 12, bezug)).isFalse();
        assertThat(StringRegel.lebtWieder(mittags, anteile, 11, bezug)).isTrue();
    }

    @Test
    void dauerhaftUngleicheEingaengeMeldenNichts() {
        List<StringRegel.Tag> alle = tage("ungleiche_anteile");
        List<StringRegel.Tag> lern = zwischen(alle, "2016-06-01", "2016-06-14");
        Map<Integer, Double> anteile = stromGelernt(lern);

        // Eingang 12 liefert gelernt 13 % und in der zweiten Junihälfte 25 % weniger als Eingang 1: gegen den Nachbarn
        // wäre er auffällig, gegen seinen eigenen Anteil nicht.
        assertThat(anteile.get(12) / anteile.get(1)).isCloseTo(0.87, org.assertj.core.data.Offset.offset(0.01));
        assertThat(StringRegel.stromNiedrig(zwischen(alle, "2016-06-15", "2016-06-30"), anteile, spannungGelernt(lern),
                Set.of())).isEmpty();
    }

    @Test
    void offenerKreisMeldetSichSofortAmTagDesAusfalls() {
        assertThat(ersterAusfall(reihenMitSpannung("offener_kreis", Map.of()), nennKw("offener_kreis")))
                .containsExactly(entry(9, "offen 2019-03-06"), entry(10, "offen 2019-03-19"),
                        entry(12, "offen 2019-03-17"));
    }

    @Test
    void ohneSpannungIstEinKurzschlussOderEineSicherung() {
        assertThat(ersterAusfall(reihenMitSpannung("keine_spannung", Map.of()), nennKw("keine_spannung")))
                .containsExactly(entry(14, "kurzschluss 2018-04-04"), entry(18, "kurzschluss 2018-04-04"));
    }

    @Test
    void unterZwanzigProzentDerNennleistungWirdNichtBewertet() {
        List<Reihe> reihen = reihenMitSpannung("keine_spannung", Map.of());

        // Die sechs Eingänge erreichen zusammen rund 200 kW: an einem Wechselrichter mit 2 MWp ist das zu wenig Sonne.
        assertThat(ersterAusfall(reihen, 2000)).isEmpty();
        assertThat(tage(reihen, 2000.0)).noneMatch(StringRegel.Tag::gueltig);
    }

    @Test
    void stromNiedrigBeiNormalerSpannungIstNachDreiSonnentagenEinHinweis() {
        assertThat(hinweise(reihenMitSpannung("strom_niedrig", Map.of()), nennKw("strom_niedrig")))
                .containsExactly(entry("2020-08-30", List.of("strom 23 2020-08-28")),
                        entry("2020-08-31", List.of("strom 23 2020-08-28")));
    }

    @Test
    void spannungUeberDreiSonnentageVierProzentTieferIstEinHinweis() {
        assertThat(hinweise(reihenMitSpannung("spannung_niedrig", Map.of()), nennKw("spannung_niedrig")))
                .containsExactly(entry("2021-03-05", List.of("spannung 7 2021-03-03")));
    }

    @Test
    void einKuerzererStringLerntSeinEigenesVerhaeltnis() {
        // Die gemessene Reihe, Eingang 3 auf vier Fünftel der Module gekürzt: 20 % weniger Spannung von Anfang an.
        List<Reihe> gekuerzt = reihenMitSpannung("spannung_niedrig", Map.of(3, 0.8));
        double nenn = nennKw("spannung_niedrig");

        assertThat(hinweise(gekuerzt, nenn))
                .containsExactly(entry("2021-03-05", List.of("spannung 7 2021-03-03")));
        assertThat(ersterAusfall(gekuerzt, nenn)).containsOnlyKeys(7);
    }

    /** Befund der Prüfung: ein zweiter String, der erst später Strom führt, darf den ersten nicht „weniger“ machen. */
    @Test
    void einDazugekommenerStringMachtDenAltenNichtAuffaellig() {
        // Die gemessenen Eingänge 1 und 2; die ersten 13 Sonnentage hängt an Eingang 2 noch nichts.
        List<Reihe> reihen = new ArrayList<>();
        for (Reihe r : reihenMitSpannung("spannung_niedrig", Map.of())) {
            boolean davor = reihen.size() < 13;
            Map<String, StringRegel.Fenster> fenster = new LinkedHashMap<>();
            r.fenster().forEach((uhr, f) -> {
                Map<Integer, Double> kw = new TreeMap<>(f.kw());
                Map<Integer, Double> u = new TreeMap<>(f.u());
                Map<Integer, Double> i = new TreeMap<>(f.i());
                List.of(kw, u, i).forEach(m -> {
                    m.keySet().retainAll(Set.of(1, 2));
                    if (davor && m.containsKey(2)) {
                        m.put(2, 0.0);
                    }
                });
                fenster.put(uhr, new StringRegel.Fenster(kw, u, i));
            });
            reihen.add(new Reihe(r.datum(), fenster));
        }
        double nenn = nennKw("spannung_niedrig") / 3;
        List<StringRegel.Tag> tage = tage(reihen, nenn);
        assertThat(tage.subList(13, 20)).allMatch(StringRegel.Tag::gueltig);

        // Sechs gemeinsame Tage reichen nicht, ab dem siebten ist das Verhältnis der beiden gelernt.
        assertThat(spannungGelernt(tage.subList(0, 19))).isEmpty();
        Map<Integer, Double> anteile = spannungGelernt(tage.subList(0, 20));
        assertThat(anteile.get(2) / anteile.get(1)).isCloseTo(1.0, org.assertj.core.data.Offset.offset(0.04));
        assertThat(hinweise(reihen, nenn)).isEmpty();
    }
}
