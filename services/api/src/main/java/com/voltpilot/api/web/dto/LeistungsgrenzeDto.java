package com.voltpilot.api.web.dto;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * „Leistung begrenzen“: die Formen der Grenze von Hand an einer Anlagensteuerung (Entscheid vom 14.12.2026). Snake-Case
 * wie {@link KoppelbildDto}; „nicht bekannt“ ist null, nie 0.
 */
public final class LeistungsgrenzeDto {
    private LeistungsgrenzeDto() {}

    /**
     * Der Stand für Karte, Blatt und Motorseite. {@code moeglich}: an dieser Steuerung lässt sich die Leistung aus dem
     * Portal begrenzen; sonst nennt {@code grund} warum nicht ({@code kein_angebot} · {@code box_kann_nicht} · {@code
     * nicht_freigegeben} · {@code mindestlast_fehlt}). {@code wird_aufgehoben}: es gilt keine Grenze mehr, die Box
     * meldet aber noch eine von Hand.
     */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Stand(boolean moeglich, String grund, boolean freigegeben, Regler regler, Sperre sperre,
            Grenze grenze, boolean wirdAufgehoben, Box box) {}

    /**
     * Was sich einstellen lässt: {@code voll_kw} = 100 % („ohne Grenze“), {@code unten_kw} der kleinste Wert über 0,
     * {@code aus_erlaubt} = 0 kW („Motor aus“) darf gewählt werden. {@code mindestlast_kw} und {@code
     * abstellen_bestaetigt} sind die Angaben an der Steuerung, aus denen beides folgt; {@code motor} = ein Gasmotor
     * hängt daran (ohne eingetragene Mindestlast gibt es dann keinen Regler).
     */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Regler(BigDecimal vollKw, BigDecimal untenKw, boolean ausErlaubt, boolean motor,
            BigDecimal mindestlastKw, boolean abstellenBestaetigt) {}

    /** Warum gerade niemand eine neue Grenze setzen kann: {@code netzbetreiber} · {@code not_aus} · {@code unbekannt} ·
     * {@code pausiert}; null = frei. Aufheben geht immer. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Sperre(boolean gesperrt, String grund) {}

    /**
     * Die laufende Grenze. {@code gilt_bis} null = bis jemand sie aufhebt; {@code gesendet_at} null = noch nicht bei der
     * Box; {@code box_haelt_bis} = so lange gilt sie ohne Verbindung. {@code antwort} der Steuerung: {@code offen} ·
     * {@code angenommen} · {@code ueberstimmt} (eine Stelle mit Vorrang bestimmt gerade) · {@code abgelehnt}; {@code
     * urteil} das Wort des Koppelbilds dazu.
     */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Grenze(UUID id, BigDecimal wertKw, OffsetDateTime gesetztAt, String gesetztVon,
            OffsetDateTime giltBis, OffsetDateTime gesendetAt, OffsetDateTime boxHaeltBis, String antwort,
            String urteil) {}

    /** Die Box der Steuerung: {@code erreichbar} = ihr letzter Stand ist höchstens 120 s alt. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Box(boolean erreichbar, OffsetDateTime zuletzt) {}

    /**
     * {@code PUT …/leistungsgrenze}: der Wert in kW und genau eine Wahl für die Dauer. Ein Wert ab {@code voll_kw} heißt
     * „ohne Grenze“ und hebt eine laufende auf.
     */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record Anfrage(BigDecimal wertKw, Integer dauerMin, OffsetDateTime endetAt, Boolean ohneEnde) {}

    /** {@code PUT /api/v1/geraete/{id}/betriebsgrenzen}. {@code mindestlast_kw} null = nicht bekannt. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record BetriebsgrenzenAnfrage(BigDecimal mindestlastKw, Boolean abstellenBestaetigt) {}
}
