package com.voltpilot.api.hochlast;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Quelle: Auftrag („mit 10 kW Reserve“, „Anzeige bis 30.09. des ersten Jahres, Nachweis bis 30.06. des Folgejahres“). */
class HochlastBetriebRegelTest {

    private static final List<Fenster> WINTER = List.of(new Fenster("winter", "17:30", "20:00"));

    private static HochlastzeitenRegel.Viertelstunde um(String zeit, int kw) {
        return new HochlastzeitenRegel.Viertelstunde(
                LocalDateTime.parse(zeit).atZone(HochlastzeitenRegel.ZONE).toInstant(), BigDecimal.valueOf(kw));
    }

    @Test
    void derSpeicherMussEnergieJeTagUndLeistungJeViertelstundeTragen() {
        var werte = List.of(um("2026-01-07T17:30", 140), um("2026-01-07T17:45", 140),
                um("2026-01-07T12:00", 300), um("2026-01-08T17:30", 140));
        BigDecimal grenze = BigDecimal.valueOf(100);
        // Je Tag höchstens 2 x 40 kW x 0,25 h = 20 kWh; die Mittagsspitze liegt außerhalb.
        assertThat(HochlastBetriebRegel.deckt(werte, WINTER, grenze, new HochlastBetriebRegel.Speicher(20, 40)))
                .isTrue();
        assertThat(HochlastBetriebRegel.deckt(werte, WINTER, grenze, new HochlastBetriebRegel.Speicher(19, 40)))
                .isFalse();
        assertThat(HochlastBetriebRegel.deckt(werte, WINTER, grenze, new HochlastBetriebRegel.Speicher(20, 39)))
                .isFalse();
    }

    @Test
    void fensterNurAnWerktagenDerJahreszeit() {
        assertThat(HochlastBetriebRegel.fensterAm(LocalDate.parse("2027-01-04"), WINTER))
                .singleElement().satisfies(f -> {
                    assertThat(f.beginn()).hasToString("2027-01-04T16:30:00Z");
                    assertThat(f.ende()).hasToString("2027-01-04T19:00:00Z");
                });
        assertThat(HochlastBetriebRegel.fensterAm(LocalDate.parse("2027-01-02"), WINTER)).as("Samstag").isEmpty();
        assertThat(HochlastBetriebRegel.fensterAm(LocalDate.parse("2027-12-27"), WINTER)).as("zwischen den Jahren")
                .isEmpty();
        assertThat(HochlastBetriebRegel.fensterAm(LocalDate.parse("2027-06-01"), WINTER)).as("Sommer").isEmpty();
    }

    @Test
    void wirdNachDem30SeptemberEingeschaltetZaehltDasFolgejahr() {
        assertThat(HochlastBetriebRegel.erstesJahr(LocalDate.parse("2027-09-30"))).isEqualTo(2027);
        assertThat(HochlastBetriebRegel.erstesJahr(LocalDate.parse("2027-10-01"))).isEqualTo(2028);
        assertThat(HochlastBetriebRegel.nachweisBis(2027)).isEqualTo(LocalDate.parse("2028-06-30"));
    }

    @Test
    void dieGrenzeLiegtZehnKilowattUnterDemHoechstenBezug() {
        var urteil = new HochlastzeitenRegel.Urteil(HochlastzeitenRegel.Zustand.ERREICHT, BigDecimal.valueOf(150),
                BigDecimal.valueOf(100), BigDecimal.valueOf(145), BigDecimal.ZERO);
        assertThat(HochlastBetriebRegel.grenze(urteil)).isEqualByComparingTo("135");
        var zuKlein = new HochlastzeitenRegel.Urteil(HochlastzeitenRegel.Zustand.PASST_NICHT, BigDecimal.ZERO,
                BigDecimal.valueOf(100), BigDecimal.TEN, BigDecimal.valueOf(90));
        assertThat(HochlastBetriebRegel.grenze(zuKlein)).isNull();
    }
}
