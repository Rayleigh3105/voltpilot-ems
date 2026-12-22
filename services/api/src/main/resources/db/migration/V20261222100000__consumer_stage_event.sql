-- =============================================================================
-- V20261222100000 - consumer_stage_event: der VERLAUF der bestätigten Ausgänge
-- eines Heizstabs (Heizstab-Verlaufsseite, Teil 1: speichern und ausliefern).
-- ADDITIV (nur neue Tabelle).
-- -----------------------------------------------------------------------------
-- `consumer_runtime_status` hält nur den NEUESTEN Herzschlag je Verbraucher,
-- `rule_event` den Wechsel des ganzen Stabs (an/aus), nie je Phase. Wer
-- nachträglich prüfen will, wann welche Phase aus welchem Grund lief (Rotation,
-- klemmendes Relais, Box offline), findet nichts. Diese Tabelle ist der
-- append-only Verlauf dazu, geschrieben aus dem Herzschlag-Zuhörer der
-- Verbraucher (StufenVerlaufSchreiber) - NUR bei einem Wechsel, nie je Herzschlag.
--
--   kind          'wechsel'  der bestätigte Stand ab `occurred_at` (Phasen,
--                            Quelle, Grundcode); der erste Herzschlag, der
--                            Stand nach einer Lücke schreiben ihn auch ohne
--                            Änderung (Ausgangspunkt); phasen NULL = unbekannt
--                            (keine Rücklesung, Stufe oder Stab fehlt).
--                 'tag'      Mitternacht Berlin MITTEN in einem Abschnitt: der
--                            Abschnitt wird am Tagesende geschlossen. Der
--                            Zähler der Box läuft dort weiter (sie zählt ihren
--                            Tag in UTC), die Zeile trägt ihn in beiden
--                            Energiefeldern.
--                 'zaehler'  Der Tageszähler der Box fiel (UTC-Mitternacht der
--                            Box, Neustart): `energie_vorher_kwh` = Stand
--                            davor, `energie_tag_kwh` = Stand danach.
--                 'luecke'   die Box schwieg länger als 60 s: [gap_from,
--                            occurred_at). Danach folgt immer ein 'wechsel'.
--                 'gedeckelt' Vermerk des Tages-Deckels - „ab hier nicht
--                            weiter protokolliert", einmal je Tag.
--   phasen        die bestätigt EINGESCHALTETEN Phasen als Position in der
--                 Ausgangsmenge des Stabs (1 = L1, 2 = L2, 3 = L3). Leeres Feld
--                 = bestätigt aus. NULL = die Box meldet keine Rücklesung:
--                 UNBEKANNT, nie "aus".
--   quelle        'sonne' | 'hand' | 'plan' | NULL (unbekannt); aus Zustand und
--                 Grundcode des Herzschlags, nie geraten.
--   regler_code   der Code des Heizstab-Reglers (heizstab-regler.md), roh.
--   reason_code   der Grundcode des Verbrauchers (§15), roh.
--   energie_tag_kwh  die ANGENOMMENE Energie des Tages im Herzschlag dieser
--                 Zeile - der Wert aus `consumer_runtime_status.stufe_energie_
--                 kwh_heute`, KEINE zweite Rechnung. Die Energie eines
--                 Abschnitts ist die Differenz zweier Zeilen.
--
-- Mandantengebunden + RLS/FORCE wie `rule_event` (Kundendaten). Der Mandant
-- stammt aus der Gerätezuordnung des Topics, nie aus der Nutzlast.
-- AUFBEWAHRUNG: 90 Tage, geräumt opportunistisch im Schreibpfad (kein neuer
-- @Scheduled-Job, kein neues Flag) - wie `rule_event`.
--
-- Datums-Version ÜBER dem höchsten ausgelieferten Stand (V20261220190000).
-- =============================================================================

CREATE TABLE IF NOT EXISTS consumer_stage_event (
    id                 BIGSERIAL     PRIMARY KEY,
    tenant_id          UUID          NOT NULL,
    site_id            UUID          NOT NULL,
    device_id          UUID          NOT NULL,
    entity_id          UUID          NOT NULL,
    kind               TEXT          NOT NULL,
    occurred_at        TIMESTAMPTZ   NOT NULL,
    gap_from           TIMESTAMPTZ,
    phasen             SMALLINT[],
    quelle             TEXT,
    regler_code        TEXT,
    reason_code        TEXT,
    state              TEXT,
    energie_tag_kwh    NUMERIC(12,3),
    energie_vorher_kwh NUMERIC(12,3),
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT consumer_stage_event_kind_chk
        CHECK (kind IN ('wechsel', 'tag', 'zaehler', 'luecke', 'gedeckelt')),
    CONSTRAINT consumer_stage_event_quelle_chk
        CHECK (quelle IS NULL OR quelle IN ('sonne', 'hand', 'plan')),
    -- Eine Lücke trägt ihren Beginn, nichts sonst.
    CONSTRAINT consumer_stage_event_luecke_chk
        CHECK ((kind = 'luecke') = (gap_from IS NOT NULL))
);

-- Der Mandanten-Index führt mit tenant_id (Löschzug, LoeschzugIndexdeckungTest).
CREATE INDEX IF NOT EXISTS idx_consumer_stage_event_tenant
    ON consumer_stage_event (tenant_id);
-- Der Normalfall der Seite: ein Verbraucher, ein Zeitfenster.
CREATE INDEX IF NOT EXISTS idx_consumer_stage_event_entity
    ON consumer_stage_event (entity_id, occurred_at, id);
-- Aufräumen nach Alter.
CREATE INDEX IF NOT EXISTS idx_consumer_stage_event_occurred
    ON consumer_stage_event (occurred_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON consumer_stage_event TO ${appDbUser};

-- ⚠ Eine BIGSERIAL braucht ihr EIGENES Sequenz-Recht (V4s DEFAULT PRIVILEGES
-- decken Tabellen ab, nicht Sequenzen) - sonst "permission denied for sequence"
-- auf dem Schreibpfad.
GRANT USAGE, SELECT ON SEQUENCE consumer_stage_event_id_seq TO ${appDbUser};

ALTER TABLE consumer_stage_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE consumer_stage_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consumer_stage_event_isolation ON consumer_stage_event;
CREATE POLICY consumer_stage_event_isolation ON consumer_stage_event
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
