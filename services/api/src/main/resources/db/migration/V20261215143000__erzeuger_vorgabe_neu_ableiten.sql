-- =============================================================================
-- V20261215143000 - erzeuger_vorgabe_lauf.neu_ableiten: eine Anlagensteuerung
--                   von vorn ableiten lassen
-- -----------------------------------------------------------------------------
-- Der Vorgaben-Läufer (VorgabenLaeufer, UEMS EZ-7) leitet je Anlagensteuerung nur
-- vorwärts ab, ab seinem Stand (verarbeitet_bis + Zustand als JSON). Werden
-- Rohwerte im Nachhinein berichtigt (erste Nutzung: V20261215143100, Engelhardt
-- 10.-14.12.2026), müssen die Vorgaben derselben Steuerung neu abgeleitet werden:
-- ihre Ist-Mittel und die geschätzte Energie stammen aus den alten Werten.
--
-- Eine Datenmigration kann das nicht selbst tun (die Ableitung lebt in Java) und
-- darf den Stand auch nicht einfach löschen: Während des Rollouts läuft der alte
-- api-Pod weiter (docs/deploy.md, „Wellen halten keine alten Pods an“). Ohne
-- Stand finge er bei der Einrichtung an und leitete mit seinen Regeln ab.
--
-- Darum ein Merker, den nur der neue Läufer kennt:
--   * Wer neu ableiten lassen will, setzt neu_ableiten = true und
--     verarbeitet_bis = 'infinity' (unter der Sperre des Läufers,
--     pg_advisory_xact_lock(hashtextextended('erzeuger_vorgabe:' || geraet_id, 0))).
--     Ein alter Läufer findet nach 'infinity' keine Probe und tut nichts.
--   * Der neue Läufer verwirft unter derselben Sperre Vorgaben, Lücken und Stand
--     dieser Steuerung und leitet sie in EINER Transaktion von der Einrichtung bis
--     jetzt ab. Der neue Stand entsteht als neue Zeile, also mit neu_ableiten =
--     false; die Laufzeitrolle braucht dafür kein UPDATE-Recht auf die Spalte
--     (DELETE und INSERT hat sie seit V20261022013700).
--
-- Additiv: der alte Code liest und schreibt die Spalte nicht. Wiederholbar.
-- =============================================================================
ALTER TABLE erzeuger_vorgabe_lauf ADD COLUMN IF NOT EXISTS neu_ableiten BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN erzeuger_vorgabe_lauf.neu_ableiten IS
    'true = der Läufer verwirft Vorgaben, Lücken und Stand dieser Steuerung und leitet sie von der Einrichtung '
    'an neu ab (V20261215143000). Wer es setzt, setzt verarbeitet_bis = ''infinity'', damit ein alter Läufer stillsteht.';
