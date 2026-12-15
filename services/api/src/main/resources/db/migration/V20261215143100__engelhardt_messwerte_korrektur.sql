-- =============================================================================
-- V20261215143100 - Engelhardt: die 100-fach zu hoch gespeicherte Erzeugung vom
--                   10.12.2026 (ab etwa 17:24) bis 14.12.2026, 9:58:45 berichtigen
-- -----------------------------------------------------------------------------
-- Was geschah: Die SPS der Anlage „Zuhause“ (Biogas, ein MAN-Motor, 100 kW
-- installiert) meldete in diesem Zeitraum 8 042 kW statt 80,4 kW. Seit dem
-- Neustart der SPS um 9:58:50 stimmen die neuen Werte. Das Portal zeigte
-- 80 494 kWh für den 14.12., 632 740 kWh für die Woche davor und 713 215 kWh für
-- den Dezember (Bericht vp-engelhardt-drosseln-portal-konzept, Abschnitt 9).
-- Auftrag des Captains vom 15.12.2026: „Messwerte korrigieren“.
--
-- WO DIE FALSCHEN WERTE LIEGEN (und was diese Migration damit tut)
--   1. device_measurement_sample, Punkte erzeuger.a.p_erzeugung_w und
--      erzeuger.te[n].t_p_ist_w (W) der Box: die Rohwerte der Anlagensteuerung.
--      → decoded_numeric := Wert / 100. raw_numeric bleibt, was die SPS gesendet
--        hat (jeder Leser nimmt coalesce(decoded_numeric, raw_numeric)).
--   2. telemetry (v1), Spalte pv_power_kw (kW) der Box: die Box faltet
--      p_erzeugung_w in die Anlagenprobe (erzeugerbild/quelle.go).
--      → pv_power_kw := Wert / 100.
--   3. telemetry_v2, Kanal pv_power_kw der Anlage: nur, falls dort welche liegen
--      (zusammengesetzte Entitäten aus v1); sonst nichts.
--   4. Verdichtungen telemetry_rollup_15m/1h/1d (Historie, „Heute“, Woche,
--      Monat, Erlöse): für die ganzen Tage 10.-14.12. dieser Anlage neu gerechnet,
--      mit denselben Ausdrücken wie refresh_telemetry_rollups (V20260926004700).
--      telemetry_v2_rollup_*: nur nach einer Änderung in 3, über die Prozedur.
--   5. device_measurement_rollup_5m/15m: für die ganzen Tage, nur diese Punkte der
--      Box, mit den Ausdrücken von refresh_device_measurement_rollup.
--   6. UEMS-Viertelstunden (messreihe_viertelstunde → Tag → Monat/Jahr →
--      bilanzwert_eingang → Kennzahl): jede Viertelstunde der Punkte im Fenster
--      kommt in die Arbeitsliste (grund 'rueckrechnung'); der Fünf-Minuten-Lauf
--      bildet sie neu, solange sie vorläufig ist (bis 7 Tage nach Intervallende).
--      Was dann schon endgültig ist, bleibt; die Migration zählt es (NOTICE) - es
--      ginge nur noch über eine K-Korrektur mit Freigabe.
--   7. Vorgaben der Anlagensteuerung (erzeuger_vorgabe/_luecke/_lauf): Ist-Mittel
--      und geschätzte Energie stammen aus 1. → neu_ableiten (V20261215143000);
--      der neue Läufer leitet die Steuerung von der Einrichtung an neu ab. Die
--      Rohwerte dafür sind alle noch da: Vorgaben gibt es erst seit V20261022013700
--      (22.10.2026), device_measurement_sample hält 90 Tage.
--   telemetry.load_kw/power_kw: ohne Netzpunkt schreibt die Box sie nicht
--      (agent.plantControllerSample); die Migration zählt nur, ob doch welche über
--      150 kW im Zaun liegen (NOTICE) und lässt sie stehen.
--   Nicht angefasst, weil nur der jüngste Wert (seit 14.12. richtig überschrieben):
--   device_measurement_point_state, koppelbild_stand, direktvermarktung_stand,
--   device_source_status. Nicht angefasst, weil Ereignis-Protokoll dessen, was
--   damals gesehen wurde: alarm (wert_beim_ausloesen), device_measurement_event.
--   Keine Caches (kein @Cacheable in services/).
--
-- WELCHE WERTE: nur die eindeutig 100-fach zu hohen. Die Anlage hat einen Motor
-- mit 100 kW Nennleistung und 100 kW installiert. Mehr als 150 kW (1,5-fach) kann
-- sie nicht erzeugen; jeder Wert darüber ist falsch. Ein Wert bis 15 000 kW ist,
-- durch 100 geteilt, wieder höchstens 150 kW - genau dann erklärt der Faktor 100
-- ihn. Berichtigt wird also nur 150 kW < Wert ≤ 15 000 kW (in W: 150 000 <
-- Wert ≤ 15 000 000). Ein falscher Wert unter 150 kW (Motor fast aus, wahr
-- ≤ 1,5 kW) ist vom richtigen nicht zu unterscheiden und bleibt; einer über
-- 15 000 kW hat einen anderen Fehler und bleibt ebenso. Beide zählt die
-- Prüfabfrage im PR.
--
-- WO: nur diese Anlage (Mandant 15cb7428-…), nur ihre Box, nur die Leistung der
-- Anlagensteuerung, nur der Zaun 10.12. 0:00 bis 14.12. 9:58:50 (Berlin, MEZ).
-- Fehlt die Anlage (frische Datenbank, Entwicklung, Test), endet die Migration
-- ohne Änderung.
--
-- KOMPRESSION/AUFBEWAHRUNG: Keine der Tabellen ist komprimiert - TimescaleDB lehnt
-- Kompression auf Tabellen mit RLS ab (V20260809000000, V20261212100000); UPDATE
-- trifft also gewöhnliche Chunks. Aufbewahrung: device_measurement_sample 90 Tage,
-- telemetry_v2 30 Tage, telemetry ohne Frist - das Fenster liegt in allen.
--
-- WIEDERHOLBAR: Nach dem ersten Lauf liegt jeder Wert unter der Schwelle; ein
-- zweiter Lauf findet nichts und rechnet darum auch nichts neu.
-- Ein Nachliefern derselben Proben (Box-Puffer, Redpanda) ändert nichts: der
-- Writer schreibt ON CONFLICT DO NOTHING bzw. WHERE NOT EXISTS.
-- =============================================================================
DO $$
DECLARE
    -- Engelhardt, Anlage „Zuhause“ (Bericht vp-engelhardt-drosseln-portal-konzept, Abschnitt 3).
    anlage    CONSTANT UUID := '88cd741c-2d01-40a6-8891-54124a792ed1';
    steuerung CONSTANT UUID := '155ba0f8-74e8-4851-9dea-78cb905bc77b';
    box       CONSTANT UUID := 'c76bfbea-1ed6-49cc-86ef-38edbe73bd8d';
    -- Der Zaun (MEZ = UTC+1): der ganze 10.12. bis zum ersten richtigen Wert.
    von       CONSTANT TIMESTAMPTZ := '2026-12-10 00:00:00+01';
    bis       CONSTANT TIMESTAMPTZ := '2026-12-14 09:58:50+01';
    -- Die ganzen Tage, deren Verdichtungen neu gerechnet werden.
    tag_von   CONSTANT TIMESTAMPTZ := '2026-12-10 00:00:00+01';
    tag_bis   CONSTANT TIMESTAMPTZ := '2026-12-15 00:00:00+01';
    -- Die Schwelle (siehe oben), in kW.
    ab_kw     CONSTANT NUMERIC := 150;
    bis_kw    CONSTANT NUMERIC := 15000;
    erzeugung CONSTANT TEXT := 'erzeuger.a.p_erzeugung_w';
    einheit   CONSTANT TEXT := '^erzeuger\.te\[[0-9]+\]\.t_p_ist_w$';
    mandant      UUID;
    n_proben     BIGINT;
    n_v1         BIGINT;
    n_last       BIGINT;
    n_v2         BIGINT;
    n_arbeit     BIGINT;
    n_endgueltig BIGINT;
    stufe        RECORD;
