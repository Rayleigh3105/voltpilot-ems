package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.Schreibweg.aelter;

import com.voltpilot.api.lage.AnlageFakten.Quelle;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * Aus {@link AnlageFakten} und dem Stand von VoltPilot selbst wird EINE Lage. Reine Regeln, keine Datenbank, keine
 * Uhr: {@code LageAbleitungTest} hält die Lagen des Konzepts fest.
 *
 * <p>Der Vorrang: frische Werte widerlegen alles andere. Sonst schlägt eine Störung bei VoltPilot jede Aussage über
 * die Box, und „nicht verbunden“ jede über ihre Geräte.
 */
final class LageAbleitung {

    /** Bis zu diesem Alter gelten Messwerte und Herzschlag als aktuell - dieselbe Frist wie überall im Portal. */
    static final Duration FRISCH = Duration.ofMinutes(5);
    /**
     * So lange nach einer Wiederverbindung oder dem Ende einer Störung gilt „es kommt gleich etwas“: die Box braucht
     * einen Moment, bis sie ihren Puffer schickt, und soll dazwischen nicht „Werte fehlen“ sagen.
     */
    static final Duration ANLAUF = Duration.ofMinutes(5);
    /** Die Verdichtung schreibt Viertelstunden; so weit liegt der Verlauf auch im Alltag zurück. */
    static final Duration VIERTELSTUNDE = Duration.ofMinutes(15);
    /** Ein Merker, dessen Verlauf so lange nach dem Aufholen nicht fertig wird, hängt an etwas anderem. */
    static final Duration NACHLAUF_HOECHSTENS = Duration.ofMinutes(45);

    static final String AKTUELL = "aktuell";
    static final String HOLT_AUF = "holt_auf";
    static final String WERTE_FEHLEN = "werte_fehlen";
    static final String BOX_NICHT_VERBUNDEN = "box_nicht_verbunden";
    static final String STOERUNG_VOLTPILOT = "stoerung_voltpilot";

    static final String WECHSELRICHTER = "wechselrichter";
    static final String ANLAGENSTEUERUNG = "anlagensteuerung";
    static final String GERAETE = "geraete";

    /**
     * Der Stand von VoltPilot selbst.
     *
     * @param stoerung    die laufende Störung, sonst {@code null}
     * @param lauscht     ob ein ausbleibender Herzschlag etwas über die Box sagt; {@code false} kurz nach dem Start
     *                    oder einer eigenen Unterbrechung
     * @param wiederDa    Ende der letzten Störung oder {@code null}
     */
    record Umfeld(Schreibweg schreibweg, Stoerung stoerung, boolean lauscht, Instant wiederDa) {
    }

    /** {@code zustand} {@code null} = keine Aussage (keine Box, noch nie Werte). */
    record Urteil(String zustand, String quelle) {
        static final Urteil KEINS = new Urteil(null, null);
    }

    private LageAbleitung() {
    }

    /**
     * @param vorher       das letzte Urteil über diese Anlage: es bleibt stehen, solange VoltPilot selbst nicht
     *                     lauscht
     * @param verbundenSeit wann der Herzschlag zuletzt nach einer Pause wiederkam, sonst {@code null}
     */
    static Urteil urteil(AnlageFakten f, Umfeld u, Urteil vorher, Instant verbundenSeit, Instant jetzt) {
        if (f.boxen() == 0 || f.messzeit() == null) {
            return Urteil.KEINS;
        }
        if (!aelter(f.messzeit(), jetzt, FRISCH)) {
            return new Urteil(AKTUELL, null);
        }
        if (u.stoerung() != null) {
            return new Urteil(STOERUNG_VOLTPILOT, null);
        }
        if (!verbunden(f, jetzt)) {
            return u.lauscht() ? new Urteil(BOX_NICHT_VERBUNDEN, null) : vorher == null ? Urteil.KEINS : vorher;
        }
        if (u.schreibweg().hinterher() || !aelter(f.ankunft(), jetzt, FRISCH) || laeuftAn(verbundenSeit, jetzt)
                || laeuftAn(u.wiederDa(), jetzt)) {
            return new Urteil(HOLT_AUF, null);
        }
        return new Urteil(WERTE_FEHLEN, stummeQuelle(f));
    }

    /** Eine Box ohne Herzschlag-Meldung (älterer Stand) zeigt ihre Verbindung durch Werte. */
    static boolean verbunden(AnlageFakten f, Instant jetzt) {
        Instant zeichen = f.herzschlag() != null ? f.herzschlag() : f.ankunft();
        return zeichen != null && !aelter(zeichen, jetzt, FRISCH);
    }

