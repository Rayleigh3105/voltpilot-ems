package com.voltpilot.api.templates;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/** VOE-620: die API liest ihre Kopie der Steuer-Datenblätter; Freigaben stehen nur im Katalog. */
class WallboxDatenblattTest {

    @Test
    void dieKopieIstDerKatalog() throws IOException {
        Path katalog = Path.of("../../catalog/wallboxes");
        try (Stream<Path> modelle = Files.list(katalog).filter(Files::isDirectory)) {
            assertThat(modelle.toList()).isNotEmpty().allSatisfy(modell -> {
                var kopie = getClass().getResourceAsStream("/wallboxdatenblatt/" + modell.getFileName() + ".json");
                assertThat(kopie).as("Kopie zu %s", modell).isNotNull();
                assertThat(kopie.readAllBytes()).isEqualTo(Files.readAllBytes(modell.resolve("steuern.json")));
            });
        }
    }
}
