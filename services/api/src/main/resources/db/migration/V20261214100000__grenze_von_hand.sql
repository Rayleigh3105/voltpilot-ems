-- Die Grenze von Hand an einer Anlagensteuerung (docs/contracts/v2/koppelbild.md §15 „Eingriff von Hand“): ein Mensch
-- begrenzt die Leistung des Motors aus dem Portal, auf Zeit oder bis er die Grenze aufhebt.
--
--   * device_override                     bekommt die Art 'erzeugung_begrenzen': Komponente und Wert (target_value, kW)
--                                         Pflicht, das Ende darf fehlen. Es ist die EINZIGE Art von Hand ohne Ende;
--                                         Pause und Speicher brauchen ihres weiter. Regel und Vektoren:
--                                         docs/contracts/v2/override-vectors.json, Block `zeilen`
--                                         (uems/RuheRegel.zeileAbgelehnt).
--   * grenze_von_hand                     der Verlauf: wer wann auf wie viel gestellt hat, bis wann und wie es endete.
--                                         device_override hält nur, was gerade gilt.
--   * anlagensteuerung_betriebsgrenzen    je Anlagensteuerung die Mindestlast des Motors und ob bestätigt ist, dass er
--                                         bei 0 kW sauber abstellt. Ohne Zeile ist beides unbekannt.
--
-- Rein additiv: keine Bestandszeile ändert sich. Mandantenzaun (RLS + FORCE) und Standortzaun wie koppelbild_freigabe;
-- beide neuen Tabellen gehen mit Anlage, Gerät und Kundenbereich.

ALTER TABLE device_override DROP CONSTRAINT IF EXISTS device_override_kind_check;
ALTER TABLE device_override ADD CONSTRAINT device_override_kind_check
    CHECK (kind IN ('speicher_halten', 'speicher_laden', 'pause', 'erzeugung_begrenzen'));

ALTER TABLE device_override DROP CONSTRAINT IF EXISTS device_override_ende_chk;
ALTER TABLE device_override ADD CONSTRAINT device_override_ende_chk
    CHECK (ends_at IS NOT NULL OR coalesce(herkunft = 'funktion', false) OR kind = 'erzeugung_begrenzen');

ALTER TABLE device_override DROP CONSTRAINT IF EXISTS device_override_grenze_wert_chk;
ALTER TABLE device_override ADD CONSTRAINT device_override_grenze_wert_chk
    CHECK (kind <> 'erzeugung_begrenzen' OR coalesce(target_value >= 0, false));

