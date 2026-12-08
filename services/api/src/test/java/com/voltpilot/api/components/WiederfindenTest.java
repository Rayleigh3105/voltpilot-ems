package com.voltpilot.api.components;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.voltpilot.api.components.Wiederfinden.Entscheid;
import com.voltpilot.api.components.Wiederfinden.Ergebnis;
import com.voltpilot.api.components.Wiederfinden.Komponente;
import com.voltpilot.api.components.Wiederfinden.Meldung;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * Die Regeln des Wiederfindens auf portal-verwalteten Anlagen, ohne Datenbank (die Reise durch
 * die echte Datenbank: {@code WiederfindenUebernahmeDbTest}). Die Lage ist Seegmüller: ein
 * Huawei-Dongle (.170) und ein KACO hinter einem Waveshare-Wandler (.169).
 */
class WiederfindenTest {

    private static final UUID HUAWEI = UUID.fromString("7b2f4a10-0000-0000-0000-0000000000a1");
    private static final UUID KACO = UUID.fromString("7b2f4a10-0000-0000-0000-0000000000a2");
    private static final UUID ZWEITER_KACO = UUID.fromString("7b2f4a10-0000-0000-0000-0000000000a3");
    private static final String MAC_DONGLE = "00:11:22:aa:bb:30";
    private static final String MAC_WANDLER = "00:11:22:aa:bb:69";

    private static Entscheid einer(Meldung m, Komponente... anlage) {
        List<Entscheid> e = Wiederfinden.entscheiden(List.of(m), List.of(anlage));
        assertThat(e).hasSize(1);
        return e.get(0);
    }

