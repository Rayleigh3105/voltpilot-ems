package com.voltpilot.api.lage;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Was über EINE Anlage belegt ist, bevor jemand daraus eine Lage macht ({@link LageAbleitung}). Jede Zeit steht für
 * sich: der Herzschlag überholt alle Schlangen, die Messwerte stehen in zweien (Puffer der Box, Kafka).
 *
 * @param boxen      angenommene, nicht ausgebaute Boxen
 * @param herzschlag jüngste Ankunft eines Herzschlags; {@code null} = diese Box hat nie einen gemeldet
 * @param messzeit   jüngste MESSZEIT der Hauptwerte ({@code telemetry}); {@code null} = noch nie Werte
 * @param ankunft    Ankunft genau dieses Werts in der Cloud (Datenannahme, nicht Schreiben)
 * @param kanaele    welche Hauptwerte dieser jüngste Wert trug
 * @param speicher   ob die Anlage einen Speicher führt
 * @param quellen    was die Boxen im Herzschlag über ihre Messpunkte melden
 */
public record AnlageFakten(UUID siteId, UUID tenantId, int boxen, Instant herzschlag, Instant messzeit,
        Instant ankunft, Kanaele kanaele, boolean speicher, List<Quelle> quellen) {

    /** Welche Hauptwerte der jüngste gespeicherte Wert trug. */
    public record Kanaele(boolean pv, boolean haus, boolean netz, boolean ladestand) {
        static final Kanaele ALLE = new Kanaele(true, true, true, true);
    }

    /** Ein Messpunkt, wie die Box ihn im Herzschlag meldet ({@code device_source_status}). */
    public record Quelle(UUID deviceId, String id, String art, String rolle, String zustand, Instant gelesen,
            Instant gemeldet, Double pvKw, Double netzKw, Double hausKw, Double socPct) {

        boolean liest() {
            return "ok".equals(zustand);
        }

        boolean haupt() {
            return "primary".equals(art);
        }
    }

    /** Liest die Box irgendetwas? {@code null}, solange sie über ihre Messpunkte nichts meldet. */
    Boolean boxLiest() {
        return quellen.isEmpty() ? null : quellen.stream().anyMatch(Quelle::liest);
    }
}
