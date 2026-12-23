-- =============================================================================
-- V20261223090000 - Meldungen verlässlich: Vertretung je Überwachung, Installateur als externer Empfänger
-- -----------------------------------------------------------------------------
-- Eine dringende Meldung, die nach der Frist niemand als gesehen markiert hat, geht einmal an die
-- Vertretung ihrer Überwachung. Beides ist je Überwachung einstellbar:
--   ueberwachung.vertretung          wie `empfaenger`: [{"person": "<sub>"}, {"rolle": "<code>"}]; NULL = keine Vertretung
--   ueberwachung.vertretung_nach_s   Frist in Sekunden ab Auslösung; Vorgabe 30 Minuten
--   alarm.vertretung_am              wann die Meldung an die Vertretung ging (höchstens einmal je Meldung)
-- Ein Installateur ist als externer Empfänger wählbar (Konto der Art Partner mit Zugriff am Standort). Er geht
-- durch denselben Bestätigungsweg wie jede Adresse; die Zeile merkt sich, WER gewählt wurde, damit die Meldung
-- „Solartechnik Huber“ zeigen kann statt einer Adresse:
--   ueberwachung_externer_empfaenger.installateur_sub    Kennung des Partner-Kontos, sonst NULL
--   ueberwachung_externer_empfaenger.bezeichnung         Anzeigename zur Wahlzeit, sonst NULL
-- Keine neue Tabelle, kein neues Recht: die Spalten liegen auf Tabellen mit RLS und Rechten.
-- =============================================================================

ALTER TABLE ueberwachung ADD COLUMN IF NOT EXISTS vertretung JSONB;
ALTER TABLE ueberwachung ADD COLUMN IF NOT EXISTS vertretung_nach_s INTEGER NOT NULL DEFAULT 1800;
ALTER TABLE ueberwachung ADD CONSTRAINT ueberwachung_vertretung_nach_chk
    CHECK (vertretung_nach_s BETWEEN 300 AND 86400);
ALTER TABLE ueberwachung ADD CONSTRAINT ueberwachung_vertretung_form_chk
    CHECK (vertretung IS NULL OR jsonb_typeof(vertretung) = 'array');

ALTER TABLE alarm ADD COLUMN IF NOT EXISTS vertretung_am TIMESTAMPTZ;

ALTER TABLE ueberwachung_externer_empfaenger ADD COLUMN IF NOT EXISTS installateur_sub TEXT;
ALTER TABLE ueberwachung_externer_empfaenger ADD COLUMN IF NOT EXISTS bezeichnung TEXT;
ALTER TABLE ueberwachung_externer_empfaenger ADD CONSTRAINT ueb_ext_empf_bezeichnung_chk
    CHECK (bezeichnung IS NULL OR btrim(bezeichnung) <> '');

COMMENT ON COLUMN ueberwachung.vertretung IS
    'Wer eine dringende Meldung nach vertretung_nach_s ohne Gesehen bekommt; Form wie empfaenger; NULL = keine Vertretung.';
COMMENT ON COLUMN ueberwachung.vertretung_nach_s IS
    'Frist in Sekunden ab Auslösung, nach der eine dringende, ungesehene Meldung an die Vertretung geht (300 bis 86400).';
COMMENT ON COLUMN alarm.vertretung_am IS
    'Zeitpunkt, an dem die Meldung an die Vertretung ging; höchstens einmal je Meldung.';
COMMENT ON COLUMN ueberwachung_externer_empfaenger.installateur_sub IS
    'Kennung des Partner-Kontos, wenn der Empfänger ein gewählter Installateur ist; sonst NULL (freie Adresse).';
