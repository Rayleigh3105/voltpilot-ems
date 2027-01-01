package com.voltpilot.api.web.dto;

import java.util.List;

/** Die Meldungen je Ding: fertige Ereignisse in Alltagsworten und die selbst angelegten Überwachungen dieses Dings. */
public final class DingMeldungDto {

    private DingMeldungDto() {
    }

    public record Liste(List<Ding> dinge) {}

    /**
     * @param ding   Schlüssel {@code <art>:<kennung>}; Dinge, die es je Anlage nur einmal gibt, heißen wie ihre Art
     * @param anlage {@code null} für Zähler, Kennzahlen und Energieziele
     */
    public record Ding(String ding, String art, String name, String anlage, List<Ereignis> ereignisse,
            List<UeberwachungDto> weitere) {}

    /**
     * @param grund      warum das Ereignis nicht verfügbar ist, sonst {@code null}
     * @param grenze     Grenze eines Schwellen-Ereignisses, sonst {@code null}
     * @param regel      die Überwachung dahinter; {@code null}, solange das Ereignis nie eingeschaltet war
     */
    public record Ereignis(String ereignis, String name, boolean an, boolean verfuegbar, String grund, int wartezeitS,
            String wichtigkeit, List<UeberwachungDto.EmpfaengerAnzeige> empfaenger, Double grenze, String regel) {}

    /**
     * Ein Ereignis eines Dings ändern; ein fehlendes Feld bleibt, wie es ist. {@code anlage} ist Pflicht für alles,
     * was zu einer Anlage gehört.
     */
    public record Aendern(String anlage, Boolean an, Integer wartezeitS, String wichtigkeit,
            List<UeberwachungDto.EmpfaengerEintrag> empfaenger, Double grenze) {}
}
