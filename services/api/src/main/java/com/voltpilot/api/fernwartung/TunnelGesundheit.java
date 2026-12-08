package com.voltpilot.api.fernwartung;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Tunnel-Gesundheit ehrlich melden (Auftrag a nach Seegmüller edge-cyhchfr,
 * 07.12.2026): Steht der Wartungszugang einer Box wirklich, oder steht nur der
 * Tunnel? Rein, ohne Datenbank; Vektor {@code docs/contracts/tunnel-gesundheit-vectors.json}.
 *
 * <p><b>Warum es diese Regel gibt.</b> WireGuard-Handshake und Keepalive
 * laufen auch dann weiter, wenn die Box durch den Tunnel nichts mehr annimmt
 * und ihr Schlüssel-Abholer den Wartungsserver nicht mehr erreicht. Das
 * Portal zeigte dann „Box verbunden" in Grün, während Techniker und
 * Wartungsserver die Box nicht erreichten. Der Abholer fragt im Normalfall
 * spätestens alle ~65 s ({@code schluessel-holen.sh}); bleibt das länger als
 * {@link #STOERUNG_AB} aus, ist der Zugang gestört.
 *
 * <p><b>Zwei unabhängige Belege</b>, jeder für sich reicht:
 * <ul>
 *   <li>Der Wartungsserver (Rückmeldung des Tunnel-Dienstes, wirkt sofort für
 *       jede Box): Die Box ist verbunden, hat aber seit mehr als fünf Minuten
 *       nicht nach Schlüsseln gefragt ({@code fragt_nicht_mehr}) bzw. seit dem
 *       Start des Dienstes nie ({@code fragt_nicht}).</li>
 *   <li>Die Box selbst (Herzschlag, ab dem Programm mit {@code network.wartung}):
 *       Ihre letzte gültige Antwort des Wartungsservers liegt mehr als fünf
 *       Minuten zurück ({@code keine_antwort}) bzw. seit ihrem Start gab es
 *       keine ({@code keine_antwort_seit_start}). Das gilt auch dann, wenn die
 *       Rückmeldung des Dienstes fehlt oder die Box dort nicht verbunden ist.</li>
 * </ul>
 * Ein Beleg zählt nur, solange er frisch ist ({@link #FRISCH}): Eine alte
 * Angabe macht nichts gestört und nichts gesund - dann ist es „unbekannt".
 *
 * <p><b>Nur Anzeige.</b> Keine Regel der Fernwartung hängt am Urteil; der
 * Soll-Stand liest es nicht.
 */
public final class TunnelGesundheit {

    /** Ab so langer Stille des Abholers ist der Zugang gestört. */
    public static final Duration STOERUNG_AB = Duration.ofMinutes(5);
    /** So alt darf eine Angabe sein und zählt noch (Dienst meldet alle 30 s, Herzschlag alle 15 s). */
    public static final Duration FRISCH = Duration.ofMinutes(3);

    public static final String OK = "ok";
    public static final String GESTOERT = "gestoert";
    public static final String NICHT_VERBUNDEN = "nicht_verbunden";
    public static final String UNBEKANNT = "unbekannt";
    public static final String GESPERRT = "gesperrt";

    /** Server: verbunden, letzte Anfrage nach Schlüsseln älter als {@link #STOERUNG_AB}. */
    public static final String FRAGT_NICHT_MEHR = "fragt_nicht_mehr";
    /** Server: verbunden, seit dem Start des Dienstes keine Anfrage. */
    public static final String FRAGT_NICHT = "fragt_nicht";
    /** Box: letzte gültige Antwort des Wartungsservers älter als {@link #STOERUNG_AB}. */
    public static final String KEINE_ANTWORT = "keine_antwort";
    /** Box: seit ihrem Start keine gültige Antwort des Wartungsservers. */
    public static final String KEINE_ANTWORT_SEIT_START = "keine_antwort_seit_start";

    /** Das geschlossene Vokabular der Ursachen, in dieser Reihenfolge. */
    public static final List<String> URSACHEN =
            List.of(FRAGT_NICHT_MEHR, FRAGT_NICHT, KEINE_ANTWORT, KEINE_ANTWORT_SEIT_START);

    /**
     * Was über eine Box bekannt ist. Jedes Feld außer {@code gesperrt} kann
     * {@code null} sein: unbekannt.
     *
     * @param gesperrt          der Tunnel-Zugang der Box ist gesperrt
     * @param dienstGestartetUm Start des Tunnel-Dienstes laut seiner letzten Meldung
     * @param meldungAm         wann die API die letzte Meldung des Dienstes zu dieser Box annahm
     * @param verbundenSeit     laut dieser Meldung verbunden seit ({@code null} = nicht verbunden)
     * @param gefragtUm         laut dieser Meldung zuletzt nach Schlüsseln gefragt
     * @param boxGemeldetAm     wann die API zuletzt einen Herzschlag mit dem Abholer-Stand annahm
     * @param boxAntwortAm      letzte gültige Antwort des Wartungsservers an die Box
     *                          ({@code null} bei gesetztem {@code boxGemeldetAm}: seit dem Start keine)
     * @param boxStartAm        Start der Box
     * @param boxGrund          Grund des Abholers für die letzte Anfrage ohne gültige Antwort
     */
    public record Eingabe(boolean gesperrt, Instant dienstGestartetUm, Instant meldungAm, Instant verbundenSeit,
            Instant gefragtUm, Instant boxGemeldetAm, Instant boxAntwortAm, Instant boxStartAm, String boxGrund) {
    }

    /**
     * Das Urteil. {@code seit}: seit wann gestört ({@code null} sonst);
     * {@code seitMindestens}: {@code seit} ist nur eine Untergrenze (Start des
     * Dienstes bzw. der Box). {@code ursachen} aus {@link #URSACHEN}, leer
     * außer bei {@link #GESTOERT}. {@code boxGrund}/{@code boxAntwortAm}: was
     * die Box zuletzt meldete, nur wenn diese Meldung frisch ist.
     */
    public record Urteil(String zustand, Instant seit, boolean seitMindestens, List<String> ursachen,
            String boxGrund, Instant boxAntwortAm) {

        public boolean gestoert() {
            return GESTOERT.equals(zustand);
        }
    }

    private TunnelGesundheit() {
    }

    public static Urteil beurteile(Eingabe e, Instant jetzt) {
        if (e.gesperrt()) {
            return new Urteil(GESPERRT, null, false, List.of(), null, null);
        }
        Instant grenze = jetzt.minus(STOERUNG_AB);
        boolean dienstFrisch = frisch(e.meldungAm(), jetzt);
        boolean verbunden = dienstFrisch && e.verbundenSeit() != null;
        boolean boxFrisch = frisch(e.boxGemeldetAm(), jetzt);

        List<String> ursachen = new ArrayList<>();
        Instant seit = null;
        boolean mindestens = false;

        if (verbunden) {
            if (e.gefragtUm() != null) {
                if (e.gefragtUm().isBefore(grenze)) {
                    ursachen.add(FRAGT_NICHT_MEHR);
                    seit = e.gefragtUm();
                }
            } else {
                Instant ab = spaeter(e.verbundenSeit(), e.dienstGestartetUm());
                if (ab.isBefore(grenze)) {
                    ursachen.add(FRAGT_NICHT);
                    seit = ab;
                    mindestens = true;
                }
            }
        }
        if (boxFrisch) {
            Instant boxSeit = null;
            boolean boxMindestens = false;
            if (e.boxAntwortAm() != null) {
                if (e.boxAntwortAm().isBefore(grenze)) {
                    ursachen.add(KEINE_ANTWORT);
                    boxSeit = e.boxAntwortAm();
                }
            } else if (e.boxStartAm() != null && e.boxStartAm().isBefore(grenze)) {
                ursachen.add(KEINE_ANTWORT_SEIT_START);
                boxSeit = e.boxStartAm();
                boxMindestens = true;
            }
            if (boxSeit != null && (seit == null || boxSeit.isBefore(seit))) {
                seit = boxSeit;
                mindestens = boxMindestens;
            }
        }

        String boxGrund = boxFrisch ? e.boxGrund() : null;
        Instant boxAntwortAm = boxFrisch ? e.boxAntwortAm() : null;
        if (!ursachen.isEmpty()) {
            return new Urteil(GESTOERT, seit, mindestens, List.copyOf(ursachen), boxGrund, boxAntwortAm);
        }
        if (dienstFrisch) {
            return new Urteil(verbunden ? OK : NICHT_VERBUNDEN, null, false, List.of(), boxGrund, boxAntwortAm);
        }
        // Ohne frische Meldung des Dienstes belegt nur eine gültige Antwort an die Box, dass der Weg steht.
        boolean boxOk = boxFrisch && e.boxAntwortAm() != null;
        return new Urteil(boxOk ? OK : UNBEKANNT, null, false, List.of(), boxGrund, boxAntwortAm);
    }

    private static boolean frisch(Instant am, Instant jetzt) {
        return am != null && !am.isBefore(jetzt.minus(FRISCH));
    }

    private static Instant spaeter(Instant a, Instant b) {
        if (b == null) {
            return a;
        }
        return a.isAfter(b) ? a : b;
    }
}
