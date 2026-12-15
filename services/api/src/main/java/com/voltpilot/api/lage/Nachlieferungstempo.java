package com.voltpilot.api.lage;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Wie schnell eine Anlage aufholt: aus der Messzeit, die zu zwei Zeitpunkten erreicht war. Ohne Fortschritt gibt es
 * keine Restzeit - lieber keine als eine geratene.
 */
final class Nachlieferungstempo {

    /** Zwei Stände müssen so weit auseinander liegen, sonst misst man das Stottern der Pakete. */
    static final Duration MINDESTABSTAND = Duration.ofMinutes(2);
    /** Ältere Stände beschreiben ein früheres Tempo. */
    static final Duration FENSTER = Duration.ofMinutes(10);
    private static final Duration HOECHSTENS = Duration.ofHours(24);

    private record Punkt(Instant um, Instant stand) {
    }

    private final Deque<Punkt> punkte = new ArrayDeque<>();

    void merke(Instant jetzt, Instant stand) {
        punkte.addLast(new Punkt(jetzt, stand));
        // Der älteste bleibt stehen, solange der zweitälteste noch zu jung ist, um das Fenster zu tragen.
        while (punkte.size() > 2 && Schreibweg.aelter(punkte.getFirst().um(), jetzt, FENSTER)) {
            punkte.removeFirst();
        }
    }

    void vergessen() {
        punkte.clear();
    }

    /** Die Zeit, bis die Werte die Gegenwart erreichen; {@code null} = nicht zu sagen. */
    Duration rest() {
        if (punkte.size() < 2) {
            return null;
        }
        Punkt a = punkte.getFirst();
        Punkt b = punkte.getLast();
        Duration verstrichen = Duration.between(a.um(), b.um());
        if (verstrichen.compareTo(MINDESTABSTAND) < 0) {
            return null;
        }
        double tempo = (double) Duration.between(a.stand(), b.stand()).toMillis() / verstrichen.toMillis();
        // Wer nur Schritt hält, kommt nie an.
        if (tempo < 1.05) {
            return null;
        }
        Duration fehlt = Duration.between(b.stand(), b.um());
        Duration rest = Duration.ofMillis((long) (fehlt.toMillis() / (tempo - 1)));
        return rest.compareTo(HOECHSTENS) > 0 ? null : rest;
    }
}