CREATE TABLE IF NOT EXISTS grenze_von_hand (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID          NOT NULL,
    site_id         UUID          NOT NULL,
    -- Die Anlagensteuerung (geraet, Geräteart controller) und ihre Komponente zum Zeitpunkt des Setzens.
    geraet_id       UUID          NOT NULL,
    entity_id       UUID          NOT NULL,
    wert_kw         NUMERIC(10,3) NOT NULL,
    -- Das obere Ende des Bands beim Setzen (100 %).
    voll_kw         NUMERIC(10,3) NOT NULL,
    gesetzt_at      TIMESTAMPTZ   NOT NULL,
    gesetzt_sub     TEXT          NOT NULL,
    gesetzt_name    TEXT          NOT NULL,
    gesetzt_rolle   TEXT,
    gesetzt_art     TEXT          NOT NULL,
    -- NULL = bis jemand sie aufhebt.
    gilt_bis        TIMESTAMPTZ,
    beendet_at      TIMESTAMPTZ,
    beendet_wie     TEXT,
    -- Nur, wenn ein Mensch sie beendet hat (aufgehoben, ersetzt).
    beendet_sub     TEXT,
    beendet_name    TEXT,
    beendet_rolle   TEXT,
    beendet_art     TEXT,
    -- Die tägliche Erinnerung an eine Grenze ohne Ende: wie oft und zuletzt wann.
    erinnert_nr     INTEGER       NOT NULL DEFAULT 0,
    erinnert_at     TIMESTAMPTZ,
    CONSTRAINT grenze_von_hand_tenant_fk FOREIGN KEY (tenant_id)
        REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT grenze_von_hand_site_fk FOREIGN KEY (site_id, tenant_id)
        REFERENCES site (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT grenze_von_hand_geraet_fk FOREIGN KEY (geraet_id, tenant_id)
        REFERENCES geraet (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT grenze_von_hand_wert_chk CHECK (wert_kw >= 0 AND voll_kw > 0 AND wert_kw < voll_kw),
    CONSTRAINT grenze_von_hand_zeit_chk CHECK (
        (gilt_bis IS NULL OR gilt_bis > gesetzt_at) AND (beendet_at IS NULL OR beendet_at >= gesetzt_at)),
    CONSTRAINT grenze_von_hand_wer_chk CHECK (
        gesetzt_art IN ('kunde', 'unterstuetzung', 'voltpilot', 'notfall') AND btrim(gesetzt_name) <> ''
        AND (beendet_art IS NULL OR beendet_art IN ('kunde', 'unterstuetzung', 'voltpilot', 'notfall'))),
    CONSTRAINT grenze_von_hand_ende_chk CHECK (
        (beendet_at IS NULL) = (beendet_wie IS NULL)
        AND (beendet_wie IS NULL OR beendet_wie IN ('aufgehoben', 'ersetzt', 'abgelaufen', 'freigabe_entfallen'))
        AND (beendet_wie IN ('aufgehoben', 'ersetzt')) IS NOT DISTINCT FROM
            (CASE WHEN beendet_wie IS NULL THEN NULL ELSE beendet_sub IS NOT NULL END))
);

-- Je Anlagensteuerung höchstens eine laufende Grenze.
CREATE UNIQUE INDEX IF NOT EXISTS uq_grenze_von_hand_laufend
    ON grenze_von_hand (entity_id) WHERE beendet_at IS NULL;
-- Der Verlauf der Anlage (Vorgaben, Aktivität) und die Fremdschlüssel.
CREATE INDEX IF NOT EXISTS idx_grenze_von_hand_site ON grenze_von_hand (tenant_id, site_id, gesetzt_at DESC);
CREATE INDEX IF NOT EXISTS idx_grenze_von_hand_geraet ON grenze_von_hand (tenant_id, geraet_id);

CREATE TABLE IF NOT EXISTS anlagensteuerung_betriebsgrenzen (
    geraet_id             UUID          PRIMARY KEY,
    tenant_id             UUID          NOT NULL,
    site_id               UUID          NOT NULL,
    mindestlast_kw        NUMERIC(10,3),
    -- Bestätigt: der Motor stellt bei einer Grenze von 0 kW sauber ab. Vorher gibt es „Aus“ im Portal nicht.
    abstellen_bestaetigt  BOOLEAN       NOT NULL DEFAULT false,
    geaendert_at          TIMESTAMPTZ   NOT NULL,
    geaendert_sub         TEXT          NOT NULL,
    geaendert_name        TEXT          NOT NULL,
    CONSTRAINT anlagensteuerung_betriebsgrenzen_tenant_fk FOREIGN KEY (tenant_id)
        REFERENCES tenant (id) ON DELETE CASCADE,
    CONSTRAINT anlagensteuerung_betriebsgrenzen_site_fk FOREIGN KEY (site_id, tenant_id)
        REFERENCES site (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT anlagensteuerung_betriebsgrenzen_geraet_fk FOREIGN KEY (geraet_id, tenant_id)
        REFERENCES geraet (id, tenant_id) ON DELETE CASCADE,
    CONSTRAINT anlagensteuerung_betriebsgrenzen_wert_chk CHECK (mindestlast_kw IS NULL OR mindestlast_kw > 0)
);
CREATE INDEX IF NOT EXISTS idx_anlagensteuerung_betriebsgrenzen_site
    ON anlagensteuerung_betriebsgrenzen (tenant_id, site_id);
CREATE INDEX IF NOT EXISTS idx_anlagensteuerung_betriebsgrenzen_geraet
    ON anlagensteuerung_betriebsgrenzen (tenant_id, geraet_id);

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['grenze_von_hand', 'anlagensteuerung_betriebsgrenzen'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
        EXECUTE format('CREATE POLICY %I ON %I '
            || 'USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) '
            || 'WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
            t || '_tenant_isolation', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_site_scope', t);
        EXECUTE format('CREATE POLICY %I ON %I AS RESTRICTIVE '
            || 'USING (uems_zugriff_unternehmensweit() OR uems_zugriff_anlage_sichtbar(site_id, tenant_id)) '
            || 'WITH CHECK (uems_zugriff_unternehmensweit() OR uems_zugriff_anlage_sichtbar(site_id, tenant_id))',
            t || '_site_scope', t);
    END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON grenze_von_hand TO ${appDbUser};
GRANT SELECT, INSERT, UPDATE, DELETE ON anlagensteuerung_betriebsgrenzen TO ${appDbUser};
