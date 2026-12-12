package com.voltpilot.api.repo;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Die Viertelstunden-Eimer von {@code telemetry_v2} für die Tagesansichten: je Eimer aus den Rohwerten, wo es sie
 * noch gibt, sonst aus {@code telemetry_v2_rollup_15m}.
 *
 * <p>Seit V20261212100000 behält {@code telemetry_v2} seine Rohwerte 30 statt 90 Tage (Entscheid 12.12.2026,
 * Speicherplatz Datenebene). Die Tagesansichten (Anlagen-Historie, Entitäts-Verlauf, Entitäts-Energie, eigene
 * Auswertung) zeigen jeden vergangenen Tag. Dafür lasen sie bisher die Rohwerte, die es für ältere Tage nicht mehr
 * gibt. Die Verdichtung {@code telemetry_v2_rollup_15m} hat genau diese Eimer: dieselbe Rechnung
 * ({@code time_bucket('15 minutes', time)}, avg/min/max/last, Anzahl) und keine Löschregel
 * ({@code refresh_telemetry_v2_rollups}).
 *
 * <p>Die Wahl fällt je Eimer (Viertelstunde × Entität × Kanal), nicht je Tag. Ein Chunk von {@code telemetry_v2}
 * umfasst 7 Tage ab Donnerstag 00:00 UTC; ein Berliner Kalendertag kann darum halb gelöscht sein. Wo Rohwerte
 * liegen, gelten sie: die Antwort ist innerhalb der Frist Zeichen für Zeichen die bisherige, und ein Wert, der
 * später als 7 Tage nachgeliefert wurde (außerhalb des Refresh-Fensters der Verdichtung), zählt mit, solange es ihn
 * gibt. Wo keine Rohwerte mehr liegen, kommt der Eimer der Verdichtung - wie heute schon in Woche und Monat.
 *
 * <p>Die Verdichtung wird nur VOR dem ersten Rohwert-Eimer des Fensters gelesen. Die Löschregel nimmt Rohwerte nur
 * am alten Ende weg (ganze Chunks), danach liegen sie lückenlos wie die Verdichtung. Innerhalb der 30 Tage ist der
 * gelesene Bereich darum leer, und die Tagesansicht kostet so viel wie vorher: die anlagenweite Ansicht läse sonst
 * je Aufruf einen ganzen Tag der Verdichtung über alle Anlagen ({@code site_id} hat dort keinen Index).
 */
final class TelemetryV2Viertelstunden {

    private TelemetryV2Viertelstunden() {
    }

    /**
     * Die Eimer im Zeitraum [von, bis) unter einer Bedingung. {@code bedingung} nennt nur Spalten, die beide
     * Tabellen tragen ({@code site_id}, {@code entity_id}, {@code channel}), ohne Tabellen-Alias und mit
     * {@code ?}-Platzhaltern. Die Spalten der Antwort: {@code bucket, entity_id, channel, avg_value, min_value,
     * max_value, last_value, n_samples}; die Parameter in der Reihenfolge von {@link #parameter}.
     */
    static String eimer(String bedingung) {
        return "WITH roh AS (SELECT time_bucket('15 minutes', time) AS bucket, entity_id, channel,"
                + " avg(value) AS avg_value, min(value) AS min_value, max(value) AS max_value,"
                + " last(value, time) AS last_value, count(*) AS n_samples"
                + " FROM telemetry_v2 WHERE " + bedingung + " AND time >= ? AND time < ?"
                + " GROUP BY 1, 2, 3)"
                + " SELECT bucket, entity_id, channel, avg_value, min_value, max_value, last_value, n_samples"
                + " FROM roh"
                + " UNION ALL"
                + " SELECT r.bucket, r.entity_id, r.channel, r.avg_value, r.min_value, r.max_value,"
                + " r.last_value, r.n_samples"
                + " FROM telemetry_v2_rollup_15m r WHERE " + bedingung + " AND r.bucket >= ? AND r.bucket < ?"
                + " AND r.bucket < coalesce((SELECT min(roh.bucket) FROM roh), 'infinity')"
                + " AND NOT EXISTS (SELECT 1 FROM roh WHERE roh.bucket = r.bucket"
                + " AND roh.entity_id = r.entity_id AND roh.channel = r.channel)";
    }

    /** Die Parameter zu {@link #eimer}: die der Bedingung, von, bis - für die Rohwerte und noch einmal für die Verdichtung. */
    static List<Object> parameter(List<?> bedingung, Instant von, Instant bis) {
        List<Object> werte = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            werte.addAll(bedingung);
            werte.add(Timestamp.from(von));
            werte.add(Timestamp.from(bis));
        }
        return werte;
    }

    /** Wie {@link #parameter(List, Instant, Instant)}, mit der Bedingung als Aufzählung. */
    static List<Object> parameter(Instant von, Instant bis, Object... bedingung) {
        return parameter(Arrays.asList(bedingung), von, bis);
    }
}
