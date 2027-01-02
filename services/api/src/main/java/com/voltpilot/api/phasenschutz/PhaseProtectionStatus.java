package com.voltpilot.api.phasenschutz;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Der Herzschlag-Block {@code phase_protection} ohne die Tageshöchstwerte
 * ({@code docs/contracts/status-phase-protection.md}). Listen sind L1, L2, L3 in A; ein fehlender oder unlesbarer
 * Wert bleibt {@code null} und ist nie 0.
 */
public record PhaseProtectionStatus(String state, Double fuseA, List<Integer> reversedPhases, List<Double> gridA,
        List<Double> houseA, List<Double> carA, List<Double> freeA, String stage, Integer limitingPhase,
        List<Assignment> assignments) {

    public record Assignment(String key, List<Integer> phases) {}

    /** Ein höherer Betrag ist an keinem Anschluss ein Messwert. */
    private static final double MAX_A = 10_000;
    private static final int MAX_ASSIGNMENTS = 64;
    private static final Set<String> ZUSTAENDE = Set.of("aus", "aktiv", "wird_geprueft", "nur_summe",
            "wallbox_ohne_phasenwerte", "klemme_verkehrt");
    private static final Set<String> STUFEN = Set.of("gemessen", "haelt", "zieht_zusammen", "sicherheitswert");

    /** null, wenn der Block keinen bekannten Zustand nennt. */
    static PhaseProtectionStatus aus(JsonNode block) {
        String state = block.path("state").asText("");
        if (!ZUSTAENDE.contains(state)) {
            return null;
        }
        String stage = block.path("stage").asText("");
        JsonNode begrenzt = block.path("limiting_phase");
        return new PhaseProtectionStatus(state, ampere(block.path("fuse_a")), phasen(block.path("reversed_phases")),
                jePhase(block.path("grid_a")), jePhase(block.path("house_a")), jePhase(block.path("car_a")),
                jePhase(block.path("free_a")), STUFEN.contains(stage) ? stage : null,
                phase(begrenzt) ? begrenzt.asInt() : null, zuordnungen(block.path("assignments")));
    }

    static Double ampere(JsonNode v) {
        return v.isNumber() && Math.abs(v.asDouble()) <= MAX_A ? v.asDouble() : null;
    }

    static List<Double> jePhase(JsonNode list) {
        if (!list.isArray() || list.size() != 3) {
            return null;
        }
        List<Double> out = new ArrayList<>(3);
        list.forEach(v -> out.add(ampere(v)));
        return out;
    }

    private static boolean phase(JsonNode v) {
        return v.isIntegralNumber() && v.asInt() >= 1 && v.asInt() <= 3;
    }

    private static List<Integer> phasen(JsonNode list) {
        List<Integer> out = new ArrayList<>();
        list.forEach(v -> {
            if (phase(v) && out.size() < 3) {
                out.add(v.asInt());
            }
        });
        return out.isEmpty() ? null : out;
    }

    private static List<Assignment> zuordnungen(JsonNode list) {
        List<Assignment> out = new ArrayList<>();
        list.forEach(v -> {
            String key = v.path("key").asText("");
            List<Integer> phases = phasen(v.path("phases"));
            if (!key.isBlank() && phases != null && out.size() < MAX_ASSIGNMENTS) {
                out.add(new Assignment(key, phases));
            }
        });
        return out.isEmpty() ? null : out;
    }
}
