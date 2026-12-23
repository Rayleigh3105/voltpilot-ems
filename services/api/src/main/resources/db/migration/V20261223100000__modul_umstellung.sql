-- Umstellung auf Pakete (VOE-156, Teil umstellung): der Schalter der Durchsetzung zur Laufzeit und die
-- Entscheidung je Kunde. Den Schalter in der Umgebung (voltpilot.module.durchsetzung) gibt es weiter; die
-- Durchsetzung gilt, wenn einer von beiden an ist. Geschrieben wird nur über die Admin-Verbindung.

CREATE TABLE IF NOT EXISTS modul_umstellung (
    id                  BOOLEAN     PRIMARY KEY DEFAULT TRUE CHECK (id),
    durchsetzung        BOOLEAN     NOT NULL DEFAULT FALSE,
    -- true, solange die Boxen nach einer Rücknahme den vollen Stand noch nicht wieder bekommen haben
    boxen_neu_senden    BOOLEAN     NOT NULL DEFAULT FALSE,
    gestartet_am        TIMESTAMPTZ,
    gestartet_von       TEXT,
    zurueckgenommen_am  TIMESTAMPTZ,
    zurueckgenommen_von TEXT
);
INSERT INTO modul_umstellung (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON modul_umstellung FROM ${appDbUser};
GRANT SELECT ON modul_umstellung TO ${appDbUser};

-- Die Entscheidung "Basis genügt": die Module, deren Ende die Verwaltung für diesen Kunden hinnimmt.
-- Kommt später eine weitere Nutzung dazu, deckt die Entscheidung sie nicht und der Kunde steht wieder auf "Entscheiden".
CREATE TABLE IF NOT EXISTS modul_umstellung_entscheidung (
    tenant_id      UUID        PRIMARY KEY,
    hingenommen    TEXT[]      NOT NULL DEFAULT '{}',
    entschieden_am TIMESTAMPTZ NOT NULL DEFAULT now(),
    entschieden_von TEXT       NOT NULL,
    CONSTRAINT modul_umstellung_entscheidung_tenant_fk FOREIGN KEY (tenant_id)
        REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT modul_umstellung_entscheidung_von_chk CHECK (btrim(entschieden_von) <> '')
);

ALTER TABLE modul_umstellung_entscheidung ENABLE ROW LEVEL SECURITY;
ALTER TABLE modul_umstellung_entscheidung FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS modul_umstellung_entscheidung_tenant_isolation ON modul_umstellung_entscheidung;
CREATE POLICY modul_umstellung_entscheidung_tenant_isolation ON modul_umstellung_entscheidung
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON modul_umstellung_entscheidung FROM ${appDbUser};
