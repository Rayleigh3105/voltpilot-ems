package com.voltpilot.api.control;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import org.junit.jupiter.api.Test;

/**
 * Der Herzschlag-Block {@code hochlast} der Box (VOE-590: "Meldung, bevor die Grenze reißt"), so wie der Go-Kern ihn
 * schreibt ({@code state.HochlastInfo}).
 */
class HochlastBlockTest {

    private static final Instant EMPFANG = Instant.parse("2027-01-12T08:30:00Z");

    private static java.util.Optional<com.voltpilot.api.repo.HochlastStandRepository.Stand> lies(String json)
            throws Exception {
        return ControlStatusListener.hochlastStand(new ObjectMapper().readTree(json), EMPFANG);
    }

    @Test
    void derBlockDesKernsWirdMitDerEmpfangszeitGelesen() throws Exception {
        var stand = lies("{\"state\":\"knapp\",\"window_start\":\"2027-01-12T08:15:00Z\","
                + "\"window_end\":\"2027-01-12T11:00:00Z\",\"limit_kw\":135}").orElseThrow();

        assertThat(stand.zustand()).isEqualTo("knapp");
        assertThat(stand.ende()).isEqualTo(Instant.parse("2027-01-12T11:00:00Z"));
        assertThat(stand.grenzeKw()).isEqualTo(135);
        assertThat(stand.gemeldetAm()).isEqualTo(EMPFANG);
    }

    @Test
    void einFremdesWortOderEineFehlendeGrenzeWirdNichtGespeichert() throws Exception {
        assertThat(lies("{\"state\":\"prima\",\"window_start\":\"2027-01-12T08:15:00Z\","
                + "\"window_end\":\"2027-01-12T11:00:00Z\",\"limit_kw\":135}")).isEmpty();
        assertThat(lies("{\"state\":\"haelt\",\"window_start\":\"2027-01-12T08:15:00Z\","
                + "\"window_end\":\"2027-01-12T11:00:00Z\"}")).isEmpty();
    }
}
