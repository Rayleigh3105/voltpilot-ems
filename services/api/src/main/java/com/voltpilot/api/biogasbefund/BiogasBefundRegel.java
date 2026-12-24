package com.voltpilot.api.biogasbefund;

import java.util.List;
import java.util.Locale;

/**
 * Die Regeln des Biogas-Befund-Dienstes (VOE-293 Teil bhkw-befunde), rein: keine Datenbank, keine Uhr. Die Vektoren in
 * {@code docs/contracts/biogas-befund-vectors.json} halten sie fest ({@code BiogasBefundRegelTest}).
 *
 * <p>Sie lesen, was das Erzeuger-Registerbild v1 liefert (Zustand und Bits je Motor, die Anlagenbits, den Füllstand des
 * Gasspeichers und die Vorgaben) und was das Biogas-Bild liefert (Druckbits, Fackel, Methan, Sauerstoff,
 * Schwefelwasserstoff und das Alter der Analyse). Wer nicht urteilen kann, sagt es mit einem {@link Grund}: ein
 * unbekannter Wert ist keine Null, und ein Urteil, das nicht sicher ist, ist kein Befund. Ein Befund ist eine
 * zusätzliche Meldung von VoltPilot und keine Sicherheitseinrichtung.
 */
public final class BiogasBefundRegel {

    private BiogasBefundRegel() {
    }

    public static final String ART_MOTOR_STEHT = "motor_steht";
    public static final String ART_MOTOR_STEHT_OHNE_GRUND = "motor_steht_ohne_grund";
    public static final String ART_GASSPEICHER_VOLL = "gasspeicher_voll";
    public static final String ART_GASSPEICHER_FAST_LEER = "gasspeicher_fast_leer";
    public static final String ART_SAMMELSTOERUNG = "sammelstoerung";
    public static final String ART_UEBERDRUCK = "ueberdruck";
    public static final String ART_UNTERDRUCK = "unterdruck";
    public static final String ART_FACKEL = "fackel";
    public static final String ART_GASQUALITAET = "gasqualitaet";
    public static final String ART_BEHAELTER_ZU_WARM = "behaelter_zu_warm";
    public static final String ART_BEHAELTER_ZU_KALT = "behaelter_zu_kalt";
    public static final String ART_BEHAELTER_FAST_VOLL = "behaelter_fast_voll";
    public static final String ART_ANTRIEB_GESTOERT = "antrieb_gestoert";
    public static final String ART_ANTRIEB_STEHT_LANG = "antrieb_steht_lang";

