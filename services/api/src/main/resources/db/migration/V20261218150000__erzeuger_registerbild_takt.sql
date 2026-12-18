-- =============================================================================
-- Erzeuger-Registerbild: der Takt-Vorschlag des Katalogs sinkt (Katalogstand
-- 2026.12.18.1) - und der Bestand zieht nach.
--
-- WARUM: `cadence_s` einer Auswahl ist der LÄNGSTE Abstand zweier gesendeter
-- Werte (Melde-Regel der Box), nicht der Lesetakt. Mit 5 s wirkte das Totband
-- nie: die Box schickte jedes Bild alle 5 s, obwohl fast alle Punkte stehen.
-- Neu: schnelle Größen und Zustände 60 s, Zähler, „seit" und Kopf 300 s. Gelesen
-- wird weiter alle 5 s; geschickt wird bei Änderung, spätestens nach `cadence_s`.
--
-- WAS DIESE MIGRATION ANFASST - nur Zahlen, die genau der ALTE Vorschlag sind
-- (5 s bei schnell/zustand, 60 s bei Zähler/Kopf). Eine Zahl, die jemand anders
-- gewählt hat, bleibt.
--   1. device_measurement_selection: die Kadenz der eingeschalteten Zeilen.
--      Die Box bekommt die neue Zahl nur mit einer NEUEN Revision (sie liest den
--      Soll-Stand je Revision), darum bekommt jede betroffene Box genau eine:
--      die geänderten Zeilen tragen sie, EIN selection_requested-Ereignis (der
--      Schlüssel (device_id, desired_revision, event_kind) erlaubt eines je
--      Revision) liefert sie aus, der MeasurementConfigReconciler schickt sie.
--      Das ist eine Konfiguration, kein Release: der Takt ist ein Feld der
--      Nachricht, die jede Box-Fassung schon versteht.
--   2. quelle_kadenz (UEMS AP-07 IP-10): die Kette Fassung -> Auswahl -> Katalog
--      -> 300 s hält die 5 s sonst fest, und der Lückenmelder erwartet dann eine
--      Zahl alle 5 s (Lücke ab 2 x Kadenz = 10 s) von einer Box, die nur noch
--      bei Änderung und alle 60 s sendet. Eine Fassung wird nie umgeschrieben
--      (Trigger quelle_kadenz_nur_verkuerzen): die offene Fassung der Herkunft
--      `bestand` (die VoltPilot selbst aus der Auswahl übernahm) endet zur vollen
--      Minute der Migration, die neue gilt AB DA - die Vergangenheit behält ihre
--      alte Erwartung. Von Hand eingetragene Fassungen (`eintrag`) bleiben: sie
--      sind eine Entscheidung eines Menschen.
--
-- Die Punkt-Namen kommen in zwei Formen vor (Vorlage `erzeuger.te[*].x` und
-- konkret `erzeuger.te[2].x`); beide werden gleich behandelt.
-- Wiederholbar: nach dem ersten Lauf trifft kein Alt-Wert mehr zu.
-- =============================================================================

CREATE TEMPORARY TABLE erzeuger_takt (
    punkt TEXT    NOT NULL,
    alt_s INTEGER NOT NULL,
    neu_s INTEGER NOT NULL,
    PRIMARY KEY (punkt, alt_s)
) ON COMMIT DROP;

INSERT INTO erzeuger_takt (punkt, alt_s, neu_s) VALUES
    -- Kopf und Zähler: 60 -> 300 s
    ('erzeuger.kopf.te_anzahl',     60, 300),
    ('erzeuger.kopf.programmstand', 60, 300),
    ('erzeuger.kopf.steuerung_id',  60, 300),
    ('erzeuger.kopf.anlagenart',    60, 300),
    ('erzeuger.nb.n_seit_s',        60, 300),
    ('erzeuger.nb.n_zaehler',       60, 300),
    ('erzeuger.dv.d_seit_s',        60, 300),
    ('erzeuger.dv.d_zaehler',       60, 300),
    ('erzeuger.te[*].t_e',          60, 300),
    -- "seit" nannte der alte Katalog mit 5 s (nicht 60 s): so steht es in jeder automatisch gewählten Auswahl
    ('erzeuger.nb.n_seit_s',         5, 300),
    ('erzeuger.dv.d_seit_s',         5, 300),
    -- schnelle Größen und Zustände: 5 -> 60 s (p_installiert_kw, n_kanal, d_kanal, t_art, t_nenn_kw hatten
    -- schon 60 s und behalten sie)
    ('erzeuger.a.a_gueltig',           5, 60),
    ('erzeuger.a.a_alter_s',           5, 60),
    ('erzeuger.a.p_nvp_w',             5, 60),
    ('erzeuger.a.p_erzeugung_w',       5, 60),
    ('erzeuger.a.anlage_zustand',      5, 60),
    ('erzeuger.a.a_bits',              5, 60),
    ('erzeuger.a.speicher_fuellstand', 5, 60),
    ('erzeuger.nb.n_bits',             5, 60),
    ('erzeuger.nb.n_p_prozent',        5, 60),
    ('erzeuger.nb.n_cosphi',           5, 60),
    ('erzeuger.dv.d_bits',             5, 60),
    ('erzeuger.dv.d_soll_w',           5, 60),
    ('erzeuger.wirkung.quelle_p',      5, 60),
    ('erzeuger.wirkung.s_bits',        5, 60),
    ('erzeuger.wirkung.p_grenze_w',    5, 60),
    ('erzeuger.te[*].t_zustand',       5, 60),
    ('erzeuger.te[*].t_bits',          5, 60),
    ('erzeuger.te[*].t_p_ist_w',       5, 60),
    ('erzeuger.te[*].t_p_soll_w',      5, 60);

