package com.voltpilot.api.lage;

import java.time.Instant;
import java.util.UUID;

/**
 * Was eine Anlage seit dem letzten aktuellen Wert hinter sich hat. Entsteht, wenn die Werte stocken, und vergeht, wenn
 * sie samt Verlauf wieder da sind.
 *
 * @param werteVon    Messzeit des letzten Werts davor: hier beginnt, was nachgeliefert wird
 * @param ursache     {@code voltpilot} | {@code verbindung} | {@code unbekannt}
 * @param holtAufSeit seit wann wieder etwas kommt
 * @param aufgeholtAm seit wann die Werte wieder aktuell sind, der Verlauf aber noch nicht; nur im Speicher
 */
public record LageMerker(UUID siteId, UUID tenantId, Instant werteVon, String ursache, Instant holtAufSeit,
        Instant aufgeholtAm) {

    static final String VOLTPILOT = "voltpilot";
    static final String VERBINDUNG = "verbindung";
    static final String UNBEKANNT = "unbekannt";

    LageMerker mitUrsache(String neu) {
        return new LageMerker(siteId, tenantId, werteVon, neu, holtAufSeit, aufgeholtAm);
    }

    LageMerker holtAuf(Instant seit) {
        return new LageMerker(siteId, tenantId, werteVon, ursache, seit, null);
    }

    LageMerker aufgeholt(Instant am) {
        return new LageMerker(siteId, tenantId, werteVon, ursache, holtAufSeit, am);
    }

    /** Was in der Datenbank steht; {@code aufgeholtAm} gehört nicht dazu. */
    boolean gespeichertWie(LageMerker anderer) {
        return anderer != null && werteVon.equals(anderer.werteVon) && ursache.equals(anderer.ursache)
                && java.util.Objects.equals(holtAufSeit, anderer.holtAufSeit);
    }
}
