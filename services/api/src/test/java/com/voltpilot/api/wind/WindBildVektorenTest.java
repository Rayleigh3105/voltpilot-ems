package com.voltpilot.api.wind;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.wind.WindBild.Feld;
import com.voltpilot.api.wind.WindBild.Lesung;
import com.voltpilot.api.wind.WindBild.Segment;
import com.voltpilot.api.wind.WindBild.Wert;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/**
 * Rein, ohne Docker (VOE-545: Vertragsvektoren in Go, Java und TypeScript): der Java-Zwilling liest jeden Fall
 * von {@code docs/contracts/v2/wind-bild-vectors.json} so, wie der Erzeuger der Datei es ausrechnet.
 */
class WindBildVektorenTest {

    private static JsonNode v;

    @BeforeAll
    static void lade() throws Exception {
        v = new ObjectMapper().readTree(Files.readString(
                Path.of("..", "..", "docs", "contracts", "v2", "wind-bild-vectors.json")));
    }

    @Test
    void feldtabelleUndZustaendeSindDieDesVertrags() {
        JsonNode felder = v.path("felder");
        assertThat(WindBild.FELDER).hasSize(felder.size());
        for (int i = 0; i < felder.size(); i++) {
            JsonNode d = felder.get(i);
            Feld f = WindBild.FELDER.get(i);
            String wo = d.path("punkt").asText();
            assertThat(f.vorlage()).isEqualTo(wo);
            assertThat(f.versatz()).as(wo).isEqualTo(d.path("versatz").asInt());
            assertThat(f.typ().name()).as(wo).isEqualTo(d.path("typ").asText());
            assertThat(f.art()).as(wo).isEqualTo(d.path("art").asText());
            assertThat(f.einheit()).as(wo).isEqualTo(d.path("einheit").isNull() ? null : d.path("einheit").asText());
            assertThat(f.skala()).as(wo).isEqualTo(d.path("skala").asDouble());
            assertThat(f.kadenzS()).as(wo).isEqualTo(d.path("kadenz_s").asInt());
            assertThat(f.decktDurch()).as(wo).isEqualTo(d.path("deckt_durch").asText());
            assertThat(f.beiAenderung()).as(wo).isEqualTo(d.path("bei_aenderung").asBoolean());
            Map<Long, String> woerter = new LinkedHashMap<>();
            d.path("vokabular").fields().forEachRemaining(e -> woerter.put(Long.parseLong(e.getKey()), e.getValue().asText()));
            assertThat(f.vokabular() == null ? Map.of() : f.name().equals("grund") ? WindBild.GRUND_WOERTER
                    : WindBild.ZUSTAND_WOERTER).as(wo).isEqualTo(woerter);
            if (f.vokabular() != null) assertThat(f.vokabular()).as(wo).isEqualTo(woerter.keySet());
        }
    }

    @Test
    void leseFaelle() {
        for (JsonNode fall : v.path("faelle")) {
            String name = fall.path("name").asText();
            List<Segment> segs = new ArrayList<>();
            for (JsonNode s : fall.path("input").path("segmente")) {
                int[] woerter = new int[s.path("woerter").size()];
                for (int i = 0; i < woerter.length; i++) woerter[i] = s.path("woerter").get(i).asInt();
                segs.add(new Segment(s.path("ab").asInt(), woerter));
            }
            Lesung ist = WindBild.lies(segs);
            JsonNode soll = fall.path("expected");
            assertThat(ist.grund()).as(name).isEqualTo(soll.path("grund").isNull() ? null : soll.path("grund").asText());
            JsonNode kopf = soll.path("kopf");
            if (!kopf.isMissingNode()) {
                assertThat(ist.kopf()).as(name).isEqualTo(new WindBild.Kopf(kopf.path("version_haupt").asInt(),
                        kopf.path("version_neben").asInt(), kopf.path("n_windraeder").asInt(),
                        kopf.path("herzschlag").asInt()));
            }
            Map<String, Long> werte = new LinkedHashMap<>();
            soll.path("werte").fields().forEachRemaining(
                    e -> werte.put(e.getKey(), e.getValue().isNull() ? null : e.getValue().asLong()));
            Map<String, String> gruende = new LinkedHashMap<>();
            soll.path("gruende").fields().forEachRemaining(e -> gruende.put(e.getKey(), e.getValue().asText()));
            Map<String, Long> istWerte = new LinkedHashMap<>();
            Map<String, String> istGruende = new LinkedHashMap<>();
            for (Wert w : ist.werte()) {
                istWerte.put(w.punkt(), w.roh());
                if (w.grund() != null) istGruende.put(w.punkt(), w.grund());
            }
            assertThat(istWerte).as(name).isEqualTo(werte);
            assertThat(istGruende).as(name).isEqualTo(gruende);
        }
    }
}
