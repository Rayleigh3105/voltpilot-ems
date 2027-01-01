-- =============================================================================
-- V20270101220000 - Bezugsgrenze nur in Hochlastzeiten.
-- -----------------------------------------------------------------------------
-- site_hochlast_fenster: die Fenster mit ihrer Grenze am Netzpunkt je Anlage,
-- absolute Zeitpunkte, halboffen [beginn, ende). Der Optimierer liest sie
-- (Backend-Rolle) und gibt die nächsten 14 Tage als grid_import_windows an die
-- Box (docs/contracts/mqtt-schedule.schema.json). Ohne Zeile ändert sich an
-- keinem Plan etwas.
--
-- device_hochlast_stand: der Herzschlag-Block `hochlast` je Box - ob die Grenze
-- im laufenden Fenster hält. Grundlage der Meldung
-- hochlast.grenze. reported_at ist die Uhr der API beim Empfang.
--
-- Beide mandantengebunden + RLS + FORCE (der Listener läuft als App-Rolle mit
-- dem Mandanten des Topics).
-- =============================================================================

CREATE TABLE IF NOT EXISTS site_hochlast_fenster (
    site_id     UUID          NOT NULL,
    beginn      TIMESTAMPTZ   NOT NULL,
    ende        TIMESTAMPTZ   NOT NULL,
    tenant_id   UUID          NOT NULL,
    grenze_kw   NUMERIC(10,3) NOT NULL CONSTRAINT site_hochlast_fenster_grenze_check CHECK (grenze_kw >= 0),
    CONSTRAINT site_hochlast_fenster_dauer_check CHECK (ende > beginn),
    PRIMARY KEY (site_id, beginn)
);

CREATE INDEX IF NOT EXISTS idx_site_hochlast_fenster_tenant
    ON site_hochlast_fenster (tenant_id);

CREATE TABLE IF NOT EXISTS device_hochlast_stand (
    device_id     UUID          PRIMARY KEY,
    tenant_id     UUID          NOT NULL,
    site_id       UUID          NOT NULL,
    state         TEXT          NOT NULL
        CONSTRAINT device_hochlast_stand_state_check
        CHECK (state IN ('haelt', 'knapp', 'gerissen', 'nicht_aktiv', 'unbekannt', 'wartet')),
    window_start  TIMESTAMPTZ   NOT NULL,
    window_end    TIMESTAMPTZ   NOT NULL,
    limit_kw      NUMERIC(10,3) NOT NULL,
    reported_at   TIMESTAMPTZ   NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_hochlast_stand_site
    ON device_hochlast_stand (site_id);
CREATE INDEX IF NOT EXISTS idx_device_hochlast_stand_tenant
    ON device_hochlast_stand (tenant_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON site_hochlast_fenster TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON device_hochlast_stand TO ${appDbUser};

ALTER TABLE site_hochlast_fenster ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_hochlast_fenster FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_hochlast_fenster_isolation ON site_hochlast_fenster;
CREATE POLICY site_hochlast_fenster_isolation ON site_hochlast_fenster
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE device_hochlast_stand ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_hochlast_stand FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS device_hochlast_stand_isolation ON device_hochlast_stand;
CREATE POLICY device_hochlast_stand_isolation ON device_hochlast_stand
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
