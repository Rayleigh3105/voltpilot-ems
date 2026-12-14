package com.voltpilot.api.erzeuger;

import static com.voltpilot.api.erzeuger.LeistungsgrenzeService.Schritt.NICHTS;
import static com.voltpilot.api.erzeuger.LeistungsgrenzeService.Schritt.SENDEN;
import static com.voltpilot.api.erzeuger.LeistungsgrenzeService.Schritt.ZURUECKNEHMEN;
import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.erzeuger.LeistungsgrenzeRepository.Grenze;
import com.voltpilot.api.erzeuger.LeistungsgrenzeService.Schritt;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Wann ein Herzschlag der Box die Grenze nachsendet oder zurücknimmt ({@link LeistungsgrenzeService#abgleich}). */
class LeistungsgrenzeAbgleichTest {

    private static final Instant JETZT = Instant.parse("2026-12-14T12:10:00Z");
    private static final Instant GESENDET = JETZT.minusSeconds(600);

    private static Koppelbild.Wunsch wunsch(String grund, long watt) {
        return new Koppelbild.Wunsch("limit_w", grund, watt, 3);
    }

    private static Koppelbild.Stand stand(String lage, Instant gelesen, Koppelbild.Wunsch w, boolean test) {
        return new Koppelbild.Stand("DQ-1", lage, null, gelesen, "1.0", "angenommen", 58, List.of(), 1, 0,
                List.of(new Koppelbild.Platz(1, new Koppelbild.Angebot("limit_w", "erzeugung_gesamt", 0, 0, 100_000),
                        List.of("bereit"), w, test, "angenommen", 3, null)));
    }

    private static Koppelbild.Stand bereit(Koppelbild.Wunsch w) {
        return stand("bereit", JETZT.minusSeconds(5), w, false);
    }

    private static Grenze grenze(Instant giltBis, Instant beendet) {
        return new Grenze(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                new BigDecimal("60.000"), new BigDecimal("100.000"), JETZT.minusSeconds(7200), "sub-a", "A. Beispiel",
                giltBis, beendet, beendet == null ? null : "aufgehoben", null, 0, null);
    }

    private static Schritt laeuft(Koppelbild.Stand st) {
        return LeistungsgrenzeService.abgleich(st, 1, grenze(null, null), GESENDET, false, JETZT);
    }

    @Test
    void nachEinemNeustartOhneWunschWirdNachgesendet() {
        assertThat(laeuft(bereit(null))).isEqualTo(SENDEN);
        assertThat(laeuft(bereit(wunsch("markt", 20_000)))).as("der Markt weicht der Grenze von Hand").isEqualTo(SENDEN);
        assertThat(laeuft(bereit(wunsch("hand", 80_000)))).as("ein alter Wert von Hand").isEqualTo(SENDEN);
        assertThat(laeuft(bereit(wunsch("hand", 60_000)))).as("sie steht schon").isEqualTo(NICHTS);
        assertThat(laeuft(bereit(wunsch("netz", 30_000)))).as("das Netz geht vor").isEqualTo(NICHTS);
        assertThat(laeuft(bereit(wunsch(null, 30_000)))).as("unbekannter Grund").isEqualTo(NICHTS);
    }

    @Test
    void geurteiltWirdNurUeberEinenStandNachDemSenden() {
        assertThat(laeuft(stand("bereit", GESENDET.plusSeconds(30), null, false))).isEqualTo(NICHTS);
        assertThat(laeuft(stand("bereit", JETZT.minusSeconds(5), null, true))).as("Schalt-Test läuft").isEqualTo(NICHTS);
        assertThat(laeuft(stand("keine_antwort", JETZT.minusSeconds(5), null, false))).isEqualTo(NICHTS);
        assertThat(laeuft(null)).isEqualTo(NICHTS);
        assertThat(LeistungsgrenzeService.abgleich(bereit(null), 1, grenze(null, null), GESENDET, true, JETZT))
                .as("die Anlage ist pausiert").isEqualTo(NICHTS);
        assertThat(LeistungsgrenzeService.abgleich(bereit(null), null, grenze(null, null), GESENDET, false, JETZT))
                .as("ohne Freigabe").isEqualTo(NICHTS);
        assertThat(LeistungsgrenzeService.abgleich(bereit(null), 1, grenze(null, null), null, false, JETZT))
                .as("nie gesendet").isEqualTo(SENDEN);
    }

    @Test
    void eineAufgehobeneGrenzeWirdNieGesendetNurZurueckgenommen() {
        Grenze aufgehoben = grenze(null, JETZT.minusSeconds(300));
        assertThat(LeistungsgrenzeService.abgleich(bereit(wunsch("hand", 60_000)), 1, aufgehoben, null, false, JETZT))
                .as("die Box hält sie noch").isEqualTo(ZURUECKNEHMEN);
        assertThat(LeistungsgrenzeService.abgleich(bereit(null), 1, aufgehoben, null, false, JETZT)).isEqualTo(NICHTS);
        assertThat(LeistungsgrenzeService.abgleich(bereit(wunsch("markt", 60_000)), 1, aufgehoben, null, false, JETZT))
                .isEqualTo(NICHTS);
        Grenze abgelaufen = grenze(JETZT.minusSeconds(300), null);
        assertThat(LeistungsgrenzeService.abgleich(bereit(null), 1, abgelaufen, GESENDET, false, JETZT))
                .as("ein Ende, das der Takt noch nicht geschlossen hat, ist ein Ende").isEqualTo(NICHTS);
        Grenze lange = grenze(null, JETZT.minusSeconds(6 * 3600));
        assertThat(LeistungsgrenzeService.abgleich(bereit(wunsch("hand", 60_000)), 1, lange, null, false, JETZT))
                .as("nach der Kappe der Box kann das nicht mehr diese Grenze sein").isEqualTo(NICHTS);
    }
}
