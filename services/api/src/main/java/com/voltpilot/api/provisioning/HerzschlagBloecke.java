package com.voltpilot.api.provisioning;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Der Marker {@code bloecke} im Herzschlag einer Box (Vertrag {@code docs/contracts/mqtt-status-bloecke.md}).
 *
 * <p>Eine Box mit dem Marker {@code "stand":"teil"} lässt Blöcke weg, die sich seit dem letzten Stand nicht
 * geändert haben: ein fehlender Block heißt dann UNVERÄNDERT, nicht "gibt es nicht". Ohne Marker (alte Box) und bei
 * {@code "stand":"voll"} gilt wie immer: was fehlt, gibt es nicht. Jeder Empfänger, für den der Unterschied zählt,
 * fragt hier und rührt in einem Teil-Herzschlag den Stand eines fehlenden Blocks nicht an.
 */
public final class HerzschlagBloecke {

    public static final String TEIL = "teil";

    private HerzschlagBloecke() {
    }

    /** Ist das ein Teil-Herzschlag, in dem fehlende Blöcke unverändert sind? */
    public static boolean teil(JsonNode herzschlag) {
        JsonNode marker = herzschlag == null ? null : herzschlag.get("bloecke");
        return marker != null && marker.isObject() && TEIL.equals(marker.path("stand").asText(""));
    }
}
