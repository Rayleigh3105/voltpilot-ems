package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.Schreibweg.aelter;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * Erkennt, dass es an VoltPilot liegt - selbst, ohne Schalter. Vier Zeichen, jedes für sich genug:
 *
 * <ol>
 *   <li>die eigene Verbindung zum Broker fehlt (dann kommt auch kein Herzschlag an),</li>
 *   <li>die Datenbank nimmt keine Schreibzugriffe an,</li>
 *   <li>der Writer meldet sich nicht oder kommt nicht voran ({@link Schreibweg}),</li>
 *   <li>von keiner Box kommt etwas an, obwohl die Boxen lesen.</li>
 * </ol>
 *
 * <p>Der Stand lebt im Speicher: genau wenn die Datenbank nicht schreibt, muss er trotzdem stimmen. Die Tabelle
 * {@code voltpilot_stoerung} trägt ihn nur über einen Neustart. Nicht nebenläufig; {@link LageDienst} ruft ihn aus
 * einem Takt.
 */
final class StoerungsWaechter {

    /** Kürzer ist es ein Wiederverbinden oder ein einzelner Fehler. */
    static final Duration AUSSETZER = Duration.ofSeconds(60);
    /** So lange muss VoltPilot zuhören, ehe ein fehlender Herzschlag etwas über die Box sagt: sechs Takte. */
    static final Duration LAUSCHEN = Duration.ofSeconds(90);
    /** So viele Boxen müssen gemeinsam verstummen; eine einzelne beweist nichts über die Annahme. */
    static final int ANNAHME_MINDESTENS = 2;

    /**
     * Was der Takt gerade misst.
     *
     * @param broker      ob die eigene Broker-Verbindung steht; {@code null} = dieser Prozess hört gar nicht zu
     * @param schreibt    ob die Schreibprobe gelang
     * @param annahmeSeit seit wann von keiner Box etwas ankommt; {@code null} = es kommt etwas an
     */
    record Zeichen(Boolean broker, boolean schreibt, Schreibweg schreibweg, Instant annahmeSeit) {
    }

    private Stoerung laufend;
    private final List<Stoerung> beendet = new ArrayList<>();
    private Instant getrenntSeit;
    private Instant verbundenSeit;
    private Instant schreibfehlerSeit;
    private boolean hoertZu = true;

    /** Der Stand vor dem Neustart; eine offene Störung läuft weiter, bis ein Zeichen sie widerlegt. */
    void laden(List<Stoerung> gespeichert) {
        for (Stoerung s : gespeichert) {
            if (s.laeuft()) {
                laufend = s;
            } else {
                beendet.add(s);
            }
        }
    }

    /** Ein Takt; gibt die Störung zurück, die begonnen oder geendet hat, sonst {@code null}. */
    Stoerung pruefe(Zeichen z, Instant jetzt) {
        hoertZu = z.broker() != null;
        getrenntSeit = !Boolean.FALSE.equals(z.broker()) ? null : getrenntSeit == null ? jetzt : getrenntSeit;
        verbundenSeit = !Boolean.TRUE.equals(z.broker()) ? null : verbundenSeit == null ? jetzt : verbundenSeit;
        schreibfehlerSeit = z.schreibt() ? null : schreibfehlerSeit == null ? jetzt : schreibfehlerSeit;
        beendet.removeIf(s -> aelter(s.ende(), jetzt, Duration.ofDays(7)));

        Stoerung gefunden = suche(z, jetzt);
        if (gefunden != null) {
            if (laufend != null) {
                return null;
            }
            laufend = gefunden;
            return gefunden;
        }
        boolean unklar = getrenntSeit != null || schreibfehlerSeit != null || !lauscht(jetzt);
        if (laufend == null || unklar) {
            return null;
        }
        Stoerung ende = new Stoerung(laufend.beginn(), jetzt.isBefore(laufend.beginn()) ? laufend.beginn() : jetzt,
                laufend.grund());
        beendet.add(ende);
        laufend = null;
        return ende;
    }

    private Stoerung suche(Zeichen z, Instant jetzt) {
        if (getrenntSeit != null && aelter(getrenntSeit, jetzt, AUSSETZER)) {
            return new Stoerung(getrenntSeit, null, Stoerung.VERBINDUNG);
        }
        if (schreibfehlerSeit != null && aelter(schreibfehlerSeit, jetzt, AUSSETZER)) {
            return new Stoerung(schreibfehlerSeit, null, Stoerung.DATENBANK);
        }
        if (z.schreibweg().stehtSeit() != null) {
            return new Stoerung(z.schreibweg().stehtSeit(), null, Stoerung.SCHREIBWEG);
        }
        return z.annahmeSeit() == null ? null : new Stoerung(z.annahmeSeit(), null, Stoerung.ANNAHME);
    }

    Stoerung laufend() {
        return laufend;
    }

    /** Laufende und jüngst beendete Störungen. */
    List<Stoerung> alle() {
        List<Stoerung> out = new ArrayList<>(beendet);
        if (laufend != null) {
            out.add(laufend);
        }
        return out;
    }

    Instant wiederDa() {
        return laufend != null ? null : beendet.stream().map(Stoerung::ende).max(Comparator.naturalOrder())
                .orElse(null);
    }

    boolean lauscht(Instant jetzt) {
        return !hoertZu || verbundenSeit != null && aelter(verbundenSeit, jetzt, LAUSCHEN);
    }

    /**
     * Seit wann von KEINER Box etwas ankommt, obwohl sie verbunden sind und lesen; {@code null} = es kommt etwas an
     * oder es sind zu wenige Boxen für diese Aussage. Hängt die Cloud hinterher, ist die Annahme nicht das Problem:
     * dann ist nur das Geschriebene alt.
     */
    static Instant annahmeSteht(List<AnlageFakten> flotte, Schreibweg schreibweg, Instant jetzt) {
        if (schreibweg.hinterher()) {
            return null;
        }
        List<Instant> ankuenfte = flotte.stream()
                .filter(f -> f.ankunft() != null && f.herzschlag() != null
                        && !aelter(f.herzschlag(), jetzt, LageAbleitung.FRISCH)
                        && Boolean.TRUE.equals(f.boxLiest()))
                .map(AnlageFakten::ankunft).filter(Objects::nonNull).toList();
        if (ankuenfte.size() < ANNAHME_MINDESTENS
                || ankuenfte.stream().anyMatch(a -> !aelter(a, jetzt, LageAbleitung.FRISCH))) {
            return null;
        }
        return ankuenfte.stream().max(Comparator.naturalOrder()).orElse(null);
    }
}
