package com.voltpilot.api.netzspannung;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** Die Grenzen 207/218/242/253 V aus dem Auftrag, an den mit dem Portal gemeinsamen Vektor gebunden. */
class NetzspannungRegelnTest {

    @Test
    void stufenWieImVektor() throws IOException {
        JsonNode vektor = new ObjectMapper()
                .readTree(Path.of("../../docs/contracts/netzspannung-vectors.json").toFile());
        assertThat(vektor.get("stufen")).isNotEmpty();
        for (JsonNode fall : vektor.get("stufen")) {
            Double volt = fall.get("volt").isNull() ? null : fall.get("volt").asDouble();
            String erwartet = fall.get("stufe").isNull() ? null : fall.get("stufe").asText();
            assertThat(NetzspannungRegeln.stufe(volt)).as("%s V", volt).isEqualTo(erwartet);
        }
    }
}
