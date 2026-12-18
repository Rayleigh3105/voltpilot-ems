-- Interesse an einem Modul (VOE-156, Teil interesse): der Kunde meldet es im Portal, VoltPilot bucht oder lehnt ab.
--
-- modul_anfrage: eine Zeile je Anfrage. Sie bleibt als Verlauf stehen; "offen" ist nur status = 'angefragt', und
-- davon gibt es je Kunde und Modul höchstens eine (Teilindex), damit ein Doppelklick keine zweite Zeile macht.
-- person_sub/person_name sind die Person, die geklickt hat (Name aus dem Token zum Zeitpunkt des Klicks).
-- mail_status trennt "Anfrage gespeichert" von "Mail an VoltPilot angekommen": scheitert der Versand, bleibt die
-- Anfrage in der Kundenakte sichtbar, mit mail_status = 'fehlgeschlagen' und dem Grund.
--
-- modul_angebot_ausblendung: ein ausgeblendetes Angebot je Person und Modul. Es betrifft nur die ruhigen Angebote
-- auf den Seiten, nie den Abschnitt "Ihr Paket".
--
-- Zugriff: der Kunde liest seine Zeilen und legt Anfragen und Ausblendungen an (RLS + FORCE). Entscheiden
-- (gebucht/abgelehnt) und den Mailstatus setzt allein die Admin-Verbindung; die App-Rolle hat kein UPDATE/DELETE.

CREATE TABLE IF NOT EXISTS modul_anfrage (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID        NOT NULL,
    modul           TEXT        NOT NULL,
    person_sub      TEXT        NOT NULL,
    person_name     TEXT        NOT NULL,
    angefragt_am    TIMESTAMPTZ NOT NULL DEFAULT now(),
    status          TEXT        NOT NULL DEFAULT 'angefragt',
    entschieden_am  TIMESTAMPTZ,
    entschieden_von TEXT,
    mail_status     TEXT        NOT NULL DEFAULT 'ausstehend',
    mail_fehler     TEXT,
    CONSTRAINT modul_anfrage_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT modul_anfrage_kennung_chk CHECK (modul ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
    CONSTRAINT modul_anfrage_status_chk CHECK (status IN ('angefragt', 'gebucht', 'abgelehnt')),
    CONSTRAINT modul_anfrage_mail_chk CHECK (mail_status IN ('ausstehend', 'gesendet', 'fehlgeschlagen')),
    CONSTRAINT modul_anfrage_person_chk CHECK (btrim(person_sub) <> '' AND btrim(person_name) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS modul_anfrage_eine_offene
    ON modul_anfrage (tenant_id, modul) WHERE status = 'angefragt';
CREATE INDEX IF NOT EXISTS modul_anfrage_tenant_am ON modul_anfrage (tenant_id, angefragt_am DESC);

ALTER TABLE modul_anfrage ENABLE ROW LEVEL SECURITY;
ALTER TABLE modul_anfrage FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS modul_anfrage_tenant_isolation ON modul_anfrage;
CREATE POLICY modul_anfrage_tenant_isolation ON modul_anfrage
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON modul_anfrage FROM ${appDbUser};
GRANT SELECT, INSERT ON modul_anfrage TO ${appDbUser};

CREATE TABLE IF NOT EXISTS modul_angebot_ausblendung (
    tenant_id       UUID        NOT NULL,
    person_sub      TEXT        NOT NULL,
    modul           TEXT        NOT NULL,
    ausgeblendet_am TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, person_sub, modul),
    CONSTRAINT modul_angebot_ausblendung_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT modul_angebot_ausblendung_kennung_chk CHECK (modul ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$')
);

ALTER TABLE modul_angebot_ausblendung ENABLE ROW LEVEL SECURITY;
ALTER TABLE modul_angebot_ausblendung FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS modul_angebot_ausblendung_tenant_isolation ON modul_angebot_ausblendung;
CREATE POLICY modul_angebot_ausblendung_tenant_isolation ON modul_angebot_ausblendung
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON modul_angebot_ausblendung FROM ${appDbUser};
GRANT SELECT, INSERT ON modul_angebot_ausblendung TO ${appDbUser};
