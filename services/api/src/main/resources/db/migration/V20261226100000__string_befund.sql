-- =============================================================================
-- V20261226100000 - Strings und Anomalien (VOE-156): Tageswerte je Wechselrichter
-- und die Befunde "Eingang liefert zu wenig / nichts". ADDITIV (zwei neue Tabellen).
-- Regeln: docs/contracts/v2/string-befund.md.
-- -----------------------------------------------------------------------------
-- string_tag    Ein Tag je Komponente: die Energie jedes Messeingangs in den
--               Fenstern mit genug Sonne. Er überlebt die Rohdaten (90 Tage),
--               denn daraus lernt die Regel den üblichen Anteil. Ein Tag ohne
--               ein solches Fenster hat fenster = 0 und wird nicht neu gerechnet.
-- string_befund Nur Befunde, nie "in Ordnung". Ein offener Befund je
--               (Komponente, Eingang). anteile = die üblichen Anteile, gegen die
--               geöffnet wurde: sie bleiben stehen, damit der Fehler nicht in den
--               Vergleich hineinlernt.
-- =============================================================================

CREATE TABLE IF NOT EXISTS string_tag (
    tenant_id  UUID         NOT NULL,
    site_id    UUID         NOT NULL,
    entity_id  UUID         NOT NULL,
    tag        DATE         NOT NULL,
    energie    JSONB        NOT NULL DEFAULT '{}'::jsonb,
    max_kw     NUMERIC(10,3),
    fenster    INTEGER      NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (entity_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_string_tag_tenant ON string_tag (tenant_id);

CREATE TABLE IF NOT EXISTS string_befund (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID         NOT NULL,
    site_id     UUID         NOT NULL,
    entity_id   UUID         NOT NULL,
    eingang     INTEGER      NOT NULL,
    art         TEXT         NOT NULL,
    zustand     TEXT         NOT NULL DEFAULT 'offen',
    seit        TIMESTAMPTZ  NOT NULL,
    behoben_am  TIMESTAMPTZ,
    bewertet_am TIMESTAMPTZ  NOT NULL,
    defizit_pct NUMERIC(5,1) NOT NULL,
    anteile     JSONB        NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT string_befund_art_chk CHECK (art IN ('schwach', 'tot')),
    CONSTRAINT string_befund_zustand_chk CHECK (zustand IN ('offen', 'behoben')),
    CONSTRAINT string_befund_behoben_chk CHECK ((zustand = 'behoben') = (behoben_am IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_string_befund_tenant ON string_befund (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_string_befund_offen
    ON string_befund (entity_id, eingang) WHERE zustand = 'offen';
CREATE INDEX IF NOT EXISTS idx_string_befund_site_seit ON string_befund (site_id, seit DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON string_tag TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON string_befund TO ${appDbUser};

ALTER TABLE string_tag ENABLE ROW LEVEL SECURITY;
ALTER TABLE string_tag FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS string_tag_isolation ON string_tag;
CREATE POLICY string_tag_isolation ON string_tag
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE string_befund ENABLE ROW LEVEL SECURITY;
ALTER TABLE string_befund FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS string_befund_isolation ON string_befund;
CREATE POLICY string_befund_isolation ON string_befund
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
