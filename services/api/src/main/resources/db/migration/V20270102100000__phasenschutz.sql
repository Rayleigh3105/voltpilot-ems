-- =============================================================================
-- V20270102100000 - Phasenschutz am Hausanschluss: Schalter, Hauptsicherung, Rückmeldung der Box.
-- -----------------------------------------------------------------------------
-- site_charging_config: der Schalter "Jede Phase schützen" (Vorgabe AUS, also bleibt jeder Bestand aus) und die
-- Hauptsicherung je Phase in A. Beim Ausschalten bleibt der Wert stehen; er reist nur bei eingeschaltetem Schalter
-- zur Box (Feld main_fuse_a, docs/contracts/mqtt-charging-config.schema.json).
--
-- device_phase_protection: der Herzschlag-Block `phase_protection` je Box ohne die Tageshöchstwerte
-- (docs/contracts/status-phase-protection.md), als geprüfte Fassung; ein unbekannter Wert fehlt und ist nie 0.
-- device_phase_peak: der höchste Bezugsstrom je Phase und Tag (Europe/Berlin), NULL = nicht gemessen. site_id steht
-- im Schlüssel, damit eine umgezogene Box die Tage der alten Anlage nicht überschreibt.
--
-- Beide mandantengebunden + RLS + FORCE (der Listener läuft als App-Rolle mit dem Mandanten des Topics).
-- =============================================================================

ALTER TABLE site_charging_config
    ADD COLUMN phase_protection BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN main_fuse_a      INTEGER,
    ADD CONSTRAINT site_charging_config_main_fuse_check CHECK (main_fuse_a BETWEEN 6 AND 1000),
    ADD CONSTRAINT site_charging_config_phase_protection_check
        CHECK (NOT phase_protection OR main_fuse_a IS NOT NULL);

CREATE TABLE IF NOT EXISTS device_phase_protection (
    device_id     UUID          PRIMARY KEY,
    tenant_id     UUID          NOT NULL,
    site_id       UUID          NOT NULL,
    status        JSONB         NOT NULL
        CONSTRAINT device_phase_protection_state_check
        CHECK (status ->> 'state' IN ('aus', 'aktiv', 'wird_geprueft', 'nur_summe', 'wallbox_ohne_phasenwerte',
                                      'klemme_verkehrt')),
    reported_at   TIMESTAMPTZ   NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_phase_protection_site
    ON device_phase_protection (site_id);
CREATE INDEX IF NOT EXISTS idx_device_phase_protection_tenant
    ON device_phase_protection (tenant_id);

CREATE TABLE IF NOT EXISTS device_phase_peak (
    device_id     UUID          NOT NULL,
    site_id       UUID          NOT NULL,
    day           DATE          NOT NULL,
    tenant_id     UUID          NOT NULL,
    l1_a          DOUBLE PRECISION,
    l2_a          DOUBLE PRECISION,
    l3_a          DOUBLE PRECISION,
    PRIMARY KEY (device_id, site_id, day)
);

CREATE INDEX IF NOT EXISTS idx_device_phase_peak_site
    ON device_phase_peak (site_id, day);
CREATE INDEX IF NOT EXISTS idx_device_phase_peak_tenant
    ON device_phase_peak (tenant_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON device_phase_protection TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON device_phase_peak TO ${appDbUser};

ALTER TABLE device_phase_protection ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_phase_protection FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS device_phase_protection_isolation ON device_phase_protection;
CREATE POLICY device_phase_protection_isolation ON device_phase_protection
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE device_phase_peak ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_phase_peak FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS device_phase_peak_isolation ON device_phase_peak;
CREATE POLICY device_phase_peak_isolation ON device_phase_peak
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