    /** So viele Minuten hintereinander muss ein Motor stehen, bevor es ein Befund ist. */
    public static final int STEHT_MINUTEN = 5;
    /** Ab diesem Füllstand (%) läuft der Gasspeicher voll - wenn er steigt. */
    public static final double VOLL_PROZENT = 90;
    /** Ein offener „läuft voll"-Befund schließt erst unter diesem Füllstand (Rückkehr, kein Flattern an der Grenze). */
    public static final double VOLL_SCHLIESSEN_PROZENT = 85;
    /** Der Trend des Füllstands wird über diese Minuten gelesen. */
    public static final int TREND_MINUTEN = 30;
    /** So viele Prozentpunkte muss der Füllstand im Trendfenster steigen, damit er „steigt". */
    public static final double ANSTIEG_PUNKTE = 1.0;
    /** Unter diesem Füllstand (%) ist der Gasspeicher fast leer - und es ist kein Gas da. */
    public static final double LEER_PROZENT = 10;
    /** Ein offener „fast leer"-Befund schließt erst ab diesem Füllstand. */
    public static final double LEER_SCHLIESSEN_PROZENT = 15;
    /** So lange muss der Füllstand unter {@link #LEER_PROZENT} liegen. */
    public static final int LEER_MINUTEN = 10;
    /** Von {@link #LEER_MINUTEN} Minuten müssen mindestens so viele einen Wert haben, sonst ist es eine Datenlücke. */
    public static final int LEER_MINDEST_WERTE = 8;
    /** So viele Minuten hintereinander muss die Sammelstörung stehen (kein Flattern eines Kontakts). */
    public static final int SAMMEL_MINUTEN = 3;
    /** Eine Grenze von außen ab diesem Anteil der installierten Leistung hält keinen Motor an. */
    public static final double GRENZE_HOCH_ANTEIL = 0.2;
    /** Die Fackel brennt „länger als 5 Minuten": sechs Minutenwerte hintereinander, also mehr als fünf Minuten zwischen dem ersten und dem letzten. */
    public static final int FACKEL_MINUTEN = 6;
    /** Eine Analyse, die älter ist, wird nicht bewertet (Sekunden). */
    public static final long ANALYSE_MAX_ALTER_S = 2 * 3600;
    /** Schwefelwasserstoff über der Motorgrenze muss so viele Minuten hintereinander stehen. */
    public static final int H2S_MINUTEN = 60;
    /** Von {@link #H2S_MINUTEN} Minuten müssen mindestens so viele einen Wert haben, sonst ist es eine Datenlücke. */
    public static final int H2S_MINDEST_WERTE = 50;
    /** Methan und Sauerstoff müssen so viele Minuten hintereinander außerhalb stehen. */
    public static final int GAS_MINUTEN = 10;
    /** Von {@link #GAS_MINUTEN} Minuten müssen mindestens so viele einen Wert haben. */
    public static final int GAS_MINDEST_WERTE = 8;
    /** Methan unter diesem Anteil (%) ist ein Befund. */
    public static final double METHAN_MIN_PROZENT = 45;
    /** Ein offener Befund schließt bei Methan erst ab diesem Anteil (%). */
    public static final double METHAN_SCHLIESSEN_PROZENT = 47;
    /** Sauerstoff über diesem Anteil (%) ist ein Befund. */
    public static final double SAUERSTOFF_MAX_PROZENT = 1.0;
    /** Ein offener Befund schließt beim Sauerstoff erst bei höchstens diesem Anteil (%). */
    public static final double SAUERSTOFF_SCHLIESSEN_PROZENT = 0.8;
    /** Ein offener Befund schließt bei Schwefelwasserstoff erst unter diesem Anteil der Motorgrenze. */
    public static final double H2S_SCHLIESSEN_ANTEIL = 0.9;
    /** Länger als so viele Minuten bis „voll" ist keine brauchbare Aussage. */
    public static final int VOLL_IN_MAX_MIN = 24 * 60;

    /** Zustände des Motors im Registerbild, in denen er steht: aus, bereit, Störung. */
    static final List<Integer> STEHT = List.of(0, 1, 4);
    static final int ZUSTAND_LAEUFT = 2;
    static final int ZUSTAND_LAEUFT_BEGRENZT = 3;
    static final int ZUSTAND_STOERUNG = 4;
    static final int ZUSTAND_HAND_WARTUNG = 5;
    static final int ZUSTAND_NOT_AUS = 6;

    /** Warum nicht bewertet wurde. */
    public enum Grund {
        LAGE, DATEN, NOT_AUS, WARTUNG, HALT, GAS_LEER, KEIN_SOLL, TREND, GEMISCHT, ANALYSE_ALT, LERNT, HAND;

        public String code() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /**
     * Ein Motor mit dem, was das Registerbild gerade von ihm sagt ({@code null} = nicht aktuell oder unbekannt).
     *
     * @param zustandMinuten Zustand am Ende der letzten {@link #STEHT_MINUTEN} Minuten, älteste zuerst; {@code null} = fehlt
     * @param quelleP        Quelle der wirksamen Grenze: 0 keine, 1 Netzbetreiber, 2 Direktvermarkter, 3 Netzpunkt-Regelung, 4 Hand, 5 Not-Aus
     * @param sollW          Soll des Motors in W, nur wenn die Steuerung ihn als gültig meldet, sonst {@code null}
     * @param fuellstand     Füllstand des Gasspeichers in %, nur wenn die Steuerung ihn als gültig meldet, sonst {@code null}
     */
    public record Motor(Integer zustand, Long tBits, Long aBits, Integer quelleP, Double grenzeW,
            Double installiertKw, Double sollW, Double fuellstand, List<Integer> zustandMinuten) {}

    /**
     * Das Urteil über einen Motor. {@code grund != null}: nicht bewertet (ein offener Befund bleibt, wie er ist).
     * Sonst {@code steht}; dann ist {@code gasDa} wahr, wenn der Füllstand Gas zeigt, und falsch, wenn die Anlage kein
     * Gasspeicher-Signal hat. {@code laeuft}: der Motor läuft (ein offener Befund endet).
     */
    public record MotorUrteil(Grund grund, boolean laeuft, boolean steht, boolean gasDa, Double sollKw) {
        static MotorUrteil nichtBewertet(Grund g) {
            return new MotorUrteil(g, false, false, false, null);
        }
    }

