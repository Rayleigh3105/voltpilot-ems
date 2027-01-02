-- Das Speicher-Ziel bis Uhrzeit („80 % bis 17:00“), einmalig vom Menschen gesetzt.
--
--   * device_override   bekommt die Art 'speicher_ziel': Komponente Speicher, target_value = Ladestand in Prozent
--                       (kein kW-Sollwert, deshalb wird die Art nie als Wunsch an die Box gesendet), ends_at = die
--                       Uhrzeit. Der Optimierer liest die Zeile und plant danach.
--   * schedule          trägt je Slot, was der Plan zum Ziel weiß: Uhrzeit, erreichbarer Stand und, falls er
--                       darunter liegt, der Grund. Ohne Ziel bleiben die Spalten NULL.
--
-- Rein additiv: keine Bestandszeile ändert sich, RLS und Rechte beider Tabellen gelten unverändert.

ALTER TABLE device_override DROP CONSTRAINT IF EXISTS device_override_kind_check;
ALTER TABLE device_override ADD CONSTRAINT device_override_kind_check
    CHECK (kind IN ('speicher_halten', 'speicher_laden', 'speicher_ziel', 'pause', 'erzeugung_begrenzen'));

ALTER TABLE device_override DROP CONSTRAINT IF EXISTS device_override_ziel_wert_chk;
ALTER TABLE device_override ADD CONSTRAINT device_override_ziel_wert_chk
    CHECK (kind <> 'speicher_ziel' OR coalesce(target_value BETWEEN 15 AND 95, false));

ALTER TABLE schedule ADD COLUMN IF NOT EXISTS ziel_bis TIMESTAMPTZ;
ALTER TABLE schedule ADD COLUMN IF NOT EXISTS ziel_erreichbar_soc_pct NUMERIC(5,2);
ALTER TABLE schedule ADD COLUMN IF NOT EXISTS ziel_grund TEXT;
