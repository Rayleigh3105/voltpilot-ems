-- =============================================================================
-- V20261229100000 - Strings: Strom und Spannung getrennt. Regeln:
-- docs/contracts/v2/string-befund.md.
-- -----------------------------------------------------------------------------
-- string_tag    strom und spannung je Messeingang, Summen über dieselben Fenster
--               wie energie. NULL = vor dieser Version gerechnet; der Dienst
--               ergänzt solche Tage, solange die Rohwerte reichen.
-- string_befund Vier Arten statt zwei: offen, kurzschluss, strom, spannung.
--               strom_anteile und spannung_anteile = die beim Öffnen gelernten
--               Anteile von Strom und Spannung.
-- =============================================================================

ALTER TABLE string_tag ADD COLUMN IF NOT EXISTS strom JSONB;
ALTER TABLE string_tag ADD COLUMN IF NOT EXISTS spannung JSONB;

ALTER TABLE string_befund ADD COLUMN IF NOT EXISTS strom_anteile JSONB;
ALTER TABLE string_befund ADD COLUMN IF NOT EXISTS spannung_anteile JSONB;
ALTER TABLE string_befund DROP CONSTRAINT IF EXISTS string_befund_art_chk;

-- Ein offener alter Hinweis "schwach" endet hier: ohne gelernte Stromanteile könnte der Dienst ihn nie schließen.
-- Besteht die Ursache fort, öffnet ihn der Lauf aus den nachgerechneten Tagen wieder.
-- Seine Meldung endet vorher still wie bei ruhenden Regeln: ohne das meldete die Überwachung "liefert wieder",
-- obwohl sich am String nichts geändert hat. Hat die Anlage zugleich einen toten String, bleibt sie stehen.
WITH still AS (
    SELECT DISTINCT tenant_id, 'anlage:' || site_id AS bezug FROM string_befund s
     WHERE art = 'schwach' AND zustand = 'offen' AND NOT EXISTS (SELECT 1 FROM string_befund t
           WHERE t.site_id = s.site_id AND t.art = 'tot' AND t.zustand = 'offen')
), ende AS (
    UPDATE alarm a SET zustand = 'erledigt', erledigt_am = now(), erledigt_durch = 'regel_geaendert'
      FROM still s WHERE a.tenant_id = s.tenant_id AND a.bezug_kennung = s.bezug
       AND a.wertart = 'pv.string_auffaellig' AND a.zustand <> 'erledigt'
 RETURNING a.tenant_id, a.id
), verlauf AS (
    INSERT INTO alarm_verlauf (tenant_id, alarm_id, art, wer, text)
    SELECT tenant_id, id, 'erledigt', 'system', 'erledigt (Regeln geändert)' FROM ende
)
DELETE FROM ueberwachung_instanz i USING ueberwachung u, still s
 WHERE u.tenant_id = i.tenant_id AND u.id = i.ueberwachung_id AND u.wertart = 'pv.string_auffaellig'
   AND i.tenant_id = s.tenant_id AND i.bezug_kennung = s.bezug;

UPDATE string_befund SET zustand = 'behoben', behoben_am = now() WHERE art = 'schwach' AND zustand = 'offen';
UPDATE string_befund SET art = 'strom' WHERE art = 'schwach';
UPDATE string_befund SET art = 'offen' WHERE art = 'tot';

ALTER TABLE string_befund ADD CONSTRAINT string_befund_art_chk
    CHECK (art IN ('offen', 'kurzschluss', 'strom', 'spannung'));
