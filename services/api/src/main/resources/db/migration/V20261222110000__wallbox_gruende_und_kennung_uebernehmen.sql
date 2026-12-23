-- =============================================================================
-- V20261222110000 - Gruende der Wallbox im Portal und "Ja, uebernehmen"
-- (VOE-261, Teil p-api-daten).
-- -----------------------------------------------------------------------------
-- Additive Spalten, kein neuer Speicher, keine neue Tabelle:
--  * device_charge_point.note_code: das Maschinenwort neben dem Satz `note`
--    (Vertrag ocpp-chargers-gruende.md); null = aeltere Box oder kein Satz.
--  * device_charge_connector.need_kw: die Ueberschussleistung, ab der "Nur
--    Sonnenstrom" den Stecker starten darf; null = nicht gemeldet (nie 0).
--  * site_charge_point_allowlist.uebernimmt_entity_id: die Komponente einer
--    vorhandenen Wallbox, die diese Kennung uebernimmt. Meldet sich die Kennung
--    zum ersten Mal, bindet der Zuhoerer sie daran, statt eine neue Komponente
--    zu komponieren - Name, Verlauf und Einstellungen bleiben bei der Wallbox.
--  * site_charge_point_allowlist.frueher_kennungen: die Kennungen, die diese
--    Wallbox vor "Ja, uebernehmen" trug. Ladungen und OCPP-Journal bleiben
--    unveraendert unter der alten Kennung; das Portal listet sie je Wallbox
--    unter der aktuellen und den frueheren Kennungen.
-- Die Tabellen tragen RLS und FORCE seit ihrer Anlage; Rechte der App-Rolle
-- gelten spaltenunabhaengig.
-- =============================================================================

ALTER TABLE device_charge_point
    ADD COLUMN IF NOT EXISTS note_code TEXT;

ALTER TABLE device_charge_connector
    ADD COLUMN IF NOT EXISTS need_kw DOUBLE PRECISION;

ALTER TABLE site_charge_point_allowlist
    ADD COLUMN IF NOT EXISTS uebernimmt_entity_id UUID;

ALTER TABLE site_charge_point_allowlist
    ADD COLUMN IF NOT EXISTS frueher_kennungen TEXT[] NOT NULL DEFAULT '{}';
