package com.voltpilot.api.modul;

import java.util.Optional;

/**
 * Wohin ein Befehl wirkt - die Zeile der {@code nach_ziel_regel} im Modul-Katalog, die über das Paket entscheidet
 * (VOE-156: "Heizstab über Shelly und Wallbox: Basis Zuhause; Speicher: Speicher-Fahrplan; Erzeuger: Erzeuger und
 * Vermarktung; Ladepunkt Industrie: Ladepark; sonst Weitere Geräte und Regeln").
 */
public enum ZielArt {

    HEIZSTAB("heizstab ueber Shelly"),
    WALLBOX("wallbox"),
    SPEICHER("speicher"),
    ERZEUGER("erzeuger"),
    ANDERES("jedes andere geraet"),
    /**
     * Der Befehl hängt an keinem Paket: Anhalten von Hand, Zurücknehmen, Haltung zu einem Vorschlag - auch die Rechte
     * dieser Route, die der Katalog {@code nach-ziel} nennt. Nur ausdrücklich gesetzt, nie als Rückfall.
     */
    IMMER(null);

    private final String katalogSchluessel;

    ZielArt(String katalogSchluessel) {
        this.katalogSchluessel = katalogSchluessel;
    }

    /** Der Schlüssel in {@code nach_ziel_regel}; {@code IMMER} hat keinen. */
    public Optional<String> katalogSchluessel() {
        return Optional.ofNullable(katalogSchluessel);
    }

    /**
     * Die Zielart eines Verbrauchers oder Geräts aus seinem Entitätstyp ({@code measurement_point.entity_type}).
     * Alles, was nicht ausdrücklich bekannt ist, ist {@link #ANDERES}: ein unbekannter Typ wird nie still zum Heizstab.
     */
    public static ZielArt ausEntitaetstyp(String entitaetstyp) {
        if (entitaetstyp == null) {
            return ANDERES;
        }
        return switch (entitaetstyp) {
            case "heating-rod" -> HEIZSTAB;
            case "wallbox", "ev-charger" -> WALLBOX;
            case "battery-hybrid" -> SPEICHER;
            case "producer", "anlagensteuerung" -> ERZEUGER;
            default -> ANDERES;
        };
    }
}
