package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.Month;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Jahresspitze, Spitze in den Hochlastzeiten und Abstand aus gemessenen Viertelstunden (rein: ohne Spring, ohne DB,
 * ohne Uhr). Die Zeitfenster EINES Jahres werden auf die Messwerte eines anderen gelegt: sie sind die Prognose dafür,
 * ob der gemessene Lastverlauf die Hürde im Jahr der Fenster nähme.
 */
public final class HochlastzeitenRegel {
    private HochlastzeitenRegel() {}

    public static final ZoneId ZONE = ZoneId.of("Europe/Berlin");
    public static final BigDecimal MINDEST_ABSTAND_KW = BigDecimal.valueOf(100);
    /** Darunter ist das Jahr nicht beurteilbar: eine fehlende Viertelstunde kann die höchste gewesen sein. */
    public static final int MINDEST_BELEGT_PROZENT = 90;
    /** „Knapp“: es fehlt höchstens dieser Anteil des nötigen Abstands. */
    private static final BigDecimal KNAPP_ANTEIL = new BigDecimal("0.30");

    static final List<String> JAHRESZEITEN = List.of("winter", "fruehling", "sommer", "herbst");

    public enum Zustand {
        ERREICHT("erreicht"),
        KNAPP_VERFEHLT("knapp_verfehlt"),
        PASST_NICHT("passt_nicht"),
        ZU_WENIG_MESSWERTE("zu_wenig_messwerte"),
        UHRZEITEN_FEHLEN("uhrzeiten_fehlen");

        private final String kennung;

        Zustand(String kennung) {
            this.kennung = kennung;
        }

        public String kennung() {
            return kennung;
        }
    }

    /** Der mittlere Netzbezug (kW) der Viertelstunde, die bei {@code beginn} anfängt. */
    public record Viertelstunde(Instant beginn, BigDecimal kw) {}

    /**
     * Gemessenes und Erwartetes, damit Lücken offen genannt werden. {@code fehlendeJahreszeiten}: Jahreszeiten des
     * Kalenderjahres, von deren Viertelstunden (auch den noch kommenden) nicht genug gemessen sind.
     */
    public record Messwerte(int erwartet, int gemessen, int fehlendeTage, int hochlastErwartet, int hochlastGemessen,
            List<String> fehlendeJahreszeiten) {
        /** Eine ganze Jahreszeit kann fehlen, ohne dass das Jahr unter die Grenze fällt: sie zählt für sich. */
        boolean genug() {
            return fehlendeJahreszeiten.isEmpty() && belegt(gemessen, erwartet)
                    && belegt(hochlastGemessen, hochlastErwartet);
        }

        private static boolean belegt(int ist, int soll) {
            return soll > 0 && ist * 100L >= soll * (long) MINDEST_BELEGT_PROZENT;
        }
    }

    /** {@code null}-Spitzen heißen „nie gemessen“, nicht null kW. */
    public record Spitzen(BigDecimal jahresspitzeKw, BigDecimal hochlastspitzeKw, Messwerte messwerte) {}

    public record Urteil(Zustand zustand, BigDecimal abstandKw, BigDecimal noetigKw, BigDecimal hoechstensKw,
            BigDecimal fehlenKw) {}

    public static String jahreszeit(Month monat) {
        return switch (monat) {
            case DECEMBER, JANUARY, FEBRUARY -> "winter";
            case MARCH, APRIL, MAY -> "fruehling";
            case JUNE, JULY, AUGUST -> "sommer";
            case SEPTEMBER, OCTOBER, NOVEMBER -> "herbst";
        };
    }

    public static boolean inHochlastzeit(ZonedDateTime beginn, List<Fenster> fenster) {
        if (!Feiertage.hatHochlastzeit(beginn.toLocalDate())) {
            return false;
        }
        String jahreszeit = jahreszeit(beginn.getMonth());
        int minute = beginn.getHour() * 60 + beginn.getMinute();
        return fenster.stream().anyMatch(f -> f.jahreszeit().equals(jahreszeit) && minute >= minute(f.von())
                && minute < minute(f.bis()));
    }

    static int minute(String uhrzeit) {
        if ("24:00".equals(uhrzeit)) {
            return 24 * 60;
        }
        LocalTime zeit = LocalTime.parse(uhrzeit);
        return zeit.getHour() * 60 + zeit.getMinute();
    }

