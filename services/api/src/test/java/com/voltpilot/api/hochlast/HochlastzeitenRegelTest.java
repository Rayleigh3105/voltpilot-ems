package com.voltpilot.api.hochlast;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.voltpilot.api.hochlast.HochlastzeitenRegel.Zustand;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.List;
import org.assertj.core.data.Offset;
import org.junit.jupiter.api.Test;

/**
 * Quelle: freigegebenes Konzept zur atypischen Netznutzung. Ein Betrieb sieht, ob er die Hürde erreicht und wie viel kW
 * fehlen; gerechnet wird nur Montag bis Freitag ohne Feiertage und 24.12. bis 1.1., Messlücken werden genannt. Die
 * Zahlen des Konzepts stammen aus gemessenen Lastgängen und den Uhrzeiten 2027 der Netzgesellschaft Düsseldorf
 * (Umspannung Mittel-/Niederspannung).
 */
class HochlastzeitenRegelTest {

    private static final List<Fenster> DUESSELDORF = List.of(new Fenster("winter", "17:30", "20:00"),
            new Fenster("herbst", "18:30", "18:45"));
    private static final Offset<BigDecimal> GENAU = within(new BigDecimal("0.001"));

    private static HochlastzeitenRegel.Spitzen spitzen(List<HochlastzeitenRegel.Viertelstunde> werte,
            List<Fenster> fenster) {
        return HochlastzeitenRegel.spitzen(2025, LocalDate.of(2027, 1, 1).atStartOfDay(HochlastzeitenRegel.ZONE)
                .toInstant(), werte, fenster);
    }

    @Test
    void institutVerfehltDieHuerdeKnappUm15Kw() {
        var s = spitzen(GemesseneLast.jahr("institut", 2025), DUESSELDORF);
        var u = HochlastzeitenRegel.urteil(s, Netzebene.MS_NS);

        assertThat(s.jahresspitzeKw()).isCloseTo(new BigDecimal("244.596"), GENAU);
        assertThat(s.hochlastspitzeKw()).isCloseTo(new BigDecimal("159.331"), GENAU);
        assertThat(u.abstandKw()).isCloseTo(new BigDecimal("85.265"), GENAU);
        assertThat(u.noetigKw()).isEqualByComparingTo("100");
        assertThat(u.fehlenKw()).isCloseTo(new BigDecimal("14.735"), GENAU);
        assertThat(u.hoechstensKw()).isCloseTo(new BigDecimal("144.596"), GENAU);
        assertThat(u.zustand()).isEqualTo(Zustand.KNAPP_VERFEHLT);
    }

    @Test
    void einKleinerBetriebMit47KwAbstandPasstNicht() {
        var u = HochlastzeitenRegel.urteil(spitzen(GemesseneLast.jahr("industrie", 2025), DUESSELDORF),
                Netzebene.MS_NS);

        assertThat(u.abstandKw()).isCloseTo(new BigDecimal("47.251"), within(new BigDecimal("0.01")));
        assertThat(u.zustand()).isEqualTo(Zustand.PASST_NICHT);
    }

    @Test
    void liegtDieSpitzeWeitAusserhalbDerFensterIstDieHuerdeErreicht() {
        var nachts = List.of(new Fenster("winter", "02:00", "03:00"));
        var u = HochlastzeitenRegel.urteil(spitzen(GemesseneLast.jahr("institut", 2025), nachts), Netzebene.MS_NS);

        assertThat(u.zustand()).isEqualTo(Zustand.ERREICHT);
        assertThat(u.fehlenKw()).isEqualByComparingTo("0");
    }

    @Test
    void mitLueckenUeberZehnProzentGibtEsKeinUrteilUndDieFehlendenTageWerdenGezaehlt() {
        // Ein Messausfall von März bis Ende April: 61 Tage, rund 17 % des Jahres.
        var werte = GemesseneLast.jahr("institut", 2025).stream().filter(v -> {
            int monat = v.beginn().atZone(HochlastzeitenRegel.ZONE).getMonthValue();
            return monat != 3 && monat != 4;
        }).toList();
        var s = spitzen(werte, DUESSELDORF);

        assertThat(s.messwerte().fehlendeTage()).isEqualTo(61);
        assertThat(HochlastzeitenRegel.urteil(s, Netzebene.MS_NS).zustand()).isEqualTo(Zustand.ZU_WENIG_MESSWERTE);
        assertThat(HochlastzeitenRegel.urteil(s, Netzebene.MS_NS).abstandKw()).isNull();
        assertThat(s.messwerte().fehlendeJahreszeiten()).containsExactly("fruehling");
    }

    @Test
    void einFehlenderFebruarMachtDenWinterUnbeurteilbarObwohlDasJahrZu92ProzentGemessenIst() {
        var werte = GemesseneLast.jahr("institut", 2025).stream()
                .filter(v -> v.beginn().atZone(HochlastzeitenRegel.ZONE).getMonthValue() != 2)
                .toList();
        // Fenster nur im Sommer: Jahr und Hochlastzeiten sind genug belegt, allein die Jahreszeit fehlt.
        var s = spitzen(werte, List.of(new Fenster("sommer", "11:00", "14:00")));

        assertThat(s.messwerte().fehlendeJahreszeiten()).containsExactly("winter");
        assertThat(HochlastzeitenRegel.urteil(s, Netzebene.MS_NS).zustand()).isEqualTo(Zustand.ZU_WENIG_MESSWERTE);
    }

    @Test
    void fensterNurImSommerZaehlenDenWinterNichtUndEinFensterDerLaengeNullZaehltNie() {
        var nurSommer = List.of(new Fenster("winter", "13:15", "13:15"), new Fenster("sommer", "11:00", "14:00"));

        assertThat(HochlastzeitenRegel.inHochlastzeit(um("2027-01-04", "13:15"), nurSommer)).isFalse();
        assertThat(HochlastzeitenRegel.inHochlastzeit(um("2027-01-04", "12:00"), nurSommer)).isFalse();
        assertThat(HochlastzeitenRegel.inHochlastzeit(um("2027-07-05", "12:00"), nurSommer)).isTrue();
    }

    @Test
    void hochlastzeitIstNurWerktagsAusserhalbDerFeiertageUndDesJahreswechsels() {
        assertThat(zaehlt("2027-01-04", "17:30")).as("Montag").isTrue();
        assertThat(zaehlt("2027-01-04", "20:00")).as("Ende des Fensters").isFalse();
        assertThat(zaehlt("2027-01-02", "18:00")).as("Samstag").isFalse();
        assertThat(zaehlt("2027-01-01", "18:00")).as("Neujahr").isFalse();
        assertThat(zaehlt("2027-12-24", "18:00")).as("Heiligabend").isFalse();
        assertThat(zaehlt("2027-12-31", "18:00")).as("Silvester").isFalse();
        assertThat(zaehlt("2027-12-23", "18:00")).as("Donnerstag davor").isTrue();
        assertThat(zaehlt("2027-04-01", "18:00")).as("Frühling ohne Fenster").isFalse();
    }

    private static boolean zaehlt(String tag, String uhrzeit) {
        return HochlastzeitenRegel.inHochlastzeit(um(tag, uhrzeit), DUESSELDORF);
    }

    private static ZonedDateTime um(String tag, String uhrzeit) {
        return ZonedDateTime.of(LocalDate.parse(tag), LocalTime.parse(uhrzeit), HochlastzeitenRegel.ZONE);
    }
}
