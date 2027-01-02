package com.voltpilot.api.anlagencheck;

import java.time.LocalDate;
import java.util.List;

/**
 * Antwort von {@code GET /api/v1/sites/{id}/speicher-bilanz}: die Karte „Speicher-Bilanz · 30 Tage" auf der
 * Geräteseite des Speichers (Bedienkonzept §6.5, BK-7 = A). Zahlen ungerundet, Wirkungsgrad als Anteil (0..1).
 *
 * @param zustand {@code normal}, {@code wenig} (unter 5 Vollzyklen), {@code ohne_daten}
 * @param satz {@code unauffaellig}, {@code niedriger} oder {@code null} (kein Vergleich möglich)
 * @param monate die letzten 12 vollen Monate („12 Monate ›"), älteste zuerst
 * @param gesundheit siehe {@link GesundheitDto}
 */
public record SpeicherBilanzDto(String zustand, LocalDate von, LocalDate bis, int fensterTage, int tageMitDaten,
        Double hineinKwh, Double herausKwh, Double ausgleichKwh, Double wirkungsgrad, Double verlustKwh,
        Double vollzyklen, Double vollzyklenSeitBeginn, Double kapazitaetKwh, Double vergleichMin, Double vergleichMax,
        int vergleichMonate, String satz, List<MonatDto> monate, GesundheitDto gesundheit) {

    /**
     * Die Karte „Gesundheit“; {@code null} heißt keine Karte. Unabhängig von {@code zustand} der Bilanz.
     *
     * @param zustand {@code sicher}, {@code unsicher}, {@code abfall}, {@code wenig}, {@code pruefen} (mehr als
     *     eingetragen: nur kWh)
     * @param anteil nutzbare je eingetragene Größe (0..1), {@code null} bei {@code wenig} und {@code pruefen}
     * @param stand letzter Tag mit Messwert
     * @param vergleich früherer Anteil bei {@code abfall}; {@code vorJahr} = er stammt aus dem Vorjahresmonat
     * @param vomGeraet was der Speicher selbst meldet
     * @param verlauf die letzten 12 vollen Monate, älteste zuerst
     */
    public record GesundheitDto(String zustand, Double anteil, Double kwh, double nennKwh, Integer plusMinus,
            int zyklen, LocalDate stand, boolean springt, Double vergleich, boolean vorJahr, String stabilSeit,
            Double vomGeraet, List<GesundheitMonatDto> verlauf) {}

    public record GesundheitMonatDto(String monat, Double anteil) {}

    /** Ein voller Monat; {@code wirkungsgrad == null}, wenn er zu wenig geladen oder lückenhaft war. */
    public record MonatDto(String monat, double hineinKwh, double herausKwh, Double wirkungsgrad, Double vollzyklen) {}
}
