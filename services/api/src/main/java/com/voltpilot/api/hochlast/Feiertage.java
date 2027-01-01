package com.voltpilot.api.hochlast;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.Month;
import java.util.Set;

/**
 * Die Tage ohne Hochlastzeit: Wochenende, die neun bundesweiten Feiertage und 24.12. bis 1.1.
 * Regionale Feiertage zählen als Werktag: die Standorte tragen kein Bundesland, und ein Tag zu viel in der Rechnung
 * macht den Abstand nie größer, als er ist.
 */
public final class Feiertage {
    private Feiertage() {}

    public static boolean hatHochlastzeit(LocalDate tag) {
        DayOfWeek wochentag = tag.getDayOfWeek();
        if (wochentag == DayOfWeek.SATURDAY || wochentag == DayOfWeek.SUNDAY) {
            return false;
        }
        if (tag.getMonth() == Month.DECEMBER && tag.getDayOfMonth() >= 24) {
            return false;
        }
        return !bundesweit(tag.getYear()).contains(tag);
    }

    static Set<LocalDate> bundesweit(int jahr) {
        LocalDate ostern = ostersonntag(jahr);
        return Set.of(LocalDate.of(jahr, 1, 1), ostern.minusDays(2), ostern.plusDays(1), LocalDate.of(jahr, 5, 1),
                ostern.plusDays(39), ostern.plusDays(50), LocalDate.of(jahr, 10, 3), LocalDate.of(jahr, 12, 25),
                LocalDate.of(jahr, 12, 26));
    }

    /** Gaußsche Osterformel in der Fassung von Meeus für den gregorianischen Kalender. */
    static LocalDate ostersonntag(int jahr) {
        int a = jahr % 19;
        int b = jahr / 100;
        int c = jahr % 100;
        int d = b / 4;
        int e = b % 4;
        int f = (b + 8) / 25;
        int g = (b - f + 1) / 3;
        int h = (19 * a + b - d - g + 15) % 30;
        int i = c / 4;
        int k = c % 4;
        int l = (32 + 2 * e + 2 * i - h - k) % 7;
        int m = (a + 11 * h + 22 * l) / 451;
        int monat = (h + l - 7 * m + 114) / 31;
        int tag = (h + l - 7 * m + 114) % 31 + 1;
        return LocalDate.of(jahr, monat, tag);
    }
}
