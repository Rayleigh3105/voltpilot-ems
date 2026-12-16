-- =============================================================================
-- V20261216110000 - Box-Verdichtung: nur geänderte Buckets, in begrenzten
--                   Stapeln (VOE-17 Teil B6, Befund VOE-136).
-- -----------------------------------------------------------------------------
-- Befund: device_measurement_rollup_job verdichtete bei JEDEM Lauf 90 Tage neu
-- (rund 25,5 Mio. Zeilen, eine Fensterfunktion über alles). Ein Lauf schrieb
-- etwa 15 GB temporäre Dateien und starb alle zehn Minuten an "No space left on
-- device"; seit dem 15.12. 15:25 steht die Verdichtung still, der Job ist von
-- Hand angehalten.
--
-- Jetzt rechnet der Lauf nur die Buckets neu, in die seit dem letzten Lauf
-- Rohwerte EINGETROFFEN sind (received_at; eine Nachlieferung mit alter Messzeit
-- gehört dazu), in Stapeln mit je einem COMMIT:
--   * Der Eingangs-Zeiger je Stufe steht in device_measurement_rollup_lauf. Er
--     rückt erst vor, wenn die Eingangs-Scheibe (eine Stunde) ganz geschrieben
--     ist; ein Abbruch kostet höchstens die angefangene Scheibe, die Läufe sind
--     idempotent (ON CONFLICT). Gelesen wird ab Zeiger minus 15 Minuten: ein
--     Rohwert, dessen Transaktion beim letzten Lauf noch offen war, trägt die
--     Eingangszeit ihres Beginns und wird so nachgeholt.
--   * Den Weg zu den Zeilen weist idx_device_measurement_sample_eingang
--     (V20260912170000) - er ist TEILWEISE (entity_id IS NOT NULL AND role IS
--     DISTINCT FROM 'spiegel'). Die Verdichtung liest aber jede gute Zeile ohne
--     edge_entity_id, auch die ohne Komponente und die des Spiegels. Für den
--     Rest gibt es darum einen eigenen, genau komplementären Teilindex; die
--     Suche liest beide Zweige einzeln.
--   * lag() bekommt je Reihe den letzten guten Wert VOR dem Bucket (Vorlauf):
--     ohne ihn überschriebe der erste Wert eines Buckets einen richtigen
--     Zählerzuwachs mit 0 (prev IS NULL). Ein nachgelieferter Wert ändert auch
--     das prev des ersten Werts im Folge-Bucket derselben Reihe; dieser Bucket
--     wird mit neu gerechnet.
--   * Gelesen werden nur die Spalten, die die Verdichtung braucht.
--   * Der Mandantenschutz von V20260926004700 bleibt: jeder Stapel schreibt nur
--     für Mandanten, deren Zeile er FOR KEY SHARE SKIP LOCKED sperren konnte;
--     die Sperre hält bis zum COMMIT des Stapels (kürzer als vorher: nur die
--     Mandanten des Stapels, nicht alle). Ein Mandant, den ein Löschzug hält,
--     wird nicht übersprungen und vergessen: der Zeiger rückt dann nicht über
--     die Scheibe, der nächste Lauf holt sie nach.
--   * lock_timeout (10 s) und max_runtime des Jobs (10 min) begrenzen das
--     Warten; der Lauf beendet sich nach drei Minuten je Stufe von selbst und
--     macht beim nächsten Takt weiter.
--   * Buckets, deren Rohwerte älter als 85 Tage sind, bleiben unberührt: die
--     Retention (90 Tage) kann die Nachbarwerte schon entfernt haben, und ein
--     Bucket aus Teilwerten wäre falsch.
--
-- refresh_device_measurement_rollup(REGCLASS, INTERVAL, TIMESTAMPTZ) bleibt
-- unverändert: die Handkorrekturen (V20261215143100) und die Tests rechnen
-- damit ein festes Fenster, und es ist der Maßstab, an dem der neue Lauf Zeile
-- für Zeile geprüft wird.
--
-- Die Lücke: der Zeiger beginnt vor dem Stillstand (15.12.2026, 14:00 UTC, also
-- vor 15:25 Ortszeit); der erste Lauf holt alles seitdem Eingetroffene nach.
-- Der Job wird hier eingeschaltet: diese Migration ist die Freigabe, sie läuft
-- erst mit dem Release.
-- =============================================================================

-- Der Rest, den der bestehende Teilindex nicht abdeckt: genau sein Komplement.
-- ⚠ Baut über den ganzen Bestand (ein Durchlauf aller Chunks); der Index ist
-- klein, weil fast jede Zeile eine Komponente hat.
CREATE INDEX IF NOT EXISTS idx_device_measurement_sample_eingang_rest
    ON device_measurement_sample (received_at)
    WHERE entity_id IS NULL OR role = 'spiegel';

