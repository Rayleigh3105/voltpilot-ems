package com.voltpilot.api.consumers;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.consumers.StufenVerlaufRechnung.Art;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Herzschlag;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Stueck;
import com.voltpilot.api.consumers.StufenVerlaufRechnung.Teil;
import com.voltpilot.api.repo.ConsumerStageEventRepository.Row;
import com.voltpilot.api.web.dto.StufenVerlaufDto.SummenDto;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Die Rechnung der Leseseite des Stufen-Verlaufs: Abschnitte, Lücken, Berliner Tage und Summen. Die Zahlen sind von
 * Hand aus den Zeilen gerechnet (Heizstab 3 x 2,0 kW, Hof Seewiesen am 22.12.2026, CET = UTC+1), nicht aus dem Code.
 */
class StufenVerlaufRechnungTest {

    private static Instant utc(String s) {
        return Instant.parse(s);
    }

    private static Row wechsel(long id, String at, List<Integer> phasen, String quelle, String regler, String kwh) {
        return new Row(id, "wechsel", utc(at), null, phasen, quelle, regler, null, null,
                kwh == null ? null : new BigDecimal(kwh), null);
    }

    private static final Instant TAG_VON = utc("2026-12-21T23:00:00Z"); // 22.12. 00:00 Berlin
    private static final Instant TAG_BIS = utc("2026-12-22T23:00:00Z");

