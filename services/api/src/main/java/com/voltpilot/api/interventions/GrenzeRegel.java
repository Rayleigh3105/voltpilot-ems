package com.voltpilot.api.interventions;

import com.voltpilot.api.interventions.Handeingriff.Abgelehnt;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;

/**
 * Die reinen Regeln der Grenze von Hand an einer Anlagensteuerung (Entscheid vom 14.12.2026, {@code
 * docs/contracts/v2/override-vectors.json} Blöcke {@code grenze_*}): wie lange sie gilt, wann sie neu gesendet wird und
 * wann niemand eine neue setzen darf. Rein, ohne Spring und ohne Datenbank; jede zeitabhängige Funktion nimmt ihr
 * {@code jetzt}.
 *
 * <p>Zwei Regeln weichen bewusst vom {@link Handeingriff} ab und gelten NUR hier:
 * <ul>
 *   <li>Das Ende darf fehlen („Bis ich sie aufhebe“). Dafür erinnert VoltPilot jeden Tag.</li>
 *   <li>Neu gesendet wird stündlich statt nach 3 h: fällt die Cloud aus, hält die Box die Grenze noch mindestens 3 h.
 *       Die Kappe der Box ({@link Handeingriff#TTL_KAPPE}, 4 h) bleibt unberührt.</li>
 * </ul>
 */
public final class GrenzeRegel {

    /** Die Art in {@code device_override.kind}. */
    public static final String ART = "erzeugung_begrenzen";

    /** Das Fähigkeitswort der Box (edge-supports.md): ohne es verwirft sie den Auftrag still. */
    public static final String FAEHIGKEIT = "koppel_hand";

    /** Ab wann die Grenze erneut gesendet wird. Nur für diese Art; {@link Handeingriff#ERNEUERN_NACH} bleibt 3 h. */
    public static final Duration ERNEUERN_NACH = Duration.ofHours(1);

    /** So alt darf der Wert der Steuerung höchstens sein, damit er „jetzt“ beschreibt. */
    public static final long SPERRE_AKTUELL_BIS_S = 120;

    public static final String NETZBETREIBER = "netzbetreiber";
    public static final String NOT_AUS = "not_aus";
    public static final String UNBEKANNT = "unbekannt";

    private static final int BIT_BEGRENZT = 2;
    private static final int BIT_NOT_AUS = 3;

    private GrenzeRegel() {}

    /** Ob gerade niemand eine neue Grenze setzen darf, und warum ({@code grund} null = frei). */
    public record Sperre(boolean gesperrt, String grund) {}

    /**
     * Die Sperre aus {@code n_bits} des Erzeuger-Registerbilds: Bit 2 „Wirkleistung begrenzt“ oder Bit 3 „Not-Aus“.
     * Bit 0 (gültige Vorgabe) spielt keine Rolle. Ein fehlender, alter oder nicht guter Wert sperrt: unbekannt ist kein
     * „frei“.
     */
    public static Sperre sperre(Long nBits, Long alterS, String qualitaet) {
        if (nBits == null || alterS == null || alterS > SPERRE_AKTUELL_BIS_S || !"good".equals(qualitaet)) {
            return new Sperre(true, UNBEKANNT);
        }
        if ((nBits >> BIT_NOT_AUS & 1) == 1) {
            return new Sperre(true, NOT_AUS);
        }
        if ((nBits >> BIT_BEGRENZT & 1) == 1) {
            return new Sperre(true, NETZBETREIBER);
        }
        return new Sperre(false, null);
    }

    /** Was der Mensch gewählt hat: genau eines von Dauer, Endzeit oder „bis ich sie aufhebe“. */
    public record Dauer(Integer minuten, Instant endetAm, boolean ohneEnde) {}