COMMENT ON INDEX idx_device_measurement_sample_eingang_rest IS
    'VOE-17 B6: Eingangs-Leseweg der Box-Verdichtung für die Zeilen, die idx_device_measurement_sample_eingang '
    'nicht enthält (ohne Komponente oder Spiegel). Das genaue Komplement des Teilindex.';

CREATE TABLE IF NOT EXISTS device_measurement_rollup_lauf (
    stufe        TEXT        PRIMARY KEY CHECK (stufe IN ('5m', '15m')),
    eingang_bis  TIMESTAMPTZ NOT NULL,
    geaendert_am TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE device_measurement_rollup_lauf IS
    'Eingangs-Zeiger der Box-Verdichtung je Stufe: alle Rohwerte mit received_at vor eingang_bis (abzüglich '
    'Überlappung) sind verdichtet. Betriebszustand ohne Mandantenbezug, die App-Rolle sieht ihn nicht.';

INSERT INTO device_measurement_rollup_lauf (stufe, eingang_bis) VALUES
    ('5m',  TIMESTAMPTZ '2026-12-15 14:00:00+00'),
    ('15m', TIMESTAMPTZ '2026-12-15 14:00:00+00')
ON CONFLICT (stufe) DO NOTHING;

REVOKE ALL ON device_measurement_rollup_lauf FROM ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON device_measurement_rollup_lauf TO ${adminDbUser};

CREATE OR REPLACE PROCEDURE refresh_device_measurement_rollup_geaendert(
    p_stufe TEXT, target_table REGCLASS, bucket_width INTERVAL,
    budget INTERVAL DEFAULT INTERVAL '3 minutes',
    scheibe INTERVAL DEFAULT INTERVAL '1 hour',
    stapel INT DEFAULT 5000,
    ueberlappung INTERVAL DEFAULT INTERVAL '15 minutes')
LANGUAGE plpgsql AS $$
DECLARE
  v_start    TIMESTAMPTZ := clock_timestamp();
  v_bis      TIMESTAMPTZ := clock_timestamp();
  v_alt_lock TEXT := current_setting('lock_timeout');
  v_zeiger   TIMESTAMPTZ;
  s_von      TIMESTAMPTZ;
  s_bis      TIMESTAMPTZ;
  v_max      BIGINT;
  v_von      BIGINT;
  v_gesperrt UUID[];
  v_uebersprungen BIGINT;
  v_frueheste TIMESTAMPTZ := clock_timestamp() - INTERVAL '85 days';
BEGIN
  PERFORM set_config('lock_timeout', '10s', false);

  SELECT eingang_bis INTO v_zeiger FROM device_measurement_rollup_lauf WHERE stufe = p_stufe;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'device_measurement_rollup_lauf kennt die Stufe % nicht', p_stufe;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS dm_rollup_schluessel (
    lfd BIGSERIAL, tenant_id UUID NOT NULL, site_id UUID NOT NULL, device_id UUID NOT NULL,
    point_key TEXT NOT NULL, bucket TIMESTAMPTZ NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS dm_rollup_schluessel_uq
    ON dm_rollup_schluessel (tenant_id, site_id, device_id, point_key, bucket);

  s_von := v_zeiger - ueberlappung;
  WHILE s_von < v_bis AND clock_timestamp() < v_start + budget LOOP
    s_bis := LEAST(s_von + scheibe, v_bis);
    TRUNCATE dm_rollup_schluessel RESTART IDENTITY;

    -- Zwei Zweige, je mit dem Prädikat seines Teilindex, damit der Planer ihn wählt.
    INSERT INTO dm_rollup_schluessel (tenant_id, site_id, device_id, point_key, bucket)
    SELECT tenant_id, site_id, device_id, point_key, bucket FROM (
      SELECT tenant_id, site_id, device_id, point_key, time_bucket(bucket_width, time) AS bucket
      FROM device_measurement_sample
      WHERE received_at >= s_von AND received_at < s_bis
        AND entity_id IS NOT NULL AND role IS DISTINCT FROM 'spiegel'
        AND quality = 'good' AND edge_entity_id IS NULL AND time >= v_frueheste
      UNION
      SELECT tenant_id, site_id, device_id, point_key, time_bucket(bucket_width, time)
      FROM device_measurement_sample
      WHERE received_at >= s_von AND received_at < s_bis
        AND (entity_id IS NULL OR role = 'spiegel')
        AND quality = 'good' AND edge_entity_id IS NULL AND time >= v_frueheste
    ) u
    ON CONFLICT DO NOTHING;

    -- Der erste gute Wert nach dem Bucket sieht ein neues prev: sein Bucket zählt mit.
    INSERT INTO dm_rollup_schluessel (tenant_id, site_id, device_id, point_key, bucket)
    SELECT k.tenant_id, k.site_id, k.device_id, k.point_key, time_bucket(bucket_width, n.time)
    FROM dm_rollup_schluessel k
    CROSS JOIN LATERAL (
      SELECT s.time FROM device_measurement_sample s
      WHERE s.device_id = k.device_id AND s.point_key = k.point_key
        AND s.tenant_id = k.tenant_id AND s.site_id = k.site_id
        AND s.time >= k.bucket + bucket_width
        AND s.quality = 'good' AND s.edge_entity_id IS NULL
      ORDER BY s.time, s.edge_sequence LIMIT 1) n
    ON CONFLICT DO NOTHING;

    SELECT COALESCE(max(lfd), 0) INTO v_max FROM dm_rollup_schluessel;
    v_von := 0;
    v_uebersprungen := 0;
    WHILE v_von < v_max LOOP
      v_gesperrt := ARRAY(
        SELECT id FROM tenant
        WHERE id IN (SELECT DISTINCT tenant_id FROM dm_rollup_schluessel
                     WHERE lfd > v_von AND lfd <= v_von + stapel)
        FOR KEY SHARE SKIP LOCKED);

      -- Mandanten, die es noch gibt, die dieser Stapel aber nicht sperren konnte (Löschzug am Zug).
      SELECT v_uebersprungen + count(*) INTO v_uebersprungen FROM tenant t
      WHERE t.id IN (SELECT DISTINCT tenant_id FROM dm_rollup_schluessel
                     WHERE lfd > v_von AND lfd <= v_von + stapel)
        AND NOT (t.id = ANY (v_gesperrt));

      EXECUTE format($q$
        INSERT INTO %s
        WITH k AS (
          SELECT tenant_id, site_id, device_id, point_key, bucket FROM dm_rollup_schluessel
          WHERE lfd > $2 AND lfd <= $3 AND tenant_id = ANY ($4)
        ), roh AS (
          SELECT k.bucket AS grp, s.tenant_id, s.site_id, s.device_id, s.point_key, s.time, s.edge_sequence,
                 s.aggregation_kind, s.long_term_cadence_s, s.catalog_version,
                 COALESCE(s.decoded_numeric, s.raw_numeric) AS num,
                 COALESCE(s.decoded_text, s.raw_text, s.decoded_numeric::text, s.raw_numeric::text) AS txt,
                 FALSE AS vorlauf
          FROM k JOIN device_measurement_sample s
            ON s.device_id = k.device_id AND s.point_key = k.point_key
           AND s.tenant_id = k.tenant_id AND s.site_id = k.site_id
           AND s.time >= k.bucket AND s.time < k.bucket + $1
          WHERE s.quality = 'good' AND s.edge_entity_id IS NULL
          UNION ALL
          SELECT k.bucket, v.tenant_id, v.site_id, v.device_id, v.point_key, v.time, v.edge_sequence,
                 v.aggregation_kind, v.long_term_cadence_s, v.catalog_version,
                 COALESCE(v.decoded_numeric, v.raw_numeric),
                 COALESCE(v.decoded_text, v.raw_text, v.decoded_numeric::text, v.raw_numeric::text),
                 TRUE
          FROM k CROSS JOIN LATERAL (
            SELECT s.tenant_id, s.site_id, s.device_id, s.point_key, s.time, s.edge_sequence,
                   s.aggregation_kind, s.long_term_cadence_s, s.catalog_version,
                   s.decoded_numeric, s.raw_numeric, s.decoded_text, s.raw_text
            FROM device_measurement_sample s
            WHERE s.device_id = k.device_id AND s.point_key = k.point_key
              AND s.tenant_id = k.tenant_id AND s.site_id = k.site_id
              AND s.time < k.bucket AND s.quality = 'good' AND s.edge_entity_id IS NULL
            ORDER BY s.time DESC, s.edge_sequence DESC LIMIT 1) v
        ), ordered AS (
          SELECT roh.*, lag(num) OVER w AS prev_numeric, lag(txt) OVER w AS prev_value
          FROM roh
          WINDOW w AS (PARTITION BY grp, tenant_id, site_id, device_id, point_key ORDER BY time, edge_sequence)
        )
        SELECT time_bucket($1, time), tenant_id, site_id, device_id, point_key,
          aggregation_kind,
          CASE WHEN aggregation_kind IN ('gauge','counter') THEN first(num, time) END,
          CASE WHEN aggregation_kind IN ('gauge','counter') THEN last(num, time) END,
          CASE WHEN aggregation_kind = 'gauge' THEN min(num) END,
          CASE WHEN aggregation_kind = 'gauge' THEN max(num) END,
          CASE WHEN aggregation_kind = 'gauge' THEN avg(num) END,
          CASE WHEN aggregation_kind = 'counter' THEN
            sum(CASE WHEN prev_numeric IS NULL THEN 0
                     WHEN num >= prev_numeric THEN num - prev_numeric ELSE 0 END) END,
          count(*) FILTER (WHERE aggregation_kind = 'counter' AND prev_numeric IS NOT NULL
                        AND num < prev_numeric),
          CASE WHEN aggregation_kind IN ('state','event','bitfield','text') THEN first(txt, time) END,
          CASE WHEN aggregation_kind IN ('state','event','bitfield','text') THEN last(txt, time) END,
          count(*) FILTER (WHERE aggregation_kind IN ('state','event','bitfield','text')
                                   AND prev_value IS DISTINCT FROM txt),
          count(*), last(catalog_version, time)
        FROM ordered
        WHERE NOT vorlauf
          AND (long_term_cadence_s = EXTRACT(EPOCH FROM $1)::int
               OR aggregation_kind IN ('state','event','bitfield','text'))
        GROUP BY 1,2,3,4,5,6
        ON CONFLICT (tenant_id,site_id,device_id,point_key,bucket) DO UPDATE SET
          aggregation_kind=EXCLUDED.aggregation_kind,
          first_numeric=EXCLUDED.first_numeric,last_numeric=EXCLUDED.last_numeric,
          min_numeric=EXCLUDED.min_numeric,max_numeric=EXCLUDED.max_numeric,
          avg_numeric=EXCLUDED.avg_numeric,positive_delta=EXCLUDED.positive_delta,
          counter_reset_count=EXCLUDED.counter_reset_count,first_text=EXCLUDED.first_text,
          last_text=EXCLUDED.last_text,change_count=EXCLUDED.change_count,
          sample_count=EXCLUDED.sample_count,catalog_version=EXCLUDED.catalog_version
      $q$, target_table) USING bucket_width, v_von, v_von + stapel, v_gesperrt;

      COMMIT;
      v_von := v_von + stapel;
    END LOOP;

    IF v_uebersprungen > 0 THEN
      -- Ein Löschzug hält einen Mandanten dieser Scheibe: Zeiger nicht über sie hinaus, nächster Lauf.
      RAISE NOTICE 'Box-Verdichtung %: Scheibe ab % wartet auf einen Löschzug', p_stufe, s_von;
      EXIT;
    END IF;

    UPDATE device_measurement_rollup_lauf SET eingang_bis = s_bis, geaendert_am = now()
    WHERE stufe = p_stufe AND eingang_bis < s_bis;
    COMMIT;
    s_von := s_bis;
  END LOOP;

  TRUNCATE dm_rollup_schluessel;
  PERFORM set_config('lock_timeout', v_alt_lock, false);
END $$;

COMMENT ON PROCEDURE refresh_device_measurement_rollup_geaendert(TEXT, REGCLASS, INTERVAL, INTERVAL, INTERVAL, INT, INTERVAL) IS
  'Box-Verdichtung nur für Buckets mit seit dem Zeiger eingetroffenen Rohwerten (VOE-17 B6); Ergebnis Zeile für '
  'Zeile wie refresh_device_measurement_rollup, Mandantenschutz wie V20260926004700, je Stapel ein COMMIT.';

CREATE OR REPLACE PROCEDURE device_measurement_rollup_job(job_id INT, config JSONB)
LANGUAGE plpgsql AS $$
BEGIN
  CALL refresh_device_measurement_rollup_geaendert('5m', 'device_measurement_rollup_5m', INTERVAL '5 minutes');
  COMMIT;
  CALL refresh_device_measurement_rollup_geaendert('15m', 'device_measurement_rollup_15m', INTERVAL '15 minutes');
END $$;

-- Die Freigabe: der Job war von Hand angehalten. max_runtime ist die harte Grenze je Lauf.
DO $$
DECLARE j INT;
BEGIN
  FOR j IN SELECT job_id FROM timescaledb_information.jobs WHERE proc_name = 'device_measurement_rollup_job' LOOP
    PERFORM alter_job(j, scheduled => TRUE, max_runtime => INTERVAL '10 minutes');
  END LOOP;
END $$;
