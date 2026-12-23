-- =============================================================================
-- V20261223100000 - pv_befund: was der PV-Befund-Dienst an einer PV-Anlage
-- gefunden hat (VOE-280 Teil pv-befunde). ADDITIV (nur neue Tabelle).
-- -----------------------------------------------------------------------------
-- Der Dienst (PvBefundDienst) bewertet alle 5 Minuten je PV-Einheit. Eine Zeile
-- gibt es NUR für einen Befund - nie für "in Ordnung" - und nur einen offenen
-- Befund je (Anlage, Art, Einheit): `zustand = 'offen'` hält ihn, `'behoben'`
-- schließt ihn, die Zeile bleibt als Verlauf stehen.
--
--   art           'liefert_nichts'    Wechselrichter liefert nichts, obwohl die
--                                     erwartete Leistung über 10 % der
--                                     Nennleistung liegt und andere Einheiten
--                                     liefern (15 Minuten)
--                 'unter_erwartung'   Einheit liegt unter der Erwartung (Anlagen-
--                                     Check, nach Stufe 2 aus Satellit)
--   einheit_id    die bestätigte PV-Einheit (register_einheit). Kein Fremdschlüssel:
--                 eine gelöschte Einheit nimmt ihren Verlauf nicht mit.
--   entity_id     die Messreihe des Geräts der Einheit (für den Link zum Gerät).
--   seit          Beginn des Befunds (Beginn der ersten Bewertung, die ihn trug).
--   erwartet_kw   erwartete Leistung der letzten Bewertung (liefert_nichts).
--   verlust_kwh   erwartete minus gemessene Energie seit `seit`; NULL = nicht zu
--                 sagen, nie 0.
--   verlust_eur   dasselbe in Euro, mit der Tarif- und Vergütungsgrundlage der
--                 Erlösanzeige (EarningsRepository); NULL ohne bepreiste Anlage.
--   ursachen      Kennungen möglicher Ursachen (Reihenfolge = Wahrscheinlichkeit).
--   bewertet_am   Zeit der letzten Bewertung, die den Befund bestätigte.
--
-- Mandantengebunden + RLS/FORCE wie jede Kundentabelle; der Mandant kommt aus
-- dem TenantContext des Laufs, nie aus einer Nutzlast.
-- Datums-Version ÜBER dem höchsten ausgelieferten Stand (V20261222120000).
-- =============================================================================

CREATE TABLE IF NOT EXISTS pv_befund (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID          NOT NULL,
    site_id      UUID          NOT NULL,
    einheit_id   UUID          NOT NULL,
    entity_id    TEXT,
    art          TEXT          NOT NULL,
    zustand      TEXT          NOT NULL DEFAULT 'offen',
    seit         TIMESTAMPTZ   NOT NULL,
    behoben_am   TIMESTAMPTZ,
    bewertet_am  TIMESTAMPTZ   NOT NULL,
    erwartet_kw  NUMERIC(10,3),
    verlust_kwh  NUMERIC(12,3),
    verlust_eur  NUMERIC(12,2),
    ursachen     JSONB         NOT NULL DEFAULT '[]'::jsonb,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT pv_befund_art_chk CHECK (art IN ('liefert_nichts', 'unter_erwartung')),
    CONSTRAINT pv_befund_zustand_chk CHECK (zustand IN ('offen', 'behoben')),
    CONSTRAINT pv_befund_behoben_chk CHECK ((zustand = 'behoben') = (behoben_am IS NOT NULL))
);

-- Der Mandanten-Index führt mit tenant_id (Löschzug, LoeschzugIndexdeckungTest).
CREATE INDEX IF NOT EXISTS idx_pv_befund_tenant ON pv_befund (tenant_id);
-- Ein offener Befund je Anlage, Art und Einheit.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pv_befund_offen
    ON pv_befund (site_id, art, einheit_id) WHERE zustand = 'offen';
CREATE INDEX IF NOT EXISTS idx_pv_befund_site_seit ON pv_befund (site_id, seit DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON pv_befund TO ${appDbUser};

ALTER TABLE pv_befund ENABLE ROW LEVEL SECURITY;
ALTER TABLE pv_befund FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pv_befund_isolation ON pv_befund;
CREATE POLICY pv_befund_isolation ON pv_befund
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
