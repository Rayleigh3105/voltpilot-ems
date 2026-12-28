package com.voltpilot.api.strings;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** Die API liest den Vertrag der Messeingänge als Ressource; er darf nicht vom Vertrag abweichen. */
class StringVertragTest {

    @Test
    void ressourceIstDerVertrag() throws IOException {
        assertThat(Files.readString(Path.of("src/main/resources/messeingaenge.json")))
                .isEqualTo(Files.readString(Path.of("../../docs/contracts/v2/messeingaenge.json")));
    }
}
