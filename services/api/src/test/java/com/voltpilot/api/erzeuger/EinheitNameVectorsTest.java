package com.voltpilot.api.erzeuger;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;

/**
 * Ein Motor heißt in Befunden und Meldungen so wie in den Motorzeilen des Portals (Fehlerbehebung: Befunde nannten einen
 * Motor ohne Bezeichnung nach dem Typ aus dem Bild): {@link EinheitName} gegen {@code erzeuger-einheit-name-vectors.json},
 * dieselben Fälle, an die {@code einheitName} im Portal gebunden ist.
 */
class EinheitNameVectorsTest {

    private static final Path VEKTOREN = Path.of("../../docs/contracts/v2/erzeuger-einheit-name-vectors.json");

    @TestFactory
    Stream<DynamicTest> derNameIstDerDesPortals() throws Exception {
        JsonNode v = new ObjectMapper().readTree(Files.readString(VEKTOREN));
        return StreamSupport.stream(v.path("faelle").spliterator(), false)
                .map(f -> DynamicTest.dynamicTest(f.path("name").asText(), () -> {
                    JsonNode e = f.path("einheit");
                    Teil t = new Teil(UUID.randomUUID(), UUID.randomUUID(), Teil.ERZEUGUNGSEINHEIT, null,
                            text(e, "bezeichnung"), text(e, "typ_bild"), null, null, null, e.path("te_nr").asInt(),
                            text(e, "einheit_art"), null, null, text(e, "typ_bild"));
                    JsonNode art = f.path("t_art");
                    Integer tArt = art.isObject()
                            ? EinheitName.artAusBild(new BigDecimal(art.path("wert").asText()), text(art, "qualitaet"))
                            : null;
                    assertThat(EinheitName.von(t, tArt)).isEqualTo(f.path("name_erwartet").asText());
                }));
    }

    private static String text(JsonNode n, String feld) {
        return n.path(feld).isNull() || n.path(feld).isMissingNode() ? null : n.path(feld).asText();
    }
}
