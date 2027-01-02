package com.voltpilot.api.ueberwachung;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.voltpilot.api.repo.HochlastStandRepository;
import com.voltpilot.api.repo.HochlastStandRepository.Stand;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Die Meldung zur Grenze in der Hochlastzeit (VOE-590: "Meldung, bevor die Grenze reißt"). */
class HochlastWerteLeserTest {

    private static final Instant JETZT = Instant.parse("2027-01-12T08:30:00Z");
    private static final Instant ENDE = Instant.parse("2027-01-12T11:00:00Z");
    private static final UUID ANLAGE = UUID.fromString("00000000-0000-0000-0000-000000000002");

    private final HochlastStandRepository repo = mock(HochlastStandRepository.class);
    private final HochlastWerteLeser leser = new HochlastWerteLeser(repo);
    private final WerteKatalog.Eintrag eintrag = new WerteKatalog().eintrag("hochlast.grenze");

    private static Stand stand(String zustand, Instant gemeldet) {
        return new Stand(zustand, Instant.parse("2027-01-12T08:15:00Z"), ENDE, 135, gemeldet);
    }

    private WerteLeser.Lesung lese(Stand... staende) {
        when(repo.staende(ANLAGE)).thenReturn(List.of(staende));
        return leser.lese(eintrag, WerteLeser.Bezug.anlage(ANLAGE), JETZT);
    }

    @Test
    void knappSagtBisWannUndWelcheGrenze() {
        var lesung = lese(stand("knapp", JETZT));

        assertThat(lesung.zustandswort()).isEqualTo("knapp");
        assertThat(lesung.text())
                .isEqualTo("Der Speicher hält die Grenze von 135 kW voraussichtlich nicht bis 12:00 Uhr.");
        assertThat(eintrag.vorschlag().ziel()).contains("knapp", "gerissen", "nicht_aktiv").doesNotContain("haelt");
    }

    @Test
    void derSchlechtesteStandMehrererBoxenZaehlt() {
        assertThat(lese(stand("haelt", JETZT), stand("gerissen", JETZT)).zustandswort()).isEqualTo("gerissen");
    }

    @Test
    void vorDemNaechstenFensterErholtSichDieMeldung() {
        assertThat(lese(stand("wartet", JETZT)).zustandswort()).isEqualTo("haelt");
    }

    @Test
    void nachDemFensterEndeErholtSichDieMeldungAuchOhneNeuenStand() {
        var vorbei = new Stand("knapp", JETZT.minusSeconds(7200), JETZT.minusSeconds(60), 135,
                JETZT.minusSeconds(3600));

        assertThat(lese(vorbei).zustandswort()).isEqualTo("haelt");
        // Eine Box, die in einem noch laufenden Fenster warnt, geht vor.
        assertThat(lese(vorbei, stand("gerissen", JETZT)).zustandswort()).isEqualTo("gerissen");
    }

    @Test
    void eineStummeBoxIstUnbekanntUndNieGehalten() {
        assertThat(lese(stand("haelt", JETZT.minusSeconds(601))).bekannt()).isFalse();
        assertThat(lese(stand("unbekannt", JETZT)).bekannt()).isFalse();
        assertThat(lese().bekannt()).isFalse();
    }
}
