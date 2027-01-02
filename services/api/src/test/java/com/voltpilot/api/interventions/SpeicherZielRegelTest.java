package com.voltpilot.api.interventions;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.voltpilot.api.interventions.Handeingriff.Abgelehnt;
import com.voltpilot.api.interventions.Handeingriff.ZielBand;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

/** Auftrag: Ladestand 15 bis 95 % in 5er-Schritten, Uhrzeit 30 min bis 24 h, begrenzt durch Reserve und Höchststand. */
class SpeicherZielRegelTest {

    private static final Instant JETZT = Instant.parse("2026-12-15T09:00:00Z");

    @Test
    void dasBandLiegtZwischenReserveUndHoechststand() {
        assertThat(Handeingriff.zielBand(null, null, null)).contains(new ZielBand(15, 95));
        assertThat(Handeingriff.zielBand(new BigDecimal("10"), new BigDecimal("22"), new BigDecimal("90")))
                .contains(new ZielBand(25, 90));
        assertThat(Handeingriff.zielBand(new BigDecimal("48"), null, new BigDecimal("49"))).isEmpty();
    }

    @Test
    void derLadestandGehtNurInFuenferschrittenImBand() {
        ZielBand band = new ZielBand(20, 90);
        assertThat(Handeingriff.zielSoc(80, band)).isEqualTo(80);
        for (Integer falsch : new Integer[] {null, 82, 15, 95}) {
            assertThatThrownBy(() -> Handeingriff.zielSoc(falsch, band)).as("%s", falsch)
                    .isInstanceOf(Abgelehnt.class).hasMessageContaining("zwischen 20 und 90 %");
        }
    }

    @Test
    void dieUhrzeitLiegt30MinutenBis24StundenVoraus() {
        assertThat(Handeingriff.zielEnde(JETZT.plus(Duration.ofMinutes(30)), JETZT))
                .isEqualTo(Instant.parse("2026-12-15T09:30:00Z"));
        assertThat(Handeingriff.zielEnde(JETZT.plus(Duration.ofHours(24)), JETZT))
                .isEqualTo(Instant.parse("2026-12-16T09:00:00Z"));
        assertThatThrownBy(() -> Handeingriff.zielEnde(JETZT.plus(Duration.ofMinutes(29)), JETZT))
                .hasMessageContaining("mindestens 30 Minuten");
        assertThatThrownBy(() -> Handeingriff.zielEnde(JETZT.plus(Duration.ofHours(24)).plusSeconds(1), JETZT))
                .hasMessageContaining("höchstens 24 Stunden");
        assertThatThrownBy(() -> Handeingriff.zielEnde(null, JETZT)).hasMessageContaining("Uhrzeit");
    }
}