    public static MotorUrteil motorSteht(boolean lageAktuell, Motor m) {
        if (!lageAktuell) {
            return MotorUrteil.nichtBewertet(Grund.LAGE);
        }
        if (m.zustand() == null || m.tBits() == null || !bit(m.tBits(), 0)) {
            return MotorUrteil.nichtBewertet(Grund.DATEN);
        }
        if (m.zustand() == ZUSTAND_LAEUFT || m.zustand() == ZUSTAND_LAEUFT_BEGRENZT) {
            return new MotorUrteil(null, true, false, false, null);
        }
        if (m.aBits() == null || m.quelleP() == null) {
            return MotorUrteil.nichtBewertet(Grund.DATEN);
        }
        if (m.zustand() == ZUSTAND_NOT_AUS || bit(m.aBits(), 0) || m.quelleP() == 5) {
            return MotorUrteil.nichtBewertet(Grund.NOT_AUS);
        }
        if (m.zustand() == ZUSTAND_HAND_WARTUNG || bit(m.tBits(), 6) || bit(m.tBits(), 7) || bit(m.aBits(), 3)
                || bit(m.aBits(), 4) || m.quelleP() == 4) {
            return MotorUrteil.nichtBewertet(Grund.WARTUNG);
        }
        if (bit(m.tBits(), 5) || haltVonAussen(m)) {
            return MotorUrteil.nichtBewertet(Grund.HALT);
        }
        if (bit(m.tBits(), 8) || (m.fuellstand() != null && m.fuellstand() < LEER_PROZENT)) {
            return MotorUrteil.nichtBewertet(Grund.GAS_LEER);
        }
        // Eine Störung setzt das Soll der Steuerung auf 0: das hält den Motor nicht, es ist der Grund seines Stillstands.
        boolean stoerung = m.zustand() == ZUSTAND_STOERUNG || bit(m.tBits(), 4);
        Double soll = stoerung && m.sollW() != null && m.sollW() <= 0 ? null : m.sollW();
        if (soll != null && soll <= 0) {
            return MotorUrteil.nichtBewertet(Grund.KEIN_SOLL);
        }
        List<Integer> reihe = m.zustandMinuten();
        if (reihe == null || reihe.size() < STEHT_MINUTEN) {
            return MotorUrteil.nichtBewertet(Grund.DATEN);
        }
        List<Integer> letzte = reihe.subList(reihe.size() - STEHT_MINUTEN, reihe.size());
        if (letzte.stream().anyMatch(z -> z == null)) {
            return MotorUrteil.nichtBewertet(Grund.DATEN);
        }
        if (!letzte.stream().allMatch(STEHT::contains)) {
            // Eine Hand-, Wartungs- oder Not-Aus-Minute (oder Lauf) im Fenster: weder Stillstand noch Entwarnung.
            return MotorUrteil.nichtBewertet(Grund.GEMISCHT);
        }
        return new MotorUrteil(null, false, true, m.fuellstand() != null, soll == null ? null : soll / 1000.0);
    }

    /** Netzbetreiber oder Direktvermarkter begrenzen so weit, dass der Motor stehen darf. Ohne Grenze gilt: im Zweifel Halt. */
    private static boolean haltVonAussen(Motor m) {
        if (m.quelleP() != 1 && m.quelleP() != 2) {
            return false;
        }
        boolean hoch = m.grenzeW() != null && m.installiertKw() != null && m.installiertKw() > 0
                && m.grenzeW() >= GRENZE_HOCH_ANTEIL * m.installiertKw() * 1000;
        return !hoch;
    }

    /** Verlust in kWh: Soll mal Dauer; {@code null} ohne Soll - unbekannt ist keine Null. */
    public static Double verlustKwh(Double sollKw, long minuten) {
        return sollKw == null || minuten < 0 ? null : sollKw * minuten / 60.0;
    }

    // ------------------------------------------------------------------------------------------ Gasspeicher voll

    /**
     * @param fuellstand    aktueller Füllstand in %, {@code null} = unbekannt (kein oder nicht gültiges Signal)
     * @param vorTrend      Füllstand vor {@link #TREND_MINUTEN} Minuten, {@code null} = unbekannt
     * @param offen         ein Befund „läuft voll" ist schon offen
     * @param motorSteht    ein Motor der Anlage steht; ein unbekannter Motorzustand gilt nie als „läuft": der Dienst behält dann den Wert eines offenen Befunds
     */
    public record Speicher(Double fuellstand, Double vorTrend, boolean offen, boolean motorSteht) {}

