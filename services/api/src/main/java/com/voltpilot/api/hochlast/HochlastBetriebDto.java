package com.voltpilot.api.hochlast;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Antworten zum laufenden Betriebsmodell „Hochlastzeiten meiden“. Fehlende Messung ist {@code null}. */
public final class HochlastBetriebDto {
    private HochlastBetriebDto() {}

    public record Zeitraum(Instant beginn, Instant ende) {}

    /** {@code monat} als {@code JJJJ-MM}; nur Monate, in denen in einer Hochlastzeit gemessen wurde. */
    public record Monat(String monat, BigDecimal hoechsterKw) {}

    /**
     * {@code hoechsterKw} ist der höchste Netzbezug in den Hochlastzeiten des laufenden Jahres, {@code abstandKw} sein
     * Abstand zur Jahresspitze desselben Jahres. {@code viertelstundeKw} ist das Mittel der laufenden Viertelstunde,
     * {@code null} ohne Messwert. Die Grenze gilt seit {@code grenzeSeit}; {@code monate} sind die des Jahres.
     */
    public record Ansicht(BigDecimal grenzeKw, LocalDate grenzeSeit, int jahr, List<Zeitraum> heute,
            Zeitraum naechstes, Double viertelstundeKw,
            BigDecimal jahresspitzeKw, BigDecimal hoechsterKw, BigDecimal abstandKw, BigDecimal noetigKw,
            List<Monat> monate) {}

    /**
     * Die vorbereiteten Angaben. {@code messJahr}, {@code jahresspitzeKw} und {@code hochlastspitzeKw} sind die
     * Grundlage beim Einschalten; {@code jahrSpitzeKw}, {@code hoechsterKw} und {@code abstandKw} messen das Jahr der
     * Hochlastzeiten selbst.
     */
    public record Werte(String netzbetreiber, String netzebene, int messJahr, BigDecimal jahresspitzeKw,
            BigDecimal hochlastspitzeKw, BigDecimal grenzeKw, List<Fenster> zeiten, BigDecimal jahrSpitzeKw,
            BigDecimal hoechsterKw, BigDecimal abstandKw) {}

    /** {@code art}: {@code anzeige} oder {@code nachweis}; {@code jahr} ist das Jahr der Hochlastzeiten. */
    public record Frist(UUID siteId, String anlage, String art, LocalDate faelligAm, int jahr, Werte werte) {}

    public record Freigabe(boolean freigegeben) {}
}
