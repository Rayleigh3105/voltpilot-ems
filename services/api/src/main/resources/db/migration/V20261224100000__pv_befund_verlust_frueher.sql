-- =============================================================================
-- V20261224100000 - pv_befund.verlust_frueher_kwh: der Verlust eines Befunds
-- vor der Nichts-Strecke, die seine letzte Bewertung bestätigte. ADDITIV (nur
-- neue Spalte mit Vorgabe).
-- -----------------------------------------------------------------------------
-- Der PV-Befund-Dienst zählt je Lauf nur die Nichts-Strecke des Tages bis zum
-- Lauf. Eine Strecke endet über Nacht und an Fenstern mit zu kleiner Erwartung
-- (Wolke), der Befund bleibt dabei offen. Damit `verlust_kwh` trotzdem hält,
-- was V20261223110000 festlegt (erwartete minus gemessene Energie seit
-- `seit`), wird beim ersten Bestätigen einer neuen Strecke der bisherige
-- `verlust_kwh` zu `verlust_frueher_kwh`; `verlust_kwh` ist danach diese
-- Spalte plus der Verlust der Strecke.
-- 0 für einen Befund mit nur einer Strecke und für `unter_erwartung` (dort ist
-- der Verlust das Fenster des Anlagen-Checks).
-- Datums-Version ÜBER dem höchsten ausgelieferten Stand (V20261223130000).
-- =============================================================================

ALTER TABLE pv_befund ADD COLUMN IF NOT EXISTS verlust_frueher_kwh NUMERIC(12,3) NOT NULL DEFAULT 0;
