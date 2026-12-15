package com.voltpilot.api.lage;

import static com.voltpilot.api.lage.Schreibweg.aelter;

import com.voltpilot.api.lage.AnlageFakten.Quelle;
import com.voltpilot.api.web.dto.LageDto.JetztDto;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * Was die Anlage JETZT tut, aus dem Herzschlag der Box. Er kommt alle 15 Sekunden auf einem eigenen Weg und überholt
 * damit die nachgelieferten Messwerte; seine Quellen tragen aber nur die eigenen Werte je Gerät, nicht die
 * zusammengesetzte Anlage. Darum steht hier nur, was sich daraus ohne Raten ergibt:
 *
 * <ul>
 *   <li>genau EINE Box. Bei mehreren sagt der Herzschlag nicht, welche Werte zusammengehören.</li>
 *   <li><b>Erzeugung</b>: die Summe, wenn JEDE Quelle liest, die Erzeugung meldet. Eine Anlagensteuerung meldet die
 *       ganze Anlage und wird nie zu einem Wechselrichter addiert.</li>
 *   <li><b>Netz</b>: der eine Netzzähler; ohne Zähler das eine Gerät, das am Netzanschluss misst.</li>
 *   <li><b>Haus und Batterie</b>: vom Wechselrichter, wenn er allein die Anlage ist (dieselbe Rechnung wie beim
 *       Speichern, {@code ComposedEntityFanout}); sonst Haus = Erzeugung + Netz nur ohne Speicher. Mit Speicher und
 *       mehreren Geräten fehlt die Batterieleistung im Herzschlag - dann bleibt beides unbekannt.</li>
 * </ul>
 *
 * <p>Ein Kanal, den der letzte gespeicherte Wert nicht trug, erscheint auch hier nicht: die Box kennt Einstellungen
 * (etwa „dieses Gerät misst nicht am Netzanschluss“), die der Herzschlag nicht nennt.
 */
final class Herzschlagbild {

    static final String ROLLE_ERZEUGER = "pv-generation";
    static final String ROLLE_NETZZAEHLER = "grid-meter";
    static final String ROLLE_STEUERUNG = "plant-controller";

    /** So alt darf der Herzschlag sein: vier seiner Takte. */
    static final Duration HERZSCHLAG_FRISCH = Duration.ofSeconds(60);
    /** So lange vor dem Herzschlag darf ein Wert gelesen sein - die Frist, mit der die Box selbst „liest“ sagt. */
    static final Duration LESUNG_FRISCH = Duration.ofSeconds(90);

    private Herzschlagbild() {
    }

    static JetztDto aus(AnlageFakten f, Instant jetzt) {
        if (f.boxen() != 1 || f.herzschlag() == null || aelter(f.herzschlag(), jetzt, HERZSCHLAG_FRISCH)) {
            return null;
        }
        List<Quelle> haupt = f.quellen().stream().filter(Quelle::haupt).toList();
        List<Quelle> steuerung = rolle(f, ROLLE_STEUERUNG);
        List<Quelle> zaehler = rolle(f, ROLLE_NETZZAEHLER);
        List<Quelle> erzeuger = rolle(f, ROLLE_ERZEUGER);
        if (haupt.size() > 1 || steuerung.size() > 1) {
            return null;
        }
        Quelle wr = haupt.isEmpty() ? null : haupt.getFirst();
        Quelle st = steuerung.isEmpty() ? null : steuerung.getFirst();

        Double pv = f.kanaele().pv() ? erzeugung(wr, st, erzeuger) : null;
        Double netz = f.kanaele().netz() ? netz(wr, st, zaehler) : null;
        boolean allein = wr != null && st == null && zaehler.isEmpty() && erzeuger.isEmpty();
        Double haus = null;
        Double batterie = null;
        if (allein && frisch(wr)) {
            haus = wr.hausKw();
            if (f.speicher() && pv != null && netz != null && haus != null) {
                batterie = netz - haus + pv;
            }
        } else if (!f.speicher() && pv != null && netz != null) {
            haus = Math.max(0, pv + netz);
        }
        if (!f.kanaele().haus()) {
            haus = null;
        }
        Double soc = f.speicher() && f.kanaele().ladestand() && wr != null && frisch(wr) ? wr.socPct() : null;
        if (pv == null && netz == null && haus == null && soc == null) {
            return null;
        }
        // Die Uhr der Box darf falsch gehen: gerechnet wird das Alter innerhalb ihrer eigenen Meldung.
        Duration alter = f.quellen().stream().filter(Herzschlagbild::frisch).map(Herzschlagbild::alter)
                .max(Duration::compareTo).orElse(Duration.ZERO);
        return new JetztDto(f.herzschlag().minus(alter), pv, haus, netz, batterie, soc);
    }

    private static Double erzeugung(Quelle wr, Quelle st, List<Quelle> erzeuger) {
        boolean wrMisst = wr != null && wr.pvKw() != null;
        if (st != null && st.pvKw() != null) {
            return wrMisst || !erzeuger.isEmpty() || !frisch(st) ? null : st.pvKw();
        }
        // Ein Wechselrichter, der gerade nicht liest, kann Erzeugung verschweigen: dann ist die Summe keine.
        if (wr != null && !frisch(wr) || !wrMisst && erzeuger.isEmpty()) {
            return null;
        }
        double summe = wrMisst ? wr.pvKw() : 0;
        for (Quelle q : erzeuger) {
            if (!frisch(q) || q.pvKw() == null) {
                return null;
            }
            summe += q.pvKw();
        }
        return summe;
    }

    private static Double netz(Quelle wr, Quelle st, List<Quelle> zaehler) {
        if (!zaehler.isEmpty()) {
            Quelle z = zaehler.getFirst();
            return zaehler.size() == 1 && frisch(z) ? z.netzKw() : null;
        }
        boolean wrMisst = wr != null && wr.netzKw() != null;
        boolean stMisst = st != null && st.netzKw() != null;
        if (wrMisst == stMisst) {
            return null;
        }
        Quelle q = wrMisst ? wr : st;
        return frisch(q) ? q.netzKw() : null;
    }

    private static List<Quelle> rolle(AnlageFakten f, String rolle) {
        return f.quellen().stream().filter(q -> !q.haupt() && rolle.equals(q.rolle())).toList();
    }

    private static boolean frisch(Quelle q) {
        return q.liest() && q.gelesen() != null && q.gemeldet() != null
                && alter(q).compareTo(LESUNG_FRISCH) <= 0;
    }

    private static Duration alter(Quelle q) {
        Duration d = Duration.between(q.gelesen(), q.gemeldet());
        return d.isNegative() ? Duration.ZERO : d;
    }
}
