package com.voltpilot.api.biogas;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Zwilling des Go-Lesers {@code edge-app/core/internal/biogasbild} für das Registerbild Biogas v1
 * ({@code docs/contracts/v2/biogas-bild.md}). Beide lesen dieselben Vektoren; hier liegt nur das, was der Server
 * braucht: Feldtabelle, Lesen eines Bilds, Anfrageplan, Herzschlag-Urteil und die Frische des Bilds.
 */
public final class BiogasBild {
    public static final int BASIS = 3000;
    public static final int KOPF_WOERTER = 10;
    public static final int GAS_WOERTER = 20;
    public static final int BEHAELTER_START = 3030, BEHAELTER_BLOCK = 8, MAX_BEHAELTER = 8;
    public static final int ANTRIEB_START = 3094, ANTRIEB_BLOCK = 6, MAX_ANTRIEBE = 16;
    public static final int MOTOR_START = 3190, MOTOR_BLOCK = 16, MAX_MOTOREN = 4;
    public static final int NAMEN_START = 3300, NAMEN_BLOCK = 16, MAX_TEXTE_JE_ANFRAGE = 7;
    public static final int MAX_WOERTER_JE_ANFRAGE = 125;
    public static final int STEHT_AB_LESUNGEN = 3;
    public static final int UEBERLAUF_SCHRITT_MAX = 600;
    /** Ein Bild, dessen letzte Lesung älter ist, gilt als unbekannt. */
    public static final long FRISCHE_GRENZE_S = 180;

    public enum Typ {
        U16(1, 0xFFFFL, false), S16(1, 0x7FFFL, true), U32(2, 0xFFFFFFFFL, false), S32(2, 0x7FFFFFFFL, true);
        final int woerter;
        final long ungueltig;
        final boolean vorzeichen;

        Typ(int woerter, long ungueltig, boolean vorzeichen) {
            this.woerter = woerter;
            this.ungueltig = ungueltig;
            this.vorzeichen = vorzeichen;
        }
    }

    /** Ein Feld des Bilds; {@code bereich} und {@code vokabular} sind null, wo das Feld keins hat. */
    public record Feld(String abschnitt, String name, int versatz, Typ typ, String art, String einheit, double skala,
            int kadenzS, String decktDurch, Set<Long> vokabular, long[] bereich, List<String> bits) {
        public String punkt(int n) {
            return "gas".equals(abschnitt) ? "biogas.gas." + name : "biogas." + abschnitt + "[" + n + "]." + name;
        }

        int adresse(int n) {
            return switch (abschnitt) {
                case "gas" -> BASIS + KOPF_WOERTER + versatz;
                case "b" -> BEHAELTER_START + BEHAELTER_BLOCK * (n - 1) + versatz;
                case "a" -> ANTRIEB_START + ANTRIEB_BLOCK * (n - 1) + versatz;
                default -> MOTOR_START + MOTOR_BLOCK * (n - 1) + versatz;
            };
        }
    }

    private static final List<String> GUELTIG_BITS = List.of("analyse_gueltig", "fackel_gueltig", "druck_gueltig",
            "gasmeldung_gueltig");
    private static final List<String> B_BITS = List.of("werte_gueltig", "sollwert_gueltig", "stoerung");
    private static final List<String> A_BITS = List.of("zustand_gueltig", "strom_gueltig");
    private static final List<String> M_BITS = List.of("temperaturen_gueltig", "zaehler_gueltig", "wartung_gueltig",
            "fehler_gueltig");

    private static Feld f(String ab, String name, int versatz, Typ typ, String art, String einheit, double skala,
            int kadenz, String deckt, Set<Long> vok, long[] bereich, List<String> bits) {
        return new Feld(ab, name, versatz, typ, art, einheit, skala, kadenz, deckt, vok, bereich, bits);
    }