    @Test
    void trefferUebernimmtDieNeueAdresse() {
        Entscheid e = einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.170", MAC_DONGLE, 3),
                new Komponente(KACO, "192.168.2.169", MAC_WANDLER, 2));
        assertThat(e.ergebnis()).isEqualTo(Ergebnis.ADRESSE_UEBERNOMMEN);
        assertThat(e.schreibt()).isTrue();
        assertThat(e.komponente().fassung()).isEqualTo(3);
    }

    @Test
    void keinTrefferWennDieKomponenteDieseMacNichtTraegt() {
        // Im Portal hat der Huawei keine (oder eine andere) MAC: die Meldung passt zu nichts.
        assertThat(einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.170", null, 3)).ergebnis()).isEqualTo(Ergebnis.KEIN_TREFFER);
        assertThat(einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.170", "00:11:22:aa:bb:99", 3)).ergebnis())
                .isEqualTo(Ergebnis.KEIN_TREFFER);
        // Eine Komponente, die es an der Anlage nicht gibt (gelöscht, andere Anlage).
        assertThat(einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(KACO, "192.168.2.169", MAC_WANDLER, 2)).ergebnis()).isEqualTo(Ergebnis.KEIN_TREFFER);
    }

    @Test
    void mehrdeutigeMacUebernimmtNichts() {
        // Dieselbe MAC unter zwei Adressen: welches Gerät gewandert ist, ist nicht entscheidbar.
        Entscheid e = einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.170", MAC_DONGLE, 3),
                new Komponente(KACO, "192.168.2.169", MAC_DONGLE, 2));
        assertThat(e.ergebnis()).isEqualTo(Ergebnis.MEHRDEUTIG);
        assertThat(e.schreibt()).isFalse();
    }

    @Test
    void unveraenderteAdresseSchreibtNichts() {
        // Das Portal steht schon auf .181; die Box kennt den Push nur noch nicht.
        Entscheid e = einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.181", MAC_DONGLE, 4));
        assertThat(e.ergebnis()).isEqualTo(Ergebnis.UNVERAENDERT);
        assertThat(e.schreibt()).isFalse();
        // Ebenso eine schon hinterlegte MAC.
        assertThat(einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", null),
                new Komponente(HUAWEI, "192.168.2.170", MAC_DONGLE, 4)).ergebnis()).isEqualTo(Ergebnis.UNVERAENDERT);
    }

    @Test
    void eineMeldungVonEinerAnderenAdresseIstVeraltet() {
        // Jemand hat die Adresse im Portal inzwischen von Hand auf .175 gesetzt.
        assertThat(einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Komponente(HUAWEI, "192.168.2.175", MAC_DONGLE, 5)).ergebnis()).isEqualTo(Ergebnis.VERALTET);
    }

    @Test
    void zweiKomponentenHinterEinemWandlerSindEinGeraetImNetz() {
        // Zwei Unit-IDs hinter demselben Waveshare: eine MAC, eine Adresse - eindeutig.
        List<Komponente> anlage = List.of(new Komponente(KACO, "192.168.2.169", MAC_WANDLER, 2),
                new Komponente(ZWEITER_KACO, "192.168.2.169", MAC_WANDLER, 2));
        List<Entscheid> e = Wiederfinden.entscheiden(List.of(
                new Meldung(KACO, MAC_WANDLER, "192.168.2.169", "192.168.2.190"),
                new Meldung(ZWEITER_KACO, MAC_WANDLER, "192.168.2.169", "192.168.2.190")), anlage);
        assertThat(e).extracting(Entscheid::ergebnis)
                .containsExactly(Ergebnis.ADRESSE_UEBERNOMMEN, Ergebnis.ADRESSE_UEBERNOMMEN);
    }

    @Test
    void zweiGeraeteTauschenIhreAdressenInEinemHerzschlag() {
        List<Komponente> anlage = List.of(new Komponente(HUAWEI, "192.168.2.170", MAC_DONGLE, 3),
                new Komponente(KACO, "192.168.2.169", MAC_WANDLER, 2));
        List<Entscheid> e = Wiederfinden.entscheiden(List.of(
                new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.169"),
                new Meldung(KACO, MAC_WANDLER, "192.168.2.169", "192.168.2.170")), anlage);
        assertThat(e).extracting(Entscheid::ergebnis)
                .containsExactly(Ergebnis.ADRESSE_UEBERNOMMEN, Ergebnis.ADRESSE_UEBERNOMMEN);
    }

    @Test
    void eineBelegteAdresseWirdNichtUebernommen() {
        // Der Huawei meldet .169, aber dort steht im Portal weiter der KACO (ohne eigene Meldung):
        // die Box lehnte sonst den ganzen Push ab.
        Entscheid e = einer(new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.169"),
                new Komponente(HUAWEI, "192.168.2.170", MAC_DONGLE, 3),
                new Komponente(KACO, "192.168.2.169", null, 2));
        assertThat(e.ergebnis()).isEqualTo(Ergebnis.ADRESSE_BELEGT);
    }

    @Test
    void eineGelernteMacWirdNurAnEinerKomponenteOhneMacUnterDieserAdresseHinterlegt() {
        assertThat(einer(new Meldung(KACO, MAC_WANDLER, "192.168.2.169", null),
                new Komponente(KACO, "192.168.2.169", null, 2)).ergebnis()).isEqualTo(Ergebnis.MAC_HINTERLEGT);
        assertThat(einer(new Meldung(KACO, MAC_WANDLER, "192.168.2.169", null),
                new Komponente(KACO, "192.168.2.172", null, 2)).ergebnis()).isEqualTo(Ergebnis.VERALTET);
        // Dieselbe MAC steht schon an einem Gerät unter einer anderen Adresse.
        assertThat(einer(new Meldung(KACO, MAC_WANDLER, "192.168.2.169", null),
                new Komponente(KACO, "192.168.2.169", null, 2),
                new Komponente(HUAWEI, "192.168.2.170", MAC_WANDLER, 3)).ergebnis()).isEqualTo(Ergebnis.MEHRDEUTIG);
        // Hinter demselben Wandler: die zweite Unit-ID lernt dieselbe MAC im selben Herzschlag.
        List<Entscheid> e = Wiederfinden.entscheiden(List.of(
                        new Meldung(KACO, MAC_WANDLER, "192.168.2.169", null),
                        new Meldung(ZWEITER_KACO, MAC_WANDLER, "192.168.2.169", null)),
                List.of(new Komponente(KACO, "192.168.2.169", null, 2),
                        new Komponente(ZWEITER_KACO, "192.168.2.169", null, 2)));
        assertThat(e).extracting(Entscheid::ergebnis)
                .containsExactly(Ergebnis.MAC_HINTERLEGT, Ergebnis.MAC_HINTERLEGT);
    }

    @Test
    void dieMeldungenWerdenStrengGelesen() throws Exception {
        var block = new ObjectMapper().readTree("""
                [{"entity_id":"%s","mac":"00-11-22-AA-BB-30","ip":"192.168.2.170","new_ip":"192.168.2.181"},
                 {"entity_id":"%s","mac":"00:11:22:aa:bb:69","ip":"192.168.2.169"},
                 {"entity_id":"kein-uuid","mac":"00:11:22:aa:bb:69","ip":"192.168.2.169"},
                 {"entity_id":"%s","mac":"ff:ff:ff:ff:ff:ff","ip":"192.168.2.169"},
                 {"entity_id":"%s","mac":"00:11:22:aa:bb:69","ip":"8.8.8.8"},
                 {"entity_id":"%s","mac":"00:11:22:aa:bb:69","ip":"192.168.2.169","new_ip":"wechselrichter.lan"}]
                """.formatted(HUAWEI, KACO, KACO, KACO, KACO));
        assertThat(WiederfindenUebernahme.meldungen(block)).containsExactly(
                new Meldung(HUAWEI, MAC_DONGLE, "192.168.2.170", "192.168.2.181"),
                new Meldung(KACO, MAC_WANDLER, "192.168.2.169", null));
        assertThat(WiederfindenUebernahme.meldungen(null)).isEmpty();
    }
}