    public record VollUrteil(Grund grund, boolean voll, Integer vollInMin, boolean motorSteht) {
        static VollUrteil nichtBewertet(Grund g) {
            return new VollUrteil(g, false, null, false);
        }
    }

    public static VollUrteil gasspeicherVoll(boolean lageAktuell, Speicher s) {
        if (!lageAktuell) {
            return VollUrteil.nichtBewertet(Grund.LAGE);
        }
        if (s.fuellstand() == null) {
            return VollUrteil.nichtBewertet(Grund.DATEN);
        }
        double grenze = s.offen() ? VOLL_SCHLIESSEN_PROZENT : VOLL_PROZENT;
        if (s.fuellstand() < grenze) {
            return new VollUrteil(null, false, null, false);
        }
        Double anstieg = s.vorTrend() == null ? null : s.fuellstand() - s.vorTrend();
        if (!s.offen()) {
            if (anstieg == null) {
                return VollUrteil.nichtBewertet(Grund.TREND);
            }
            if (anstieg < ANSTIEG_PUNKTE) {
                return new VollUrteil(null, false, null, false);
            }
        }
        return new VollUrteil(null, true, vollIn(s.fuellstand(), anstieg), s.motorSteht());
    }

    /** Minuten bis 100 % bei gleichem Anstieg, auf 5 Minuten gerundet; {@code null} ohne Anstieg oder weiter als ein Tag. */
    static Integer vollIn(double fuellstand, Double anstiegImTrend) {
        if (fuellstand >= 100) {
            return 0;
        }
        if (anstiegImTrend == null || anstiegImTrend <= 0) {
            return null;
        }
        double proMinute = anstiegImTrend / TREND_MINUTEN;
        long min = Math.round(Math.ceil((100 - fuellstand) / proMinute / 5.0)) * 5;
        return min > VOLL_IN_MAX_MIN ? null : (int) min;
    }

    // ------------------------------------------------------------------------------------- Gasspeicher fast leer

    public record LeerUrteil(Grund grund, boolean fastLeer) {}

    /**
     * @param minuten Füllstand am Ende der letzten {@link #LEER_MINUTEN} Minuten, älteste zuerst, {@code null} = fehlt;
     *                die ganze Reihe {@code null}, wenn das Gasspeicher-Signal nicht gültig ist
     */
    public static LeerUrteil gasspeicherFastLeer(boolean lageAktuell, List<Double> minuten, boolean offen) {
        if (!lageAktuell) {
            return new LeerUrteil(Grund.LAGE, false);
        }
        List<Double> werte = minuten == null ? List.of() : minuten.stream().filter(v -> v != null).toList();
        if (werte.size() < LEER_MINDEST_WERTE) {
            return new LeerUrteil(Grund.DATEN, false);
        }
        if (offen) {
            return new LeerUrteil(null, werte.get(werte.size() - 1) < LEER_SCHLIESSEN_PROZENT);
        }
        return new LeerUrteil(null, werte.stream().allMatch(v -> v < LEER_PROZENT));
    }

    // ----------------------------------------------------------------------------------------------- Sammelstörung

    public record SammelUrteil(Grund grund, boolean sammelstoerung) {}

    /** @param aBits Anlagenbits am Ende der letzten {@link #SAMMEL_MINUTEN} Minuten, älteste zuerst, {@code null} = fehlt */
    public static SammelUrteil sammelstoerung(boolean lageAktuell, List<Long> aBits) {
        if (!lageAktuell) {
            return new SammelUrteil(Grund.LAGE, false);
        }
        if (aBits == null || aBits.size() < SAMMEL_MINUTEN
                || aBits.subList(aBits.size() - SAMMEL_MINUTEN, aBits.size()).stream().anyMatch(b -> b == null)) {
            return new SammelUrteil(Grund.DATEN, false);
        }
        return new SammelUrteil(null,
                aBits.subList(aBits.size() - SAMMEL_MINUTEN, aBits.size()).stream().allMatch(b -> bit(b, 2)));
    }

    // ------------------------------------------------------------------------------- Druck, Fackel, Gasqualität

