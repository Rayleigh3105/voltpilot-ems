-- =============================================================================
-- V20261229100000 - Strings: Strom und Spannung getrennt. Regeln:
-- docs/contracts/v2/string-befund.md.
-- -----------------------------------------------------------------------------
-- string_tag    strom und spannung je Messeingang, Summen über dieselben Fenster
--               wie energie. NULL = vor dieser Version gerechnet; der Dienst
--               ergänzt solche Tage, solange die Rohwerte reichen.
-- string_befund Vier Arten statt zwei: offen, kurzschluss, strom, spannung.
--               basis = die gelernten Anteile von Strom bzw. Spannung, gegen die
--               ein Hinweis geöffnet wurde (NULL bei einem Ausfall).
-- =============================================================================

ALTER TABLE string_tag ADD COLUMN IF NOT EXISTS strom JSONB;
ALTER TABLE string_tag ADD COLUMN IF NOT EXISTS spannung JSONB;

ALTER TABLE string_befund ADD COLUMN IF NOT EXISTS basis JSONB;
ALTER TABLE string_befund DROP CONSTRAINT IF EXISTS string_befund_art_chk;

-- Ein offener alter Hinweis "schwach" endet hier: ohne basis könnte der Dienst ihn nie schließen. Besteht die
-- Ursache fort, öffnet er sich nach drei Sonnentagen mit den neuen Regeln wieder.
UPDATE string_befund SET zustand = 'behoben', behoben_am = now() WHERE art = 'schwach' AND zustand = 'offen';
UPDATE string_befund SET art = 'strom' WHERE art = 'schwach';
UPDATE string_befund SET art = 'offen' WHERE art = 'tot';

ALTER TABLE string_befund ADD CONSTRAINT string_befund_art_chk
    CHECK (art IN ('offen', 'kurzschluss', 'strom', 'spannung'));
