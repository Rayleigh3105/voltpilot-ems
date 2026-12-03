package com.voltpilot.api;

import java.time.Instant;
import java.util.function.Supplier;

/**
 * Ein Startversuch je Testlauf für einen geteilten Container: scheitert der eine Start, scheitern
 * alle späteren Klassen sofort mit Verweis auf den ersten Fehler, statt je Klasse erneut Minuten
 * zu warten.
 *
 * <p>Warum: Nachtlauf #715 (api-4). Im I/O-Lastfenster des geteilten Runners (ca. 01:00 bis
 * 02:05 UTC) scheitern Containerstarts auch mit der 5-Minuten-Wartezeit aus Lauf #713; versucht
 * danach jede Klasse einen frischen Start, wird aus jedem vormals schnellen Fehler eine
 * 5-Minuten-Wartezeit je Klasse. Teil api-4 riss so die Job-Zeitgrenze (90 min), und der Abbruch
 * ließ den Schritt „CI-Fehlerbericht“ nie laufen - die Nacht war rot ohne jede Diagnose in
 * Issue #1995. Ein gemerkter Fehlschlag begrenzt das Warten auf einen Versuch je Testlauf; die
 * Wartezeit des EINEN Versuchs bleibt unangetastet, ein langsamer, aber erfolgreicher Start macht
 * weiterhin nichts rot (Beleg: api-5 in Lauf #715 startete um 01:52 UTC nahe demselben Lastfenster
 * und blieb grün). Gemerkt wird der Fehler selbst, nicht ein toter Container - die Folgeklassen
 * nennen Zeitpunkt und Ursache des einen Starts statt „Mapped port can only be obtained …“.
 */
final class EinmalStart {

    private final String gegenstand;
    private Instant gescheitertUm;
    private RuntimeException fehler;

    EinmalStart(String gegenstand) {
        this.gegenstand = gegenstand;
    }

    /** Führt den Start aus - oder scheitert sofort, wenn er in diesem Testlauf schon gescheitert ist. */
    synchronized <T> T versuche(Supplier<T> start) {
        if (fehler != null) {
            throw new IllegalStateException(gegenstand + " ist in diesem Testlauf bereits um " + gescheitertUm
                    + " nicht gestartet; kein neuer Versuch (ein Startversuch je Testlauf, siehe EinmalStart)."
                    + " Ursache: " + fehler, fehler);
        }
        try {
            return start.get();
        } catch (RuntimeException e) {
            gescheitertUm = Instant.now();
            fehler = e;
            throw e;
        }
    }
}
