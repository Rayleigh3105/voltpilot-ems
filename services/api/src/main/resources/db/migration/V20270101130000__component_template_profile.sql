-- Geräteprofil (docs/contracts/v2/geraeteprofil.md): eine Vorlage kann eine Baureihe als Datensatz
-- beschreiben, und eine Einstellung sagt, ob Kunden die Vorlage wählen dürfen.
-- NULL bei customer_selectable = Grundregel: eine Profil-Baureihe erst nach bestandenem Prüfstand,
-- jede andere Vorlage wie bisher.
ALTER TABLE component_template
    ADD COLUMN profile             JSONB,
    ADD COLUMN customer_selectable BOOLEAN;

-- Welche Baureihe die Box beim Suchen erkannt hat; nur bei Profil-Funden.
ALTER TABLE geraetesuche_fund
    ADD COLUMN vorlage TEXT;
