package com.voltpilot.api.anlagencheck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.anlagencheck.SpeicherGesundheitRegel.Gesundheit;
import com.voltpilot.api.anlagencheck.SpeicherGesundheitRegel.Tag;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * Die Regel der Speicher-Gesundheit gegen {@code docs/contracts/speicher-gesundheit-vectors.json}: das freigegebene
 * Konzept (Fenster, Mindestmenge, Zustände), der Entscheid »erster Datentag zählt nicht« und »über 100 % nur kWh«.
 */
class SpeicherGesundheitRegelTest {

    static Stream<org.junit.jupiter.api.Named<JsonNode>> faelle() throws Exception {
        JsonNode v = new ObjectMapper().readTree(Files.readString(
                Path.of("..", "..", "docs", "contracts", "speicher-gesundheit-vectors.json")));
        List<org.junit.jupiter.api.Named<JsonNode>> alle = new ArrayList<>();
        v.path("faelle").forEach(f -> alle.add(org.junit.jupiter.api.Named.of(f.path("name").asText(), f)));
        return alle.stream();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("faelle")
    void vektor(JsonNode f) {
        List<Tag> tage = new ArrayList<>();
        for (JsonNode z : f.path("zeitraeume")) {
            JsonNode t = z.path("je_tag");
            for (LocalDate d = LocalDate.parse(z.path("von").asText());
                    !d.isAfter(LocalDate.parse(z.path("bis").asText())); d = d.plusDays(1)) {
                tage.add(new Tag(d, t.path("lade_laden").asDouble(), t.path("lade_entladen").asDouble(),
                        t.path("lade_punkte").asDouble(), t.path("entlade_laden").asDouble(),
                        t.path("entlade_entladen").asDouble(), t.path("entlade_punkte").asDouble(),
                        z.path("spruenge").asInt(0)));
            }
        }
        Set<LocalDate> erste = new HashSet<>();
        f.path("erste_tage").forEach(d -> erste.add(LocalDate.parse(d.asText())));

        Gesundheit g = SpeicherGesundheitRegel.gesundheit(tage, erste, f.path("nenn_kwh").asDouble(),
                LocalDate.parse(f.path("heute").asText()));

        JsonNode e = f.path("erwartet");
        assertThat(g.zustand().name().toLowerCase()).isEqualTo(e.path("zustand").asText());
        zahl(e, "kwh", g.kwh(), 0.005);
        zahl(e, "anteil", g.anteil(), 0.00005);
        zahl(e, "vergleich", g.vergleich(), 0.00005);
        if (e.has("plus_minus")) {
            assertThat(g.plusMinus()).isEqualTo(e.path("plus_minus").asInt());
        }
        if (e.has("zyklen")) {
            assertThat(g.zyklen()).isEqualTo(e.path("zyklen").asInt());
        }
        if (e.has("stand")) {
            assertThat(g.stand()).hasToString(e.path("stand").asText());
        }
        if (e.has("springt")) {
            assertThat(g.springt()).isEqualTo(e.path("springt").asBoolean());
        }
        if (e.has("vor_jahr")) {
            assertThat(g.vorJahr()).isEqualTo(e.path("vor_jahr").asBoolean());
        }
        if (e.has("stabil_seit")) {
            assertThat(g.stabilSeit()).hasToString(e.path("stabil_seit").asText());
        }
        assertThat(g.verlauf()).hasSize(12);
    }

    private static void zahl(JsonNode erwartet, String feld, Double ist, double toleranz) {
        if (!erwartet.has(feld)) {
            return;
        }
        if (erwartet.get(feld).isNull()) {
            assertThat(ist).as(feld).isNull();
        } else {
            assertThat(ist).as(feld).isCloseTo(erwartet.get(feld).asDouble(), within(toleranz));
        }
    }
}
