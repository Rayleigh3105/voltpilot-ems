-- =============================================================================
-- V20261212100000 - telemetry_v2: Rohwerte 30 statt 90 Tage
-- -----------------------------------------------------------------------------
-- Am 12.12.2026 lief die Platte der Datenebene voll (Redpanda, TimescaleDB und
-- EMQX rund sechs Stunden im Neustart-Kreis). Kompression ist auf dieser
-- Tabelle nicht möglich: sie trägt RLS mit FORCE, und TimescaleDB lehnt
-- Kompression auf RLS-Tabellen ab (gemessen 2.17.2 und 2.32.3, beide
-- Richtungen; siehe V20260809000000). Entscheid 12.12.2026 (Speicherplatz
-- Datenebene): die Rohwerte von telemetry_v2 bleiben 30 statt 90 Tage
-- (V20260831020000); device_measurement_sample bleibt bei
-- seinen 90 Tagen, weil UEMS-Wege (E13, Korrektur-Kaskade, Lückenmelder,
-- Kanalbindung) und D6 an ihnen hängen.
--
-- Warum 30 Tage hier nichts Sichtbares kosten (im Code nachgewiesen):
--   * Woche, Monat und Jahr lesen schon heute nur die Verdichtungen
--     telemetry_v2_rollup_15m/1h/1d. Die haben keine Löschregel und behalten
--     sie (DataRetentionPolicyTest).
--   * Die Tagesansichten (Anlagen-Historie, Entitäts-Verlauf, Entitäts-Energie,
--     eigene Auswertung) lasen jeden vergangenen Tag aus Rohwerten. Sie nehmen
--     seit diesem Stand je Viertelstunde die Rohwerte, wo es sie noch gibt, und
--     sonst den Eimer aus telemetry_v2_rollup_15m. Der hat dieselben Spalten
--     (TelemetryV2Viertelstunden).
--   * Die Rollup-Jobs rechnen nur die letzten 7 Tage nach und löschen nie
--     (Upsert). Ein Refresh nach dem Löschen der Rohwerte leert also keine
--     Verdichtung (TelemetryV2DreissigTageTest).
--   * Prognose und Optimierer lesen telemetry_v2 nicht (nur v1 telemetry).
--
-- Was beim ersten Lauf passiert: Der Löschjob entfernt jeden Chunk, dessen
-- Ende älter als 30 Tage ist (Chunk = 7 Tage, also liegen danach 30 bis 37
-- Tage Rohwerte). drop_chunks löscht Dateien und schreibt keine Zeilen um;
-- endgültig, ohne Papierkorb.
--
-- Wiederholbar: steht die Regel schon auf 30 Tagen, passiert nichts. Sonst
-- wird die alte Regel (90 Tage) entfernt und die neue angelegt, in derselben
-- Transaktion. Der Job-Planer läuft in der Datenbank, nicht in den api-Pods.
-- =============================================================================
DO $$
DECLARE
    frist INTERVAL;
BEGIN
    SELECT (j.config->>'drop_after')::interval INTO frist
      FROM timescaledb_information.jobs j
     WHERE j.proc_name = 'policy_retention'
       AND j.hypertable_schema = 'public'
       AND j.hypertable_name = 'telemetry_v2';

    IF frist = INTERVAL '30 days' THEN
        RETURN;
    END IF;
    IF frist IS NOT NULL THEN
        PERFORM remove_retention_policy('telemetry_v2');
    END IF;
    PERFORM add_retention_policy('telemetry_v2', INTERVAL '30 days');
END
$$;