    /** Bits der Gasmeldung im Biogas-Bild ({@code biogas.gas.gas_bits}). */
    static final int BIT_UEBERDRUCK = 0;
    static final int BIT_UNTERDRUCK = 1;

    public record DruckUrteil(Grund grund, boolean ueberdruck, boolean unterdruck) {}

    /**
     * Die Anlage meldet Über- oder Unterdruck: ein Signal der Anlage, sofort, ohne Dauer. VoltPilot misst keinen Druck
     * nach, es gibt nur das Signal weiter.
     *
     * @param gasBits die Gasmeldung {@code gas_bits}; {@code null} = unbekannt oder nicht gültig ({@code gasmeldung_gueltig})
     */
    public static DruckUrteil druck(boolean lageAktuell, Long gasBits) {
        if (!lageAktuell) {
            return new DruckUrteil(Grund.LAGE, false, false);
        }
        if (gasBits == null) {
            return new DruckUrteil(Grund.DATEN, false, false);
        }
        return new DruckUrteil(null, bit(gasBits, BIT_UEBERDRUCK), bit(gasBits, BIT_UNTERDRUCK));
    }

    public record FackelUrteil(Grund grund, boolean brennt) {}

    /**
     * Die Fackel brennt länger als fünf Minuten. Ein offener Befund endet nur, wenn der jüngste Minutenwert die Fackel
     * aus zeigt; eine Lücke oder ein gemischtes Fenster lässt ihn stehen.
     *
     * @param minuten Wert von {@code fackel} (0 aus, 1 an) am Ende der letzten {@link #FACKEL_MINUTEN} Minuten, älteste
     *                zuerst, {@code null} = fehlt
     */
    public static FackelUrteil fackel(boolean lageAktuell, List<Double> minuten, boolean offen) {
        if (!lageAktuell) {
            return new FackelUrteil(Grund.LAGE, false);
        }
        if (minuten == null || minuten.size() < FACKEL_MINUTEN) {
            return new FackelUrteil(Grund.DATEN, false);
        }
        List<Double> fenster = minuten.subList(minuten.size() - FACKEL_MINUTEN, minuten.size());
        Double jetzt = fenster.get(fenster.size() - 1);
        if (jetzt == null) {
            return new FackelUrteil(Grund.DATEN, false);
        }
        if (jetzt < 0.5) {
            return new FackelUrteil(null, false);
        }
        if (offen || fenster.stream().allMatch(v -> v != null && v >= 0.5)) {
            return new FackelUrteil(null, true);
        }
        return new FackelUrteil(Grund.GEMISCHT, false);
    }

    /**
     * Eine Gasanalyse.
     *
     * @param alterS       Alter der Analyse in Sekunden ({@code analyse_alter_s}); {@code null} = unbekannt
     * @param methan       letzter Wert in %, {@code null} = unbekannt
     * @param sauerstoff   letzter Wert in %, {@code null} = unbekannt
     * @param h2s          letzter Wert in ppm, {@code null} = unbekannt
     * @param h2sGrenzePpm die eingetragene Motorgrenze, {@code null} = nicht eingetragen (dann wird Schwefelwasserstoff nicht bewertet)
     * @param methanReihe  Methan der letzten {@link #GAS_MINUTEN} Minuten, älteste zuerst, {@code null} = fehlt
     * @param sauerstoffReihe Sauerstoff der letzten {@link #GAS_MINUTEN} Minuten
     * @param h2sReihe     Schwefelwasserstoff der letzten {@link #H2S_MINUTEN} Minuten
     * @param offeneGruende die Werte, derentwegen ein Befund „Gas nicht in Ordnung" schon offen ist ({@link #GRUND_H2S},
     *                     {@link #GRUND_METHAN}, {@link #GRUND_SAUERSTOFF}); leer = keiner offen. Nur diese Werte
     *                     schließen mit der Rückkehrgrenze und dem jüngsten Wert; jeder andere Wert wird mit seiner
     *                     Öffnungsregel und Dauer beurteilt, damit ein Wert, der nie außerhalb stand, den Befund nicht hält
     */
    public record Analyse(Double alterS, Double methan, Double sauerstoff, Double h2s, Double h2sGrenzePpm,
            List<Double> methanReihe, List<Double> sauerstoffReihe, List<Double> h2sReihe, List<String> offeneGruende) {}

