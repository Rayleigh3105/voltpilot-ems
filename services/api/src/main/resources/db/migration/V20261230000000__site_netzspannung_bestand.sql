-- Anlagen von vorher bekommen die Spannungspunkte erst mit VOLTPILOT_NETZSPANNUNG_BESTAND (netzspannung-v1.md).
-- Spalte mit TRUE anlegen und danach die Vorgabe drehen: so braucht es kein UPDATE unter FORCE RLS.
ALTER TABLE site ADD COLUMN netzspannung_bestand BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE site ALTER COLUMN netzspannung_bestand SET DEFAULT FALSE;