    /** 06:00-07:00 Berlin L1+L2 (Hand): der Tagesstand steigt von 0,5 auf 4,5 kWh, der Abschnitt trägt die Differenz 4,0. */
    @Test
    void dieEnergieEinesAbschnittsIstDieDifferenzZweierZeilen() {
        Row an = wechsel(1, "2026-12-22T05:00:00Z", List.of(1, 2), "hand", null, "0.500");
        Row aus = wechsel(2, "2026-12-22T06:00:00Z", List.of(), null, "kein_ueberschuss", "4.500");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an, aus), TAG_VON, TAG_BIS,
                utc("2026-12-23T10:00:00Z"), null);
        Teil t = StufenVerlaufRechnung.zuschneiden(s.get(0), TAG_VON, TAG_BIS);
        assertThat(t.art()).isEqualTo(Art.AKTIV);
        assertThat(t.energie()).isEqualByComparingTo("4.000");
        // Das Ende des Abschnitts trägt den Grund, mit dem er aufhörte.
        var dto = StufenVerlaufRechnung.abschnitt(t, TAG_VON, 1440);
        assertThat(dto.endeReglerCode()).isEqualTo("kein_ueberschuss");
        assertThat(dto.vonMinute()).isEqualTo(360);
        assertThat(dto.bisMinute()).isEqualTo(420);
        assertThat(dto.stufe()).isEqualTo(2);
    }

    @Test
    void summenJePhaseUndQuelleVerteilenNachNennleistung() {
        Row an = wechsel(1, "2026-12-22T05:00:00Z", List.of(1, 3), "sonne", "ueberschuss", "0.000");
        Row aus = wechsel(2, "2026-12-22T06:00:00Z", List.of(), null, null, "4.000");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an, aus), TAG_VON, TAG_BIS,
                utc("2026-12-23T10:00:00Z"), null);
        List<Teil> teile = new ArrayList<>();
        teile.add(StufenVerlaufRechnung.zuschneiden(s.get(0), TAG_VON, TAG_BIS));
        // L1 2,0 kW, L2 2,0 kW, L3 4,0 kW: von 4,0 kWh gehen 4/3 auf L1 und 8/3 auf L3.
        SummenDto sum = StufenVerlaufRechnung.summen(teile, 3, List.of(2.0, 2.0, 4.0));
        assertThat(sum.geheiztSekunden()).isEqualTo(3600);
        assertThat(sum.energieKwh()).isEqualByComparingTo("4.000");
        assertThat(sum.jePhase()).extracting(p -> p.sekunden()).containsExactly(3600L, 0L, 3600L);
        assertThat(sum.jePhase().get(0).energieKwh()).isEqualByComparingTo("1.333");
        assertThat(sum.jePhase().get(2).energieKwh()).isEqualByComparingTo("2.667");
        assertThat(sum.jeQuelle()).hasSize(1);
        assertThat(sum.jeQuelle().get(0).quelle()).isEqualTo("sonne");
        assertThat(sum.jeQuelle().get(0).sekunden()).isEqualTo(3600);
    }

    @Test
    void eineLueckeIstKeineLaufzeitUndKeinAus() {
        Row an = wechsel(1, "2026-12-22T05:00:00Z", List.of(1), "sonne", "ueberschuss", "0.000");
        Row luecke = new Row(2, "luecke", utc("2026-12-22T05:40:00Z"), utc("2026-12-22T05:10:00Z"), null, null, null,
                null, null, null, new BigDecimal("0.333"));
        Row danach = wechsel(3, "2026-12-22T05:40:00Z", List.of(), null, null, "0.333");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an, luecke, danach), TAG_VON, TAG_BIS,
                utc("2026-12-22T09:00:00Z"), new Herzschlag(utc("2026-12-22T08:59:50Z"), new BigDecimal("0.333")));
        assertThat(s).extracting(Stueck::art).contains(Art.AKTIV, Art.BOX_STILL);
        List<Teil> teile = s.stream().map(x -> StufenVerlaufRechnung.zuschneiden(x, TAG_VON, TAG_BIS)).toList();
        SummenDto sum = StufenVerlaufRechnung.summen(teile, 3, null);
        assertThat(sum.geheiztSekunden()).isEqualTo(600);       // 05:00-05:10, nicht bis 05:40
        assertThat(sum.keineDatenSekunden()).isEqualTo(1800);   // 05:10-05:40
        assertThat(StufenVerlaufRechnung.luecke(teile.get(1), TAG_VON, 1440).art()).isEqualTo("box_still");
    }

    @Test
    void schweigtDieBoxJetztEndetDerStandMitIhremLetztenHerzschlagUndEineOffeneLueckeFolgt() {
        Row an = wechsel(1, "2026-12-22T05:00:00Z", List.of(0 + 1), "sonne", "ueberschuss", "0.000");
        Instant jetzt = utc("2026-12-22T06:00:00Z");
        Herzschlag letzter = new Herzschlag(utc("2026-12-22T05:20:00Z"), new BigDecimal("0.667"));
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an), TAG_VON, TAG_BIS, jetzt, letzter);
        assertThat(s).hasSize(2);
        assertThat(s.get(0).bis()).isEqualTo(utc("2026-12-22T05:20:00Z"));
        assertThat(s.get(0).energie()).isEqualByComparingTo("0.667");
        assertThat(s.get(1).art()).isEqualTo(Art.BOX_STILL);
        assertThat(s.get(1).offen()).isTrue();
        assertThat(s.get(1).bis()).isEqualTo(jetzt);
    }

    @Test
    void derOffeneAbschnittEndetImZaehlerDerBoxUndDieSummeIstDieSummeDerAbschnitte() {
        // Zwei geschlossene Abschnitte 1,0 und 0,5 kWh; die Box meldet jetzt 2,0 -> der offene hat 0,5 (2,0 - 1,5).
        Row a1 = wechsel(1, "2026-12-22T05:00:00Z", List.of(1), "sonne", null, "0.000");
        Row a2 = wechsel(2, "2026-12-22T06:00:00Z", List.of(), null, null, "1.000");
        Row a3 = wechsel(3, "2026-12-22T07:00:00Z", List.of(1, 2), "hand", null, "1.000");
        Row a4 = wechsel(4, "2026-12-22T07:30:00Z", List.of(3), "sonne", null, "1.500");
        Instant jetzt = utc("2026-12-22T08:00:00Z");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(a1, a2, a3, a4), TAG_VON, TAG_BIS, jetzt,
                new Herzschlag(utc("2026-12-22T07:59:50Z"), new BigDecimal("2.000")));
        List<Teil> teile = new ArrayList<>();
        s.forEach(x -> teile.add(StufenVerlaufRechnung.zuschneiden(x, TAG_VON, TAG_BIS)));
        assertThat(StufenVerlaufRechnung.summen(teile, 3, null).energieKwh()).isEqualByComparingTo("2.000");
    }

    @Test
    void einSprungDesBoxZaehlersStehtAlsZeileUndDieEnergieRechnetNieUeberIhnHinweg() {
        Row an = wechsel(1, "2026-12-22T05:00:00Z", List.of(1), "sonne", "ueberschuss", "3.000");
        Row zaehler = new Row(2, "zaehler", utc("2026-12-22T06:00:00Z"), null, List.of(1), "sonne", "ueberschuss",
                null, null, new BigDecimal("0.010"), new BigDecimal("4.000"));
        Row aus = wechsel(3, "2026-12-22T07:00:00Z", List.of(), null, "kein_ueberschuss", "1.010");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an, zaehler, aus), TAG_VON, TAG_BIS,
                utc("2026-12-23T10:00:00Z"), null);
        // 3,0 -> 4,0 vor dem Sprung (1,0) und 0,01 -> 1,01 danach (1,0): zusammen 2,0, nie 1,01 - 3,0.
        assertThat(s.get(0).energie()).isEqualByComparingTo("1.000");
        assertThat(s.get(1).energie()).isEqualByComparingTo("1.000");
    }

    @Test
    void einBerlinerTagAnDerUmstellungHat23Oder25Stunden() {
        LocalDate fruehjahr = LocalDate.parse("2026-03-29");
        LocalDate herbst = LocalDate.parse("2026-10-25");
        assertThat(java.time.Duration.between(StufenVerlaufRechnung.tagesbeginn(fruehjahr),
                StufenVerlaufRechnung.tagesbeginn(fruehjahr.plusDays(1))).toMinutes()).isEqualTo(23 * 60);
        assertThat(java.time.Duration.between(StufenVerlaufRechnung.tagesbeginn(herbst),
                StufenVerlaufRechnung.tagesbeginn(herbst.plusDays(1))).toMinutes()).isEqualTo(25 * 60);
        // 7 Tage bis einschließlich Montag den 30.03.: Dienstag den 24.03. bis Montag.
        assertThat(StufenVerlaufRechnung.tage(LocalDate.parse("2026-03-30"), 7)).hasSize(7).first()
                .isEqualTo(LocalDate.parse("2026-03-24"));
    }

    @Test
    void einAbschnittBisGenauMitternachtGehoertNichtMehrZumNaechstenTag() {
        Row an = wechsel(1, "2026-12-22T22:00:00Z", List.of(1), "sonne", null, "0.000");
        Row tag = new Row(2, "tag", utc("2026-12-22T23:00:00Z"), null, List.of(1), "sonne", null, null, null,
                new BigDecimal("2.000"), new BigDecimal("2.000"));
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an, tag), TAG_VON, utc("2026-12-23T23:00:00Z"),
                utc("2026-12-24T10:00:00Z"), null);
        Stueck erstes = s.get(0);
        assertThat(erstes.energie()).isEqualByComparingTo("2.000"); // die Energie des alten Tages steht an der Tag-Zeile
        assertThat(StufenVerlaufRechnung.zuschneiden(erstes, TAG_BIS, utc("2026-12-23T23:00:00Z"))).isNull();
        Teil alt = StufenVerlaufRechnung.zuschneiden(erstes, TAG_VON, TAG_BIS);
        assertThat(alt.bis()).isEqualTo(TAG_BIS);
        // 23:00 Berlin bis Mitternacht: eine Stunde, Minuten 1380 bis 1440 (halboffen).
        var dto = StufenVerlaufRechnung.abschnitt(alt, TAG_VON, 1440);
        assertThat(dto.vonMinute()).isEqualTo(23 * 60);
        assertThat(dto.bisMinute()).isEqualTo(1440);
    }

    @Test
    void einStandDessenZeileDerLetzteHerzschlagIstEndetDortUndEineLueckeFolgt() {
        Row an = wechsel(1, "2026-12-22T10:03:00Z", List.of(1, 2), "sonne", "ueberschuss", "0.100");
        Instant jetzt = utc("2026-12-22T10:30:00Z");
        List<Stueck> s = StufenVerlaufRechnung.stuecke(null, List.of(an), TAG_VON, TAG_BIS, jetzt,
                new Herzschlag(utc("2026-12-22T10:03:00Z"), new BigDecimal("0.100")));
        assertThat(s).extracting(Stueck::art).containsExactly(Art.AKTIV, Art.BOX_STILL);
        assertThat(s.get(0).offen()).isFalse();
        assertThat(s.get(1).von()).isEqualTo(utc("2026-12-22T10:03:00Z"));
        assertThat(s.get(1).offen()).isTrue();
        assertThat(StufenVerlaufRechnung.zuschneiden(s.get(0), TAG_VON, TAG_BIS)).isNull();
    }
}