BEGIN
    SELECT s.tenant_id INTO mandant
      FROM site s
     WHERE s.id = anlage
       AND s.tenant_id::text LIKE '15cb7428-%'
       AND EXISTS (SELECT 1 FROM geraet g
                    WHERE g.id = steuerung AND g.site_id = s.id AND g.geraeteart = 'controller')
       AND EXISTS (SELECT 1 FROM device d WHERE d.id = box AND d.site_id = s.id);
    IF mandant IS NULL THEN
        RAISE NOTICE 'V20261215143100: Anlage Engelhardt nicht in dieser Datenbank - nichts geändert';
        RETURN;
    END IF;

    -- 1. Die Rohwerte der Anlagensteuerung -----------------------------------
    UPDATE device_measurement_sample d
       SET decoded_numeric = coalesce(d.decoded_numeric, d.raw_numeric) / 100
     WHERE d.tenant_id = mandant AND d.site_id = anlage AND d.device_id = box
       AND (d.point_key = erzeugung OR d.point_key ~ einheit)
       AND d.time >= von AND d.time < bis
       AND coalesce(d.decoded_numeric, d.raw_numeric) > ab_kw * 1000
       AND coalesce(d.decoded_numeric, d.raw_numeric) <= bis_kw * 1000;
    GET DIAGNOSTICS n_proben = ROW_COUNT;

    -- 2. Die Anlagenprobe v1 ---------------------------------------------------
    UPDATE telemetry t
       SET pv_power_kw = t.pv_power_kw / 100
     WHERE t.tenant_id = mandant AND t.site_id = anlage AND t.device_id = box
       AND t.time >= von AND t.time < bis
       AND t.pv_power_kw > ab_kw AND t.pv_power_kw <= bis_kw;
    GET DIAGNOSTICS n_v1 = ROW_COUNT;
    -- Ohne Netzpunkt schreibt die Box weder Haus noch Netz (plantControllerSample). Gäbe es sie doch zu hoch, wären
    -- sie aus der falschen Erzeugung gerechnet: nicht still mitberichtigen, sondern melden (Prüfabfrage im PR).
    SELECT count(*) INTO n_last
      FROM telemetry t
     WHERE t.tenant_id = mandant AND t.site_id = anlage AND t.device_id = box
       AND t.time >= von AND t.time < bis
       AND (abs(t.load_kw) > ab_kw OR abs(t.power_kw) > ab_kw);

    -- 3. telemetry_v2, falls dort Erzeugung dieser Anlage liegt ----------------
    UPDATE telemetry_v2 v
       SET value = v.value / 100
     WHERE v.tenant_id = mandant AND v.site_id = anlage AND v.channel = 'pv_power_kw'
       AND v.time >= von AND v.time < bis
       AND v.value > ab_kw AND v.value <= bis_kw;
    GET DIAGNOSTICS n_v2 = ROW_COUNT;

    -- 4. Verdichtungen v1 dieser Anlage, ganze Tage ----------------------------
    IF n_v1 > 0 THEN
        INSERT INTO telemetry_rollup_15m
        SELECT * FROM telemetry_anlage_15m(tag_von, tag_bis, anlage)
        ON CONFLICT (site_id, bucket) DO UPDATE SET
            tenant_id = EXCLUDED.tenant_id,
            pv_kwh = EXCLUDED.pv_kwh, load_kwh = EXCLUDED.load_kwh,
            grid_import_kwh = EXCLUDED.grid_import_kwh,
            grid_export_kwh = EXCLUDED.grid_export_kwh,
            battery_charge_kwh = EXCLUDED.battery_charge_kwh,
            battery_discharge_kwh = EXCLUDED.battery_discharge_kwh,
            soc_min_pct = EXCLUDED.soc_min_pct, soc_max_pct = EXCLUDED.soc_max_pct,
            soc_last_pct = EXCLUDED.soc_last_pct, n_samples = EXCLUDED.n_samples;

        INSERT INTO telemetry_rollup_1h
        SELECT time_bucket('1 hour', bucket), tenant_id, site_id,
               sum(pv_kwh), sum(load_kwh), sum(grid_import_kwh), sum(grid_export_kwh),
               sum(battery_charge_kwh), sum(battery_discharge_kwh),
               min(soc_min_pct), max(soc_max_pct), last(soc_last_pct, bucket),
               sum(n_samples)
          FROM telemetry_rollup_15m
         WHERE site_id = anlage AND bucket >= tag_von AND bucket < tag_bis
         GROUP BY 1, 2, 3
        ON CONFLICT (site_id, bucket) DO UPDATE SET
            tenant_id = EXCLUDED.tenant_id,
            pv_kwh = EXCLUDED.pv_kwh, load_kwh = EXCLUDED.load_kwh,
            grid_import_kwh = EXCLUDED.grid_import_kwh,
            grid_export_kwh = EXCLUDED.grid_export_kwh,
            battery_charge_kwh = EXCLUDED.battery_charge_kwh,
            battery_discharge_kwh = EXCLUDED.battery_discharge_kwh,
            soc_min_pct = EXCLUDED.soc_min_pct, soc_max_pct = EXCLUDED.soc_max_pct,
            soc_last_pct = EXCLUDED.soc_last_pct, n_samples = EXCLUDED.n_samples;

        INSERT INTO telemetry_rollup_1d
        SELECT time_bucket('1 day', bucket, 'Europe/Berlin'), tenant_id, site_id,
               sum(pv_kwh), sum(load_kwh), sum(grid_import_kwh), sum(grid_export_kwh),
               sum(battery_charge_kwh), sum(battery_discharge_kwh),
               min(soc_min_pct), max(soc_max_pct), last(soc_last_pct, bucket),
               sum(n_samples)
          FROM telemetry_rollup_1h
         WHERE site_id = anlage AND bucket >= tag_von AND bucket < tag_bis
         GROUP BY 1, 2, 3
        ON CONFLICT (site_id, bucket) DO UPDATE SET
            tenant_id = EXCLUDED.tenant_id,
            pv_kwh = EXCLUDED.pv_kwh, load_kwh = EXCLUDED.load_kwh,
            grid_import_kwh = EXCLUDED.grid_import_kwh,
            grid_export_kwh = EXCLUDED.grid_export_kwh,
            battery_charge_kwh = EXCLUDED.battery_charge_kwh,
            battery_discharge_kwh = EXCLUDED.battery_discharge_kwh,
            soc_min_pct = EXCLUDED.soc_min_pct, soc_max_pct = EXCLUDED.soc_max_pct,
            soc_last_pct = EXCLUDED.soc_last_pct, n_samples = EXCLUDED.n_samples;
    END IF;

    -- Verdichtungen v2: die Prozedur kennt keine Anlage; nur nach einer Änderung.
    IF n_v2 > 0 THEN
        CALL refresh_telemetry_v2_rollups(tag_von);
    END IF;

    IF n_proben > 0 THEN
        -- 5. Box-Verdichtungen dieser Punkte, ganze Tage ----------------------
        FOR stufe IN SELECT * FROM (VALUES ('device_measurement_rollup_5m'::regclass, INTERVAL '5 minutes'),
                                           ('device_measurement_rollup_15m'::regclass, INTERVAL '15 minutes'))
                                    AS x(tabelle, breite) LOOP
            EXECUTE format($q$
                INSERT INTO %s
                WITH ordered AS (
                  SELECT *, lag(COALESCE(decoded_numeric, raw_numeric)) OVER
                    (PARTITION BY tenant_id, site_id, device_id, point_key ORDER BY time, edge_sequence) AS prev_numeric,
                    lag(COALESCE(decoded_text, raw_text, decoded_numeric::text, raw_numeric::text)) OVER
                    (PARTITION BY tenant_id, site_id, device_id, point_key ORDER BY time, edge_sequence) AS prev_value
                  FROM device_measurement_sample
                  WHERE time >= $2 AND time < $3 AND quality = 'good' AND edge_entity_id IS NULL
                    AND tenant_id = $4 AND site_id = $5 AND device_id = $6
                    AND (point_key = $7 OR point_key ~ $8)
                )
                SELECT time_bucket($1, time), tenant_id, site_id, device_id, point_key,
                  aggregation_kind,
                  CASE WHEN aggregation_kind IN ('gauge','counter') THEN
                    first(COALESCE(decoded_numeric,raw_numeric),time) END,
                  CASE WHEN aggregation_kind IN ('gauge','counter') THEN
                    last(COALESCE(decoded_numeric,raw_numeric),time) END,
                  CASE WHEN aggregation_kind='gauge' THEN min(COALESCE(decoded_numeric,raw_numeric)) END,
                  CASE WHEN aggregation_kind='gauge' THEN max(COALESCE(decoded_numeric,raw_numeric)) END,
                  CASE WHEN aggregation_kind='gauge' THEN avg(COALESCE(decoded_numeric,raw_numeric)) END,
                  CASE WHEN aggregation_kind='counter' THEN
                    sum(CASE WHEN prev_numeric IS NULL THEN 0
                             WHEN COALESCE(decoded_numeric,raw_numeric) >= prev_numeric
                               THEN COALESCE(decoded_numeric,raw_numeric)-prev_numeric ELSE 0 END) END,
                  count(*) FILTER (WHERE aggregation_kind='counter' AND prev_numeric IS NOT NULL
                                AND COALESCE(decoded_numeric,raw_numeric) < prev_numeric),
                  CASE WHEN aggregation_kind IN ('state','event','bitfield','text') THEN
                    first(COALESCE(decoded_text,raw_text,decoded_numeric::text,raw_numeric::text),time) END,
                  CASE WHEN aggregation_kind IN ('state','event','bitfield','text') THEN
                    last(COALESCE(decoded_text,raw_text,decoded_numeric::text,raw_numeric::text),time) END,
                  count(*) FILTER (WHERE aggregation_kind IN ('state','event','bitfield','text')
                                           AND prev_value IS DISTINCT FROM
                                     COALESCE(decoded_text,raw_text,decoded_numeric::text,raw_numeric::text)),
                  count(*), last(catalog_version,time)
                FROM ordered
                WHERE long_term_cadence_s = EXTRACT(EPOCH FROM $1)::int
                   OR aggregation_kind IN ('state','event','bitfield','text')
                GROUP BY 1,2,3,4,5,6
                ON CONFLICT (tenant_id,site_id,device_id,point_key,bucket) DO UPDATE SET
                  aggregation_kind=EXCLUDED.aggregation_kind,
                  first_numeric=EXCLUDED.first_numeric,last_numeric=EXCLUDED.last_numeric,
                  min_numeric=EXCLUDED.min_numeric,max_numeric=EXCLUDED.max_numeric,
                  avg_numeric=EXCLUDED.avg_numeric,positive_delta=EXCLUDED.positive_delta,
                  counter_reset_count=EXCLUDED.counter_reset_count,first_text=EXCLUDED.first_text,
                  last_text=EXCLUDED.last_text,change_count=EXCLUDED.change_count,
                  sample_count=EXCLUDED.sample_count,catalog_version=EXCLUDED.catalog_version
            $q$, stufe.tabelle) USING stufe.breite, tag_von, tag_bis, mandant, anlage, box, erzeugung, einheit;
        END LOOP;

        -- 6. UEMS: jede Viertelstunde dieser Punkte im Zaun (± eine) neu bilden -
        INSERT INTO messreihe_viertelstunde_arbeit (tenant_id, entity_id, messkanal, intervall_beginn, grund)
        SELECT DISTINCT d.tenant_id, d.entity_id, d.point_key,
               time_bucket(INTERVAL '15 minutes', d.time), 'rueckrechnung'
          FROM device_measurement_sample d
         WHERE d.tenant_id = mandant AND d.site_id = anlage AND d.device_id = box
           AND (d.point_key = erzeugung OR d.point_key ~ einheit)
           AND d.time >= von - INTERVAL '15 minutes' AND d.time < bis + INTERVAL '15 minutes'
           AND d.entity_id IS NOT NULL AND d.role IS DISTINCT FROM 'spiegel'
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS n_arbeit = ROW_COUNT;

        SELECT count(*) INTO n_endgueltig
          FROM messreihe_viertelstunde q
         WHERE q.tenant_id = mandant AND q.site_id = anlage
           AND (q.messkanal = erzeugung OR q.messkanal ~ einheit)
           AND q.intervall_beginn >= von AND q.intervall_beginn < bis
           AND q.zustand = 'endgueltig';

        -- 7. Vorgaben der Anlagensteuerung neu ableiten lassen ------------------
        -- Unter der Sperre des Läufers: ein laufender Takt (auch eines alten Pods) endet vorher, danach steht
        -- ein alter Läufer bei 'infinity' still; nur der neue verwirft und leitet neu ab (V20261215143000).
        PERFORM pg_advisory_xact_lock(hashtextextended('erzeuger_vorgabe:' || steuerung::text, 0));
        INSERT INTO erzeuger_vorgabe_lauf (geraet_id, tenant_id, site_id, verarbeitet_bis, fassung, zustand,
                                           neu_ableiten)
        VALUES (steuerung, mandant, anlage, 'infinity', 1, '{}'::jsonb, true)
        ON CONFLICT (geraet_id) DO UPDATE SET
            verarbeitet_bis = 'infinity', neu_ableiten = true, aktualisiert_am = now();
    END IF;

    RAISE NOTICE '%', format('V20261215143100: Engelhardt berichtigt - %s Rohwerte (device_measurement_sample), '
        || '%s v1-Proben, %s v2-Werte; %s Viertelstunden zur Neubildung eingereiht, davon schon endgültig %s '
        || '(bleiben, nur per K-Korrektur); Vorgaben: %s; Haus/Netz über 150 kW im Zaun (nicht berichtigt): %s',
        n_proben, n_v1, n_v2, coalesce(n_arbeit, 0), coalesce(n_endgueltig, 0),
        CASE WHEN n_proben > 0 THEN 'neu ableiten' ELSE 'unverändert' END, n_last);
END
$$;
