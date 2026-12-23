package com.voltpilot.api.pvbefund;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Die Regeln des PV-Befund-Dienstes (VOE-280 Teil pv-befunde), rein: keine Datenbank, keine Uhr. Die Vektoren in
 * {@code docs/contracts/pv-befund-vectors.json} halten sie fest ({@code PvBefundRegelTest}).
 *
 * <p>Ein Befund ist ein Urteil über EINE PV-Einheit. Wer nicht urteilen kann, sagt es mit einem {@link Grund}: ein
 * unbekannter Wert ist keine Null, und ein Urteil, das nicht sicher ist, ist kein Befund.
 *
 * <p>Die Erwartung der Stufe 1 ist der Vergleich mit den anderen Einheiten derselben Anlage: sie sehen dasselbe Wetter.
 * Erwartet ist die mittlere spezifische Leistung (kW je kWp) der anderen Einheiten mal die kWp dieser Einheit. Wo die
 * Satelliten-Erwartung der Stufe 2 da ist, ersetzt sie diesen Wert, die Regel bleibt.
 */
public final class PvBefundRegel {

    private PvBefundRegel() {
    }

    /** Länge eines Messfensters in Minuten - der Dienst bildet Fünfminutenmittel. */
    public static final int BUCKET_MIN = 5;
    /** So lange muss „liefert nichts" anhalten, bevor es ein Befund ist (Fünfminutenmittel hintereinander). */
    public static final int DAUER_BUCKETS = 3;
    /** Unter diesem Anteil der Nennleistung liefert eine Einheit „nichts". */
    public static final double NICHTS_ANTEIL = 0.01;
    /** Über diesem Anteil der Nennleistung muss die Erwartung liegen, damit Nichts ein Befund ist. */
    public static final double ERWARTUNG_MINDEST_ANTEIL = 0.10;
    /** Unter dieser Strahlung (W/m²) gilt „wenig Sonne"; nie bewertet. */
    public static final double STRAHLUNG_MINDEST_W_M2 = 50;
    /** Unter dieser Sonnenhöhe (Grad) gilt „Nacht"; nie bewertet. */
    public static final double SONNENHOEHE_MINDEST_GRAD = 5;
    /** Bei Frost in den letzten Stunden kann Schnee auf den Modulen liegen; der Wetterdienst liefert keinen Schnee. */
    public static final double SCHNEE_BIS_GRAD_C = 0.5;
    /** Eine Einheit, die so nah an ihrem eigenen Höchstwert läuft, ist am Maximum des Wechselrichters begrenzt. */
    public static final double MAXIMUM_ANTEIL = 0.97;

    public static final String ART_LIEFERT_NICHTS = "liefert_nichts";
    public static final String ART_UNTER_ERWARTUNG = "unter_erwartung";

    /** Warum nicht bewertet wurde. */
    public enum Grund {
        LAGE, NACHT, WENIG_SONNE, ABREGELUNG, SCHNEE, MAXIMUM, DATENLUECKE, KEIN_VERGLEICH, WENIG_ERWARTET;

        public String code() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    /** Eine andere Einheit der Anlage mit ihren Fünfminutenmitteln (kW, {@code null} = kein Messwert), älteste zuerst. */
    public record Nachbar(double kwp, List<Double> kw) {}

    /**
     * Alles, was die Regel braucht, für das Ende des letzten vollen Fünfminutenfensters. {@code eigeneKw} und die
     * Reihen der Nachbarn sind gleich lang, älteste zuerst - der Dienst liest den Tag bis jetzt.
     *
     * @param lageAktuell     die Lage der Anlage sagt „aktuell" - die einzige Quelle für den Datenstand
     * @param strahlungWm2    gemessene oder vorhergesagte Globalstrahlung der letzten Stunde, {@code null} = unbekannt
     * @param minTemperaturC  tiefste Lufttemperatur der letzten zwölf Stunden, {@code null} = unbekannt
     * @param abgeregelt      bekannte Abregelung im Fenster
     */
    public record Eingabe(double kwp, List<Double> eigeneKw, List<Nachbar> nachbarn, boolean lageAktuell,
            double sonnenhoeheGrad, Double strahlungWm2, Double minTemperaturC, boolean abgeregelt) {}