    /** Die eine Feldtabelle, in der Reihenfolge der Vektordatei. */
    public static final List<Feld> FELDER = List.of(
            f("gas", "methan", 0, Typ.U16, "gauge", "%", 0.1, 60, "analyse_gueltig", null, null, null),
            f("gas", "co2", 1, Typ.U16, "gauge", "%", 0.1, 60, "analyse_gueltig", null, null, null),
            f("gas", "sauerstoff", 2, Typ.U16, "gauge", "%", 0.01, 60, "analyse_gueltig", null, null, null),
            f("gas", "schwefelwasserstoff", 3, Typ.U16, "gauge", "ppm", 1, 60, "analyse_gueltig", null, null, null),
            f("gas", "analyse_alter_s", 4, Typ.U16, "gauge", "s", 1, 60, "analyse_gueltig", null, null, null),
            f("gas", "fackel", 5, Typ.U16, "state", null, 1, 60, "fackel_gueltig", Set.of(0L, 1L), null, null),
            f("gas", "fackel_stunden", 6, Typ.U32, "counter", "h", 0.1, 300, "fackel_gueltig", null, null, null),
            f("gas", "fackel_starts", 8, Typ.U16, "counter", null, 1, 300, "fackel_gueltig", null, null, null),
            f("gas", "gas_bits", 9, Typ.U16, "bitfield", null, 1, 60, "gasmeldung_gueltig", null, null,
                    List.of("ueberdruck", "unterdruck", "gaswarnung")),
            f("gas", "speicherdruck", 10, Typ.S16, "gauge", "mbar", 1, 60, "druck_gueltig", null, null, null),
            f("b", "art", 0, Typ.U16, "state", null, 1, 300, null, Set.of(1L, 2L, 3L, 4L), null, null),
            f("b", "temperatur", 1, Typ.S16, "gauge", "°C", 0.1, 60, "werte_gueltig", null, null, null),
            f("b", "soll_temperatur", 2, Typ.S16, "gauge", "°C", 0.1, 60, "sollwert_gueltig", null, null, null),
            f("b", "fuellstand", 3, Typ.U16, "gauge", "%", 0.1, 60, "werte_gueltig", null, null, null),
            f("b", "volumen", 4, Typ.U16, "gauge", "m³", 1, 300, null, null, null, null),
            f("b", "bits", 5, Typ.U16, "bitfield", null, 1, 300, null, null, null, B_BITS),
            f("a", "art", 0, Typ.U16, "state", null, 1, 300, null, Set.of(1L, 2L, 3L, 4L), null, null),
            f("a", "behaelter", 1, Typ.U16, "state", null, 1, 300, null, null, new long[] {0, MAX_BEHAELTER}, null),
            f("a", "zustand", 2, Typ.U16, "state", null, 1, 60, "zustand_gueltig", Set.of(0L, 1L, 2L, 3L, 4L), null,
                    null),
            f("a", "strom", 3, Typ.U16, "gauge", "A", 0.1, 60, "strom_gueltig", null, null, null),
            f("a", "laufzeit_heute", 4, Typ.U16, "counter", "min", 1, 300, "zustand_gueltig", null, null, null),
            f("a", "bits", 5, Typ.U16, "bitfield", null, 1, 300, null, null, null, A_BITS),
            f("m", "einheit", 0, Typ.U16, "state", null, 1, 300, null, null, new long[] {1, 10}, null),
            f("m", "kuehlwasser", 1, Typ.S16, "gauge", "°C", 0.1, 60, "temperaturen_gueltig", null, null, null),
            f("m", "abgas", 2, Typ.S16, "gauge", "°C", 1, 60, "temperaturen_gueltig", null, null, null),
            f("m", "oeldruck", 3, Typ.U16, "gauge", "bar", 0.01, 60, "temperaturen_gueltig", null, null, null),
            f("m", "betriebsstunden", 4, Typ.U32, "counter", "h", 1, 300, "zaehler_gueltig", null, null, null),
            f("m", "starts", 6, Typ.U32, "counter", null, 1, 300, "zaehler_gueltig", null, null, null),
            f("m", "energie", 8, Typ.U32, "counter", "kWh", 1, 300, "zaehler_gueltig", null, null, null),
            f("m", "wartung", 10, Typ.S16, "gauge", "h", 1, 300, "wartung_gueltig", null, null, null),
            f("m", "fehler1", 11, Typ.U16, "state", null, 1, 60, "fehler_gueltig", null, null, null),
            f("m", "fehler2", 12, Typ.U16, "state", null, 1, 60, "fehler_gueltig", null, null, null),
            f("m", "fehler3", 13, Typ.U16, "state", null, 1, 60, "fehler_gueltig", null, null, null),
            f("m", "fehler4", 14, Typ.U16, "state", null, 1, 60, "fehler_gueltig", null, null, null),
            f("m", "bits", 15, Typ.U16, "bitfield", null, 1, 300, null, null, null, M_BITS));

