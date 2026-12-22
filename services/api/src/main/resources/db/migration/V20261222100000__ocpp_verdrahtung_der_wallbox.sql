-- =============================================================================
-- V20261222100000 - Die Verdrahtung gehoert zur WALLBOX, nicht zur Kennung
-- (Audit VOE-258 S1).
-- -----------------------------------------------------------------------------
-- ocpp_control.electrical ist je Kennung geschluesselt. Wer eine Saeule
-- zuruecknahm und unter neuer Kennung wieder eintrug, liess die Verdrahtung an
-- der alten zurueck; die neue blieb fuer immer unverdrahtet.
--
-- Zwei additive Spalten, kein neuer Speicher:
--  * device_charge_point.serial: die Seriennummer, die die Saeule selbst meldet
--    (BootNotification). Nur zum WIEDERERKENNEN derselben Wallbox, nie eine
--    Entscheidung auf dem Geraet (herstellerneutral).
--  * site_charge_point_allowlist.removed_*: der Grabstein einer zurueckgenommenen
--    Kennung merkt sich, was sie hatte (Hersteller, Seriennummer, ihre
--    Verdrahtung samt Phasengrenzen), damit dieselbe Wallbox unter neuer
--    Kennung sie wiederbekommt. Der Grabstein ist ohnehin mandantengebunden
--    und im Loeschzug des Mandanten; es entsteht keine neue Tabelle.
-- =============================================================================

ALTER TABLE device_charge_point
    ADD COLUMN IF NOT EXISTS serial TEXT;

ALTER TABLE site_charge_point_allowlist
    ADD COLUMN IF NOT EXISTS removed_vendor TEXT,
    ADD COLUMN IF NOT EXISTS removed_serial TEXT,
    ADD COLUMN IF NOT EXISTS removed_wiring JSONB;

-- Der Herzschlag fragt je Anlage, ob es etwas zu uebernehmen gibt.
CREATE INDEX IF NOT EXISTS idx_site_charge_point_allowlist_removed_wiring
    ON site_charge_point_allowlist (site_id)
    WHERE removed_wiring IS NOT NULL;
