package com.voltpilot.api.werkstatt;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.werkstatt.WerkstattService.HostBeleg;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Der echte Fall (VOE-191, Produktionsstand vom 15.12.2026): Ein PFC200 bekam in drei abgebrochenen Läufen drei
 * Kennungen, die Einlösung trug jeweils denselben Host-Schlüssel; erst der vierte Lauf wurde abgenommen.
 */
class WerkstattAbgeloestDurchTest {

    private static final String PFC = "SHA256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String MANGO = "SHA256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    @Test
    void abgebrocheneLaeufeNennenDieAbgenommeneBoxAlsNachfolger() {
        Map<String, String> r = WerkstattService.abgeloestDurch(List.of(
                new HostBeleg("edge-awkky2d", PFC, Instant.parse("2026-12-03T14:02:00Z")),
                new HostBeleg("edge-t6e7jny", PFC, Instant.parse("2026-12-03T15:24:00Z")),
                new HostBeleg("edge-d3azz6j", PFC, Instant.parse("2026-12-04T12:31:00Z")),
                new HostBeleg("edge-qdtaj8c", PFC, Instant.parse("2026-12-04T14:06:00Z")),
                new HostBeleg("edge-m3qfzxg", MANGO, Instant.parse("2026-12-22T15:24:00Z"))));
        assertThat(r).containsOnlyKeys("edge-awkky2d", "edge-t6e7jny", "edge-d3azz6j");
        assertThat(r.values()).containsOnly("edge-qdtaj8c");
    }

    @Test
    void eineBoxMitEigenemSchluesselIstNieAbgeloest() {
        assertThat(WerkstattService.abgeloestDurch(List.of(
                new HostBeleg("edge-m3qfzxg", MANGO, Instant.parse("2026-12-22T15:24:00Z"))))).isEmpty();
    }

    @Test
    void mehrereBelegeDerselbenReferenzZaehlenMitIhremJuengsten() {
        Map<String, String> r = WerkstattService.abgeloestDurch(List.of(
                new HostBeleg("edge-a", PFC, Instant.parse("2026-12-01T10:00:00Z")),
                new HostBeleg("edge-a", PFC, Instant.parse("2026-12-05T10:00:00Z")),
                new HostBeleg("edge-b", PFC, Instant.parse("2026-12-03T10:00:00Z"))));
        assertThat(r).isEqualTo(Map.of("edge-b", "edge-a"));
    }

    @Test
    void ohneHostSchluesselKeineZuordnung() {
        assertThat(WerkstattService.abgeloestDurch(List.of(
                new HostBeleg("edge-a", null, Instant.parse("2026-12-01T10:00:00Z")),
                new HostBeleg("edge-b", null, Instant.parse("2026-12-03T10:00:00Z"))))).isEmpty();
    }
}
