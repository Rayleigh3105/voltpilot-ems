package com.voltpilot.api.werkstatt;

import com.voltpilot.api.werkstatt.FreigabeRepository.Abbild;

/**
 * Das OpenWrt-Abbild, das die Werkstatt auf eine Mango (GL.iNet GL-MT300N-V2)
 * spielt - fest im Code (Entscheid des Captains 16.11.2026, A): Es ändert sich
 * selten, und eine neue Fassung soll durch eine Prüfung gehen, nicht durch ein
 * Formular.
 *
 * <p><b>Heben</b> geht per PR: Fassung, Datei und Quelle hier ändern, die
 * Prüfsumme aus der offiziellen {@code sha256sums} der Fassung
 * ({@code <quelle>sha256sums}) abschreiben und gegenprüfen, dann
 * {@code WerkstattOpenWrtTest}. Ab der nächsten Box gilt die neue Fassung; ein
 * laufender Lauf bleibt bei seiner.
 *
 * <p>25.12.7: Prüfsumme am 29.12.2026 aus
 * https://downloads.openwrt.org/releases/25.12.7/targets/ramips/mt76x8/sha256sums
 * gelesen, gegen die geladene Datei nachgerechnet und die GPG-Signatur der
 * sha256sums geprüft.
 */
public final class WerkstattOpenWrt {

    public static final Abbild MANGO = new Abbild(
            "25.12.7",
            "openwrt-25.12.7-ramips-mt76x8-glinet_gl-mt300n-v2-squashfs-sysupgrade.bin",
            "473afd30bd9dd0cc78f6633a3b9dd9740c5f7ff239fffa198e93cb8c882f2b8c",
            "https://downloads.openwrt.org/releases/25.12.7/targets/ramips/mt76x8/");

    private WerkstattOpenWrt() {
    }
}
