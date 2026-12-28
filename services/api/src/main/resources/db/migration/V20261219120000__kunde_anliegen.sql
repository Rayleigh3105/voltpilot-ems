-- Anliegen aus dem Portal (VOE-165): wo das Portal früher "Sprechen Sie uns an" sagte, meldet der Kunde jetzt mit
-- einem Klick, was er braucht - die Anfrage wird gespeichert und VoltPilot per Mail gemeldet.
--
-- kunde_anliegen: eine Zeile je Anliegen. "offen" ist nur status = 'offen'; davon gibt es je Kunde, Art und Bezug
-- höchstens eines (Teilindex), damit ein Doppelklick keine zweite Zeile macht. art ist ein geschlossenes Vokabular
-- (schalten-freigabe, direktvermarkter, geraet-uebernehmen, anschrift-aendern, wechselrichter-steuern); bezug ist die
-- Kennung der Anlage oder des Geräts, auf das sich das Anliegen bezieht ('' = keine), notiz ein freier Wunsch (zum
-- Beispiel der Name des Direktvermarkters).
-- mail_status trennt "Anliegen gespeichert" von "Mail an VoltPilot angekommen": scheitert der Versand, bleibt das
-- Anliegen in der Kundenakte sichtbar, mit mail_status = 'fehlgeschlagen' und dem Grund.
--
-- Zugriff: der Kunde liest seine Zeilen und legt Anliegen an (RLS + FORCE). Erledigen und den Mailstatus setzt allein
-- die Admin-Verbindung; die App-Rolle hat kein UPDATE/DELETE.

CREATE TABLE IF NOT EXISTS kunde_anliegen (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID        NOT NULL,
    art          TEXT        NOT NULL,
    bezug        TEXT        NOT NULL DEFAULT '',
    notiz        TEXT        NOT NULL DEFAULT '',
    person_sub   TEXT        NOT NULL,
    person_name  TEXT        NOT NULL,
    angefragt_am TIMESTAMPTZ NOT NULL DEFAULT now(),
    status       TEXT        NOT NULL DEFAULT 'offen',
    erledigt_am  TIMESTAMPTZ,
    erledigt_von TEXT,
    mail_status  TEXT        NOT NULL DEFAULT 'ausstehend',
    mail_fehler  TEXT,
    CONSTRAINT kunde_anliegen_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT kunde_anliegen_art_chk CHECK (art IN ('schalten-freigabe', 'direktvermarkter', 'geraet-uebernehmen',
        'anschrift-aendern', 'wechselrichter-steuern')),
    CONSTRAINT kunde_anliegen_status_chk CHECK (status IN ('offen', 'erledigt')),
    CONSTRAINT kunde_anliegen_mail_chk CHECK (mail_status IN ('ausstehend', 'gesendet', 'fehlgeschlagen')),
    CONSTRAINT kunde_anliegen_laenge_chk CHECK (char_length(bezug) <= 120 AND char_length(notiz) <= 500),
    CONSTRAINT kunde_anliegen_person_chk CHECK (btrim(person_sub) <> '' AND btrim(person_name) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS kunde_anliegen_eines_offen
    ON kunde_anliegen (tenant_id, art, bezug) WHERE status = 'offen';
CREATE INDEX IF NOT EXISTS kunde_anliegen_tenant_am ON kunde_anliegen (tenant_id, angefragt_am DESC);

ALTER TABLE kunde_anliegen ENABLE ROW LEVEL SECURITY;
ALTER TABLE kunde_anliegen FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kunde_anliegen_tenant_isolation ON kunde_anliegen;
CREATE POLICY kunde_anliegen_tenant_isolation ON kunde_anliegen
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON kunde_anliegen FROM ${appDbUser};
GRANT SELECT, INSERT ON kunde_anliegen TO ${appDbUser};