    static boolean laeuftAn(Instant seit, Instant jetzt) {
        return seit != null && !aelter(seit, jetzt, ANLAUF);
    }

    /** Welches Gerät der Box keine Werte gibt; {@code null}, wenn die Box liest oder darüber nichts sagt. */
    private static String stummeQuelle(AnlageFakten f) {
        for (Quelle q : f.quellen()) {
            if (q.haupt() && !q.liest()) {
                return WECHSELRICHTER;
            }
        }
        if (!Boolean.FALSE.equals(f.boxLiest())) {
            return null;
        }
        boolean nurSteuerung = f.quellen().stream().allMatch(q -> Herzschlagbild.ROLLE_STEUERUNG.equals(q.rolle()));
        return nurSteuerung ? ANLAGENSTEUERUNG : GERAETE;
    }

    /**
     * Der Merker nach diesem Urteil.
     *
     * @param stoerungen   die jüngsten Störungen, laufende und beendete
     * @param verdichtetBis Ende der jüngsten gebildeten Viertelstunde; nur gebraucht, wenn aufgeholt ist
     */
    static LageMerker fortschreiben(LageMerker alt, Urteil urteil, AnlageFakten f, List<Stoerung> stoerungen,
            Instant verdichtetBis, Instant jetzt) {
        if (urteil.zustand() == null) {
            return alt;
        }
        if (AKTUELL.equals(urteil.zustand())) {
            if (alt == null || alt.holtAufSeit() == null) {
                return null;
            }
            LageMerker m = alt.aufgeholtAm() == null ? alt.aufgeholt(jetzt) : alt;
            boolean fertig = verdichtetBis != null
                    && !verdichtetBis.isBefore(m.aufgeholtAm().minus(VIERTELSTUNDE));
            return fertig || aelter(m.aufgeholtAm(), jetzt, NACHLAUF_HOECHSTENS) ? null : m;
        }
        LageMerker m = alt != null ? alt : new LageMerker(f.siteId(), f.tenantId(), f.messzeit(),
                LageMerker.UNBEKANNT, null, null);
        if (HOLT_AUF.equals(urteil.zustand())) {
            return m.holtAufSeit() != null && m.aufgeholtAm() == null ? m
                    : m.mitUrsache(ursache(m, stoerungen, jetzt)).holtAuf(jetzt);
        }
        if (BOX_NICHT_VERBUNDEN.equals(urteil.zustand())) {
            m = m.mitUrsache(LageMerker.VERBINDUNG);
        }
        return m.holtAufSeit() == null && m.aufgeholtAm() == null ? m : m.holtAuf(null);
    }

    /**
     * Wer die Lücke verursacht hat: VoltPilot, wenn eine Störung mindestens die Hälfte der Zeit ausmacht oder es
     * keinen anderen Grund gibt. Eine kurze Störung in einem langen Internetausfall ist nicht die Ursache.
     */
    private static String ursache(LageMerker m, List<Stoerung> stoerungen, Instant jetzt) {
        Duration stoerung = stoerungen.stream().map(s -> s.anteilAn(m.werteVon(), jetzt))
                .reduce(Duration.ZERO, Duration::plus);
        boolean mehrAlsHaelfte = stoerung.multipliedBy(2).compareTo(Duration.between(m.werteVon(), jetzt)) >= 0;
        boolean andererGrund = LageMerker.VERBINDUNG.equals(m.ursache());
        return !stoerung.isZero() && (mehrAlsHaelfte || !andererGrund) ? LageMerker.VOLTPILOT : m.ursache();
    }

    /**
     * Wann auch Verlauf und Tagessummen stimmen: der erste Lauf der Verdichtung, nachdem die Werte da sind.
     *
     * @param naechsterLauf der nächste geplante Lauf; {@code null} = unbekannt, dann zählt ein ganzer Takt
     */
    static Instant verlaufFertig(Instant werteDa, Instant naechsterLauf) {
        if (naechsterLauf == null) {
            return werteDa.plus(VIERTELSTUNDE);
        }
        if (!naechsterLauf.isBefore(werteDa)) {
            return naechsterLauf;
        }
        long takte = Math.ceilDiv(Duration.between(naechsterLauf, werteDa).toMillis(), VIERTELSTUNDE.toMillis());
        return naechsterLauf.plus(VIERTELSTUNDE.multipliedBy(takte));
    }

    /** Ganze Minuten, nie unter einer: „in etwa 0 Minuten“ sagt nichts. */
    static int minutenBis(Instant ziel, Instant jetzt) {
        return (int) Math.max(1, Math.ceilDiv(Duration.between(jetzt, ziel).toSeconds(), 60));
    }
}
