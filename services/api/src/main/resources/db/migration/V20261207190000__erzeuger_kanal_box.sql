-- =============================================================================
-- Erzeuger-Registerbild 1.0, Berichtigung vom 07.12.2026 (Engelhardt, Konzept
-- vp-engelhardt-dv-regelung-konzept E2 = A): das Vokabular d_kanal bekommt den
-- Code 3 'box' - der Direktvermarkter schickt seine Vorgabe an die VoltPilot-Box,
-- die Box legt sie als Koppelbild-Wunsch mit Grund vertrag an die Steuerung.
--
-- Zwei Spalten tragen das Wort des Bilds:
--   anlage_netz_vermarktung.direktvermarkter_kanal - der eingetragene Weg
--     (V20261021193000, AnlagensteuerungService.DV_KANAELE);
--   erzeuger_vorgabe.kanal - der Weg, den das Bild zur Vorgabe meldete
--     (V20261022013700, VorgabenAbleitung). Ohne 'box' scheiterte das Schreiben
--     jeder Vorgabe einer Steuerung, die d_kanal 3 meldet.
--
-- Beide Pruefungen sind auf dem aktuellen Schema neu aufgebaut, unveraendert bis
-- auf das neue Wort; wiederholbar. erzeuger_vorgabe ist eine Hypertable: der
-- CHECK gilt fuer alle Chunks.
-- =============================================================================

ALTER TABLE anlage_netz_vermarktung DROP CONSTRAINT IF EXISTS anlage_netz_vermarktung_chk;
ALTER TABLE anlage_netz_vermarktung ADD CONSTRAINT anlage_netz_vermarktung_chk CHECK (
    (direktvermarkter IS NULL OR (char_length(direktvermarkter) BETWEEN 1 AND 120
                                  AND btrim(direktvermarkter) <> ''))
    AND (direktvermarkter_kanal IS NULL OR direktvermarkter_kanal IN ('keiner', 'relais_ma', 'modbus', 'box'))
    AND (einspeisemanagement IS NULL OR einspeisemanagement IN ('statisch', 'stufen', 'fernwirk'))
    -- Eine Prozentgrenze gehoert nur zum statischen Einspeisemanagement.
    AND (einspeisemanagement_prozent IS NULL
         OR (einspeisemanagement = 'statisch' AND einspeisemanagement_prozent BETWEEN 0 AND 100))
    AND (netzbetreiber_bild IS NULL OR (char_length(netzbetreiber_bild) BETWEEN 1 AND 32
                                        AND btrim(netzbetreiber_bild) <> ''))
    AND (direktvermarkter_bild IS NULL OR (char_length(direktvermarkter_bild) BETWEEN 1 AND 32
                                           AND btrim(direktvermarkter_bild) <> ''))
    AND revision >= 1);

ALTER TABLE erzeuger_vorgabe DROP CONSTRAINT IF EXISTS erzeuger_vorgabe_wort_chk;
ALTER TABLE erzeuger_vorgabe ADD CONSTRAINT erzeuger_vorgabe_wort_chk CHECK (
    urheber IN ('netzbetreiber', 'direktvermarkter', 'anlage', 'hand', 'ersatzwert', 'schutz')
    AND art IN ('p_begrenzung', 'abschaltung', 'q_vorgabe', 'dv_aktivierung', 'dv_stopp', 'nicht_bereit',
                'automatik', 'ersatzwert')
    AND (methode IS NULL OR methode IN ('pv_prognose', 'nennleistung_bereite_motoren', 'dv_sollwert_davor'))
    AND (bindung IS NULL OR bindung IN ('bindend', 'nicht_bindend'))
    AND (kanal IS NULL OR kanal IN ('keiner', 'feste_grenze', 'stufen', 'fernwirktechnik', 'relais_ma',
                                    'modbus', 'box')));
