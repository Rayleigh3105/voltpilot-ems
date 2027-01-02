package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Die Rechnungen des Betriebsmodells „Hochlastzeiten meiden“ (rein: ohne Spring, ohne DB, ohne Uhr). */
public final class HochlastBetriebRegel {
    private HochlastBetriebRegel() {}

    /** Die Grenze liegt so weit unter dem Bezug, mit dem der Abstand gerade noch reichte. */
    public static final BigDecimal RESERVE_KW = BigDecimal.TEN;

    /** Bis zu diesem Tag (einschließlich) gehört ein Einschalten noch ins laufende Jahr. */
    private static final int ANZEIGE_MONAT = 9;
    private static final int ANZEIGE_TAG = 30;

    /** Was der Speicher abgeben kann, am Netzpunkt gerechnet. */
    public record Speicher(double nutzbarKwh, double entladeKw) {}

    /** Ein Fenster {@code [beginn, ende)} als Zeitpunkte. */
    public record Zeitraum(Instant beginn, Instant ende) {}

    /** {@code null}, wo schon der nötige Abstand größer als die Jahresspitze abzüglich Reserve ist. */
    public static BigDecimal grenze(HochlastzeitenRegel.Urteil urteil) {
        if (urteil.hoechstensKw() == null) {
            return null;
        }
        BigDecimal grenze = urteil.hoechstensKw().subtract(RESERVE_KW).setScale(3, RoundingMode.DOWN);
        return grenze.signum() > 0 ? grenze : null;
    }

    /**
     * Hätte der Speicher an jedem Tag des gemessenen Jahres alles über der Grenze hergeben können? Gezählt wird je Tag,
     * nicht je Fenster: zwischen zwei Fenstern eines Tages ist nicht sicher nachgeladen.
     */
    public static boolean deckt(List<HochlastzeitenRegel.Viertelstunde> werte, List<Fenster> fenster,
            BigDecimal grenzeKw, Speicher speicher) {
        double grenze = grenzeKw.doubleValue();
        Map<LocalDate, Double> kwhJeTag = new TreeMap<>();
        for (HochlastzeitenRegel.Viertelstunde v : werte) {
            ZonedDateTime ort = v.beginn().atZone(HochlastzeitenRegel.ZONE);
            double ueber = v.kw().doubleValue() - grenze;
            if (ueber <= 0 || !HochlastzeitenRegel.inHochlastzeit(ort, fenster)) {
                continue;
            }
            if (ueber > speicher.entladeKw()
                    || kwhJeTag.merge(ort.toLocalDate(), ueber / 4, Double::sum) > speicher.nutzbarKwh()) {
                return false;
            }
        }
        return true;
    }

    /** Die Fenster eines Tages nach den Uhrzeiten seines Jahres; an Wochenenden und Feiertagen keines. */
    public static List<Zeitraum> fensterAm(LocalDate tag, List<Fenster> zeiten) {
        if (!Feiertage.hatHochlastzeit(tag)) {
            return List.of();
        }
        String jahreszeit = HochlastzeitenRegel.jahreszeit(tag.getMonth());
        Map<Instant, Instant> jeBeginn = new TreeMap<>();
        for (Fenster f : zeiten) {
            if (f.jahreszeit().equals(jahreszeit)) {
                jeBeginn.merge(zeitpunkt(tag, f.von()), zeitpunkt(tag, f.bis()), (a, b) -> a.isAfter(b) ? a : b);
            }
        }
        return jeBeginn.entrySet().stream().map(e -> new Zeitraum(e.getKey(), e.getValue())).toList();
    }

    private static Instant zeitpunkt(LocalDate tag, String uhrzeit) {
        return tag.atStartOfDay().plusMinutes(HochlastzeitenRegel.minute(uhrzeit))
                .atZone(HochlastzeitenRegel.ZONE).toInstant();
    }

    public static int erstesJahr(LocalDate eingeschaltet) {
        return eingeschaltet.isAfter(anzeigeBis(eingeschaltet.getYear()))
                ? eingeschaltet.getYear() + 1
                : eingeschaltet.getYear();
    }

    public static LocalDate anzeigeBis(int erstesJahr) {
        return LocalDate.of(erstesJahr, ANZEIGE_MONAT, ANZEIGE_TAG);
    }

    public static LocalDate nachweisBis(int erstesJahr) {
        return LocalDate.of(erstesJahr + 1, 6, 30);
    }
}
