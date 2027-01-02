package com.voltpilot.api.netzentgelt;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * @param gewaehlt die heutige Wahl der Anlage.
 * @param jeGewaehlt irgendeine Preisfassung hat oder hatte die Wahl, auch eine beendete oder künftige. Beim festen
 *     Preis folgt „Günstig" dann den günstigen Zeiten statt einer Preisgrenze.
 * @param moeglich {@code false} mit Leistungsmessung: Modul 3 gibt es dann nicht.
 * @param quartale die Stufen des Netzbetreibers oder die eigenen (Netzentgelt netto, ohne die Anlage zu ändern).
 * @param ersatzJahr gesetzt, wenn für das laufende Jahr noch keine Preise da sind und dieses ältere Jahr weiter gilt.
 * @param vorlaeufig mindestens ein gezeigtes Preisblatt ist vorläufig.
 * @param ustPct Umsatzsteuer der heutigen Preisfassung; die Stufen zählen mit ihr.
 * @param anschlussNetzbetreiber der am Netzanschluss eingetragene Text, auch wenn er zu keinem Listeneintrag passt.
 * @param vorschlagNetzbetreiberId der Listeneintrag, dessen Name genau diesem Text entspricht.
 * @param quelle Herkunft der Werte (CC BY 4.0 verlangt die Nennung).
 */
public record Modul3Dto(boolean gewaehlt, boolean jeGewaehlt, Modul3Eigen eigen, UUID netzbetreiberId,
        String netzbetreiber, boolean moeglich, List<Modul3Repository.Quartal> quartale, Integer ersatzJahr,
        boolean vorlaeufig, BigDecimal ustPct, String anschlussNetzbetreiber, UUID vorschlagNetzbetreiberId,
        String quelle, List<Modul3Repository.Geplant> geplant,
        boolean guenstigNachNetz) {

    /** Die Stufen eines Netzbetreibers der Liste, bevor er gewählt ist. */
    public record Vorschau(List<Modul3Repository.Quartal> quartale, Integer ersatzJahr, boolean vorlaeufig,
            String quelle) {}
}
