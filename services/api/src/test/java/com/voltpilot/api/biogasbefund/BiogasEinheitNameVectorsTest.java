package com.voltpilot.api.biogasbefund;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;

/**
 * Ein Behälter und ein Antrieb heißen in Befunden und Meldungen so wie auf ihrer Seite im Portal (Prüfbefund: die Regel
 * stand ohne gemeinsame Fälle in Java und TypeScript): {@code behaelterName} und {@code antriebName} gegen
 * {@code biogas-behaelter-antrieb-name-vectors.json}, dieselben Fälle, an die das Portal gebunden ist.
 */
class BiogasEinheitNameVectorsTest {

    private static final Path VEKTOREN = Path.of("../../docs/contracts/v2/biogas-behaelter-antrieb-name-vectors.json");

    @TestFactory
    Stream<DynamicTest> derNameIstDerDesPortals() throws Exception {
        JsonNode v = new ObjectMapper().readTree(Files.readString(VEKTOREN));
        return StreamSupport.stream(v.path("faelle").spliterator(), false)
                .map(f -> DynamicTest.dynamicTest(f.path("name").asText(), () -> {
                    boolean behaelter = "behaelter".equals(f.path("einheit").asText());
                    int nr = f.path("nr").asInt();
                    Integer art = f.path("art").isNull() ? null : f.path("art").asInt();
                    Map<String, Map<String, String>> namen = f.path("eingetragen").isNull() ? Map.of()
                            : Map.of(behaelter ? "b" : "a", Map.of(String.valueOf(nr), f.path("eingetragen").asText()));
                    String name;
                    if (behaelter) {
                        Map<Integer, Integer> arten = new HashMap<>();
                        for (int i = 0; i < f.path("alle_arten").size(); i++) {
                            arten.put(i + 1, f.path("alle_arten").get(i).asInt());
                        }
                        name = BiogasBefundDienst.behaelterName(namen, nr, art, arten);
                    } else {
                        name = BiogasBefundDienst.antriebName(namen, nr, art);
                    }
                    assertThat(name).isEqualTo(f.path("name_erwartet").asText());
                }));
    }
}
