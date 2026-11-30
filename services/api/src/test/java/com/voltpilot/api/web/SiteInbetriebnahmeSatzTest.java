package com.voltpilot.api.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Der Satz der Route {@code PUT …/inbetriebnahme}: ein Monat wird zu ihrem ersten Tag. */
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
    void einVollerTagWirdAufDenErstenDesselbenMonatsGerundet() {
        assertThat(SiteController.parseMonatOderNull("2020-11-17")).isEqualTo(LocalDate.of(2020, 11, 1));
    }

    @Test
    void unlesbaresIst400MitDeutschemGrund() {
        for (String falsch : new String[] {"abc", "2020", "2020-13", "2020/11"}) {
            assertThatThrownBy(() -> SiteController.parseMonatOderNull(falsch))
                    .as(falsch)
                    .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
                        assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                        assertThat(e.getReason()).contains("Monat");
                    });
        }
    }
}
