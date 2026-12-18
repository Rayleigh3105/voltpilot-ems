-- Gebuchte Module je Kunde (VOE-156, Teil modul-grundlage; Katalog docs/contracts/v2/modul-katalog.json).
--
-- Eine Zeile ist ein Buchungszeitraum eines Moduls: [gebucht_ab, endet_am], beide Tage eingeschlossen.
-- endet_am ist der LETZTE Tag, an dem das Modul gilt (NULL = läuft weiter); am Tag danach gilt es nicht mehr.
-- Eine Buchung wird beendet, indem endet_am gesetzt wird, und eine spätere Neubuchung ist eine neue Zeile:
-- so bleibt der Verlauf (wer buchte wann was, mit welchen Lücken) in der Tabelle selbst. Zeiträume desselben
-- Kunden und Moduls überschneiden sich nie.
--
-- Die Basis (Zuhause oder Industrie) hat hier keine Zeile: sie folgt aus tenant.segment (B2C -> Zuhause,
-- CI -> Industrie) und wird vom Katalog abgeleitet, nie gespeichert.
--
-- Die Modul-Kennung wird NICHT gegen eine Liste geprüft: die Liste lebt im Katalog, nicht im Schema.
-- Ob ein Modul fertig und für die Basis buchbar ist, entscheidet die Buchung im Code.
--
-- Zugriff: der Kunde liest nur seine eigenen Zeilen (RLS + FORCE). Gebucht wird allein von VoltPilot über die
-- Admin-Verbindung (BYPASSRLS, Standardrechte aus V4); die App-Rolle bekommt deshalb nur SELECT.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS tenant_modul (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID        NOT NULL,
    modul        TEXT        NOT NULL,
    gebucht_ab   DATE        NOT NULL,
    endet_am     DATE,
    gebucht_von  TEXT        NOT NULL,
    angelegt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT tenant_modul_tenant_fk FOREIGN KEY (tenant_id)
        REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT tenant_modul_kennung_chk CHECK (modul ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
    CONSTRAINT tenant_modul_zeitraum_chk CHECK (endet_am IS NULL OR endet_am >= gebucht_ab),
    CONSTRAINT tenant_modul_von_chk CHECK (btrim(gebucht_von) <> ''),
    CONSTRAINT tenant_modul_kein_ueberlapp EXCLUDE USING gist (
        tenant_id WITH =, modul WITH =, daterange(gebucht_ab, endet_am, '[]') WITH &&)
);

ALTER TABLE tenant_modul ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_modul FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_modul_tenant_isolation ON tenant_modul;
CREATE POLICY tenant_modul_tenant_isolation ON tenant_modul
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- V2s Standardrechte gäben der App-Rolle sonst auch INSERT, UPDATE und DELETE.
REVOKE ALL ON tenant_modul FROM ${appDbUser};
GRANT SELECT ON tenant_modul TO ${appDbUser};
