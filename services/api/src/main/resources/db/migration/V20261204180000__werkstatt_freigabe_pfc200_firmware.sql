-- =============================================================================
-- Werkstatt: die WAGO-Firmware des PFC200 in seiner Freigabe (Captain's Intent
-- vom 04.12.2026: das Gerät auf der Firmware, die die Gerätebeschreibung des
-- Basisprojekts verlangt; die Werkstatt soll es dorthin bringen).
--
-- werkstatt_freigabe: firmware_* nennt das Update-Paket (.wup) der Firmware, auf
--   die der Schritt firmware des Werkstatt-Dienstes ein Gerät bringt, wenn es
--   eine andere hat - wie openwrt_* das Abbild der Mango. Fest im Code
--   (WerkstattPfc200Firmware), von der Regel in jede neue Zeile des PFC200
--   geschrieben. Zeilen des PFC200 von vor dieser Migration bleiben ohne
--   (append-only); die der Mango tragen sie nie.
--
-- Alle Pruefungen sind auf dem aktuellen Schema neu aufgebaut (V20261102120000,
-- V20261116150000, V20261120200000, V20261125210000); wiederholbar.
-- =============================================================================

ALTER TABLE werkstatt_freigabe ADD COLUMN IF NOT EXISTS firmware_fassung TEXT;
ALTER TABLE werkstatt_freigabe ADD COLUMN IF NOT EXISTS firmware_datei TEXT;
ALTER TABLE werkstatt_freigabe ADD COLUMN IF NOT EXISTS firmware_sha256 TEXT;
ALTER TABLE werkstatt_freigabe ADD COLUMN IF NOT EXISTS firmware_quelle TEXT;

ALTER TABLE werkstatt_freigabe DROP CONSTRAINT IF EXISTS werkstatt_freigabe_firmware_chk;
ALTER TABLE werkstatt_freigabe ADD CONSTRAINT werkstatt_freigabe_firmware_chk CHECK (
    (firmware_fassung IS NULL AND firmware_datei IS NULL AND firmware_sha256 IS NULL AND firmware_quelle IS NULL)
    OR (box_art = 'pfc200'
        -- IS NOT NULL je Spalte: Ein Muster gegen NULL ergaebe NULL, und ein
        -- CHECK mit NULL gilt als erfuellt.
        AND firmware_fassung IS NOT NULL AND firmware_datei IS NOT NULL
        AND firmware_sha256 IS NOT NULL AND firmware_quelle IS NOT NULL
        AND firmware_fassung ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{2}\([0-9]{2}\)$'
        AND firmware_datei ~ '^[A-Za-z0-9._-]+\.wup$'
        AND firmware_sha256 ~ '^[0-9a-f]{64}$'
        AND firmware_quelle ~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$'));

-- Die Spur "an einer Freigabe aendert sich nur ihr Ende" (werkstatt_freigabe_nur_ende,
-- V20261102120000, zuletzt V20261125210000) vergleicht die neuen Spalten mit,
-- sonst koennte die Firmware an einer schon erteilten Freigabe wechseln.
CREATE OR REPLACE FUNCTION werkstatt_freigabe_nur_ende() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'werkstatt_freigabe: eine Freigabe wird nicht gelöscht';
    END IF;
    IF OLD.beendet_am IS NOT NULL THEN
        RAISE EXCEPTION 'werkstatt_freigabe: die Freigabe % ist schon beendet', OLD.kennung;
    END IF;
    IF (NEW.id, NEW.kennung, NEW.box_art, NEW.gueltig_ab, NEW.gueltig_bis, NEW.obergrenze,
        NEW.openwrt_fassung, NEW.openwrt_datei, NEW.openwrt_sha256, NEW.openwrt_quelle,
        NEW.edge_fassung, NEW.edge_quelle, NEW.edge_programm_sha256, NEW.edge_skripte_sha256,
        NEW.edge_wartung_sha256, NEW.edge_grundprogramm_sha256,
        NEW.firmware_fassung, NEW.firmware_datei, NEW.firmware_sha256, NEW.firmware_quelle,
        NEW.notiz, NEW.erteilt_am, NEW.erteilt_von, NEW.erteilt_von_name, NEW.quelle, NEW.edge_release_seq)
       IS DISTINCT FROM
       (OLD.id, OLD.kennung, OLD.box_art, OLD.gueltig_ab, OLD.gueltig_bis, OLD.obergrenze,
        OLD.openwrt_fassung, OLD.openwrt_datei, OLD.openwrt_sha256, OLD.openwrt_quelle,
        OLD.edge_fassung, OLD.edge_quelle, OLD.edge_programm_sha256, OLD.edge_skripte_sha256,
        OLD.edge_wartung_sha256, OLD.edge_grundprogramm_sha256,
        OLD.firmware_fassung, OLD.firmware_datei, OLD.firmware_sha256, OLD.firmware_quelle,
        OLD.notiz, OLD.erteilt_am, OLD.erteilt_von, OLD.erteilt_von_name, OLD.quelle, OLD.edge_release_seq) THEN
        RAISE EXCEPTION 'werkstatt_freigabe: an einer Freigabe ändert sich nur ihr Ende';
    END IF;
    RETURN NEW;
END;
$$;
