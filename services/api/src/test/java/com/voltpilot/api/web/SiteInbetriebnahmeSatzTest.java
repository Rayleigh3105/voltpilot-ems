package com.voltpilot.api.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;

/**
 * Der Satz der Route {@code PUT …/inbetriebnahme}: ein Monat wird zu seinem ersten Tag (der Tag
 * ist unbekannt), ein voller Tag bleibt wortgleich - Review 1 zu PR #2067, Punkt 2: sonst würde
 * eine Inbetriebnahme genau an einem EEG-Stichtag (30.07.2022, 25.02.2025) falsch in die Zeit
 * davor zurückgerechnet.
 */
class SiteInbetriebnahmeSatzTest {

    @Test
    void nullUndLeerLoeschenDieAngabe() {
        assertThat(SiteController.parseMonatOderNull(null)).isNull();
        assertThat(SiteController.parseMonatOderNull("")).isNull();
        assertThat(SiteController.parseMonatOderNull("   ")).isNull();
    }

    @Test
    void einMonatWirdZuSeinemErstenTag() {
        assertThat(SiteController.parseMonatOderNull("2020-11")).isEqualTo(LocalDate.of(2020, 11, 1));
        assertThat(SiteController.parseMonatOderNull(" 2026-01 ")).isEqualTo(LocalDate.of(2026, 1, 1));
    }

    @Test
    void einVollerTagBleibtWortgleich() {
        assertThat(SiteController.parseMonatOderNull("2020-11-17")).isEqualTo(LocalDate.of(2020, 11, 17));
    }

    @Test
    void einVollerTagAmEegStichtagWirdNichtAufDenErstenGerundet() {
        // EEG 2023 ab 30.07.2022: ein voller Tag am oder nach dem Stichtag muss genau das bleiben,
        // sonst rechnet die Herleitung (EegRates) mit dem alten, niedrigeren Satz.
        assertThat(SiteController.parseMonatOderNull("2022-07-30")).isEqualTo(LocalDate.of(2022, 7, 30));
        assertThat(SiteController.parseMonatOderNull("2022-07-29")).isEqualTo(LocalDate.of(2022, 7, 29));
        // Solarspitzengesetz (§ 51a) ab 25.02.2025.
        assertThat(SiteController.parseMonatOderNull("2025-02-25")).isEqualTo(LocalDate.of(2025, 2, 25));
        assertThat(SiteController.parseMonatOderNull("2025-02-24")).isEqualTo(LocalDate.of(2025, 2, 24));
    }

    @Test
    void unlesbaresWirftDieEigeneAblehnung() {
        // `UngueltigeInbetriebnahme` wird erst über ihren `@ExceptionHandler` (Klasse
        // `SiteController`) zu einer 400 mit deutschem Grund - das prüft die Integration
        // (`SiteProfileApiTest`), hier nur die reine Ableitung.
        for (String falsch : new String[] {"abc", "2020", "2020-13", "2020/11"}) {
            assertThatThrownBy(() -> SiteController.parseMonatOderNull(falsch))
                    .as(falsch)
                    .isInstanceOf(SiteController.UngueltigeInbetriebnahme.class);
        }
    }
}