    /** Die Antwort einer Anfrage: die Wörter ab {@code ab}. */
    public record Segment(int ab, int[] woerter) {}

    public record Zahlen(int behaelter, int antriebe, int motoren) {}

    public record Kopf(int versionHaupt, int versionNeben, Zahlen zahlen, int herzschlag) {}

    /** Ein Wert: {@code roh} null heißt unbekannt (Grund), {@code flags} nur bei Bitfeldern. */
    public record Wert(String punkt, Long roh, String grund, Map<String, Boolean> flags) {}

    public record Lesung(boolean lesbar, String grund, Kopf kopf, List<Wert> werte) {}

    public record Anfrage(int start, int count) {}

    private BiogasBild() {}

    private static Integer wortAn(List<Segment> segs, int adr) {
        for (Segment s : segs) {
            if (adr >= s.ab() && adr < s.ab() + s.woerter().length) return s.woerter()[adr - s.ab()];
        }
        return null;
    }

    private static boolean hat(List<Segment> segs, int ab, int n) {
        for (int a = ab; a < ab + n; a++) if (wortAn(segs, a) == null) return false;
        return true;
    }

    private static int w(List<Segment> segs, int adr) {
        Integer x = wortAn(segs, adr);
        return x == null ? 0 : x;
    }

    private static Lesung nicht(String grund, Kopf kopf) {
        return new Lesung(false, grund, kopf, List.of());
    }

    /** Beurteilt Rohwörter in der Reihenfolge des Vertrags §10; nie ein halbes Bild. */
    public static Lesung lies(List<Segment> segs) {
        if (!hat(segs, BASIS, KOPF_WOERTER)) return nicht("zu_wenig_woerter", null);
        if (w(segs, 3000) != 0x5650 || w(segs, 3001) != 0x4247) return nicht("signatur_fremd", null);
        if ((w(segs, 3004) >> 8) != 1) return nicht("version_fremd", null);
        if (w(segs, 3002) != 0x0102 || w(segs, 3003) != 0x0304) return nicht("wortfolge_falsch", null);
        Zahlen z = new Zahlen(w(segs, 3005), w(segs, 3006), w(segs, 3007));
        if (z.behaelter() > MAX_BEHAELTER || z.antriebe() > MAX_ANTRIEBE || z.motoren() > MAX_MOTOREN) {
            return nicht("anzahl_ungueltig", null);
        }
        Kopf kopf = new Kopf(w(segs, 3004) >> 8, w(segs, 3004) & 0xFF, z, w(segs, 3008));
        if (!hat(segs, BASIS, KOPF_WOERTER + GAS_WOERTER)
                || (z.behaelter() > 0 && !hat(segs, BEHAELTER_START, BEHAELTER_BLOCK * z.behaelter()))
                || (z.antriebe() > 0 && !hat(segs, ANTRIEB_START, ANTRIEB_BLOCK * z.antriebe()))
                || (z.motoren() > 0 && !hat(segs, MOTOR_START, MOTOR_BLOCK * z.motoren()))) {
            return nicht("zu_wenig_woerter", kopf);
        }
        int gueltig = w(segs, 3009);
        List<Wert> werte = new ArrayList<>();
        for (Feld f : FELDER) if (f.abschnitt().equals("gas")) werte.add(lies1(segs, f, 1, gueltig));
        String[] abschnitte = {"b", "a", "m"};
        int[] anzahl = {z.behaelter(), z.antriebe(), z.motoren()};
        for (int i = 0; i < 3; i++) {
            for (int k = 1; k <= anzahl[i]; k++) {
                for (Feld f : FELDER) if (f.abschnitt().equals(abschnitte[i])) werte.add(lies1(segs, f, k, gueltig));
            }
        }
        return new Lesung(true, null, kopf, werte);
    }

