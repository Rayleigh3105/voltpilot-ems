package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.voltpilot.api.erzeuger.AnlagensteuerungRepository;
import com.voltpilot.api.erzeuger.AnlagensteuerungRepository.Steuerung;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository.Komponente;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository.Probe;
import com.voltpilot.api.geraetemeldung.GeraeteMeldungenService;
import com.voltpilot.api.measurement.MeasurementSelectionRepository;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.DeviceScope;
import com.voltpilot.api.measurement.MeasurementSelectionRepository.Row;
import com.voltpilot.api.uems.GeraetRepository.Teil;
import com.voltpilot.api.ueberwachung.WerteLeser.Bezug;
import com.voltpilot.api.ueberwachung.WerteLeser.Lesung;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Der {@code geraet_meldet}-Leser ("Gerät meldet Störung", geraete-stoerung.md §9 der Werte-Katalog-Quelle):
 * {@code stoerung} bei einer Meldung der Lage Störung, {@code in_ordnung} nur bei guten, frischen Wörtern, sonst
 * unbekannt; Unbekannt ist keine Null. Mit dem echten {@link GeraeteMeldungenService} über Proben der Form, die der
 * Schreiber ablegt (Deye: Fehlerwort als Hex, Zustand als Zahl).
 */
class GeraeteMeldetWerteLeserTest {

    private static final UUID SITE = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    private static final UUID BOX = UUID.fromString("00000000-0000-0000-0000-0000000000a2");
    private static final UUID WR = UUID.fromString("00000000-0000-0000-0000-0000000000a3");
    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-0000000000a0");
    private static final Instant JETZT = Instant.parse("2026-12-22T12:00:00Z");
    private static final String ALARM = "deye.hybrid_3p.state.device-alarm";
    private static final String FEHLER = "deye.hybrid_3p.state.device-fault";
    private static final String STATE = "deye.hybrid_3p.state.device-state";

    private final MeasurementSelectionRepository auswahl = mock(MeasurementSelectionRepository.class);
    private final GeraeteMeldungenRepository proben = mock(GeraeteMeldungenRepository.class);
    private final WerteKatalog katalog = new WerteKatalog();
    private final GeraeteMeldetWerteLeser leser =
            new GeraeteMeldetWerteLeser(proben, new GeraeteMeldungenService(auswahl, proben));

    private static Row zeile(String punkt) {
        return new Row(TENANT, SITE, BOX, WR, punkt, true, 60, 1, JETZT, null, "2026.12.22.1", "test", "test", JETZT,
                "applied", null, JETZT, null, null, 0, null, null);
    }

    private static Probe probe(Instant zeit, String punkt, String guete, BigDecimal zahl, String hex) {
        return new Probe(zeit, punkt, WR, guete, zahl, hex);
    }

    private void anlage(List<String> imPlan, List<Probe> neueste) {
        when(auswahl.deviceScope(BOX)).thenReturn(new DeviceScope(TENANT, SITE, BOX));
        when(auswahl.current(BOX)).thenReturn(imPlan.stream().map(GeraeteMeldetWerteLeserTest::zeile).toList());
        when(proben.komponenten(any(), anyCollection())).thenReturn(List.of(new Komponente(WR, BOX, false)));
        when(proben.neueste(any(), any(), anyCollection(), any())).thenReturn(neueste);
    }

    private Lesung lese() {
        return leser.lese(katalog.eintrag("geraet.meldet_stoerung"), Bezug.anlage(SITE), JETZT);
    }

    @Test
    void eineStoerungDesWechselrichtersLoestAusMitKlartext() {
        anlage(List.of(ALARM, FEHLER, STATE), List.of(
                probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000"),
                probe(JETZT.minusSeconds(60), FEHLER, "good", null, "0000000000008000"),
                probe(JETZT.minusSeconds(60), STATE, "good", BigDecimal.valueOf(2), null)));
        Lesung l = lese();
        assertThat(l.bekannt()).isTrue();
        assertThat(l.zustandswort()).isEqualTo("stoerung");
        assertThat(l.text()).isEqualTo("Wechselrichter zu heiß");
    }

