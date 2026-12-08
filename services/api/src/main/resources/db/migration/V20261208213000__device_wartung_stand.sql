-- Tunnel-Gesundheit ehrlich melden (Auftrag a, Seegmüller edge-cyhchfr 07.12.2026):
-- Was die Box selbst über ihren Schlüssel-Abholer der Fernwartung meldet
-- (Herzschlag, Block network.wartung; edge-light/openwrt/files/usr/libexec/
-- vp-wartung/schluessel-holen.sh legt es unter /tmp/vp-wartung ab). Additiv
-- auf `device`, wie `link_kind`/`signal_dbm` (V20261114120000): ein
-- Betriebsfakt genau EINES Geräts, je Herzschlag ersetzt, ohne Verlauf.
--
--   wartung_gemeldet_am   wann die API den letzten Herzschlag MIT diesem Block
--                         angenommen hat (Uhr der API). NULL = die Box meldet
--                         es nicht (Docker-Box, Edge Industrie, älteres
--                         Programm) - NIE „gestört".
--   wartung_antwort_am    letzte gültige Antwort des Wartungsservers an den
--                         Abholer, umgerechnet mit der Uhr der API
--                         (angenommen − antwort_vor_s). NULL bei gesetztem
--                         wartung_gemeldet_am = seit dem Start der Box keine.
--   wartung_box_start_am  Start der Box (angenommen − laufzeit_s): die
--                         Untergrenze für „seit dem Start keine Antwort".
--   wartung_grund         Grund des Abholers, warum die letzte Anfrage ohne
--                         gültige Antwort blieb; NULL = die letzte gelang.
--
-- Nur Anzeige: Der Soll-Stand der Fernwartung liest nichts davon.
ALTER TABLE device ADD COLUMN IF NOT EXISTS wartung_gemeldet_am TIMESTAMPTZ;
ALTER TABLE device ADD COLUMN IF NOT EXISTS wartung_antwort_am TIMESTAMPTZ;
ALTER TABLE device ADD COLUMN IF NOT EXISTS wartung_box_start_am TIMESTAMPTZ;
ALTER TABLE device ADD COLUMN IF NOT EXISTS wartung_grund TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'device_wartung_grund_laenge_check'
    ) THEN
        ALTER TABLE device ADD CONSTRAINT device_wartung_grund_laenge_check
            CHECK (wartung_grund IS NULL OR char_length(wartung_grund) <= 300);
    END IF;
END $$;
