-- Fern-Neustart über die Cloud (docs/contracts/v2/mqtt-fern-neustart.md §5):
-- ein Plattform-Admin startet über den bestehenden Befehlsweg eine von drei
-- festen Stufen einer Box (programm, tunnel, box) neu.
--
--   fern_neustart_auftrag   jeder Auftrag ist sein eigener Protokolleintrag:
--                           wer (Subject, Name), wann, welche Box (Referenz,
--                           Gerät, Mandant, Anlage), welche Stufe, und was die
--                           Box quittiert hat (Zustand, Grund, Zeiten).
--
-- Nur die Admin-Rolle (BYPASSRLS) liest und schreibt; die App-Rolle hat kein
-- Recht (O3 wie fernwartung_*: kein Kunden-Lesepfad). Kein Fremdschlüssel auf
-- device: das Protokoll überlebt die Box (BoxDatenBestand.BLEIBT_OHNE_FK).
-- Ein Trigger hält wer, wann, Box und Stufe fest und lässt einen Endzustand
-- nie mehr ändern; DELETE gibt es weder als Recht noch am Trigger vorbei.

CREATE TABLE IF NOT EXISTS fern_neustart_auftrag (
    id             UUID        PRIMARY KEY,
    device_id      UUID        NOT NULL,
    external_ref   TEXT        NOT NULL,
    tenant_id      UUID        NOT NULL,
    site_id        UUID        NOT NULL,
    stufe          TEXT        NOT NULL,
    ausgeloest_am  TIMESTAMPTZ NOT NULL,
    gueltig_bis    TIMESTAMPTZ NOT NULL,
    akteur         TEXT        NOT NULL,
    akteur_name    TEXT,
    zustand        TEXT        NOT NULL DEFAULT 'gesendet',
    grund          TEXT,
    angenommen_am  TIMESTAMPTZ,
    beendet_am     TIMESTAMPTZ,
    laeuft_seit    TIMESTAMPTZ,
    CONSTRAINT fern_neustart_auftrag_stufe_chk CHECK (stufe IN ('programm', 'tunnel', 'box')),
    CONSTRAINT fern_neustart_auftrag_zustand_chk CHECK (zustand IN (
        'gesendet', 'angenommen', 'ausgefuehrt', 'abgelehnt', 'fehlgeschlagen')),
    CONSTRAINT fern_neustart_auftrag_grund_chk CHECK (
        (zustand IN ('gesendet', 'angenommen', 'ausgefuehrt') AND grund IS NULL)
        OR (zustand = 'abgelehnt' AND grund IN (
            'abgelaufen', 'zu_oft', 'nicht_unterstuetzt', 'update_laeuft', 'laeuft_schon', 'ungueltig'))
        OR (zustand = 'fehlgeschlagen' AND grund IN ('befehl_fehlgeschlagen', 'kein_neustart', 'unterbrochen'))),
    CONSTRAINT fern_neustart_auftrag_akteur_chk CHECK (btrim(akteur) <> ''),
    CONSTRAINT fern_neustart_auftrag_frist_chk CHECK (gueltig_bis > ausgeloest_am)
);

CREATE INDEX IF NOT EXISTS idx_fern_neustart_auftrag_box
    ON fern_neustart_auftrag (device_id, ausgeloest_am DESC);
CREATE INDEX IF NOT EXISTS idx_fern_neustart_auftrag_zeit
    ON fern_neustart_auftrag (ausgeloest_am DESC);

-- Fortschreiben nur vorwärts: wer, wann, Box und Stufe bleiben; ein
-- Endzustand bleibt. Die Regel der Übergänge selbst prüft die Anwendung
-- (FernNeustartVertrag.weiter); hier steht die Grenze, die keine Anwendung
-- überschreiten kann.
CREATE OR REPLACE FUNCTION fern_neustart_auftrag_nur_vorwaerts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'fern_neustart_auftrag: Protokoll, kein DELETE';
  END IF;
  IF NEW.id <> OLD.id OR NEW.device_id <> OLD.device_id OR NEW.external_ref <> OLD.external_ref
     OR NEW.tenant_id <> OLD.tenant_id OR NEW.site_id <> OLD.site_id OR NEW.stufe <> OLD.stufe
     OR NEW.ausgeloest_am <> OLD.ausgeloest_am OR NEW.gueltig_bis <> OLD.gueltig_bis
     OR NEW.akteur <> OLD.akteur OR NEW.akteur_name IS DISTINCT FROM OLD.akteur_name THEN
    RAISE EXCEPTION 'fern_neustart_auftrag: wer, wann, Box und Stufe bleiben';
  END IF;
  IF OLD.zustand IN ('ausgefuehrt', 'abgelehnt', 'fehlgeschlagen') THEN
    RAISE EXCEPTION 'fern_neustart_auftrag: Endzustand % bleibt', OLD.zustand;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS fern_neustart_auftrag_nur_vorwaerts ON fern_neustart_auftrag;
CREATE TRIGGER fern_neustart_auftrag_nur_vorwaerts BEFORE UPDATE OR DELETE ON fern_neustart_auftrag
    FOR EACH ROW EXECUTE FUNCTION fern_neustart_auftrag_nur_vorwaerts();

-- Rechte: V2/V4 vergeben per ALTER DEFAULT PRIVILEGES alles an beide Rollen.
-- Die App-Rolle bekommt nichts, die Admin-Rolle Lesen, Anlegen, Fortschreiben.
REVOKE ALL ON fern_neustart_auftrag FROM ${appDbUser};
REVOKE ALL ON fern_neustart_auftrag FROM ${adminDbUser};
GRANT SELECT, INSERT, UPDATE ON fern_neustart_auftrag TO ${adminDbUser};

-- Zweiter Riegel: RLS ohne Policy. Die App-Rolle sähe selbst mit einem
-- versehentlichen GRANT keine Zeile; voltpilot_admin (BYPASSRLS) ist nicht
-- berührt.
ALTER TABLE fern_neustart_auftrag ENABLE ROW LEVEL SECURITY;
ALTER TABLE fern_neustart_auftrag FORCE ROW LEVEL SECURITY;
