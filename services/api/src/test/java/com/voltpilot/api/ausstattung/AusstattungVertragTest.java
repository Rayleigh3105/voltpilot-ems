package com.voltpilot.api.ausstattung;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.topology.TopologyDeriver;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/**
 * Rein, ohne Docker: {@link AusstattungRegel} gegen {@code docs/contracts/anlage-ausstattung-vectors.json} - die Liste
 * der Arten mit allen Eigenschaften, die Prüfung einer Angabe, die Fähigkeiten, die Ableitung aus vorhandenen Daten
 * und die wirksame Ausstattung. Das Portal liest dieselbe Datei ({@code ausstattung.test.ts}).
 */
class AusstattungVertragTest {

    private static final Path VEKTOREN = Path.of("..", "..", "docs", "contracts", "anlage-ausstattung-vectors.json");
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static JsonNode v;

    @BeforeAll
    static void lade() throws IOException {
        v = MAPPER.readTree(Files.readString(VEKTOREN));
    }

    @Test
    void dieArtenSindDieDesVertrags() {
        List<AusstattungRegel.Art> ausVertrag = new ArrayList<>();
        for (JsonNode a : v.path("arten")) {
            ausVertrag.add(new AusstattungRegel.Art(a.path("id").asText(), a.path("wort").asText(),
                    a.path("rolle").asText(), texte(a.path("groessen")), a.path("prognose").asText(),
                    texte(a.path("katalog")), a.path("allein").asBoolean()));
        }
        assertThat(ausVertrag).hasSize(9).isEqualTo(AusstattungRegel.ARTEN);
        assertThat(AusstattungRegel.IDS).doesNotHaveDuplicates();
    }

    @Test
    void jedeEigenschaftKommtAusIhremVokabular() {
        JsonNode vok = v.path("vokabular");
        for (AusstattungRegel.Art a : AusstattungRegel.ARTEN) {
            assertThat(texte(vok.path("rolle"))).as(a.id()).contains(a.rolle());
            assertThat(texte(vok.path("prognose"))).as(a.id()).contains(a.prognose());
            assertThat(texte(vok.path("katalog"))).as(a.id()).containsAll(a.katalog());
        }
        assertThat(texte(vok.path("grund"))).containsExactly(AusstattungRegel.GRUND_LEER,
                AusstattungRegel.GRUND_UNBEKANNT, AusstattungRegel.GRUND_NICHT_ALLEIN);
        assertThat(texte(vok.path("quelle"))).containsExactly(AusstattungRegel.QUELLE_ANGABE,
                AusstattungRegel.QUELLE_ABGELEITET, AusstattungRegel.QUELLE_UNBEKANNT);
        assertThat(texte(vok.path("beleg"))).isEqualTo(AusstattungRegel.BELEGE);
        assertThat(texte(vok.path("prognose")).stream().filter(p -> !p.equals(AusstattungRegel.PROGNOSE_KEINE)))
                .containsExactlyElementsOf(AusstattungRegel.PROGNOSEN);
    }

    @Test
    void angaben() {
        for (JsonNode f : v.path("angaben")) {
            String fall = f.path("fall").asText();
            AusstattungRegel.Pruefung p = AusstattungRegel.pruefe(texte(f.path("eingabe")));
            if (f.path("gueltig").asBoolean()) {
                assertThat(p.gueltig()).as(fall).isTrue();
                assertThat(p.normal()).as(fall).isEqualTo(texte(f.path("normal")));
            } else {
                assertThat(p.grund()).as(fall).isEqualTo(f.path("grund").asText());
                assertThat(p.normal()).as(fall).isNull();
            }
        }
        assertThat(AusstattungRegel.pruefe(null).grund()).isEqualTo(AusstattungRegel.GRUND_LEER);
    }

    @Test
    void faehigkeiten() {
        for (JsonNode f : v.path("faehigkeiten")) {
            JsonNode e = f.path("erwartet");
            assertThat(AusstattungRegel.faehigkeiten(texte(f.path("arten")))).as(f.path("fall").asText())
                    .isEqualTo(new AusstattungRegel.Faehigkeiten(e.path("erzeugt").asBoolean(),
                            e.path("sonne").asBoolean(), e.path("erzeugtOhneSonne").asBoolean(),
                            e.path("speichert").asBoolean(), e.path("steuerbareVerbraucher").asBoolean(),
                            texte(e.path("prognosen"))));
        }
        assertThat(AusstattungRegel.faehigkeiten(null)).as("unbekannt ist keine Null").isNull();
    }

