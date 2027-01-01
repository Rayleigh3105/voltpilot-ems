-- Meldungen je Ding (Konzept VOE-460, Teil 1).
--
-- Eine Regel ab Werk gilt für die Anlage, solange niemand ein einzelnes Ding anders einstellt; erst dann bekommt dieses
-- Ding eine eigene Zeile mit bezug.ding. Bestehende Zeilen bleiben unverändert: An/Aus, Grenzen, Empfänger, Ruhezeit,
-- Stumm und Verlauf hängen weiter an ihnen.

-- Der Schlüssel einer Regel ab Werk: Wertart, Bezug, Ding und Art der Bedingung („fast leer“ und „voll“ lesen
-- dieselbe Wertart).
DROP INDEX IF EXISTS uq_ueberwachung_ab_werk;
CREATE UNIQUE INDEX uq_ueberwachung_ab_werk ON ueberwachung (
    tenant_id,
    wertart,
    (coalesce(bezug ->> 'anlage', bezug ->> 'messstelle', bezug ->> 'energieziel', bezug ->> 'kennzahl')),
    (coalesce(bezug ->> 'ding', '')),
    (coalesce(bedingung ->> 'art', ''))
) WHERE herkunft = 'ab_werk';

-- Wer heute Kunde ist, bekommt keine neue Meldungsart eingeschaltet: nur diese Liste trennt ihn von neuen Kunden.
CREATE TABLE meldungen_bestand (
    tenant_id UUID PRIMARY KEY REFERENCES tenant (id) ON DELETE CASCADE,
    seit      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO meldungen_bestand (tenant_id) SELECT id FROM tenant;

-- Seit wann eine abschaltbare Prüfung läuft. Ohne Zeile lief sie schon immer; eingeschaltet_seit NULL: sie ist aus.
-- Was vor dem Einschalten begann, steht nur in der Liste und geht nicht hinaus.
CREATE TABLE ueberwachung_pruefung (
    tenant_id          UUID NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    pruefung           TEXT NOT NULL CHECK (pruefung IN ('pv_befund', 'string_befund', 'biogas_befund',
                                                         'geraet_meldet')),
    eingeschaltet_seit TIMESTAMPTZ,
    PRIMARY KEY (tenant_id, pruefung)
);

-- Wann eine Regel ihr Ding zuletzt nach dem Einschalten einer Prüfung in gutem Zustand sah: nur ein danach
-- entstandener Zustand ist neu.
ALTER TABLE ueberwachung_instanz ADD COLUMN gesund_am TIMESTAMPTZ;

ALTER TABLE meldungen_bestand ENABLE ROW LEVEL SECURITY;
ALTER TABLE meldungen_bestand FORCE ROW LEVEL SECURITY;
CREATE POLICY meldungen_bestand_tenant_isolation ON meldungen_bestand
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE ueberwachung_pruefung ENABLE ROW LEVEL SECURITY;
ALTER TABLE ueberwachung_pruefung FORCE ROW LEVEL SECURITY;
CREATE POLICY ueberwachung_pruefung_tenant_isolation ON ueberwachung_pruefung
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON meldungen_bestand, ueberwachung_pruefung FROM ${appDbUser}, ${adminDbUser};
GRANT SELECT ON meldungen_bestand TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE ON ueberwachung_pruefung TO ${appDbUser};
GRANT SELECT ON meldungen_bestand, ueberwachung_pruefung TO ${adminDbUser};