    /** Das Ende der Grenze; {@code null} = bis jemand sie aufhebt. Ohne Wahl wird nichts geraten. */
    public static Instant ende(Dauer d, Instant jetzt) {
        int gewaehlt = d == null ? 0 : (d.minuten() != null ? 1 : 0) + (d.endetAm() != null ? 1 : 0) + (d.ohneEnde() ? 1 : 0);
        if (gewaehlt != 1) {
            throw new Abgelehnt("Bitte wählen Sie, wie lange die Grenze gilt: eine Dauer, eine Uhrzeit oder „Bis ich "
                    + "sie aufhebe“.");
        }
        if (d.ohneEnde()) {
            return null;
        }
        Instant ende = d.endetAm() != null ? d.endetAm() : jetzt.plus(Duration.ofMinutes(d.minuten()));
        Duration dauer = Duration.between(jetzt, ende);
        if (dauer.compareTo(Handeingriff.MIN_DAUER) < 0) {
            throw new Abgelehnt("Eine Grenze gilt mindestens " + Handeingriff.MIN_DAUER.toMinutes() + " Minuten.");
        }
        if (dauer.compareTo(Handeingriff.MAX_DAUER) > 0) {
            throw new Abgelehnt("Auf Zeit gilt eine Grenze höchstens " + Handeingriff.MAX_DAUER.toHours()
                    + " Stunden. Für länger wählen Sie „Bis ich sie aufhebe“.");
        }
        return ende;
    }

    /** Gilt die Grenze noch? Das Ende selbst ist vorbei. */
    public static boolean gilt(Instant ende, Instant jetzt) {
        return ende == null || ende.isAfter(jetzt);
    }

    /** Der TTL EINER Aussendung: die Restdauer, höchstens die Kappe der Box; ohne Ende immer die Kappe. */
    public static int ttlSekunden(Instant ende, Instant jetzt) {
        return ende == null ? (int) Handeingriff.TTL_KAPPE.toSeconds() : Handeingriff.ttlSekunden(ende, jetzt);
    }

    /** Bis wann die Box die Grenze ohne Cloud hält: 4 h nach dem letzten Senden, nie über das Ende hinaus. */
    public static Instant boxHaeltBis(Instant gesendetAt, Instant ende) {
        if (gesendetAt == null) {
            return null;
        }
        Instant kappe = gesendetAt.plus(Handeingriff.TTL_KAPPE);
        return ende != null && ende.isBefore(kappe) ? ende : kappe;
    }

    /** Muss die Grenze neu gesendet werden? Nie eine, deren Ende vorbei ist. */
    public static boolean erneuernFaellig(Instant zuletztGesendet, Instant ende, Instant jetzt) {
        return gilt(ende, jetzt)
                && (zuletztGesendet == null || !zuletztGesendet.isAfter(jetzt.minus(ERNEUERN_NACH)));
    }

    /**
     * Der Wert der Grenze in kW, auf 0,1 kW gerundet. Ab dem oberen Ende des Bands ist es keine Grenze mehr ({@code
     * null}): 100 % heißt „ohne Grenze“ und hebt eine bestehende auf.
     */
    public static BigDecimal wert(BigDecimal kw, BigDecimal untenKw, BigDecimal vollKw, boolean ausErlaubt) {
        if (kw == null) {
            throw new Abgelehnt("Bitte geben Sie an, auf wie viel kW begrenzt werden soll.");
        }
        BigDecimal w = kw.setScale(1, RoundingMode.HALF_UP);
        if (w.signum() < 0) {
            throw new Abgelehnt("Eine Grenze unter 0 kW gibt es nicht.");
        }
        if (w.compareTo(vollKw) >= 0) {
            return null;
        }
        if (w.signum() == 0) {
            if (ausErlaubt) {
                return w;
            }
            throw new Abgelehnt("Abstellen geht aus dem Portal erst, wenn bestätigt ist, dass der Motor bei 0 kW "
                    + "sauber abstellt.");
        }
        if (w.compareTo(untenKw) < 0) {
            throw new Abgelehnt("Unter " + untenKw.stripTrailingZeros().toPlainString().replace('.', ',')
                    + " kW lässt sich die Leistung nicht begrenzen. Bitte wählen Sie einen höheren Wert.");
        }
        return w;
    }
}
