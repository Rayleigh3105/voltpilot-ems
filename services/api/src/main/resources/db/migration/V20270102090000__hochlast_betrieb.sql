-- =============================================================================
-- V20270102090000 - Betriebsmodell „Hochlastzeiten meiden“.
-- -----------------------------------------------------------------------------
-- site_hochlast_freigabe: VoltPilot gibt das Betriebsmodell je Anlage frei. Ohne
-- Zeile ist es gesperrt - das ist der Auslieferungszustand jeder Anlage. Die
-- App-Rolle liest nur; schreiben darf allein die Verwaltungsrolle.
--
-- site_hochlast_betrieb: was beim Einschalten galt. Die Grenze bleibt ein Jahr
-- lang dieselbe, damit sie sich nicht mit jeder neuen Messung verschiebt; die
-- übrigen Werte sind die Grundlage für Anzeige und Nachweis.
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
    mess_jahr          INTEGER       NOT NULL,
    jahresspitze_kw    NUMERIC(10,3) NOT NULL,
    hochlastspitze_kw  NUMERIC(10,3) NOT NULL,
    netzbetreiber      TEXT          NOT NULL,
    netzebene          TEXT          NOT NULL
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
