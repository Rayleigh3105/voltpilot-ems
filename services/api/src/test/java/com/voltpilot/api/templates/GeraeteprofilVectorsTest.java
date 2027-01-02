package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die API prüft ein Geräteprofil nach denselben Regeln wie die Box (geraeteprofil.md), und eine nie an echter
 * Hardware geprüfte Baureihe ist für Kunden gesperrt, bis die Einstellung etwas anderes sagt (Entscheid VOE-612).
 */
class GeraeteprofilVectorsTest {

    private static JsonNode vektoren() throws IOException {
        return new ObjectMapper().readTree(Path.of("../../docs/contracts/v2/geraeteprofil-vectors.json").toFile());
    }

    @Test
    void dieRegelnSindDieDerBox() throws IOException {
        for (JsonNode r : vektoren().path("rules")) {
            List<String> codes = new ArrayList<>();
            r.path("codes").forEach(c -> codes.add(c.asText()));
            assertThat(Geraeteprofil.lies(r.get("profile")).codes()).as(r.path("name").asText())
                    .containsExactlyInAnyOrderElementsOf(codes);
        }
    }

    @Test
    void waehlbarFolgtEinstellungUndPruefstand() throws IOException {
        JsonNode v = vektoren();
        for (JsonNode s : v.path("selectable")) {
            com.fasterxml.jackson.databind.node.ObjectNode profil = v.get("profile").deepCopy();
            profil.set("bench", s.get("bench"));
            Boolean einstellung = s.get("setting").isNull() ? null : s.get("setting").asBoolean();
            assertThat(Geraeteprofil.waehlbar(einstellung, Geraeteprofil.COMMUNICATION, profil.toString()))
                    .as(s.path("name").asText()).isEqualTo(s.path("expect").asBoolean());
        }
        assertThat(Geraeteprofil.waehlbar(null, "modbus_tcp", null)).as("ohne Profil wie bisher").isTrue();
        assertThat(Geraeteprofil.waehlbar(false, "fronius_sunspec", null)).as("eingebaute Marke gesperrt")
                .isFalse();
    }
}