-- 1. Die Auswahl: je Box eine neue Revision, wenn mindestens eine Zeile nachzieht.
DO $$
DECLARE
    box        RECORD;
    revision   BIGINT;
    anker      RECORD;
BEGIN
    FOR box IN
        SELECT DISTINCT s.tenant_id, s.site_id, s.device_id
          FROM device_measurement_selection s
          JOIN device d ON d.id = s.device_id
          JOIN erzeuger_takt t
            ON t.punkt = regexp_replace(s.point_key, '\[[0-9]+\]', '[*]')
           AND t.alt_s = s.cadence_s
         WHERE s.enabled AND d.ausgebaut_am IS NULL
         ORDER BY s.device_id
    LOOP
        revision := GREATEST(
            COALESCE((SELECT max(desired_revision) FROM device_measurement_selection
                       WHERE device_id = box.device_id), 0),
            COALESCE((SELECT max(desired_revision) FROM device_measurement_selection_event
                       WHERE device_id = box.device_id), 0)) + 1;

        UPDATE device_measurement_selection s
           SET cadence_s = t.neu_s,
               desired_revision = revision,
               changed_by = 'system:erzeuger-registerbild-takt',
               changed_by_name = 'VoltPilot: Takt des Erzeuger-Registerbilds',
               changed_at = now(),
               apply_status = 'pending_edge',
               apply_reason = NULL,
               applied_at = NULL
          FROM erzeuger_takt t
         WHERE s.device_id = box.device_id AND s.enabled
           AND t.punkt = regexp_replace(s.point_key, '\[[0-9]+\]', '[*]')
           AND t.alt_s = s.cadence_s;

        -- Der Anker: die erste geänderte Zeile trägt das EINE Ereignis dieser Revision.
        SELECT * INTO anker FROM device_measurement_selection
         WHERE device_id = box.device_id AND desired_revision = revision
         ORDER BY point_key, entity_id LIMIT 1;

        INSERT INTO device_measurement_selection_event (tenant_id, site_id, device_id, entity_id, point_key,
                desired_revision, event_kind, idempotency_key, requested_at, requested_enabled,
                requested_cadence_s, enabled_at, disabled_at, catalog_version, actor, actor_name,
                apply_status, apply_reason, applied_at, custom_definition, retention_class,
                raw_retention_days, long_term_cadence_s, long_term_strategy)
        VALUES (anker.tenant_id, anker.site_id, anker.device_id, anker.entity_id, anker.point_key,
                revision, 'selection_requested',
                md5('erzeuger-registerbild-takt:' || box.device_id || ':' || revision)::uuid, now(), true,
                anker.cadence_s, anker.enabled_at, NULL, anker.catalog_version,
                'system:erzeuger-registerbild-takt', 'VoltPilot: Takt des Erzeuger-Registerbilds',
                'pending_edge', 'Katalogstand 2026.12.18.1: Registerbild nur bei Änderung, spätestens nach 60 s',
                NULL, anker.custom_definition, anker.retention_class, anker.raw_retention_days,
                anker.long_term_cadence_s, anker.long_term_strategy);
    END LOOP;
END
$$;

-- 2. Die Fassungen der Herkunft `bestand`: die offene endet zur vollen Minute, die neue gilt ab da.
DO $$
DECLARE
    schnitt TIMESTAMPTZ := date_trunc('minute', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    alt     RECORD;
BEGIN
    FOR alt IN
        SELECT k.id, k.tenant_id, k.messstelle_quelle_id, t.neu_s
          FROM quelle_kadenz k
          JOIN messstelle_quelle q ON q.id = k.messstelle_quelle_id AND q.tenant_id = k.tenant_id
          JOIN erzeuger_takt t
            ON t.punkt = regexp_replace(q.kanal, '\[[0-9]+\]', '[*]')
           AND t.alt_s = k.erwartet_s
         WHERE k.herkunft = 'bestand' AND k.gueltig_bis IS NULL AND k.gueltig_ab < schnitt
           AND (q.gueltig_bis IS NULL OR q.gueltig_bis > schnitt)
         ORDER BY k.id
    LOOP
        UPDATE quelle_kadenz SET gueltig_bis = schnitt WHERE id = alt.id;
        INSERT INTO quelle_kadenz (tenant_id, messstelle_quelle_id, erwartet_s, herkunft, gueltig_ab,
                                   rueckwirkend, actor_name, actor_art)
        VALUES (alt.tenant_id, alt.messstelle_quelle_id, alt.neu_s, 'bestand', schnitt, false,
                'VoltPilot', 'voltpilot');
    END LOOP;
END
$$;
