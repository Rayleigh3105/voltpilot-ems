-- =============================================================================
-- V20261215100000 - Eine Lage je Anlage („Live zuerst, der Rest kommt nach“,
--                   docs/agents/root/lage-der-anlage.md).
-- -----------------------------------------------------------------------------
-- Das Portal sagt je Anlage EINE Lage: aktuell, holt auf, Werte fehlen, Box
-- nicht verbunden, Störung bei VoltPilot. Dafür fehlten drei Angaben:
--
--   schreibweg_fortschritt  wie weit der Schreibweg (timescale-writer) ist: je
--                           Thema und Partition der letzte verarbeitete
--                           Datensatz (Ankunft in der Cloud), wann er
--                           verarbeitet wurde und wie viele noch warten.
--                           Schreiber ist der Writer, Leser die api. Ohne
--                           diese Zeilen sieht „die Cloud hängt hinterher“ aus
--                           wie „die Anlage liefert nichts“.
--   voltpilot_stoerung      wann VoltPilot selbst keine Werte annehmen oder
--                           schreiben konnte. Selbst erkannt, nie von Hand.
--   anlage_lage_merker      was eine laufende Aufholphase ausmacht (seit wann
--                           Werte fehlten, warum, seit wann aufgeholt wird).
--                           Führend ist der Speicher der api; die Zeile hält
--                           den Stand über einen Neustart.
--
-- schreibweg_probe ist die eine Zeile, an der die api prüft, ob die Datenbank
-- Schreibzugriffe annimmt (am 12.12.2026 tat sie das nicht, Lesen ging).
-- =============================================================================

CREATE TABLE IF NOT EXISTS schreibweg_fortschritt (
    thema          TEXT        NOT NULL,
    partition      INTEGER     NOT NULL,
    -- Ankunft in der Cloud (Kafka-Zeitstempel) des letzten verarbeiteten Datensatzes; NULL = noch keiner.
    verarbeitet_bis TIMESTAMPTZ,
    -- Wann dieser Datensatz verarbeitet wurde.
    verarbeitet_am TIMESTAMPTZ,
    -- Wartende Datensätze; NULL = der Broker konnte gerade nicht gefragt werden.
    rueckstand     BIGINT,
    -- Lebenszeichen des Schreibwegs: jede Meldung schreibt es, auch ohne neuen Datensatz.
    gemeldet_am    TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (thema, partition),
    CONSTRAINT schreibweg_fortschritt_rueckstand_chk CHECK (rueckstand IS NULL OR rueckstand >= 0)
);

CREATE TABLE IF NOT EXISTS schreibweg_probe (
    id             SMALLINT    PRIMARY KEY DEFAULT 1,
    geschrieben_am TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT schreibweg_probe_eine_zeile_chk CHECK (id = 1)
);

CREATE TABLE IF NOT EXISTS voltpilot_stoerung (
    beginn TIMESTAMPTZ PRIMARY KEY,
    ende   TIMESTAMPTZ,
    grund  TEXT        NOT NULL,
    CONSTRAINT voltpilot_stoerung_grund_chk CHECK (grund IN ('verbindung', 'datenbank', 'schreibweg', 'annahme')),
    CONSTRAINT voltpilot_stoerung_dauer_chk CHECK (ende IS NULL OR ende >= beginn)
);

CREATE TABLE IF NOT EXISTS anlage_lage_merker (
    site_id       UUID        PRIMARY KEY REFERENCES site (id) ON DELETE CASCADE,
    tenant_id     UUID        NOT NULL,
    -- Messzeit des letzten Werts, bevor es stockte.
    werte_von     TIMESTAMPTZ NOT NULL,
    -- Warum: voltpilot (Störung bei uns), verbindung (Box war weg), unbekannt.
    ursache       TEXT        NOT NULL,
    holt_auf_seit TIMESTAMPTZ,
    geaendert_am  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT anlage_lage_merker_ursache_chk CHECK (ursache IN ('voltpilot', 'verbindung', 'unbekannt'))
);
CREATE INDEX IF NOT EXISTS idx_anlage_lage_merker_tenant ON anlage_lage_merker (tenant_id);

-- Der Ladestand aus dem Herzschlag (`soc_pct` oben in der Nachricht). Er steht
-- an der Zeile des Haupt-Wechselrichters; NULL = die Box meldet keinen.
ALTER TABLE device_source_status ADD COLUMN IF NOT EXISTS soc_pct DOUBLE PRECISION;

-- Rechte. V2/V4 vergeben per ALTER DEFAULT PRIVILEGES alles an beide Rollen;
-- hier bleibt je Tabelle nur, was ihr Weg braucht.
-- Der Writer läuft als App-Rolle und meldet seinen Fortschritt selbst; der
-- Stand gehört keinem Mandanten.
REVOKE ALL ON schreibweg_fortschritt FROM ${appDbUser};
REVOKE ALL ON schreibweg_fortschritt FROM ${adminDbUser};
GRANT SELECT, INSERT, UPDATE ON schreibweg_fortschritt TO ${appDbUser};
GRANT SELECT, DELETE ON schreibweg_fortschritt TO ${adminDbUser};

REVOKE ALL ON schreibweg_probe, voltpilot_stoerung FROM ${appDbUser};
REVOKE ALL ON schreibweg_probe, voltpilot_stoerung FROM ${adminDbUser};
GRANT SELECT, INSERT, UPDATE ON schreibweg_probe, voltpilot_stoerung TO ${adminDbUser};

-- Der Merker entsteht und vergeht im flottenweiten Lauf der api (Admin-Rolle).
-- Die App-Rolle liest höchstens die eigenen Zeilen.
REVOKE ALL ON anlage_lage_merker FROM ${appDbUser};
GRANT SELECT ON anlage_lage_merker TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON anlage_lage_merker TO ${adminDbUser};
ALTER TABLE anlage_lage_merker ENABLE ROW LEVEL SECURITY;
ALTER TABLE anlage_lage_merker FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS anlage_lage_merker_isolation ON anlage_lage_merker;
CREATE POLICY anlage_lage_merker_isolation ON anlage_lage_merker
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
