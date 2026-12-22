package com.voltpilot.api.ocpp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;

/**
 * Die Verdrahtung ({@code ocpp_control.electrical}) einer Wallbox im Steuerdokument - und die drei Dinge,
 * die mit ihr geschehen: entfernen (mit der Säule), merken (für dieselbe Wallbox unter neuer Kennung) und
 * aus der Nennleistung vorbelegen (Audit VOE-258 S1).
 *
 * <p>⚠ Die Nennleistung bleibt die Decke: Spannung × Phasen × Höchststrom darf sie nie übersteigen. Eine
 * Antwort des Kunden darf die Grenze also enger, nie weiter machen.
 */
public final class OcppWiring {
    private static final ObjectMapper JSON = new ObjectMapper();
    public static final double DEFAULT_VOLTAGE_V = 230;
    /** Der Vorschlag, wenn der Kunde nichts anderes sagt: dreiphasig, wie fast jede Wallbox. */
    public static final List<Integer> DEFAULT_PHASES = List.of(1, 2, 3);
    /** Ein Ladevorgang beginnt erst ab 6 A (IEC 61851-1); darunter beschreibt die Decke keine Wallbox mehr. */
    private static final double MIN_CURRENT_A = 6.0;
    private static final double MAX_CURRENT_A = 2000.0;
    /**
     * Eine 11-kW-Wallbox an 16 A × 3 × 230 V zieht 11,04 kW: die Nennleistung ist eine runde Zahl, der Strom eine
     * Sicherung. 1 % Toleranz lässt die übliche Kombination zu; die Zuteilung bleibt ohnehin in kW an die
     * Nennleistung gebunden.
     */
    private static final double OVERSHOOT = 1.01;
    /** Der Vorschlag für eine einphasige Säule geht nicht über 32 A (die übliche Obergrenze je Phase). */
    private static final double MAX_ONE_PHASE_PREFILL_A = 32.0;

    private OcppWiring() {}

    /** Was ein Kunde (oder der Vorschlag) über den Anschluss einer Säule sagt; Null-Felder werden vorbelegt. */
    public record Spec(List<Integer> phases, Double voltageV, Double maxCurrentA) {}

    /**
     * Die Höchststromstärke, die die Nennleistung je Stecker zulässt, auf 0,1 A abgerundet (dieselbe Rundung wie
     * der Kern: {@code Electrical.AmpereCeiling}).
     */
    public static double ceilingA(double ratedKw, double voltageV, int phases) {
        return Math.floor(ratedKw * 1000 / (voltageV * phases) * 10) / 10;
    }

    /**
     * Macht aus der Antwort die Zeilen je Stecker. Wirft {@link IllegalArgumentException} mit einem Satz für den
     * Kunden, wenn die Antwort die Nennleistung überstiege oder die Decke fehlt.
     */
    public static List<ObjectNode> entries(String chargePointId, int connectors, Double ratedKw, Spec spec) {
        List<Integer> phases = spec == null || spec.phases() == null || spec.phases().isEmpty()
                ? DEFAULT_PHASES : spec.phases();
        if (phases.size() > 3 || phases.stream().distinct().count() != phases.size()
                || phases.stream().anyMatch(p -> p == null || p < 1 || p > 3)) {
            throw new IllegalArgumentException("Die Phasen müssen aus 1, 2 und 3 bestehen, jede höchstens einmal.");
        }
        double voltage = spec == null || spec.voltageV() == null ? DEFAULT_VOLTAGE_V : spec.voltageV();
        if (!(voltage >= 100 && voltage <= 300)) {
            throw new IllegalArgumentException("Die Spannung muss zwischen 100 und 300 V liegen.");
        }
        boolean rated = ratedKw != null && ratedKw > 0;
        double ceiling = rated ? ceilingA(ratedKw, voltage, phases.size()) : Double.NaN;
        Double asked = spec == null ? null : spec.maxCurrentA();
        double current;
        if (asked == null) {
            if (!rated) {
                throw new IllegalArgumentException(
                        "Ohne Nennleistung lässt sich der Höchststrom nicht vorbelegen - bitte Höchststrom oder Nennleistung angeben.");
            }
            // Einphasig ergäbe die Nennleistung eines 11-kW-Geräts 47,8 A - keine Wallbox liefert das je Phase.
            current = phases.size() == 1 ? Math.min(ceiling, MAX_ONE_PHASE_PREFILL_A) : ceiling;
        } else {
            current = asked;
            if (rated && current * voltage * phases.size() > ratedKw * 1000 * OVERSHOOT) {
                throw new IllegalArgumentException("Der Höchststrom von " + current + " A überstiege die Nennleistung von "
                        + ratedKw + " kW (höchstens " + ceiling + " A bei " + phases.size() + " Phase(n) und "
                        + voltage + " V).");
            }
        }
        if (!(current >= MIN_CURRENT_A && current <= MAX_CURRENT_A)) {
            throw new IllegalArgumentException("Der Höchststrom muss mindestens " + MIN_CURRENT_A + " A betragen"
                    + (rated ? " - die Nennleistung von " + ratedKw + " kW reicht dafür nicht." : "."));
        }
        List<ObjectNode> out = new ArrayList<>();
        for (int connector = 1; connector <= Math.max(1, connectors); connector++) {
            ObjectNode e = JSON.createObjectNode();
            e.put("charge_point_id", chargePointId);
            e.put("connector_id", connector);
            e.put("voltage_v", voltage);
            ArrayNode ph = e.putArray("phases");
            phases.forEach(ph::add);
            e.put("max_current_a", current);
            out.add(e);
        }
        return out;
    }