    private static List<String> bitListe(String abschnitt) {
        return switch (abschnitt) {
            case "gas" -> GUELTIG_BITS;
            case "b" -> B_BITS;
            case "a" -> A_BITS;
            default -> M_BITS;
        };
    }

    private static Wert lies1(List<Segment> segs, Feld f, int n, int gueltigKopf) {
        long roh = 0;
        int adr = f.adresse(n);
        for (int i = 0; i < f.typ().woerter; i++) roh = roh << 16 | w(segs, adr + i);
        if (f.typ().vorzeichen) {
            int bits = 16 * f.typ().woerter;
            if (roh >= 1L << (bits - 1)) roh -= 1L << bits;
        }
        String grund = null;
        if (!gedeckt(segs, f, n, gueltigKopf)) grund = "gueltigkeit";
        else if (roh == f.typ().ungueltig) grund = "ungueltig";
        else if (f.vokabular() != null && !f.vokabular().contains(roh)) grund = "fremd";
        else if (f.bereich() != null && (roh < f.bereich()[0] || roh > f.bereich()[1])) grund = "fremd";
        Long wert = grund == null ? roh : null;
        Map<String, Boolean> flags = null;
        if (f.bits() != null) {
            flags = new LinkedHashMap<>();
            for (int i = 0; i < f.bits().size(); i++) {
                flags.put(f.bits().get(i), wert == null ? null : ((wert >> i) & 1) == 1);
            }
        }
        return new Wert(f.punkt(n), wert, grund, flags);
    }

    /** Ein Gültig-Bit auf 0 oder ein Gültig-Wort auf dem Typ-Maximum lässt die gedeckten Werte unbekannt. */
    private static boolean gedeckt(List<Segment> segs, Feld f, int n, int gueltigKopf) {
        if (f.decktDurch() == null) return true;
        int wort = gueltigKopf;
        if (!f.abschnitt().equals("gas")) {
            int bitWort = f.abschnitt().equals("m") ? 15 : 5;
            wort = w(segs, new Feld(f.abschnitt(), "", bitWort, Typ.U16, "", null, 1, 0, null, null, null, null).adresse(n));
        }
        if (wort == 0xFFFF) return false;
        int i = bitListe(f.abschnitt()).indexOf(f.decktDurch());
        return i >= 0 && ((wort >> i) & 1) == 1;
    }

    /** Anfragen eines Bilds mit diesen Anzahlen: Kopf und Gas zuerst, danach die genannten Blöcke (Vertrag §12). */
    public static List<Anfrage> planeAnfragen(Zahlen z) {
        List<Anfrage> bloecke = new ArrayList<>();
        bloecke.add(new Anfrage(BASIS, KOPF_WOERTER + GAS_WOERTER));
        if (z.behaelter() > 0) bloecke.add(new Anfrage(BEHAELTER_START, BEHAELTER_BLOCK * z.behaelter()));
        if (z.antriebe() > 0) bloecke.add(new Anfrage(ANTRIEB_START, ANTRIEB_BLOCK * z.antriebe()));
        if (z.motoren() > 0) bloecke.add(new Anfrage(MOTOR_START, MOTOR_BLOCK * z.motoren()));
        List<Anfrage> out = new ArrayList<>();
        for (Anfrage b : bloecke) {
            int n = out.size();
            if (n > 0 && out.get(n - 1).start() + out.get(n - 1).count() == b.start()
                    && out.get(n - 1).count() + b.count() <= MAX_WOERTER_JE_ANFRAGE) {
                out.set(n - 1, new Anfrage(out.get(n - 1).start(), out.get(n - 1).count() + b.count()));
            } else {
                out.add(b);
            }
        }
        return out;
    }

