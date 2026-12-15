package com.voltpilot.api.web.dto;

import java.time.Instant;

/**
 * Die EINE Lage einer Anlage (docs/agents/root/lage-der-anlage.md). Abzeichen, Streifen, Kachel, Statuszeile und
 * Verlauf lesen alle diese Antwort; keine Fläche urteilt aus der eigenen Uhr, ob etwas fehlt.
 *
 * @param zustand     {@code aktuell} | {@code holt_auf} | {@code werte_fehlen} | {@code box_nicht_verbunden} |
 *                    {@code stoerung_voltpilot}. Ein neues Wort ist erlaubt; das Portal behandelt es wie keine Lage.
 * @param standBis    bis zu dieser Messzeit sind die gespeicherten Werte da
 * @param von         Messzeit, ab der Werte fehlten; nur solange nachgeliefert wird oder etwas stockt
 * @param seit        {@code box_nicht_verbunden}: der letzte Herzschlag; {@code stoerung_voltpilot}: ihr Beginn;
 *                    {@code holt_auf}: seit wann wieder Werte kommen; sonst {@code null}
 * @param ursache     {@code voltpilot} | {@code verbindung} | {@code unbekannt} - warum Werte fehlten
 * @param restMinuten ungefähr so lange, bis auch Verlauf und Summen vollständig sind; {@code null} = nicht zu sagen
 * @param quelle      bei {@code werte_fehlen}: welches Gerät der Box keine Werte gibt ({@code wechselrichter} |
 *                    {@code anlagensteuerung} | {@code geraete}); {@code null} = daran liegt es nicht erkennbar
 * @param verlaufBis  bis hier sind Verlauf und Tagessummen gebildet; nur solange sie hinter den Werten zurückliegen
 * @param jetzt       was die Anlage gerade tut, aus dem Herzschlag; {@code null} = dafür reicht er nicht
 */
public record LageDto(
        String zustand,
        Instant standBis,
        Instant von,
        Instant seit,
        String ursache,
        Integer restMinuten,
        String quelle,
        Instant verlaufBis,
        JetztDto jetzt) {

    /**
     * Die Werte von jetzt, nur zum Anzeigen: sie stehen in keiner Messreihe, und keine Auswertung liest sie. Ein
     * Feld ist {@code null}, wenn der Herzschlag es für diese Anlage nicht eindeutig trägt - nie eine Null.
     *
     * @param ts     Messzeit des ältesten der gezeigten Werte, in der Uhr der Cloud
     * @param gridKw Bezug positiv, Einspeisung negativ
     * @param battKw Laden positiv, Entladen negativ
     */
    public record JetztDto(Instant ts, Double pvKw, Double loadKw, Double gridKw, Double battKw, Double socPct) {
    }
}
