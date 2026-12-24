package com.voltpilot.api.geraetemeldung;

import com.voltpilot.api.geraetemeldung.GeraeteStoerungVertrag.Wort;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;

/**
 * Vom gelesenen Wort zur Meldung ({@code docs/contracts/v2/geraete-stoerung.md} §4 und §5), rein und ohne Datenbank.
 */
public final class GeraeteStoerung {

    /** Eine Meldung des Geräts. {@code titel} ist {@code null}, wenn die Tabelle den Code nicht kennt. */
    public record Meldung(int code, String titel, String ursache, String schritt, String lage,
            String herstellertext) {}

    private GeraeteStoerung() {}

    /** Der Wert aus dem Rohtext der Box (Wörter als Hex hintereinander, in Lesereihenfolge). */
    public static BigInteger wertAusHex(String hex, boolean niedrigesWortZuerst) {
        if (hex == null || hex.isEmpty() || hex.length() % 4 != 0 || !hex.matches("[0-9a-fA-F]+")) {
            return null;
        }
        List<String> worte = new ArrayList<>();
        for (int i = 0; i < hex.length(); i += 4) {
            worte.add(hex.substring(i, i + 4));
        }
        if (niedrigesWortZuerst) {
            java.util.Collections.reverse(worte);
        }
        return new BigInteger(String.join("", worte), 16);
    }

    /** Der Wert einer Zahl, die die Box dekodiert hat; {@code null} bei Bruch, Vorzeichen oder Unsinn. */
    public static BigInteger wertAusZahl(BigDecimal zahl) {
        if (zahl == null || zahl.signum() < 0) {
            return null;
        }
        try {
            return zahl.toBigIntegerExact();
        } catch (ArithmeticException e) {
            return null;
        }
    }

    /**
     * SunSpec belegt den Wert "nicht implementiert" eines Bitfelds mit lauter gesetzten Bits (0xFFFF, 0xFFFFFFFF);
     * die Wörter EvtVnd sind optional, Evt2 ist vorgesehen, aber reserviert. Ein solcher Wert heißt: der Wechselrichter
     * bietet das Wort nicht an, nicht 16 oder 32 Störungen.
     */
    public static boolean nichtAngeboten(Wort wort, BigInteger wert) {
        return "sunspec".equals(wort.familie()) && wort.istBitfeld() && wert.bitLength() == wort.breiteBit()
                && wert.equals(BigInteger.ONE.shiftLeft(wort.breiteBit()).subtract(BigInteger.ONE));
    }

    /** Die Codes eines Werts: je gesetztem Bit einer (aufsteigend), bei einem Zustand der Wert selbst. */
    public static List<Integer> codes(boolean bitfeld, BigInteger wert) {
        if (!bitfeld) {
            return List.of(wert.intValueExact());
        }
        List<Integer> out = new ArrayList<>();
        for (int bit = 0; bit < wert.bitLength(); bit++) {
            if (wert.testBit(bit)) {
                out.add(bit);
            }
        }
        return out;
    }

    /**
     * Die Meldungen, die ein Wert auslöst. Ein Bitfeld: jedes gesetzte Bit; ohne Eintrag eine Störung nur mit Code.
     * Ein Zustand: der Wert, wenn seine Lage nicht {@code ok} ist; ohne Eintrag ein Hinweis nur mit Code, und ein
     * Zustandswort ohne jede Tabelle wird nicht gewertet, weil ohne Bedeutung kein Normalzustand erkennbar ist.
     * Ein Zustandswort mit {@code ruhewert} (der Fehlercode 0 einer Motorsteuerung) löst bei diesem Wert nichts aus.
     */
    public static List<Meldung> aktiv(Wort wort, BigInteger wert, GeraeteMeldungTabelle tabelle) {
        List<Meldung> out = new ArrayList<>();
        if (nichtAngeboten(wort, wert)) {
            return out;
        }
        if (!wort.istBitfeld() && !tabelle.kenntCodes(wort.familie(), wort.tabellenwort())) {
            return out;
        }
        if (!wort.istBitfeld() && wert.bitLength() > 31) {
            return out;
        }
        for (int code : codes(wort.istBitfeld(), wert)) {
            if (wort.ruhewert() != null && wort.ruhewert() == code) {
                continue;
            }
            GeraeteMeldungTabelle.Eintrag e = tabelle.eintrag(wort.familie(), wort.tabellenwort(), code);
            if (e == null) {
                out.add(new Meldung(code, null, null, null, wort.istBitfeld() ? "stoerung" : "hinweis", null));
            } else if (!"ok".equals(e.lage())) {
                out.add(new Meldung(code, e.titel(), e.ursache(), e.schritt(), e.lage(), e.herstellertext()));
            }
        }
        return out;
    }
}
