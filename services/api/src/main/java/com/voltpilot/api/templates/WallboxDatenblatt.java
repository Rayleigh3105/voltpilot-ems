package com.voltpilot.api.templates;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

/**
 * Die Steuer-Datenblätter der Wallboxen ohne OCPP ({@code catalog/wallboxes/*\/steuern.json}),
 * gespiegelt unter {@code wallboxdatenblatt/*.json}.
 *
 * <p>Ein Modell mit Datenblatt lässt sich im Portal anlegen; ob es dort nur gemessen wird oder
 * schon Wahlknöpfe zum Steuern bekommt, entscheidet {@code freigabe.steuern} im Datenblatt.
 */
public final class WallboxDatenblatt {

    public static final String LOCATION = "classpath*:wallboxdatenblatt/*.json";

    public record Anschluss(int port, int unitId) {}

    public record Eintrag(String id, boolean pruefen, boolean steuern, Anschluss anschluss) {}

    private static final Map<String, Eintrag> NACH_VORLAGE = lade();

    private WallboxDatenblatt() {}

    /** Ob es für diese Vorlage ein Wallbox-Datenblatt gibt. */
    public static boolean hatDatenblatt(String templateRef) {
        return templateRef != null && NACH_VORLAGE.containsKey(templateRef);
    }

    /** Ob dieses Wallbox-Modell im Datenblatt zum Steuern freigegeben ist. */
    public static boolean steuernFreigegeben(String templateRef) {
        Eintrag e = templateRef == null ? null : NACH_VORLAGE.get(templateRef);
        return e != null && e.steuern();
    }

    /** Vorgabe für Port und Unit-ID aus dem Datenblatt, oder {@code null}. */
    public static Anschluss anschluss(String templateRef) {
        Eintrag e = templateRef == null ? null : NACH_VORLAGE.get(templateRef);
        return e == null ? null : e.anschluss();
    }

    private static Map<String, Eintrag> lade() {
        ObjectMapper mapper = new ObjectMapper();
        Map<String, Eintrag> out = new LinkedHashMap<>();
        try {
            Resource[] files = new PathMatchingResourcePatternResolver().getResources(LOCATION);
            for (Resource r : files) {
                try (InputStream in = r.getInputStream()) {
                    JsonNode root = mapper.readTree(in);
                    String id = root.path("id").asText("");
                    boolean pruefen = root.path("freigabe").path("pruefen").asBoolean(false);
                    boolean steuern = root.path("freigabe").path("steuern").asBoolean(false);
                    JsonNode a = root.path("anschluss");
                    Anschluss anschluss = a.hasNonNull("port") && a.hasNonNull("unit_id")
                            ? new Anschluss(a.path("port").asInt(502), a.path("unit_id").asInt(1))
                            : null;
                    Eintrag eintrag = new Eintrag(id, pruefen, steuern, anschluss);
                    for (JsonNode v : root.path("vorlage")) {
                        String ref = v.asText("");
                        if (!ref.isEmpty()) {
                            out.put(ref, eintrag);
                        }
                    }
                }
            }
        } catch (IOException e) {
            throw new IllegalStateException("wallboxdatenblatt unreadable", e);
        }
        return Map.copyOf(out);
    }
}