    @Test
    void guteFrischeWoerterOhneMeldungSindInOrdnung() {
        anlage(List.of(ALARM, FEHLER, STATE), List.of(
                probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000"),
                probe(JETZT.minusSeconds(60), FEHLER, "good", null, "0000000000000000"),
                probe(JETZT.minusSeconds(60), STATE, "good", BigDecimal.valueOf(2), null)));
        assertThat(lese().zustandswort()).isEqualTo("in_ordnung");
    }

    @Test
    void einAltesOderSchlechtesWortMachtDieLesungUnbekanntNieInOrdnung() {
        anlage(List.of(ALARM, FEHLER, STATE), List.of(
                probe(JETZT.minusSeconds(7200), ALARM, "good", null, "00000000"),
                probe(JETZT.minusSeconds(60), FEHLER, "good", null, "0000000000000000"),
                probe(JETZT.minusSeconds(60), STATE, "good", BigDecimal.valueOf(2), null)));
        assertThat(lese().bekannt()).as("altes Wort").isFalse();

        anlage(List.of(ALARM, FEHLER, STATE), List.of(
                probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000"),
                probe(JETZT.minusSeconds(60), FEHLER, "invalid", null, "0000000000000000"),
                probe(JETZT.minusSeconds(60), STATE, "good", BigDecimal.valueOf(2), null)));
        assertThat(lese().bekannt()).as("schlechte Güte").isFalse();
    }

    @Test
    void ohneWoerterImPlanOderOhneKomponenteIstDieLesungUnbekannt() {
        anlage(List.of(), List.of());
        assertThat(lese().bekannt()).isFalse();
        when(proben.komponenten(any(), anyCollection())).thenReturn(List.of());
        assertThat(lese().bekannt()).isFalse();
    }

    @Test
    void derLeserFragtnurDenHeutigenStandNieDieSiebenTageDerKarte() {
        anlage(List.of(ALARM), List.of(probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000")));
        lese();
        verify(proben, never()).wechsel(any(), any(), anyCollection(), any());
    }

    @Test
    void derLeserLiestNurProbenDieNochFrischSindDamitDerTaktKeinenTeilDerAufbewahrungDurchsucht() {
        anlage(List.of(ALARM), List.of(probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000")));
        lese();
        verify(proben).neueste(any(), any(), anyCollection(), org.mockito.ArgumentMatchers.eq(JETZT.minusSeconds(600)));
    }

    @Test
    void einNichtAngebotenesSunspecWortIstKeineStoerung() {
        String evtvnd = "sunspec.model_103.evtvnd1";
        when(auswahl.deviceScope(BOX)).thenReturn(new DeviceScope(TENANT, SITE, BOX));
        when(auswahl.current(BOX)).thenReturn(List.of(zeile(evtvnd)));
        when(proben.komponenten(any(), anyCollection())).thenReturn(List.of(new Komponente(WR, BOX, false)));
        when(proben.neueste(any(), any(), anyCollection(), any())).thenReturn(List.of(
                probe(JETZT.minusSeconds(60), evtvnd, "good", new BigDecimal("4294967295"), null)));
        assertThat(lese().zustandswort()).isEqualTo("in_ordnung");
    }

    private static final String FEHLER_1 = "biogas.m[2].fehler1";
    private static final String EINHEIT_2 = "biogas.m[2].einheit";

    private void motor(Probe fehler, Probe einheit) {
        when(auswahl.deviceScope(BOX)).thenReturn(new DeviceScope(TENANT, SITE, BOX));
        when(auswahl.current(BOX)).thenReturn(List.of(zeile(FEHLER_1), zeile(EINHEIT_2)));
        when(proben.komponenten(any(), anyCollection())).thenReturn(List.of(new Komponente(WR, BOX, true)));
        when(proben.neueste(any(), any(), anyCollection(), any())).thenAnswer(a -> {
            java.util.Collection<String> punkte = a.getArgument(2);
            return java.util.stream.Stream.of(fehler, einheit).filter(p -> punkte.contains(p.punkt())).toList();
        });
    }

    @Test
    void eineStoerungDerMotorsteuerungNenntMotorTitelUndRatUndFuehrtDenMotorAus() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(2112), null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        Lesung l = leseMotor();
        assertThat(l.zustandswort()).isEqualTo("stoerung");
        assertThat(l.text()).startsWith("Motor 2: Motordrehzahl zu hoch (Grenzwert 1). Betreiber oder Service des Motors"
                + " informieren").contains("VoltPilot greift nicht ein");
    }

    /** Ein Motor heißt in der Meldung wie in seiner Motorzeile im Portal: mit Bezeichnung nennt sie diese. */
    @Test
    void eineStoerungDerMotorsteuerungNenntDenMotorMitSeinerBezeichnung() {
        UUID geraet = UUID.randomUUID();
        AnlagensteuerungRepository steuerungen = mock(AnlagensteuerungRepository.class);
        when(steuerungen.steuerungen(SITE)).thenReturn(List.of(new Steuerung(geraet, SITE, "SPS", null, null, null,
                null, JETZT, WR, null, null, null, null)));
        when(steuerungen.einheiten(geraet)).thenReturn(List.of(new Teil(UUID.randomUUID(), geraet, "einheit", 2,
                "BHKW Nord", "MAN E0836LE", null, JETZT, null, 2, "bhkw_motor", BigDecimal.valueOf(250), null,
                "MAN E0836LE")));
        leser.setSteuerungen(steuerungen);
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(2112), null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(leseMotor().text()).startsWith("BHKW Nord: Motordrehzahl zu hoch (Grenzwert 1). ");
    }

    @Test
    void einFehlercodeNullIstInOrdnungUndEinVeralteterIstUnbekannt() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.ZERO, null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(leseMotor().zustandswort()).as("Code 0 heißt kein Fehler").isEqualTo("in_ordnung");

        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "stale", BigDecimal.ZERO, null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(leseMotor().bekannt()).as("ein veralteter Fehlercode ist unbekannt, nie in Ordnung").isFalse();
    }

    @Test
    void einUnbekannterCodeDerMotorsteuerungIstNurEinHinweisMitCodeUndLoestNichtAus() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(4711), null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(leseMotor().zustandswort()).isEqualTo("in_ordnung");
    }

    @Test
    void ohneFrischeEinheitNenntDieMeldungKeinenMotor() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(3325), null),
                probe(JETZT.minusSeconds(7200), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(leseMotor().text()).startsWith("Motor startet nicht. ");
    }

