-- =============================================================================
-- V20261224110000 - Biogas-Befunde Druck, Fackel und Gasqualität (VOE-293 Teil biogas-befunde). ADDITIV.
-- -----------------------------------------------------------------------------
-- biogas_befund (V20261223130000) bekommt vier Arten und die Zahlen, die ihre Meldung nennt:
--   art           'ueberdruck' / 'unterdruck'  die Anlage meldet das Signal (sofort, Dringend)
--                 'fackel'                      die Fackel brennt länger als 5 Minuten (Warnung)
--                 'gasqualitaet'                Schwefelwasserstoff über der Motorgrenze, Methan oder Sauerstoff außerhalb
--   druck_mbar    Druck im Gasspeicher in der letzten Bewertung (nur wenn die Anlage ihn gültig meldet); NULL = unbekannt, nie 0.
--   fackel_stunden Zählerstand der Fackelstunden in der letzten Bewertung; NULL = unbekannt, nie 0.
--   methan_pct, sauerstoff_pct, h2s_ppm  die Werte der Analyse; h2s_grenze_ppm die eingetragene Motorgrenze dazu.
--   gruende       welche Werte außerhalb stehen: kommagetrennt aus h2s, methan, sauerstoff.
-- geraet.biogas_h2s_grenze_ppm: die Motorgrenze für Schwefelwasserstoff der Anlagensteuerung, vom Betreiber eingetragen;
-- NULL = nicht eingetragen, dann bewertet VoltPilot den Schwefelwasserstoff nicht.
-- Die CHECK-Erweiterung baut auf dem Stand von V20261223130000 auf. Keine neue Tabelle: Rechte und RLS gelten weiter.
-- =============================================================================

ALTER TABLE biogas_befund DROP CONSTRAINT IF EXISTS biogas_befund_art_chk;
ALTER TABLE biogas_befund ADD CONSTRAINT biogas_befund_art_chk CHECK (art IN ('motor_steht', 'motor_steht_ohne_grund',
    'gasspeicher_voll', 'gasspeicher_fast_leer', 'sammelstoerung', 'ueberdruck', 'unterdruck', 'fackel',
    'gasqualitaet'));

ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS druck_mbar      NUMERIC(8,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS fackel_stunden  NUMERIC(10,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS methan_pct      NUMERIC(5,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS sauerstoff_pct  NUMERIC(5,2);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS h2s_ppm         NUMERIC(8,1);
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS h2s_grenze_ppm  INTEGER;
ALTER TABLE biogas_befund ADD COLUMN IF NOT EXISTS gruende         TEXT;

ALTER TABLE geraet ADD COLUMN IF NOT EXISTS biogas_h2s_grenze_ppm INTEGER;
ALTER TABLE geraet DROP CONSTRAINT IF EXISTS geraet_biogas_h2s_grenze_chk;
ALTER TABLE geraet ADD CONSTRAINT geraet_biogas_h2s_grenze_chk
    CHECK (biogas_h2s_grenze_ppm IS NULL OR biogas_h2s_grenze_ppm BETWEEN 1 AND 100000);