    /**
     * Das Urteil über „liefert nichts". {@code grund != null}: nicht bewertet. Sonst {@code liefertNichts}, und dann
     * ist {@code seitBucket} der Index des ersten Fensters der anhaltenden Nichts-Strecke, {@code erwartetKw} die
     * Erwartung im letzten Fenster und {@code verlustKwh} die erwartete minus gemessene Energie der Strecke. Ohne
     * Grund und ohne Befund („in Ordnung") hat die Einheit in einem der letzten {@link #DAUER_BUCKETS} Fenster selbst
     * mindestens {@link #NICHTS_ANTEIL} der Nennleistung gemessen; nur dann beendet ein bewerteter Lauf einen offenen
     * Befund.
     */
    public record Urteil(Grund grund, boolean liefertNichts, int seitBucket, Double erwartetKw, Double verlustKwh) {
        static Urteil nichtBewertet(Grund g) {
            return new Urteil(g, false, -1, null, null);
        }

        static Urteil inOrdnung() {
            return new Urteil(null, false, -1, null, null);
        }
    }

    public static Urteil liefertNichts(Eingabe e) {
        if (!e.lageAktuell()) {
            return Urteil.nichtBewertet(Grund.LAGE);
        }
        if (e.sonnenhoeheGrad() < SONNENHOEHE_MINDEST_GRAD) {
            return Urteil.nichtBewertet(Grund.NACHT);
        }
        if (e.strahlungWm2() != null && e.strahlungWm2() < STRAHLUNG_MINDEST_W_M2) {
            return Urteil.nichtBewertet(Grund.WENIG_SONNE);
        }
        if (e.abgeregelt()) {
            return Urteil.nichtBewertet(Grund.ABREGELUNG);
        }
        if (e.minTemperaturC() != null && e.minTemperaturC() <= SCHNEE_BIS_GRAD_C) {
            return Urteil.nichtBewertet(Grund.SCHNEE);
        }
        int n = e.eigeneKw().size();
        if (n < DAUER_BUCKETS) {
            return Urteil.nichtBewertet(Grund.DATENLUECKE);
        }
        for (int i = n - DAUER_BUCKETS; i < n; i++) {
            if (e.eigeneKw().get(i) == null) {
                return Urteil.nichtBewertet(Grund.DATENLUECKE);
            }
        }
        // Läuft die Einheit nah an ihrem eigenen Tageshöchstwert, sitzt sie am Maximum ihres Wechselrichters.
        double eigenMax = e.eigeneKw().stream().filter(v -> v != null).mapToDouble(Double::doubleValue).max()
                .orElse(0);
        Double jetztKw = e.eigeneKw().get(n - 1);
        if (eigenMax > 0 && jetztKw >= MAXIMUM_ANTEIL * eigenMax && jetztKw > NICHTS_ANTEIL * e.kwp()) {
            return Urteil.nichtBewertet(Grund.MAXIMUM);
        }
        // Die Strecke von hinten: so lange Nichts, wie die Erwartung trägt.
        int seit = n;
        double verlust = 0;
        Double erwartetLetzte = null;
        for (int i = n - 1; i >= 0; i--) {
            Double eigen = e.eigeneKw().get(i);
            Double erwartet = erwartung(e, i);
            if (eigen == null || erwartet == null) {
                break;
            }
            boolean nichts = eigen < NICHTS_ANTEIL * e.kwp() && erwartet > ERWARTUNG_MINDEST_ANTEIL * e.kwp();
            if (!nichts) {
                break;
            }
            seit = i;
            verlust += (erwartet - eigen) * BUCKET_MIN / 60.0;
            if (erwartetLetzte == null) {
                erwartetLetzte = erwartet;
            }
        }
        if (erwartung(e, n - 1) == null) {
            return Urteil.nichtBewertet(Grund.KEIN_VERGLEICH);
        }
        if (n - seit >= DAUER_BUCKETS) {
            return new Urteil(null, true, seit, erwartetLetzte, verlust);
        }
        for (int i = n - DAUER_BUCKETS; i < n; i++) {
            if (e.eigeneKw().get(i) >= NICHTS_ANTEIL * e.kwp()) {
                return Urteil.inOrdnung();
            }
        }
        // Die Einheit misst weiter nichts; die Strecke riss nur, weil die Erwartung in einem der letzten Fenster bei
        // höchstens 10 % lag oder fehlte (Abend, Morgen, Wolken, dunkle Anlage). Das sagt nicht, dass sie liefert.
        return Urteil.nichtBewertet(Grund.WENIG_ERWARTET);
    }

