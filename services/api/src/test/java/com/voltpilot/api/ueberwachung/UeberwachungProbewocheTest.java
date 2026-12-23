package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.ueberwachung.UeberwachungRepository.UeberwachungZeile;
import com.voltpilot.api.web.dto.UeberwachungDto;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Die Probewoche der Biogas-Meldungen (VOE-293 Teil bhkw-befunde) in der Liste der Überwachungen: die Liste zeigt nur,
 * wer heute Meldungen bekommt, und schickt der Aufrufer genau diese Liste beim Speichern zurück, bleiben die Fristen
 * der Einträge stehen - sonst würde ein bloßes Umbenennen die Rollen nach sieben Tagen verlieren oder sofort scharf
 * schalten.
 */
class UeberwachungProbewocheTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Instant JETZT = Instant.parse("2026-12-24T10:00:00Z");

    private static JsonNode json(String text) {
        try {
            return JSON.readTree(text);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Mitten in der Probewoche: die Person gilt bis zum 30., die Rolle ab dem 30. */
    private static final JsonNode PROBEWOCHE = json("""
            [{"person":"sub-jonas","bis":"2026-12-30T10:00:00Z"},
             {"rolle":"betreiber","ab":"2026-12-30T10:00:00Z"}]""");

    private static UeberwachungDto.EmpfaengerEintrag person(String sub) {
        return new UeberwachungDto.EmpfaengerEintrag(sub, null);
    }

    private static UeberwachungDto.EmpfaengerEintrag rolle(String name) {
        return new UeberwachungDto.EmpfaengerEintrag(null, name);
    }

    @Test
    void dieListeZeigtInDerProbewocheNurDiePerson() {
        JsonNode weitVoraus = json("""
                [{"person":"sub-jonas","bis":"2999-01-01T00:00:00Z"},
                 {"rolle":"betreiber","ab":"2999-01-01T00:00:00Z"}]""");
        UeberwachungZeile heute = new UeberwachungZeile(UUID.randomUUID(), null, 1, "Motor steht",
                "biogas.motor_steht", json("{\"anlage\":\"" + UUID.randomUUID() + "\"}"), json("{\"art\":\"zustand\"}"),
                "dringend", weitVoraus, "ab_werk", "system", null, null);

        UeberwachungDto dto = UeberwachungAnlegenService.listenDto(heute, true, Map.of("sub-jonas", "Jonas"));

        assertThat(dto.empfaenger()).extracting(UeberwachungDto.EmpfaengerAnzeige::person, e -> e.rolle())
                .containsExactly(org.assertj.core.groups.Tuple.tuple("sub-jonas", null));
    }

    @Test
    void schicktDerAufruferGenauDieGeltendeListeZurueck_bleibenDieFristenStehen() {
        assertThat(UeberwachungAnlegenService.zeigtGeltende(PROBEWOCHE, List.of(person("sub-jonas")), JETZT)).isTrue();
    }

    @Test
    void eineGeaenderteListeErsetztDieGespeicherte() {
        assertThat(UeberwachungAnlegenService.zeigtGeltende(PROBEWOCHE, List.of(person("sub-jonas"), rolle("betreiber")),
                JETZT)).as("die Rolle gilt noch nicht, sie hinzuzufügen ist eine Änderung").isFalse();
        assertThat(UeberwachungAnlegenService.zeigtGeltende(PROBEWOCHE, List.of(person("sub-anna")), JETZT))
                .as("eine andere Person ersetzt die Probewoche").isFalse();
    }

    @Test
    void ohneFristenIstJedeListeEineAenderung() {
        JsonNode ohne = json("[{\"person\":\"sub-jonas\"}]");
        assertThat(UeberwachungAnlegenService.zeigtGeltende(ohne, List.of(person("sub-jonas")), JETZT)).isFalse();
    }
}
