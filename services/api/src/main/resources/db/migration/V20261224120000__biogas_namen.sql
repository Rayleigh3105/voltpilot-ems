-- =============================================================================
-- V20261224120000 - Namen der Behälter, Antriebe und Motoren des Biogas-Bilds (VOE-293 Teil biogas-portal). ADDITIV.
-- -----------------------------------------------------------------------------
-- geraet.biogas_namen: die Namen, die der Installateur im Assistenten „Anlagensteuerung verbinden“ (Schritt Biogas)
-- einträgt, weil die Box die Namen des Bilds (Register ab 3300) noch nicht liest. JSON-Objekt je Abschnitt des Bilds
-- mit der Nummer ab 1 als Schlüssel: {"b": {"1": "Fermenter"}, "a": {"1": "Rührwerk Fermenter 1"}, "m": {"1": "Motor 1"}}.
-- NULL = nichts eingetragen; die Oberfläche nennt dann Art und Nummer („Behälter 1“). Keine neue Tabelle: RLS von geraet gilt weiter;
-- die App-Rolle darf nur diese Spalte und die Motorgrenze (biogas_h2s_grenze_ppm) ändern.
-- =============================================================================

ALTER TABLE geraet ADD COLUMN IF NOT EXISTS biogas_namen JSONB;
ALTER TABLE geraet DROP CONSTRAINT IF EXISTS geraet_biogas_namen_chk;
ALTER TABLE geraet ADD CONSTRAINT geraet_biogas_namen_chk
    CHECK (biogas_namen IS NULL OR jsonb_typeof(biogas_namen) = 'object');

GRANT UPDATE (biogas_namen, biogas_h2s_grenze_ppm) ON geraet TO ${appDbUser};