    /**
     * Ob die Einheit selbst wieder liefert: in jedem der letzten {@link #DAUER_BUCKETS} Fenster ein Messwert von
     * mindestens {@link #NICHTS_ANTEIL} der Nennleistung, also so lange, wie „liefert nichts" anhalten muss. Das ist
     * der Beleg, der einen offenen Befund auch in einem nicht bewerteten Lauf beendet; ein fehlendes Fenster belegt
     * nichts.
     */
    public static boolean liefertWieder(double kwp, List<Double> eigeneKw) {
        int n = eigeneKw.size();
        if (n < DAUER_BUCKETS) {
            return false;
        }
        for (int i = n - DAUER_BUCKETS; i < n; i++) {
            Double kw = eigeneKw.get(i);
            if (kw == null || kw < NICHTS_ANTEIL * kwp) {
                return false;
            }
        }
        return true;
    }

    /** Die erwartete Leistung dieser Einheit im Fenster {@code i}: das Mittel der anderen, mal ihre kWp; sonst {@code null}. */
    static Double erwartung(Eingabe e, int i) {
        List<Double> spezifisch = new ArrayList<>();
        for (Nachbar n : e.nachbarn()) {
            if (n.kwp() <= 0 || i >= n.kw().size() || n.kw().get(i) == null) {
                continue;
            }
            spezifisch.add(n.kw().get(i) / n.kwp());
        }
        if (spezifisch.isEmpty()) {
            return null;
        }
        Collections.sort(spezifisch);
        int m = spezifisch.size();
        double median = m % 2 == 1 ? spezifisch.get(m / 2) : (spezifisch.get(m / 2 - 1) + spezifisch.get(m / 2)) / 2;
        return median * e.kwp();
    }

    /** Die Ursachen, nach Wahrscheinlichkeit geordnet (Kennungen; die Sätze stehen im Werte-Katalog). */
    public static List<String> ursachen(String art) {
        return ART_LIEFERT_NICHTS.equals(art)
                ? List.of("netz_oder_sicherung", "geraet_stoerung", "isolationsfehler", "ac_trenner")
                : List.of("verschmutzung_verschattung", "string_ausfall", "modulschaden", "wechselrichter_begrenzt");
    }

    /**
     * „Unter der Erwartung" aus dem Urteil des Anlagen-Checks über eine Einheit: der Zustand {@code weniger} (unter 85 %
     * an zwei Sonnentagen) ist der Befund; der Verlust ist erwartete minus gemessene Energie im Fenster. Ein Urteil
     * ohne beide Zahlen ist ein Befund ohne Verlust ({@code null}), nie ein Verlust von 0.
     */
    public static Double verlustUnterErwartung(String zustand, Double erwartetKwh, Double gemessenKwh) {
        if (!"weniger".equals(zustand)) {
            return null;
        }
        if (erwartetKwh == null || gemessenKwh == null) {
            return null;
        }
        return Math.max(0, erwartetKwh - gemessenKwh);
    }

    public static boolean istUnterErwartung(String zustand) {
        return "weniger".equals(zustand);
    }
}
