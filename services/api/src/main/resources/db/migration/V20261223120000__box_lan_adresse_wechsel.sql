-- =============================================================================
-- V20261223120000 - Die LAN-Adresse einer Box hat gewechselt (Audit VOE-258 W-17).
-- -----------------------------------------------------------------------------
-- Eine Wallbox kennt die Adresse ihrer Box (OCPP-Server) und findet sie nicht
-- mehr, wenn der Router der Box eine andere gibt. Bisher blieb davon nur die
-- neue Adresse stehen; der Wechsel war nirgends zu sehen.
--
-- Zwei additive Spalten an der Box, kein neuer Speicher:
--  * lan_host_vorher: die Adresse vor dem letzten Wechsel; null = nie gewechselt.
--  * lan_host_gewechselt_am: wann die Cloud den Wechsel zuerst sah.
-- Eine erste Meldung ist kein Wechsel; nur eine andere Adresse als die bekannte.
-- =============================================================================

ALTER TABLE device ADD COLUMN IF NOT EXISTS lan_host_vorher TEXT;
ALTER TABLE device ADD COLUMN IF NOT EXISTS lan_host_gewechselt_am TIMESTAMPTZ;
