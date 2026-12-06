package com.voltpilot.api.werkstatt;

import com.voltpilot.api.werkstatt.FreigabeRepository.Firmware;

/**
 * Die WAGO-Firmware, auf die die Werkstatt einen PFC200 750-8212 bringt, wenn
 * er eine andere hat (Schritt {@code firmware} des Werkstatt-Dienstes) - fest
 * im Code wie {@link WerkstattOpenWrt} für die Mango: Sie ändert sich selten,
 * und eine neue soll durch eine Prüfung gehen, nicht durch ein Formular.
 *
 * <p><b>Warum FW30:</b> Das Basisprojekt (voltpilot-sps,
 * {@code basisprojekt/EINSPIELEN.md}) und das Kundenprojekt
 * {@code kunden/gore/Gore_V2_Update.xml} nennen die Gerätebeschreibung
 * „750-8212 PFC200“ 6.4.5.11; deren Beschreibung im CODESYS-Geräte-Repository
 * lautet „WAGO PFC200 G2 2ETH RS / I/O System 750 / FW30“ (Captain, 04.12.2026).
 * FW30 gibt es für den 750-8212 als 04.08.09: 04.08.12 gilt nur für den PFC100
 * (Release Notes 750-8x1x vom 30.04.2026, Kapitel 3), 04.08.14 ist durch
 * 04.09.01 (31) ersetzt und steht nicht im Download Center.
 *
 * <p><b>Quelle:</b> das Release FW30-V04.08.09 von WAGO auf GitHub
 * ({@code WAGO/pfc-firmware-sdk-G2}); Prüfsumme am 04.12.2026 an der geladenen
 * Datei gerechnet. Das Paket erlaubt laut seiner Steuerdatei den Sprung von
 * jedem Stand ab 3.0.0 (also auch von 03.10.08(22)) in einem Schritt.
 *
 * <p><b>Heben</b> geht per PR: Fassung (wie das Gerät sie in /etc/REVISIONS
 * nennt), Datei, Prüfsumme und Quelle hier ändern, dann
 * {@code WerkstattPfc200FirmwareTest}. Ab der nächsten Box gilt die neue; ein
 * laufender Lauf bleibt bei seiner.
 */
public final class WerkstattPfc200Firmware {

    public static final Firmware FW30 = new Firmware(
            "04.08.09(30)",
            "PFC-G2-Linux_update_V040809_30_rb45af5c7a3.wup",
            "0f95225a53c2d19df7588cc043f004f0ae5d4ac036d24a5b3596d414781161f9",
            "https://github.com/WAGO/pfc-firmware-sdk-G2/releases/download/FW30-V04.08.09/");

    private WerkstattPfc200Firmware() {
    }
}