    /** Anfragen für die Namen der genannten Blöcke: höchstens sieben Texte, nie ein Text durchgeschnitten. */
    public static List<Anfrage> namenAnfragen(Zahlen z) {
        List<Integer> adressen = new ArrayList<>();
        for (int i = 0; i < z.behaelter(); i++) adressen.add(NAMEN_START + NAMEN_BLOCK * i);
        for (int j = 0; j < z.antriebe(); j++) adressen.add(NAMEN_START + NAMEN_BLOCK * (MAX_BEHAELTER + j));
        for (int k = 0; k < z.motoren(); k++) {
            adressen.add(NAMEN_START + NAMEN_BLOCK * (MAX_BEHAELTER + MAX_ANTRIEBE + k));
        }
        List<Anfrage> out = new ArrayList<>();
        for (int a : adressen) {
            int n = out.size();
            if (n > 0 && out.get(n - 1).start() + out.get(n - 1).count() == a
                    && out.get(n - 1).count() / NAMEN_BLOCK < MAX_TEXTE_JE_ANFRAGE) {
                out.set(n - 1, new Anfrage(out.get(n - 1).start(), out.get(n - 1).count() + NAMEN_BLOCK));
            } else {
                out.add(new Anfrage(a, NAMEN_BLOCK));
            }
        }
        return out;
    }

    /** Werte je Minute, wenn jeder Punkt eines Bilds mit diesen Anzahlen geplant ist. */
    public static double werteJeMinute(Zahlen z) {
        double summe = 0;
        for (Feld f : FELDER) {
            int n = switch (f.abschnitt()) {
                case "b" -> z.behaelter();
                case "a" -> z.antriebe();
                case "m" -> z.motoren();
                default -> 1;
            };
            summe += n * 60.0 / f.kadenzS();
        }
        return summe;
    }

    /** Ein Text aus zwei ISO-8859-1-Zeichen je Wort, höheres Byte zuerst, bis zum ersten 0-Byte; null = kein Name. */
    public static String liesText(int[] woerter) {
        StringBuilder b = new StringBuilder();
        text:
        for (int x : woerter) {
            for (int c : new int[] {(x >> 8) & 0xFF, x & 0xFF}) {
                if (c == 0) break text;
                b.append((char) c);
            }
        }
        return b.length() == 0 ? null : b.toString();
    }

    /** Urteil über den Herzschlag gegen die vorige Lesung; {@code vorher} null ist die erste Lesung. */
    public static String herzschlagUrteil(Integer vorher, int jetzt) {
        if (vorher == null) return "erste_lesung";
        if (jetzt == vorher) return "steht";
        if (jetzt > vorher) return "laeuft";
        if (jetzt + 0x10000 - vorher <= UEBERLAUF_SCHRITT_MAX) return "ueberlauf";
        return "rueckwaerts";
    }

    /** Die Folge der Lesungen einer Steuerung: zählt gleiche Herzschläge und sagt, ab wann das Bild veraltet ist. */
    public static final class Wacht {
        private Integer vorher;
        private int steht;

        /** Nimmt eine lesbare Lesung; eine nicht lesbare ist keine Beobachtung und wird nicht übergeben. */
        public String beobachte(int herzschlag) {
            String urteil = herzschlagUrteil(vorher, herzschlag);
            steht = urteil.equals("steht") ? steht + 1 : 0;
            vorher = herzschlag;
            return urteil;
        }

        public int steht() {
            return steht;
        }

        /** Ab der dritten gleichen Lesung in Folge. */
        public boolean veraltet() {
            return steht + 1 >= STEHT_AB_LESUNGEN;
        }
    }

    /** Ob das Biogas-Bild zählt: letzte Lesung vor höchstens 180 s; nie gelesen heißt unbekannt, ein negatives Alter 0. */
    public static boolean istAktuell(Long alterS) {
        return alterS != null && Math.max(alterS, 0) <= FRISCHE_GRENZE_S;
    }
}