    /**
     * Wertet das Kalenderjahr {@code jahr} bis {@code bis} (ausschließlich) aus. {@code viertelstunden} darf nur
     * gemessene enthalten.
     */
    public static Spitzen spitzen(int jahr, Instant bis, List<Viertelstunde> viertelstunden, List<Fenster> fenster) {
        Instant von = LocalDate.of(jahr, 1, 1).atStartOfDay(ZONE).toInstant();
        Instant ende = LocalDate.of(jahr + 1, 1, 1).atStartOfDay(ZONE).toInstant();
        Instant grenze = bis.isBefore(ende) ? bis : ende;

        int erwartet = 0;
        int hochlastErwartet = 0;
        Set<LocalDate> tage = new HashSet<>();
        Map<String, Integer> jahreszeitSoll = new HashMap<>();
        for (Instant t = von; t.isBefore(ende); t = t.plus(15, ChronoUnit.MINUTES)) {
            ZonedDateTime ort = t.atZone(ZONE);
            jahreszeitSoll.merge(jahreszeit(ort.getMonth()), 1, Integer::sum);
            if (!t.isBefore(grenze)) {
                continue;
            }
            erwartet++;
            tage.add(ort.toLocalDate());
            if (inHochlastzeit(ort, fenster)) {
                hochlastErwartet++;
            }
        }
        int gemessen = 0;
        int hochlastGemessen = 0;
        BigDecimal jahresspitze = null;
        BigDecimal hochlastspitze = null;
        Map<String, Integer> jahreszeitIst = new HashMap<>();
        for (Viertelstunde v : viertelstunden) {
            if (v.beginn().isBefore(von) || !v.beginn().isBefore(grenze)) {
                continue;
            }
            ZonedDateTime ort = v.beginn().atZone(ZONE);
            gemessen++;
            jahreszeitIst.merge(jahreszeit(ort.getMonth()), 1, Integer::sum);
            tage.remove(ort.toLocalDate());
            jahresspitze = hoeher(jahresspitze, v.kw());
            if (inHochlastzeit(ort, fenster)) {
                hochlastGemessen++;
                hochlastspitze = hoeher(hochlastspitze, v.kw());
            }
        }
        List<String> fehlend = JAHRESZEITEN.stream()
                .filter(j -> !Messwerte.belegt(jahreszeitIst.getOrDefault(j, 0), jahreszeitSoll.get(j)))
                .toList();
        return new Spitzen(jahresspitze, hochlastspitze,
                new Messwerte(erwartet, gemessen, tage.size(), hochlastErwartet, hochlastGemessen, fehlend));
    }

    private static BigDecimal hoeher(BigDecimal a, BigDecimal b) {
        return a == null || b.compareTo(a) > 0 ? b : a;
    }

    public static Urteil urteil(Spitzen s, Netzebene ebene) {
        if (!s.messwerte().genug() || s.jahresspitzeKw() == null || s.hochlastspitzeKw() == null) {
            return new Urteil(Zustand.ZU_WENIG_MESSWERTE, null, null, null, null);
        }
        BigDecimal spitze = s.jahresspitzeKw();
        BigDecimal abstand = spitze.subtract(s.hochlastspitzeKw());
        BigDecimal noetig = MINDEST_ABSTAND_KW.max(spitze.multiply(ebene.anteil()));
        BigDecimal hoechstens = spitze.subtract(noetig).max(BigDecimal.ZERO);
        BigDecimal fehlen = noetig.subtract(abstand).max(BigDecimal.ZERO);
        Zustand zustand;
        if (fehlen.signum() == 0) {
            zustand = Zustand.ERREICHT;
        } else if (spitze.compareTo(MINDEST_ABSTAND_KW) > 0
                && fehlen.compareTo(noetig.multiply(KNAPP_ANTEIL).setScale(3, RoundingMode.HALF_UP)) <= 0) {
            zustand = Zustand.KNAPP_VERFEHLT;
        } else {
            zustand = Zustand.PASST_NICHT;
        }
        return new Urteil(zustand, abstand, noetig, hoechstens, fehlen);
    }
}
