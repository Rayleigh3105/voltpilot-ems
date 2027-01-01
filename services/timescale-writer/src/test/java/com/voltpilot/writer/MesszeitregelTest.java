package com.voltpilot.writer;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** Die zweite Schranke traegt dieselben Zahlen wie der Vertrag (E13) - Zwilling der Datenannahme. */
class MesszeitregelTest {

    @Test
    void dieGrenzenSindDieDesVertrags() throws Exception {
        JsonNode regeln = new ObjectMapper()
                .readTree(Files.readString(Path.of("../../docs/contracts/v2/events-vocabulary-vectors.json")))
                .path("regeln");
        assertThat(Messzeitregel.ZUKUNFT_HOECHSTENS_S)
                .isEqualTo(regeln.path("zukunft_hoechstens_s").asLong());
        assertThat(Messzeitregel.VERGANGENHEIT_HOECHSTENS_S)
                .isEqualTo(regeln.path("vergangenheit_hoechstens_s").asLong());
    }
}
