package com.voltpilot.api.fernwartung;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Regel „Tunnel-Gesundheit ehrlich melden" gegen ihren Vektor
 * ({@code docs/contracts/tunnel-gesundheit-vectors.json}); das Portal liest
 * denselben Vektor für seine Sätze.
 */
class TunnelGesundheitTest {

    private static final Path VEKTOR = Path.of("..", "..", "docs", "contracts", "tunnel-gesundheit-vectors.json");
    private static final Path QUELLEN = Path.of("src", "main", "java", "com", "voltpilot", "api");

    private final ObjectMapper json = new ObjectMapper();

    @Test
    void jederFallDesVektorsErgibtSeinUrteil() throws Exception {
        JsonNode v = json.readTree(Files.readString(VEKTOR));
        Instant jetzt = Instant.parse(v.get("jetzt").asText());
        assertThat(v.get("faelle")).hasSizeGreaterThan(10);
        for (JsonNode fall : v.get("faelle")) {
            String name = fall.get("name").asText();
            JsonNode e = fall.get("eingabe");
            TunnelGesundheit.Urteil u = TunnelGesundheit.beurteile(new TunnelGesundheit.Eingabe(
                    e.get("gesperrt").asBoolean(), zeit(jetzt, e, "dienstGestartetUm"), zeit(jetzt, e, "meldungAm"),
                    zeit(jetzt, e, "verbundenSeit"), zeit(jetzt, e, "gefragtUm"), zeit(jetzt, e, "boxGemeldetAm"),
                    zeit(jetzt, e, "boxAntwortAm"), zeit(jetzt, e, "boxStartAm"), text(e, "boxGrund")), jetzt);
            JsonNode erwartet = fall.get("urteil");
            assertThat(u.zustand()).as(name).isEqualTo(erwartet.get("zustand").asText());
            assertThat(u.seit()).as(name + ": seit").isEqualTo(zeit(jetzt, erwartet, "seit"));
            assertThat(u.seitMindestens()).as(name + ": seitMindestens")
                    .isEqualTo(erwartet.get("seitMindestens").asBoolean());
            List<String> ursachen = new ArrayList<>();
            erwartet.get("ursachen").forEach(n -> ursachen.add(n.asText()));
            assertThat(u.ursachen()).as(name + ": ursachen").containsExactlyElementsOf(ursachen);
            assertThat(u.boxGrund()).as(name + ": boxGrund").isEqualTo(text(erwartet, "boxGrund"));
            assertThat(u.boxAntwortAm()).as(name + ": boxAntwortAm").isEqualTo(zeit(jetzt, erwartet, "boxAntwortAm"));
            assertThat(u.gestoert()).as(name).isEqualTo("gestoert".equals(u.zustand()));
        }
    }

    @Test
    void vokabularUndSchwellenStehenImVektorWieImCode() throws Exception {
        JsonNode v = json.readTree(Files.readString(VEKTOR));
        List<String> ursachen = new ArrayList<>();
        v.get("ursachen").forEach(n -> ursachen.add(n.asText()));
        assertThat(ursachen).containsExactlyElementsOf(TunnelGesundheit.URSACHEN);
        List<String> zustaende = new ArrayList<>();
        v.get("zustaende").forEach(n -> zustaende.add(n.asText()));
        assertThat(zustaende).containsExactly(TunnelGesundheit.OK, TunnelGesundheit.GESTOERT,
                TunnelGesundheit.NICHT_VERBUNDEN, TunnelGesundheit.UNBEKANNT, TunnelGesundheit.GESPERRT);
        assertThat(Duration.ofSeconds(v.get("stoerungAbS").asLong())).isEqualTo(TunnelGesundheit.STOERUNG_AB);
        assertThat(Duration.ofSeconds(v.get("frischS").asLong())).isEqualTo(TunnelGesundheit.FRISCH);
        // Jede Ursache und jeder Zustand kommt in mindestens einem Fall vor.
        String faelle = v.get("faelle").toString();
        for (String wort : ursachen) {
            assertThat(faelle).as(wort).contains("\"" + wort + "\"");
        }
        for (String wort : zustaende) {
            assertThat(faelle).as(wort).contains("\"zustand\":\"" + wort + "\"");
        }
    }

    /** Wie die Rückmeldung: Der Soll-Stand liest auch das Urteil nicht. */
    @Test
    void derSollStandKenntDieGesundheitNicht() throws Exception {
        for (String datei : List.of("fernwartung/FernwartungService.java", "fernwartung/FernwartungRepository.java",
                "web/FernwartungSollController.java")) {
            assertThat(Files.readString(QUELLEN.resolve(datei))).as(datei).doesNotContain("TunnelGesundheit")
                    .doesNotContain("wartung_gemeldet_am");
        }
    }

    private static Instant zeit(Instant jetzt, JsonNode n, String feld) {
        JsonNode w = n.get(feld);
        return w == null || w.isNull() ? null : jetzt.plusSeconds(w.asLong());
    }

    private static String text(JsonNode n, String feld) {
        JsonNode w = n.get(feld);
        return w == null || w.isNull() ? null : w.asText();
    }
}
