package com.voltpilot.api.werkstatt;

import static org.assertj.core.api.Assertions.assertThat;

import com.voltpilot.api.werkstatt.FreigabeRepository.Firmware;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * Die WAGO-Firmware des PFC200 steht fest im Code ({@link WerkstattPfc200Firmware}).
 * Wer sie per PR hebt, ändert Fassung, Datei, Quelle und Prüfsumme zusammen - und
 * dieser Test sagt, ob die vier zueinander passen und die Form haben, die der
 * Werkstatt-Dienst ({@code freigabe.Firmware}) und die Tabelle
 * ({@code werkstatt_freigabe_firmware_chk}) verlangen. Die Prüfsumme selbst kommt
 * von der geladenen Datei; die kann nur der Mensch im PR gegenprüfen.
 */
class WerkstattPfc200FirmwareTest {

    private final Firmware fw = WerkstattPfc200Firmware.FW30;

    @Test
    void fassungDateiUndQuellePassenZueinander() {
        Matcher m = Pattern.compile("^([0-9]{2})\\.([0-9]{2})\\.([0-9]{2})\\(([0-9]{2})\\)$").matcher(fw.fassung());
        assertThat(m.matches()).as("Fassung %s in der Form des Geräts", fw.fassung()).isTrue();
        String lang = m.group(1) + m.group(2) + m.group(3);
        // Der Name des Update-Pakets trägt dieselben Zahlen (…_V040809_30_…), wie WAGO ihn vergibt.
        assertThat(fw.datei()).matches("^PFC-G2-Linux_update_V" + lang + "_" + m.group(4) + "_r[0-9a-f]+\\.wup$");
        // Das Release von WAGO auf GitHub heißt FW<Nummer>-V<Fassung>.
        assertThat(fw.quelle()).isEqualTo("https://github.com/WAGO/pfc-firmware-sdk-G2/releases/download/FW"
                + m.group(4) + "-V" + m.group(1) + "." + m.group(2) + "." + m.group(3) + "/");
    }

    @Test
    void diePruefsummeHatDieFormDerTabelle() {
        assertThat(fw.sha256()).matches("^[0-9a-f]{64}$");
    }

    /** FW30: die Firmware hinter der Gerätebeschreibung 6.4.5.11 des Basisprojekts. */
    @Test
    void esIstFw30() {
        assertThat(fw.fassung()).endsWith("(30)");
    }
}
