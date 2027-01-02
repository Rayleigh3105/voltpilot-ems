package com.voltpilot.api.chargers;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.stream.Collectors;

/** Die Serverprüfungen der Hauptsicherung je Phase (Phasenschutz). */
final class Hauptsicherung {

    /**
     * Die üblichen Sicherungsgrößen in A (NH-Reihe ab 16 A). Enger als der Vertrag (6 bis 1000): die Box nimmt jede
     * ganze Zahl, eine vertippte soll schon hier auffallen.
     */
    static final List<Integer> GROESSEN = List.of(16, 20, 25, 32, 35, 40, 50, 63, 80, 100, 125, 160, 200, 224, 250,
            300, 315, 355, 400, 425, 500, 630, 800, 1000);

    /** Ab diesem Verhältnis der Sicherungsleistung zur vereinbarten Leistung (oder seinem Kehrwert) fragt der Hinweis. */
    private static final double DEUTLICH = 1.5;

    private static final double SPANNUNG_V = 230;

    private Hauptsicherung() {}

    /** Die Eingabe als ganze Zahl, oder null, wenn sie keine übliche Größe ist. */
    static Integer groesse(double ampere) {
        return GROESSEN.stream().filter(g -> g == ampere).findFirst().orElse(null);
    }

    static String keineGroesse() {
        return "Das ist keine übliche Sicherungsgröße. Üblich sind "
                + GROESSEN.stream().map(String::valueOf).collect(Collectors.joining(", ")) + " A.";
    }

    /** Der Hinweis, wenn 3 x A x 230 V deutlich von der vereinbarten Leistung abweicht; sonst null. */
    static String hinweis(Integer ampere, BigDecimal vereinbartKw) {
        if (ampere == null || vereinbartKw == null || vereinbartKw.signum() <= 0) {
            return null;
        }
        double kw = 3 * ampere * SPANNUNG_V / 1000;
        double verhaeltnis = kw / vereinbartKw.doubleValue();
        if (verhaeltnis <= DEUTLICH && verhaeltnis >= 1 / DEUTLICH) {
            return null;
        }
        return "3 × " + ampere + " A × 230 V sind rund " + Math.round(kw) + " kW, vereinbart sind "
                + vereinbartKw.setScale(1, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString().replace('.', ',')
                + " kW. Bitte prüfen Sie die Hauptsicherung.";
    }
}