    @Test
    void eineStoerungDerMotorsteuerungHaeltDieMeldungDerWechselrichterNichtAufUndUmgekehrt() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(2112), null),
                probe(JETZT.minusSeconds(60), EINHEIT_2, "good", BigDecimal.valueOf(2), null));
        assertThat(lese().bekannt()).as("keine Wechselrichter-Komponente, keine Lesung").isFalse();

        anlage(List.of(ALARM, FEHLER, STATE), List.of(
                probe(JETZT.minusSeconds(60), ALARM, "good", null, "00000000"),
                probe(JETZT.minusSeconds(60), FEHLER, "good", null, "0000000000008000"),
                probe(JETZT.minusSeconds(60), STATE, "good", BigDecimal.valueOf(2), null)));
        assertThat(leseMotor().bekannt()).as("keine Motorsteuerung, keine Lesung").isFalse();
    }

    /** Je Motor: ohne frische Einheit ist offen, welcher Motor gemeint ist; „in Ordnung“ wäre erfunden (VOE-598). */
    @Test
    void ohneFrischeEinheitIstDerEinzelneMotorUnbekanntStattInOrdnung() {
        motor(probe(JETZT.minusSeconds(60), FEHLER_1, "good", BigDecimal.valueOf(3325), null),
                probe(JETZT.minusSeconds(7200), EINHEIT_2, "good", BigDecimal.valueOf(2), null));

        Lesung l = leser.lese(katalog.eintrag("geraet.motorsteuerung_meldet_stoerung"),
                Bezug.ding(SITE, "motor:2"), JETZT);

        assertThat(l.bekannt()).isFalse();
    }

    private Lesung leseMotor() {
        return leser.lese(katalog.eintrag("geraet.motorsteuerung_meldet_stoerung"), Bezug.anlage(SITE), JETZT);
    }
}