    public static final String GRUND_H2S = "h2s";
    public static final String GRUND_METHAN = "methan";
    public static final String GRUND_SAUERSTOFF = "sauerstoff";

    /** Was die Analyse zeigt: welche Werte außerhalb stehen. */
    public record GasUrteil(Grund grund, boolean schlecht, boolean h2s, boolean methan, boolean sauerstoff) {
        static GasUrteil nichtBewertet(Grund g) {
            return new GasUrteil(g, false, false, false, false);
        }
    }

    private enum Lage { VERLETZT, OK, UNBEKANNT }

    public static GasUrteil gasqualitaet(boolean lageAktuell, Analyse a) {
        if (!lageAktuell) {
            return GasUrteil.nichtBewertet(Grund.LAGE);
        }
        if (a.alterS() == null) {
            return GasUrteil.nichtBewertet(Grund.DATEN);
        }
        if (a.alterS() > ANALYSE_MAX_ALTER_S) {
            return GasUrteil.nichtBewertet(Grund.ANALYSE_ALT);
        }
        boolean methanOffen = a.offeneGruende().contains(GRUND_METHAN);
        boolean o2Offen = a.offeneGruende().contains(GRUND_SAUERSTOFF);
        boolean h2sOffen = a.offeneGruende().contains(GRUND_H2S);
        double methanGrenze = methanOffen ? METHAN_SCHLIESSEN_PROZENT : METHAN_MIN_PROZENT;
        double o2Grenze = o2Offen ? SAUERSTOFF_SCHLIESSEN_PROZENT : SAUERSTOFF_MAX_PROZENT;
        Lage methan = methanOffen ? jetzt(a.methan(), v -> v < methanGrenze)
                : reihe(a.methanReihe(), GAS_MINUTEN, GAS_MINDEST_WERTE, v -> v < methanGrenze);
        Lage o2 = o2Offen ? jetzt(a.sauerstoff(), v -> v > o2Grenze)
                : reihe(a.sauerstoffReihe(), GAS_MINUTEN, GAS_MINDEST_WERTE, v -> v > o2Grenze);
        Lage h2s = Lage.OK;
        if (a.h2sGrenzePpm() != null && a.h2sGrenzePpm() > 0) {
            double grenze = h2sOffen ? a.h2sGrenzePpm() * H2S_SCHLIESSEN_ANTEIL : a.h2sGrenzePpm();
            h2s = h2sOffen ? jetzt(a.h2s(), v -> v > grenze)
                    : reihe(a.h2sReihe(), H2S_MINUTEN, H2S_MINDEST_WERTE, v -> v > grenze);
        }
        boolean schlecht = methan == Lage.VERLETZT || o2 == Lage.VERLETZT || h2s == Lage.VERLETZT;
        if (!schlecht && (methan == Lage.UNBEKANNT || o2 == Lage.UNBEKANNT || h2s == Lage.UNBEKANNT)) {
            return GasUrteil.nichtBewertet(Grund.DATEN);
        }
        return new GasUrteil(null, schlecht, h2s == Lage.VERLETZT, methan == Lage.VERLETZT, o2 == Lage.VERLETZT);
    }

    private static Lage jetzt(Double wert, java.util.function.Predicate<Double> verletzt) {
        return wert == null ? Lage.UNBEKANNT : verletzt.test(wert) ? Lage.VERLETZT : Lage.OK;
    }

    /** Verletzt, wenn jeder vorhandene Wert verletzt ist (mindestens {@code mindest} von {@code minuten}); bei zu vielen Lücken unbekannt. */
    private static Lage reihe(List<Double> reihe, int minuten, int mindest, java.util.function.Predicate<Double> verletzt) {
        if (reihe == null || reihe.size() < minuten) {
            return Lage.UNBEKANNT;
        }
        List<Double> werte = reihe.subList(reihe.size() - minuten, reihe.size()).stream().filter(v -> v != null).toList();
        if (werte.size() < mindest) {
            return Lage.UNBEKANNT;
        }
        return werte.stream().allMatch(verletzt) ? Lage.VERLETZT : Lage.OK;
    }

    /** Ob der Zustand ein laufender ist (läuft, läuft begrenzt). */
    static boolean istLaufzustand(int zustand) {
        return zustand == ZUSTAND_LAEUFT || zustand == ZUSTAND_LAEUFT_BEGRENZT;
    }

    static boolean bit(long wert, int nr) {
        return ((wert >> nr) & 1L) == 1L;
    }
}