    public static boolean hasWiring(JsonNode doc, String chargePointId) {
        for (JsonNode e : doc.path("electrical")) {
            if (chargePointId.equals(e.path("charge_point_id").asText())) {
                return true;
            }
        }
        return false;
    }

    /**
     * Nimmt alles einer Kennung aus dem Dokument (Verdrahtung, Begrenzungen, einen Prüflauf). Die Phasengrenzen
     * bleiben: der Stromkreis gehört dem Elektriker und ändert sich nur unter Technik.
     *
     * @return das Gemerkte ({@code electrical} von vorher) oder null, wenn die Kennung
     *         keine Verdrahtung hatte (dann bleibt das Dokument unverändert)
     */
    public static ObjectNode remove(ObjectNode doc, String chargePointId) {
        if (!hasWiring(doc, chargePointId)) {
            return null;
        }
        ObjectNode memory = JSON.createObjectNode();
        ArrayNode mine = memory.putArray("electrical");
        for (JsonNode e : doc.path("electrical")) {
            if (chargePointId.equals(e.path("charge_point_id").asText())) {
                mine.add(e.deepCopy());
            }
        }
        strip(doc, chargePointId);
        return memory;
    }

    /**
     * Nimmt alle Zeilen einer Kennung aus dem Dokument, auch wenn sie keine Verdrahtung mehr hat (Begrenzungen
     * und Prüflauf allein).
     *
     * @return ob sich etwas änderte
     */
    public static boolean strip(ObjectNode doc, String chargePointId) {
        boolean changed = false;
        ArrayNode kept = JSON.createArrayNode();
        for (JsonNode e : doc.path("electrical")) {
            if (chargePointId.equals(e.path("charge_point_id").asText())) {
                changed = true;
            } else {
                kept.add(e);
            }
        }
        doc.set("electrical", kept);
        ArrayNode rest = JSON.createArrayNode();
        for (JsonNode l : doc.path("limits")) {
            if (chargePointId.equals(l.path("charge_point_id").asText())) {
                changed = true;
            } else {
                rest.add(l);
            }
        }
        doc.set("limits", rest);
        if (doc.hasNonNull("test") && chargePointId.equals(doc.path("test").path("charge_point_id").asText())) {
            doc.remove("test");
            changed = true;
        }
        return changed;
    }

    /**
     * Setzt die Verdrahtung einer Kennung (ersetzt ihre bisherigen Zeilen). Phasengrenzen schreibt sie nie: ein
     * Dokument ohne sie gilt je Säule mit deren Höchststrom.
     */
    public static void put(ObjectNode doc, String chargePointId, List<ObjectNode> entries) {
        ArrayNode all = JSON.createArrayNode();
        java.util.Set<Integer> switching = new java.util.HashSet<>();
        for (JsonNode e : doc.path("electrical")) {
            if (!chargePointId.equals(e.path("charge_point_id").asText())) {
                all.add(e);
            } else if (e.path("phase_switching").asBoolean(false)) {
                switching.add(e.path("connector_id").asInt());
            }
        }
        // Die Phasenumschaltung ist eine Eigenschaft der Wallbox, nicht der Eingabe: wer nur Spannung oder Strom
        // ändert, schaltet sie nicht aus. Sie gilt nur dreiphasig (Validator).
        for (ObjectNode e : entries) {
            if (e.path("phases").size() == 3 && switching.contains(e.path("connector_id").asInt())
                    && !e.has("phase_switching")) {
                e.put("phase_switching", true);
            }
        }
        for (ObjectNode e : entries) {
            all.add(e);
        }
        doc.set("electrical", all);
    }

    /** Das Dokument einer Anlage ohne Steuerdokument: frei, ohne Verdrahtung (das Verhalten ohne Dokument). */
    public static ObjectNode emptyDocument() {
        ObjectNode doc = JSON.createObjectNode();
        doc.put("revision", 0);
        doc.putObject("authorization").put("mode", "free").putArray("allowed_tags");
        doc.putArray("electrical");
        doc.putArray("phase_limits_a");
        doc.putArray("limits");
        return doc;
    }
}
