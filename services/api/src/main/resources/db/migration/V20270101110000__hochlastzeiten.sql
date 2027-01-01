-- Hochlastzeiten für die atypische Netznutzung (§ 19 Abs. 2 Satz 1 StromNEV).
--
-- netz_betreiber und netz_hochlastzeit sind Plattform-Wissen ohne Mandant: VoltPilot liest die Veröffentlichungen der
-- Netzbetreiber seiner Kunden und pflegt sie über die Admin-Verbindung; die App-Rolle liest nur.
-- Eine Zeile je Netzbetreiber, Netzebene und Jahr ist EINE Veröffentlichung: fenster trägt je Jahreszeit die
-- Zeitfenster; eine Jahreszeit ohne Eintrag hat keine Hochlastzeit. Fehlt die Zeile, sind die Uhrzeiten unbekannt.

CREATE TABLE netz_betreiber (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by TEXT        NOT NULL,
    CONSTRAINT netz_betreiber_name_chk CHECK (btrim(name) <> '' AND char_length(name) <= 160)
);
CREATE UNIQUE INDEX netz_betreiber_name_eins ON netz_betreiber (lower(name));

CREATE TABLE netz_hochlastzeit (
    netz_betreiber_id  UUID        NOT NULL REFERENCES netz_betreiber (id) ON DELETE CASCADE,
    netzebene          TEXT        NOT NULL,
    jahr               INTEGER     NOT NULL,
    fenster            JSONB       NOT NULL,
    quelle_url         TEXT        NOT NULL,
    veroeffentlicht_am DATE,
    geprueft_am        DATE        NOT NULL,
    geprueft_von       TEXT        NOT NULL,
    PRIMARY KEY (netz_betreiber_id, netzebene, jahr),
    CONSTRAINT netz_hochlastzeit_ebene_chk CHECK (netzebene IN ('hs', 'hs_ms', 'ms', 'ms_ns', 'ns', 'hoes', 'hoes_hs')),
    CONSTRAINT netz_hochlastzeit_jahr_chk CHECK (jahr BETWEEN 2020 AND 2100),
    CONSTRAINT netz_hochlastzeit_quelle_chk CHECK (quelle_url ~ '^https?://' AND char_length(quelle_url) <= 600),
    CONSTRAINT netz_hochlastzeit_fenster_chk CHECK (jsonb_typeof(fenster) = 'array')
);

REVOKE ALL ON netz_betreiber, netz_hochlastzeit FROM ${appDbUser};
REVOKE ALL ON netz_betreiber, netz_hochlastzeit FROM ${adminDbUser};
GRANT SELECT ON netz_betreiber, netz_hochlastzeit TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON netz_betreiber, netz_hochlastzeit TO ${adminDbUser};

-- Netzbetreiber und Netzebene je Anlage (nicht am Netzanschluss: auch Haushalte ohne eingetragenen Netzanschluss
-- haben beides). netzbetreiber_id ist die eine Wahl für jede Funktion, die den Netzbetreiber braucht. Die Messung
-- (RLM/SLP) bleibt am Netzanschluss.
ALTER TABLE site
    ADD COLUMN netzbetreiber_id UUID REFERENCES netz_betreiber (id),
    ADD COLUMN netzebene        TEXT,
    ADD CONSTRAINT site_netzebene_chk
        CHECK (netzebene IS NULL OR netzebene IN ('hs', 'hs_ms', 'ms', 'ms_ns', 'ns', 'hoes', 'hoes_hs'));
CREATE INDEX site_netzbetreiber_idx ON site (netzbetreiber_id);

-- Die Plattform zählt, welche Netzbetreiber ihre Kunden haben (Admin-Verbindung, nur lesend).
GRANT SELECT ON site, netzanschluss TO ${adminDbUser};

ALTER TABLE kunde_anliegen DROP CONSTRAINT kunde_anliegen_art_chk;
ALTER TABLE kunde_anliegen ADD CONSTRAINT kunde_anliegen_art_chk CHECK (art IN ('schalten-freigabe', 'direktvermarkter',
    'geraet-uebernehmen', 'anschrift-aendern', 'wechselrichter-steuern', 'hochlastzeiten'));