    /** Die Felder der Fähigkeiten sind die des Vertrags - in der Antwort der Route dieselben Namen. */
    @Test
    void dieFelderDerFaehigkeitenSindDieDesVertrags() {
        List<String> felder = java.util.Arrays.stream(AusstattungRegel.Faehigkeiten.class.getRecordComponents())
                .map(c -> c.getName()).toList();
        for (JsonNode f : v.path("faehigkeiten")) {
            List<String> namen = new ArrayList<>();
            f.path("erwartet").fieldNames().forEachRemaining(namen::add);
            assertThat(namen).as(f.path("fall").asText()).isEqualTo(felder);
        }
    }

    @Test
    void dieRegelnDerAbleitungSindDieDesVertrags() {
        JsonNode r = v.path("ableitung_regeln");
        Map<String, Map<String, List<String>>> ausVertrag = new LinkedHashMap<>();
        for (String beleg : AusstattungRegel.BELEGE) {
            Map<String, List<String>> regel = new LinkedHashMap<>();
            r.path(beleg).fields().forEachRemaining(e -> regel.put(e.getKey(), texte(e.getValue())));
            ausVertrag.put(beleg, regel);
        }
        assertThat(ausVertrag).isEqualTo(AusstattungRegel.REGELN);
        assertThat(Set.copyOf(texte(r.path("befund")))).isEqualTo(AusstattungRegel.BEFUND);
        // Die Messung liest die Rollen der Topologie - dieselben Wörter wie hasPv/hasStorage.
        assertThat(AusstattungRegel.REGELN.get(AusstattungRegel.BELEG_MESSUNG))
                .containsOnlyKeys(TopologyDeriver.ROLE_PV, TopologyDeriver.ROLE_STORAGE);
        // Nie nur_verbrauch aus einer Ableitung.
        AusstattungRegel.REGELN.values().forEach(regel -> regel.values()
                .forEach(arten -> assertThat(arten).doesNotContain("nur_verbrauch")));
    }

    @Test
    void ableitung() {
        for (JsonNode f : v.path("ableitung")) {
            JsonNode b = f.path("bestand");
            List<AusstattungRegel.Abgeleitet> erwartet = new ArrayList<>();
            for (JsonNode e : f.path("erwartet")) {
                erwartet.add(new AusstattungRegel.Abgeleitet(e.path("art").asText(), texte(e.path("belege"))));
            }
            assertThat(AusstattungRegel.ableiten(new AusstattungRegel.Bestand(texte(b.path("asset")),
                    texte(b.path("registerbild")), texte(b.path("messung")), texte(b.path("geraet")))))
                    .as(f.path("fall").asText()).isEqualTo(erwartet);
        }
    }

    @Test
    void wirksam() {
        for (JsonNode f : v.path("wirksam")) {
            List<AusstattungRegel.Abgeleitet> abgeleitet = new ArrayList<>();
            for (JsonNode e : f.path("abgeleitet")) {
                abgeleitet.add(new AusstattungRegel.Abgeleitet(e.path("art").asText(), texte(e.path("belege"))));
            }
            JsonNode e = f.path("erwartet");
            List<String> angabe = f.path("angabe").isNull() ? null : texte(f.path("angabe"));
            assertThat(AusstattungRegel.wirksam(angabe, abgeleitet)).as(f.path("fall").asText())
                    .isEqualTo(new AusstattungRegel.Wirksam(e.path("arten").isNull() ? null : texte(e.path("arten")),
                            e.path("quelle").asText()));
        }
    }

    @Test
    void mastrEnergietraeger() {
        JsonNode m = v.path("mastr_energietraeger");
        Map<String, String> regeln = new LinkedHashMap<>();
        m.path("regeln").fields().forEachRemaining(e -> regeln.put(e.getKey(), e.getValue().asText()));
        assertThat(regeln).isEqualTo(AusstattungRegel.MASTR_ENERGIETRAEGER);
        assertThat(AusstattungRegel.IDS).containsAll(regeln.values());
        assertThat(m.path("faelle")).isNotEmpty();
        for (JsonNode f : m.path("faelle")) {
            String fall = f.path("fall").asText();
            String energietraeger = f.path("energietraeger").isNull() ? null : f.path("energietraeger").asText();
            String erwartet = f.path("art").isNull() ? null : f.path("art").asText();
            assertThat(AusstattungRegel.artAusMastrEnergietraeger(energietraeger)).as(fall).isEqualTo(erwartet);
        }
    }

    private static List<String> texte(JsonNode n) {
        List<String> out = new ArrayList<>();
        n.forEach(x -> out.add(x.asText()));
        return out;
    }
}
