-- Löschzug-Index für fern_neustart_auftrag (Befund der Pflichttests zur
-- Firstmate-Leserolle, 09.12.2026): die Tabelle aus V20261208220000 trägt
-- tenant_id, aber keinen tenant_id-führenden Index. Datenauskunft (EXISTS),
-- Löschnachweis (count WHERE tenant_id) und jeder künftige Lesepfad je Mandant
-- wären sonst Seq-Scans über die Aufträge ALLER Mandanten
-- (LoeschzugIndexdeckungTest, Befund vp-kunde-loeschen-504).
--
-- Die angewandte Migration V20261208220000 bleibt unverändert (Regel:
-- angewandte Migrationen nie ändern); der Index kommt nachträglich und
-- idempotent. Vollständig, nicht partiell - ein Teil-Index trüge die
-- Zählung WHERE tenant_id = ? nicht.

CREATE INDEX IF NOT EXISTS idx_fern_neustart_auftrag_tenant
    ON fern_neustart_auftrag (tenant_id, ausgeloest_am DESC);
