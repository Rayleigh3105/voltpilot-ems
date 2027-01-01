package com.voltpilot.api.netzentgelt;

import java.util.List;
import java.util.UUID;

/**
 * @param moeglich {@code false} mit Leistungsmessung: Modul 3 gibt es dann nicht.
 * @param quartale die Stufen des Netzbetreibers (Netzentgelt netto, ohne die Anlage zu ändern).
 * @param ersatzJahr gesetzt, wenn für das laufende Jahr noch keine Preise da sind und dieses ältere Jahr weiter gilt.
 * @param vorlaeufig mindestens ein gezeigtes Preisblatt ist vorläufig.
 * @param quelle Herkunft der Werte (CC BY 4.0 verlangt die Nennung).
 */
public record Modul3Dto(boolean gewaehlt, Modul3Eigen eigen, UUID netzbetreiberId, String netzbetreiber,
        boolean moeglich, List<Modul3Repository.Quartal> quartale, Integer ersatzJahr, boolean vorlaeufig,
        String quelle, List<Modul3Repository.Geplant> geplant) {
}
