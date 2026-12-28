package com.voltpilot.api.strings;

import static org.assertj.core.api.Assertions.assertThat;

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
import java.util.TreeMap;
import org.junit.jupiter.api.Test;

/**
 * Die Regeln aus docs/contracts/v2/string-befund.md an gemessenen Reihen (string-befund-vectors.json). Stand: verglichen
 * wird jeder String mit seinem eigenen üblichen Anteil, gelernt über 14 Tage und nur bei genug Sonne; ein toter String
 * meldet sich sofort. Die erwarteten Werte stehen aus den Reihen abgelesen hier.
 */
class StringRegelTest {

    private static final JsonNode VEKTOREN = lies();

    private static JsonNode lies() {
        try {
            return new ObjectMapper().readTree(Files.readString(
                    Path.of("../../docs/contracts/v2/string-befund-vectors.json")));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Ein gemessener Tag: je Viertelstunde die kW je Eingang. */
    private record Reihe(LocalDate datum, Map<String, Map<Integer, Double>> fenster) {}

    private static List<Reihe> reihen(String fall) {
        double kwJeA = VEKTOREN.path("kw_je_a").asDouble();
        for (JsonNode f : VEKTOREN.path("faelle")) {
            if (!fall.equals(f.path("name").asText())) {
                continue;
            }
            List<Reihe> out = new ArrayList<>();
            for (JsonNode t : f.path("tage")) {
                Map<String, Map<Integer, Double>> fenster = new LinkedHashMap<>();
                for (JsonNode x : t.path("fenster")) {
                    Map<Integer, Double> kw = new TreeMap<>();
                    for (int i = 0; i < f.path("eingaenge").size(); i++) {
                        kw.put(f.path("eingaenge").get(i).asInt(), x.get(i + 1).asDouble() * kwJeA);
                    }
                    fenster.put(x.get(0).asText(), kw);
                }
                out.add(new Reihe(LocalDate.parse(t.path("tag").asText()), fenster));
            }
            return out;
        }
        throw new IllegalArgumentException(fall);
    }

    private static List<StringRegel.Tag> tage(String fall) {
        List<StringRegel.Tag> out = new ArrayList<>();
        double max = 0;
        for (Reihe r : reihen(fall)) {
            StringRegel.Tag t = StringRegel.tag(r.datum(), List.copyOf(r.fenster().values()), max, 15);
            max = Math.max(max, t.maxKw());
            out.add(t);
        }
        return out;
    }

    private static List<StringRegel.Tag> zwischen(List<StringRegel.Tag> tage, String von, String bis) {
        return tage.stream().filter(t -> !t.datum().isBefore(LocalDate.parse(von))
                && !t.datum().isAfter(LocalDate.parse(bis))).toList();
    }

    private static Map<Integer, Double> gelernt(String fall, String von, String bis) {
        return StringRegel.anteile(zwischen(tage(fall), von, bis), StringRegel.LERN_MIN_TAGE);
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
        Map<Integer, Double> anteile = gelernt("einzelner_trueber_tag", "2017-12-09", "2017-12-28");
        List<StringRegel.Tag> t = zwischen(tage("einzelner_trueber_tag"), "2018-01-15", "2018-01-19");

        // Der Tag selbst liegt unter der Schwelle, die Strecke von drei Tagen fehlt.
        assertThat(StringRegel.verhaeltnisse(t.stream().filter(x -> x.datum().getDayOfMonth() == 17).findFirst()
                .orElseThrow().energie(), anteile).get(6)).isBetween(0.72, 0.80);
        for (int bis = 17; bis <= 19; bis++) {
            assertThat(StringRegel.schwach(zwischen(t, "2018-01-15", "2018-01-" + bis), anteile)).isEmpty();
        }
    }

    @Test
    void dreiSchwacheTageMeldenDenEingangMitBeginnUndFehlbetrag() {
        Map<Integer, Double> anteile = gelernt("toter_eingang", "2020-03-30", "2020-04-12");
        List<StringRegel.Tag> t = tage("toter_eingang");

        assertThat(StringRegel.schwach(zwischen(t, "2020-04-09", "2020-04-14"), anteile)).isEmpty();
        Map<Integer, StringRegel.Schwach> s = StringRegel.schwach(zwischen(t, "2020-04-09", "2020-04-18"), anteile);

        assertThat(s).containsOnlyKeys(12);
        assertThat(s.get(12).seit()).isEqualTo(LocalDate.parse("2020-04-13"));
        assertThat(s.get(12).defizit()).isEqualTo(1.0);
    }

    @Test
    void einToterEingangMeldetSichNachDreiFenstern() {
        Map<Integer, Double> anteile = gelernt("toter_eingang", "2020-03-30", "2020-04-12");
        Reihe tag = reihen("toter_eingang").stream()
                .filter(r -> r.datum().equals(LocalDate.parse("2020-04-13"))).findFirst().orElseThrow();
        List<Map<Integer, Double>> mittags = List.of(tag.fenster().get("11:30"), tag.fenster().get("11:45"),
                tag.fenster().get("12:00"));
        double bezug = tage("toter_eingang").stream().mapToDouble(StringRegel.Tag::maxKw).max().orElseThrow();

        assertThat(StringRegel.tot(mittags.subList(0, 2), anteile, bezug)).isEmpty();
        assertThat(StringRegel.tot(mittags, anteile, bezug)).containsExactly(12);
        assertThat(StringRegel.lebtWieder(mittags, anteile, 12, bezug)).isFalse();
        assertThat(StringRegel.lebtWieder(mittags, anteile, 11, bezug)).isTrue();
    }

    @Test
    void dauerhaftUngleicheEingaengeMeldenNichts() {
        Map<Integer, Double> anteile = gelernt("ungleiche_anteile", "2016-06-01", "2016-06-14");

        // Eingang 12 liefert gelernt 13 % und in der zweiten Junihälfte 25 % weniger als Eingang 1: gegen den Nachbarn
        // wäre er auffällig, gegen seinen eigenen Anteil nicht.
        assertThat(anteile.get(12) / anteile.get(1)).isCloseTo(0.87, org.assertj.core.data.Offset.offset(0.01));
        assertThat(StringRegel.schwach(zwischen(tage("ungleiche_anteile"), "2016-06-15", "2016-06-30"), anteile))
                .isEmpty();
    }
}
