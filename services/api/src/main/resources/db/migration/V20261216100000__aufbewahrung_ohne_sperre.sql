-- =============================================================================
-- V20261216100000 - Aufbewahrung ohne Sperre auf Hypertables mit Fremdschlüssel
-- -----------------------------------------------------------------------------
-- Befund 14.12.2026 (9:21 bis 9:24 und 9:31 bis 9:34 Uhr): Die Löschregeln
-- (policy_retention) der Hypertables mit Fremdschlüssel auf tenant, site oder
-- device rufen bei jedem Lauf drop_chunks auf. TimescaleDB 2.17.2 nimmt dabei
-- in lock_referenced_tables (src/chunk.c) ACCESS EXCLUSIVE auf jede
-- referenzierte Tabelle, bevor es prüft, ob überhaupt ein Chunk zu löschen ist.
-- Hielt ein anderer Job eine Sperre auf tenant (der Verdichtungs-Job mit
-- FOR KEY SHARE), wartete der Löschlauf, und jede Portal-Anfrage, die tenant
-- lesen wollte, reihte sich dahinter ein.
--
-- Neu: ein eigener Job je betroffener Tabelle statt der Regel.
--   1. show_chunks(older_than) prüft zuerst, ob es etwas zu löschen gibt; wenn
--      nicht, endet der Lauf, ohne eine Sperre auf eine referenzierte Tabelle
--      zu wollen.
--   2. Gibt es Chunks, läuft drop_chunks mit SET LOCAL lock_timeout = '2s'.
--      Läuft die Frist ab (lock_not_available), endet der Lauf ohne Fehler und
--      der nächste Lauf versucht es erneut; der Job gilt nicht als gescheitert.
-- Fristen, Takt und Laufzeitgrenzen bleiben die der bisherigen Regel (die
-- Fristen stehen in den Migrationen der Tabellen; Rohdaten ohne Frist, VOE-106,
-- bekommen weiterhin keinen Job). Der Verdichtungs-Job selbst bleibt unberührt.
--
-- Welche Tabellen: jede Hypertable mit einer Löschregel, die einen Fremdschlüssel
-- trägt (heute ocpp_*, device_measurement_sample, erzeuger_vorgabe und
-- erzeuger_vorgabe_luecke). Die Auswahl liest den Bestand, nicht eine feste
-- Liste: sie gilt auf einer frischen Datenbank in Versionsreihenfolge und bei
-- später Ankunft auf einer Datenbank mit Regeln unter anderen Job-Nummern
-- gleichermaßen, und ein zweiter Lauf findet nichts mehr zu tun.
-- Neue Hypertables mit Fremdschlüssel bekommen keine add_retention_policy,
-- sondern add_job('voltpilot_aufbewahrung', ...) mit {"hypertable", "drop_after"};
-- DataRetentionPolicyTest schlägt sonst fehl.
-- =============================================================================
CREATE OR REPLACE PROCEDURE voltpilot_aufbewahrung(job_id INTEGER, config JSONB)
LANGUAGE plpgsql AS $$
DECLARE
    tabelle REGCLASS := (config->>'hypertable')::regclass;
    frist INTERVAL := (config->>'drop_after')::interval;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM show_chunks(tabelle, older_than => frist)) THEN
        RETURN;
    END IF;
    -- Gilt bis zum Ende der Job-Transaktion; ein Abbruch durch die Frist rollt
    -- auch drop_chunks zurück, es bleibt nichts halb gelöscht.
    SET LOCAL lock_timeout = '2s';
    PERFORM drop_chunks(tabelle, older_than => frist);
EXCEPTION
    WHEN lock_not_available THEN
        RAISE LOG 'voltpilot_aufbewahrung: % übersprungen, eine Sperre auf eine referenzierte Tabelle blieb länger als 2 s belegt; nächster Lauf versucht es erneut',
            tabelle;
END
$$;

DO $$
DECLARE
    alt RECORD;
    neu INTEGER;
BEGIN
    FOR alt IN
        SELECT j.job_id,
               format('%I.%I', j.hypertable_schema, j.hypertable_name) AS tabelle,
               j.config->>'drop_after' AS drop_after,
               j.schedule_interval, j.max_runtime, j.max_retries, j.retry_period,
               j.scheduled, j.next_start
          FROM timescaledb_information.jobs j
         WHERE j.proc_name = 'policy_retention'
           AND EXISTS (SELECT 1 FROM pg_constraint c
                        WHERE c.contype = 'f'
                          AND c.conrelid = format('%I.%I', j.hypertable_schema, j.hypertable_name)::regclass)
         ORDER BY j.job_id
    LOOP
        PERFORM remove_retention_policy(alt.tabelle::regclass);
        neu := add_job('voltpilot_aufbewahrung', alt.schedule_interval,
                       config => jsonb_build_object('hypertable', alt.tabelle,
                                                    'drop_after', alt.drop_after),
                       initial_start => alt.next_start,
                       scheduled => alt.scheduled);
        PERFORM alter_job(neu, max_runtime => alt.max_runtime,
                          max_retries => alt.max_retries, retry_period => alt.retry_period);
    END LOOP;
END
$$;
