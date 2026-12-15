package com.voltpilot.api.lage;

import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;

/**
 * Das Urteil über den Schreibweg (Kafka → Datenbank) aus den Zeilen, die der Writer über sich meldet
 * ({@code schreibweg_fortschritt}).
 *
 * @param bekannt   ob der Writer je etwas gemeldet hat; ohne Meldung wird nichts behauptet
 * @param hinterher die Cloud schreibt gerade Werte, die vor mehr als {@link #HINTERHER} angekommen sind
 * @param stehtSeit seit wann nichts mehr geschrieben wird; {@code null} = er läuft
 */
public record Schreibweg(boolean bekannt, boolean hinterher, Instant stehtSeit) {

    static final Schreibweg UNBEKANNT = new Schreibweg(false, false, null);

    /** Ab hier ist ein Rückstand eine Aussage; darunter ist er Betrieb. */
    static final Duration HINTERHER = Duration.ofMinutes(5);
    /** Der Writer meldet alle 10 s; ein Rollout dauert unter zwei Minuten. */
    static final Duration STUMM = Duration.ofMinutes(3);
    /** So lange darf ein einzelner Datensatz brauchen (Wiederholungen), ehe der Schreibweg steht. */
    static final Duration OHNE_FORTSCHRITT = Duration.ofMinutes(5);

    /** Eine Zeile je Thema und Partition; {@code rueckstand} {@code null} = unbekannt. */
    public record Zeile(String thema, int partition, Instant verarbeitetBis, Instant verarbeitetAm,
            Long rueckstand, Instant gemeldetAm) {
    }

    /**
     * @param thema das Thema der Hauptwerte: nur an ihm hängt die Lage. Dass ein anderes Thema (Einzelwerte,
     *              Ereignisse) zurückhängt, ändert an „jetzt“, Verlauf und Summen nichts.
     */
    static Schreibweg aus(List<Zeile> zeilen, String thema, Instant jetzt) {
        Instant gemeldet = zeilen.stream().map(Zeile::gemeldetAm).max(Comparator.naturalOrder()).orElse(null);
        if (gemeldet == null) {
            return UNBEKANNT;
        }
        if (aelter(gemeldet, jetzt, STUMM)) {
            return new Schreibweg(true, false, gemeldet);
        }
        // Eine Zeile, die der laufende Writer nicht mehr anfasst, beschreibt eine frühere Partition.
        List<Zeile> laufend = zeilen.stream()
                .filter(z -> thema.equals(z.thema()) && !aelter(z.gemeldetAm(), gemeldet, STUMM)).toList();
        boolean hinterher = laufend.stream().anyMatch(z -> z.verarbeitetBis() != null
                && aelter(z.verarbeitetBis(), jetzt, HINTERHER) && wartet(z, jetzt));
        Instant steht = laufend.stream()
                .filter(z -> z.rueckstand() != null && z.rueckstand() > 0 && z.verarbeitetAm() != null
                        && aelter(z.verarbeitetAm(), jetzt, OHNE_FORTSCHRITT))
                .map(Zeile::verarbeitetAm).min(Comparator.naturalOrder()).orElse(null);
        return new Schreibweg(true, hinterher, steht);
    }

    /** Ohne bekannten Rückstand zählt, ob er gerade an alten Werten arbeitet. */
    private static boolean wartet(Zeile z, Instant jetzt) {
        return z.rueckstand() != null ? z.rueckstand() > 0
                : z.verarbeitetAm() != null && !aelter(z.verarbeitetAm(), jetzt, Duration.ofMinutes(2));
    }

    static boolean aelter(Instant zeit, Instant jetzt, Duration frist) {
        return Duration.between(zeit, jetzt).compareTo(frist) > 0;
    }
}
