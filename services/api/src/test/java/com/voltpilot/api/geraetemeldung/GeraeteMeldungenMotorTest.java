package com.voltpilot.api.geraetemeldung;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.geraetemeldung.GeraeteMeldungenRepository.Probe;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Teil bhkw-stoerungen: die Karte "Das Gerät meldet" an einem Motor. Ein Block der Motorwerte meldet seine
 * Fehlercodes; die Einheit im Erzeuger-Bild sagt, zu welchem Motor der Seite er gehört. Dieselbe Meldung in zwei
 * Codeworten ist eine Meldung.
 */
class GeraeteMeldungenMotorTest {

    private static final UUID STEUERUNG = UUID.fromString("00000000-0000-0000-0000-0000000000b1");
    private static final Instant JETZT = Instant.parse("2026-12-23T13:05:00Z");
    private static final Instant SEIT = Instant.parse("2026-12-23T12:58:00Z");

    private static Probe probe(Instant zeit, String punkt, int wert) {
        return new Probe(zeit, punkt, STEUERUNG, "good", BigDecimal.valueOf(wert), null);
    }

    @Test
    void einMotorMitKuehlwasserAlarmZeigtTitelUrsacheRatUndSeineEinheit() {
        // Biogas Engelhardt: Motor 1 steht um 12:58 wegen eines Alarms an Digitaleingang 4 (ID 10603).
        List<Probe> neueste = List.of(probe(JETZT.minusSeconds(30), "biogas.m[1].fehler1", 10603),
                probe(JETZT.minusSeconds(30), "biogas.m[1].fehler2", 0));
        Set<String> gewaehlt = Set.of("biogas.m[1].fehler1", "biogas.m[1].fehler2");
        GeraeteMeldungenService.Antwort a = GeraeteMeldungenService.auswerten(STEUERUNG, gewaehlt, neueste, null,
                JETZT, Map.of(1, 2));
        assertThat(a.status()).isEqualTo("meldet");
        assertThat(a.aktuell()).hasSize(1);
        var z = a.aktuell().get(0);
        assertThat(z.block()).isEqualTo(1);
        assertThat(z.einheit()).isEqualTo(2);
        assertThat(z.familie()).isEqualTo("easygen");
        assertThat(z.wortAnzeige()).isEqualTo("Fehlercode der Motorsteuerung");
        assertThat(z.code()).isEqualTo(10603);
        assertThat(z.titel()).isEqualTo("Digitaleingang 4 hat angesprochen");
        assertThat(z.herstellertext()).isEqualTo("Discrete input 4");
        assertThat(z.lage()).isEqualTo("stoerung");
        assertThat(z.ursache()).contains("bestromt oder stromlos");
        assertThat(z.schritt()).contains("Einrichtung der Motorsteuerung");
        assertThat(z.herkunft()).contains("37225D");
    }

    @Test
    void derselbeCodeInZweiCodeworten_istEineMeldungUndZweiMotorenBleibenGetrennt() {
        List<Probe> neueste = List.of(probe(JETZT.minusSeconds(30), "biogas.m[1].fehler1", 2112),
                probe(JETZT.minusSeconds(30), "biogas.m[1].fehler3", 2112),
                probe(JETZT.minusSeconds(30), "biogas.m[2].fehler1", 2112));
        Set<String> gewaehlt = Set.of("biogas.m[1].fehler1", "biogas.m[1].fehler3", "biogas.m[2].fehler1");
        var a = GeraeteMeldungenService.auswerten(STEUERUNG, gewaehlt, neueste, null, JETZT, Map.of(1, 1, 2, 2));
        assertThat(a.aktuell()).extracting(z -> z.block() + "/" + z.einheit() + "/" + z.code())
                .containsExactlyInAnyOrder("1/1/2112", "2/2/2112");
    }

    @Test
    void ohneBekannteEinheitBleibtDieMeldungOhneMotor() {
        List<Probe> neueste = List.of(probe(JETZT.minusSeconds(30), "biogas.m[3].fehler1", 3325));
        var a = GeraeteMeldungenService.auswerten(STEUERUNG, Set.of("biogas.m[3].fehler1"), neueste, null, JETZT,
                Map.of(1, 1));
        assertThat(a.aktuell()).singleElement().satisfies(z -> {
            assertThat(z.block()).isEqualTo(3);
            assertThat(z.einheit()).isNull();
        });
    }

    @Test
    void einBeendeterAlarmStehtMitZeitraumImVerlaufDerMotorsteuerung() {
        String punkt = "biogas.m[1].fehler1";
        List<Probe> wechsel = List.of(probe(SEIT.minusSeconds(3600), punkt, 0), probe(SEIT, punkt, 2112),
                probe(SEIT.plusSeconds(600), punkt, 0));
        List<Probe> neueste = List.of(probe(JETZT.minusSeconds(30), punkt, 0));
        var a = GeraeteMeldungenService.auswerten(STEUERUNG, Set.of(punkt), neueste, wechsel, JETZT, Map.of(1, 1));
        assertThat(a.status()).isEqualTo("keine");
        assertThat(a.verlauf()).singleElement().satisfies(z -> {
            assertThat(z.code()).isEqualTo(2112);
            assertThat(z.von()).isEqualTo(SEIT);
            assertThat(z.bis()).isEqualTo(SEIT.plusSeconds(600));
            assertThat(z.einheit()).isEqualTo(1);
        });
    }
}
