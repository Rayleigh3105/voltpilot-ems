package com.voltpilot.api.history;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.consumers.ConsumerAuditRepository.AuditRow;
import com.voltpilot.api.web.dto.HistoryEventDto;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Auftrag: nach der Uhrzeit steht im Verlauf, was erreicht wurde (Konzept konzept-speicher-ladestand). */
class SpeicherZielVerlaufTest {

    private static final UUID SPEICHER = UUID.fromString("00000000-0000-0000-0000-0000000000aa");
    private static final Instant VON = Instant.parse("2026-12-14T23:00:00Z");
    private static final Instant BIS = Instant.parse("2026-12-15T23:00:00Z");
    /** 10:00 in Berlin: das Ziel des Beispieltags wird gesetzt. */
    private static final Instant GESETZT = Instant.parse("2026-12-15T09:00:00Z");
    private static final String ZIEL = "speicher_ziel 80 % bis 2026-12-15T16:00:00Z";

    private static AuditRow zeile(long id, UUID entity, String art, String detail, Instant um) {
        return new AuditRow(id, entity, art, null, null, "kunde", detail, um);
    }

    private static List<HistoryEventDto> verlauf(Instant jetzt, BigDecimal ladestand, AuditRow... zeilen) {
        return SpeicherZielVerlauf.ereignisse(List.of(zeilen), VON, BIS, jetzt, zeit -> ladestand);
    }

    @Test
    void nenntNachDerUhrzeitDenErreichtenStand() {
        AuditRow ziel = zeile(1, SPEICHER, "device_override_started", ZIEL, GESETZT);

        assertThat(verlauf(BIS, new BigDecimal("79.6"), ziel)).singleElement().satisfies(e -> {
            assertThat(e.type()).isEqualTo("speicher-ziel");
            assertThat(e.text()).isEqualTo("Speicher-Ziel 80 % um 17:00: erreicht (80 %)");
            assertThat(e.end()).isEqualTo(Instant.parse("2026-12-15T16:00:00Z"));
            assertThat(e.facts()).containsExactly(new HistoryEventDto.Fact("Ziel", "80 %"));
        });
        assertThat(verlauf(BIS, new BigDecimal("50"), ziel)).singleElement()
                .extracting(HistoryEventDto::text)
                .isEqualTo("Speicher-Ziel 80 % um 17:00: erreicht waren 50 %");
        assertThat(verlauf(BIS, null, ziel)).singleElement().satisfies(e -> {
            assertThat(e.text()).endsWith("der Ladestand zur Uhrzeit wurde nicht gemessen");
            assertThat(e.value()).isNull();
        });
    }

    @Test
    void einErsetztesBeendetesOderLaufendesZielHatKeinErgebnis() {
        AuditRow ziel = zeile(1, SPEICHER, "device_override_started", ZIEL, GESETZT);
        Instant mittag = Instant.parse("2026-12-15T11:00:00Z");
        BigDecimal stand = new BigDecimal("60");

        assertThat(verlauf(mittag, stand, ziel)).isEmpty();
        assertThat(verlauf(BIS, stand, ziel,
                zeile(2, SPEICHER, "device_override_started", "speicher_halten bis 2026-12-15T12:00:00Z", mittag)))
                .isEmpty();
        assertThat(verlauf(BIS, stand, ziel, zeile(2, SPEICHER, "device_override_cleared", null, mittag))).isEmpty();
        assertThat(verlauf(BIS, stand, ziel, zeile(2, null, "automation_paused", "bis morgen", mittag))).isEmpty();
        // Ein Eingriff NACH der Uhrzeit ändert am Ergebnis nichts.
        assertThat(verlauf(BIS, stand, ziel,
                zeile(2, SPEICHER, "device_override_cleared", null, Instant.parse("2026-12-15T17:00:00Z"))))
                .hasSize(1);
    }
}
