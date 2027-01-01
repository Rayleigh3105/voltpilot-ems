package com.voltpilot.api.netzspannung;

import java.time.Instant;
import java.util.List;

/**
 * {@code quelle} ist {@code null}, solange keine Werte vorliegen; dann zeigt das Portal keine Zeile. Eine Phase ohne
 * Messung trägt {@code volt}, {@code zeit} und {@code stufe} als {@code null}.
 */
public record NetzspannungDto(String quelle, List<Phase> phasen, List<Punkt> tag) {

    public record Phase(String phase, Double volt, Instant zeit, String stufe) {}

    /** Beginn einer Viertelstunde seit Mitternacht und die höchste Spannung aller Phasen darin. */
    public record Punkt(Instant zeit, double volt) {}

    static final NetzspannungDto OHNE = new NetzspannungDto(null, List.of(), List.of());
}
