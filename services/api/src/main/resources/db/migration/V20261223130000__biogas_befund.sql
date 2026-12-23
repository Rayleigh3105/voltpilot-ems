-- =============================================================================
-- V20261223130000 - biogas_befund: was der Biogas-Befund-Dienst an einer Biogas-Anlage mit BHKW gefunden hat
-- (VOE-293 Teil bhkw-befunde). ADDITIV (nur neue Tabelle).
-- -----------------------------------------------------------------------------
-- Der Dienst (BiogasBefundDienst) bewertet jede Minute das Erzeuger-Registerbild v1 je Anlage. Eine Zeile gibt es
-- NUR für einen Befund - nie für "in Ordnung" - und nur einen offenen Befund je (Anlage, Art, Motor):
-- `zustand = 'offen'` hält ihn, `'behoben'` schließt ihn, die Zeile bleibt als Verlauf stehen.
--
--   art           'motor_steht'             Motor steht, obwohl Gas da ist (5 Minuten, ohne Halt von außen)
--                 'motor_steht_ohne_grund'  dasselbe ohne Gasspeicher-Signal: Warnung, Grund nicht erkannt
--                 'gasspeicher_voll'        Gasspeicher ab 90 % und steigend
--                 'gasspeicher_fast_leer'   Gasspeicher unter 10 % für 10 Minuten
--                 'sammelstoerung'          die Anlage meldet eine Sammelstörung
--   einheit_nr    die Nummer der Erzeugungseinheit im Registerbild (TE-Nr.); NULL bei Befunden der Anlage.
--                 `einheit_key` ist daraus gemacht (0 = Anlage), damit der Teil-Index ohne NULL-Vergleich eindeutig hält.
--   einheit_name  der Name des Motors, wie das Portal ihn nennt (Bezeichnung der Einheit).
--   seit          Beginn des Befunds (Beginn der Strecke, die ihn trug).
--   soll_kw       Soll des Motors in der letzten Bewertung (motor_steht*); NULL = unbekannt, nie 0.
--   fuellstand_pct Füllstand des Gasspeichers in der letzten Bewertung (gasspeicher_*); NULL = unbekannt.
--   voll_in_min   geschätzte Minuten bis zum vollen Gasspeicher (gasspeicher_voll); NULL = nicht zu sagen.
--   motor_steht   ob beim Befund ein Motor stand (gasspeicher_voll: macht die Meldung dringend).
--   verlust_kwh   Soll mal Dauer seit `seit`; NULL = nicht zu sagen, nie 0. Euro gibt es erst mit VOE-100.
--   bewertet_am   Zeit der letzten Bewertung, die den Befund bestätigte.
--
-- Mandantengebunden + RLS/FORCE wie jede Kundentabelle; der Mandant kommt aus dem TenantContext des Laufs,
-- nie aus einer Nutzlast. Datums-Version ÜBER dem höchsten ausgelieferten Stand (V20261223120000).
-- =============================================================================

CREATE TABLE IF NOT EXISTS biogas_befund (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID          NOT NULL,
    site_id         UUID          NOT NULL,
    art             TEXT          NOT NULL,
    einheit_nr      INTEGER,
    einheit_key     INTEGER       GENERATED ALWAYS AS (coalesce(einheit_nr, 0)) STORED,
    einheit_name    TEXT,
    zustand         TEXT          NOT NULL DEFAULT 'offen',
    seit            TIMESTAMPTZ   NOT NULL,
    behoben_am      TIMESTAMPTZ,
    bewertet_am     TIMESTAMPTZ   NOT NULL,
    soll_kw         NUMERIC(10,3),
    fuellstand_pct  NUMERIC(5,1),
    voll_in_min     INTEGER,
    motor_steht     BOOLEAN       NOT NULL DEFAULT false,
    verlust_kwh     NUMERIC(12,3),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT biogas_befund_art_chk CHECK (art IN ('motor_steht', 'motor_steht_ohne_grund', 'gasspeicher_voll',
        'gasspeicher_fast_leer', 'sammelstoerung')),
    CONSTRAINT biogas_befund_zustand_chk CHECK (zustand IN ('offen', 'behoben')),
    CONSTRAINT biogas_befund_behoben_chk CHECK ((zustand = 'behoben') = (behoben_am IS NOT NULL))
);

-- Der Mandanten-Index führt mit tenant_id (Löschzug, LoeschzugIndexdeckungTest).
CREATE INDEX IF NOT EXISTS idx_biogas_befund_tenant ON biogas_befund (tenant_id);
-- Ein offener Befund je Anlage, Art und Einheit.
CREATE UNIQUE INDEX IF NOT EXISTS uq_biogas_befund_offen
    ON biogas_befund (site_id, art, einheit_key) WHERE zustand = 'offen';
CREATE INDEX IF NOT EXISTS idx_biogas_befund_site_seit ON biogas_befund (site_id, seit DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON biogas_befund TO ${appDbUser};

ALTER TABLE biogas_befund ENABLE ROW LEVEL SECURITY;
ALTER TABLE biogas_befund FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS biogas_befund_isolation ON biogas_befund;
CREATE POLICY biogas_befund_isolation ON biogas_befund
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
