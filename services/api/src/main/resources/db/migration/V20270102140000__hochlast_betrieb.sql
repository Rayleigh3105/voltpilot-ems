-- =============================================================================
-- V20270102140000 - Betriebsmodell „Hochlastzeiten meiden“.
-- -----------------------------------------------------------------------------
-- site_hochlast_freigabe: VoltPilot gibt das Betriebsmodell je Anlage frei. Ohne
-- Zeile ist es gesperrt - das ist der Auslieferungszustand jeder Anlage. Die
-- App-Rolle liest nur; schreiben darf allein die Verwaltungsrolle.
--
-- site_hochlast_betrieb: die laufende Grenze (jahr, grenze_kw) bleibt ein Jahr
-- lang dieselbe, damit sie sich nicht mit jeder neuen Messung verschiebt. Die
-- Grundlage des ersten Jahres (nachweis_*, mess_jahr, Spitzen) steht getrennt
-- davon: sie folgt der Neuberechnung beim Wechsel in dieses Jahr und darin nur
-- noch einem Wechsel von Netzbetreiber oder Netzebene. `beendet` hält die Zeile
-- nach dem Ausschalten, solange der Nachweis noch aussteht.
-- =============================================================================

CREATE TABLE IF NOT EXISTS site_hochlast_freigabe (
    site_id          UUID          PRIMARY KEY REFERENCES site (id) ON DELETE CASCADE,
    tenant_id        UUID          NOT NULL,
    freigegeben_am   TIMESTAMPTZ   NOT NULL DEFAULT now(),
    freigegeben_von  TEXT          NOT NULL
);

CREATE TABLE IF NOT EXISTS site_hochlast_betrieb (
    site_id            UUID          PRIMARY KEY REFERENCES site (id) ON DELETE CASCADE,
    tenant_id          UUID          NOT NULL,
    seit               DATE          NOT NULL,
    erstes_jahr        INTEGER       NOT NULL,
    jahr               INTEGER       NOT NULL,
    grenze_kw          NUMERIC(10,3) NOT NULL CONSTRAINT site_hochlast_betrieb_grenze_check CHECK (grenze_kw > 0),
    grenze_seit        DATE          NOT NULL,
    netzbetreiber_id   UUID          NOT NULL,
    netzebene          TEXT          NOT NULL,
    nachweis_grenze_kw NUMERIC(10,3) NOT NULL,
    mess_jahr          INTEGER       NOT NULL,
    jahresspitze_kw    NUMERIC(10,3) NOT NULL,
    hochlastspitze_kw  NUMERIC(10,3) NOT NULL,
    nachweis_netzbetreiber_id UUID   NOT NULL,
    nachweis_netzbetreiber    TEXT   NOT NULL,
    nachweis_netzebene        TEXT   NOT NULL,
    beendet            DATE
);

CREATE INDEX IF NOT EXISTS idx_site_hochlast_freigabe_tenant ON site_hochlast_freigabe (tenant_id);
CREATE INDEX IF NOT EXISTS idx_site_hochlast_betrieb_tenant ON site_hochlast_betrieb (tenant_id);

REVOKE ALL ON site_hochlast_freigabe FROM ${appDbUser};
GRANT SELECT ON site_hochlast_freigabe TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON site_hochlast_freigabe TO ${adminDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON site_hochlast_betrieb TO ${appDbUser};

ALTER TABLE site_hochlast_freigabe ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_hochlast_freigabe FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_hochlast_freigabe_isolation ON site_hochlast_freigabe;
CREATE POLICY site_hochlast_freigabe_isolation ON site_hochlast_freigabe
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE site_hochlast_betrieb ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_hochlast_betrieb FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_hochlast_betrieb_isolation ON site_hochlast_betrieb;
CREATE POLICY site_hochlast_betrieb_isolation ON site_hochlast_betrieb
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
