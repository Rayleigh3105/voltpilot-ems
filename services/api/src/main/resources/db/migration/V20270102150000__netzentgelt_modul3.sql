-- Zeitvariables Netzentgelt (§ 14a EnWG, Modul 3).
--
-- netz_modul3 ist Plattform-Wissen ohne Mandant: je Netzbetreiber, Jahr und Quartal die drei Netzentgelt-Stufen (ct/kWh
-- NETTO) und die Zeitfenster der teuren (HT) und günstigen (NT) Stufe; die übrige Zeit ist die normale Stufe. Der
-- Dienst market-data schreibt sie aus der Par14a-Database (the78mole, CC BY 4.0,
-- https://github.com/the78mole/Par14a-Database); die App liest nur. aktiv = FALSE: der Netzbetreiber setzt das Quartal
-- aus, es gilt die normale Stufe. Das ist etwas anderes als ein fehlendes Jahr, für das das jüngste ältere weiter gilt.
--
-- Die Wahl einer Anlage ist ein vierter Teil ihrer Preisfassung (V20261126223000): site trägt die heutige Wahl,
-- anlage_preisfassung je Tag, ab dem sie gilt, samt dem Netzbetreiber dieses Tages - ein Wechsel des Netzbetreibers
-- rechnet vergangene Tage nicht um.

ALTER TABLE netz_betreiber ADD COLUMN par14a_vnb_id TEXT;
CREATE UNIQUE INDEX netz_betreiber_par14a_eins ON netz_betreiber (par14a_vnb_id);

CREATE TABLE netz_modul3 (
    netz_betreiber_id  UUID         NOT NULL REFERENCES netz_betreiber (id) ON DELETE CASCADE,
    jahr               INTEGER      NOT NULL,
    quartal            INTEGER      NOT NULL,
    aktiv              BOOLEAN      NOT NULL,
    ht_ct              NUMERIC(6,3) NOT NULL,
    st_ct              NUMERIC(6,3) NOT NULL,
    nt_ct              NUMERIC(6,3) NOT NULL,
    -- "17:00-21:00|22:45-06:00"; ein Ende vor dem Beginn reicht über Mitternacht.
    ht_fenster         TEXT         NOT NULL,
    nt_fenster         TEXT         NOT NULL,
    status             TEXT         NOT NULL,
    stand              TEXT         NOT NULL,
    preisblatt_url     TEXT,
    geladen_am         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (netz_betreiber_id, jahr, quartal),
    CONSTRAINT netz_modul3_jahr_chk CHECK (jahr BETWEEN 2024 AND 2100),
    CONSTRAINT netz_modul3_quartal_chk CHECK (quartal BETWEEN 1 AND 4),
    CONSTRAINT netz_modul3_stufen_chk CHECK (ht_ct >= st_ct AND st_ct >= nt_ct AND nt_ct >= 0),
    CONSTRAINT netz_modul3_status_chk CHECK (status IN ('vorlaeufig', 'endgueltig'))
);

REVOKE ALL ON netz_modul3 FROM ${appDbUser}, ${adminDbUser};
GRANT SELECT ON netz_modul3 TO ${appDbUser}, ${adminDbUser};

ALTER TABLE site
    ADD COLUMN netzentgelt_modul3       BOOLEAN NOT NULL DEFAULT FALSE,
    -- Von Hand vom Preisblatt: {"htCt","stCt","ntCt","htFenster","ntFenster","quartale":[1,2,3,4]}; NULL = die Werte
    -- des Netzbetreibers aus netz_modul3.
    ADD COLUMN netzentgelt_modul3_eigen JSONB,
    ADD CONSTRAINT site_modul3_eigen_chk CHECK (netzentgelt_modul3 OR netzentgelt_modul3_eigen IS NULL);

ALTER TABLE anlage_preisfassung
    ADD COLUMN modul3                  BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN modul3_netzbetreiber_id UUID,
    ADD COLUMN modul3_eigen            JSONB;

CREATE OR REPLACE VIEW anlage_preiszeitraum WITH (security_invoker = true) AS
SELECT f.site_id,
       f.tenant_id,
       f.gueltig_ab,
       CASE WHEN f.gueltig_ab IS NULL THEN '-infinity'::timestamptz
            ELSE f.gueltig_ab::timestamp AT TIME ZONE 'Europe/Berlin' END AS von,
       COALESCE(lead(f.gueltig_ab::timestamp AT TIME ZONE 'Europe/Berlin') OVER w,
                'infinity'::timestamptz) AS bis,
       f.tarif_art,
       f.tarif_param_ct_kwh,
       f.preisblatt,
       f.netzentgelt_arbeitspreis_ct,
       f.stromsteuer_ct,
       f.konzessionsabgabe_ct,
       f.umlagen_ct,
       f.vertriebsaufschlag_ct,
       f.ust_pct,
       f.komponenten_stand,
       f.einspeiseverguetung_ct_kwh,
       f.inbetriebnahme_ab_solarspitzengesetz,
       f.modul3,
       f.modul3_netzbetreiber_id,
       f.modul3_eigen
  FROM anlage_preisfassung f
 WHERE f.aufgehoben_am IS NULL
WINDOW w AS (PARTITION BY f.site_id ORDER BY f.gueltig_ab NULLS FIRST);

-- -----------------------------------------------------------------------------
-- Die Wahl ab einem Tag (auch nach heute, NULL = von Anfang an), dieselbe Fortschreibung wie
-- anlage_preisfassung_setzen: die Fassung, die am Tag gilt, und jede spätere bekommen die Wahl; die anderen Teile
-- bleiben je Tag. p_modul3 NULL = nur der Netzbetreiber wechselt: Wahl und eigene Preise jeder Fassung bleiben, und
-- Fassungen ohne Modul 3 bleiben unberührt - sonst verlöre ein Wechsel eine geplante Abwahl oder das Ende zur
-- künftigen Leistungsmessung.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION anlage_preisfassung_modul3_setzen(
    p_site UUID, p_ab DATE, p_modul3 BOOLEAN, p_netzbetreiber UUID, p_eigen JSONB
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    ab_k   DATE := COALESCE(p_ab, '-infinity'::date);
    f      anlage_preisfassung%ROWTYPE;
    basis  anlage_preisfassung%ROWTYPE;
    am_tag BOOLEAN := FALSE;
BEGIN
    PERFORM 1 FROM site WHERE id = p_site FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    SELECT * INTO basis FROM anlage_preisfassung
     WHERE site_id = p_site AND aufgehoben_am IS NULL
       AND COALESCE(gueltig_ab, '-infinity'::date) <= ab_k
     ORDER BY COALESCE(gueltig_ab, '-infinity'::date) DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Anlage % hat keine Preisfassung', p_site USING ERRCODE = 'invalid_parameter_value';
    END IF;

    FOR f IN SELECT * FROM anlage_preisfassung
              WHERE site_id = p_site AND aufgehoben_am IS NULL
                AND COALESCE(gueltig_ab, '-infinity'::date) >= ab_k
              ORDER BY COALESCE(gueltig_ab, '-infinity'::date)
    LOOP
        IF COALESCE(f.gueltig_ab, '-infinity'::date) = ab_k THEN
            am_tag := TRUE;
        END IF;
        CONTINUE WHEN p_modul3 IS NULL
            AND (NOT f.modul3 OR f.modul3_netzbetreiber_id IS NOT DISTINCT FROM p_netzbetreiber);
        UPDATE anlage_preisfassung SET aufgehoben_am = clock_timestamp() WHERE id = f.id;
        f.id := gen_random_uuid();
        f.aufgehoben_am := NULL;
        f.created_at := now();
        f.modul3_netzbetreiber_id := p_netzbetreiber;
        IF p_modul3 IS NOT NULL THEN
            f.modul3 := p_modul3;
            f.modul3_eigen := p_eigen;
        END IF;
        INSERT INTO anlage_preisfassung SELECT f.*;
    END LOOP;

    IF NOT am_tag AND (p_modul3 IS NOT NULL
            OR (basis.modul3 AND basis.modul3_netzbetreiber_id IS DISTINCT FROM p_netzbetreiber)) THEN
        basis.id := gen_random_uuid();
        basis.gueltig_ab := p_ab;
        basis.aufgehoben_am := NULL;
        basis.created_at := now();
        basis.modul3_netzbetreiber_id := p_netzbetreiber;
        IF p_modul3 IS NOT NULL THEN
            basis.modul3 := p_modul3;
            basis.modul3_eigen := p_eigen;
        END IF;
        INSERT INTO anlage_preisfassung SELECT basis.*;
    END IF;
END $$;

-- Schreibt site nur nach, was am Tag noch nicht gilt: die Zustellung einer fälligen Fassung
-- (PreisfassungZustellungLaeufer) und das Nachziehen der heutigen Wahl überschreiben so keine spätere.
CREATE OR REPLACE FUNCTION anlage_preisfassung_modul3_aufzeichnen() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE
    tag DATE := anlage_preisfassung_ab();
BEGIN
    IF NEW.netzbetreiber_id IS DISTINCT FROM OLD.netzbetreiber_id THEN
        PERFORM anlage_preisfassung_modul3_setzen(NEW.id, tag, NULL, NEW.netzbetreiber_id, NULL);
    END IF;
    IF (NEW.netzentgelt_modul3 IS DISTINCT FROM OLD.netzentgelt_modul3
            OR NEW.netzentgelt_modul3_eigen IS DISTINCT FROM OLD.netzentgelt_modul3_eigen)
            AND NOT EXISTS (
                SELECT 1 FROM anlage_preiszeitraum z
                 WHERE z.site_id = NEW.id
                   AND z.von <= COALESCE(tag::timestamp AT TIME ZONE 'Europe/Berlin', '-infinity'::timestamptz)
                   AND z.bis > COALESCE(tag::timestamp AT TIME ZONE 'Europe/Berlin', '-infinity'::timestamptz)
                   AND z.modul3 = NEW.netzentgelt_modul3
                   AND z.modul3_eigen IS NOT DISTINCT FROM NEW.netzentgelt_modul3_eigen) THEN
        PERFORM anlage_preisfassung_modul3_setzen(NEW.id, tag, NEW.netzentgelt_modul3,
                CASE WHEN NEW.netzentgelt_modul3 THEN NEW.netzbetreiber_id END, NEW.netzentgelt_modul3_eigen);
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER anlage_preisfassung_modul3_aufzeichnen
    AFTER UPDATE OF netzentgelt_modul3, netzentgelt_modul3_eigen, netzbetreiber_id ON site
    FOR EACH ROW EXECUTE FUNCTION anlage_preisfassung_modul3_aufzeichnen();

-- -----------------------------------------------------------------------------
-- Modul 3 gibt es nicht mit Leistungsmessung. Bekommt eine Anlage sie (Leistungspreis oder RLM-Netzanschluss), endet
-- die Wahl ab dem Tag, ab dem sie gemessen wird, samt späterer Fassungen. Ein erst künftig beginnender RLM-Anschluss
-- zählt sofort mit: an seinem ersten Tag feuert kein Auslöser mehr.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION anlage_leistungsmessung_ab(p_site UUID) RETURNS DATE
    LANGUAGE sql STABLE AS $$
    WITH heute AS (SELECT (now() AT TIME ZONE 'Europe/Berlin')::date AS tag)
    SELECT min(ab) FROM (
        SELECT heute.tag AS ab FROM site, heute WHERE site.id = p_site AND site.leistungspreis_eur_kw IS NOT NULL
        UNION ALL
        SELECT greatest(b.gueltig_ab, heute.tag) FROM anlage_netzanschluss b
          JOIN netzanschluss n ON n.id = b.netzanschluss_id AND n.tenant_id = b.tenant_id, heute
         WHERE b.site_id = p_site AND b.aufgehoben_am IS NULL AND n.messung = 'RLM'
           AND (b.gueltig_bis IS NULL OR b.gueltig_bis >= heute.tag)) x
$$;

CREATE OR REPLACE FUNCTION anlage_modul3_beenden(p_site UUID) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    -- Der Tag einer gleichzeitigen Preisänderung dieser Transaktion bleibt ihr erhalten.
    vorher TEXT := current_setting('app.preis_gueltig_ab', true);
    ab     DATE := anlage_leistungsmessung_ab(p_site);
    beginn DATE;
BEGIN
    IF ab IS NULL THEN
        RETURN;
    END IF;
    IF ab <= (now() AT TIME ZONE 'Europe/Berlin')::date THEN
        PERFORM set_config('app.preis_gueltig_ab', '', true);
        UPDATE site SET netzentgelt_modul3 = FALSE, netzentgelt_modul3_eigen = NULL
         WHERE id = p_site AND netzentgelt_modul3;
        PERFORM set_config('app.preis_gueltig_ab', COALESCE(vorher, ''), true);
    END IF;
    SELECT greatest(COALESCE(min(COALESCE(gueltig_ab, ab)), ab), ab) INTO beginn FROM anlage_preiszeitraum
     WHERE site_id = p_site AND modul3 AND bis > ab::timestamp AT TIME ZONE 'Europe/Berlin'
    HAVING count(*) > 0;
    IF FOUND THEN
        PERFORM anlage_preisfassung_modul3_setzen(p_site, beginn, FALSE, NULL, NULL);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION anlage_modul3_messung_pruefen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'netzanschluss' THEN
        PERFORM anlage_modul3_beenden(b.site_id) FROM anlage_netzanschluss b
          WHERE b.netzanschluss_id = NEW.id AND b.aufgehoben_am IS NULL;
    ELSIF TG_TABLE_NAME = 'anlage_netzanschluss' THEN
        PERFORM anlage_modul3_beenden(NEW.site_id);
    ELSE
        PERFORM anlage_modul3_beenden(NEW.id);
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER anlage_modul3_messung AFTER UPDATE OF messung ON netzanschluss
    FOR EACH ROW EXECUTE FUNCTION anlage_modul3_messung_pruefen();
CREATE TRIGGER anlage_modul3_anschluss AFTER INSERT OR UPDATE ON anlage_netzanschluss
    FOR EACH ROW EXECUTE FUNCTION anlage_modul3_messung_pruefen();
CREATE TRIGGER anlage_modul3_leistungspreis AFTER UPDATE OF leistungspreis_eur_kw ON site
    FOR EACH ROW WHEN (NEW.leistungspreis_eur_kw IS NOT NULL)
    EXECUTE FUNCTION anlage_modul3_messung_pruefen();

-- -----------------------------------------------------------------------------
-- Die Rechnung je Viertelstunde der api (SQL-Summen und Java lesen beide hier), Zwilling von
-- voltpilot_optimization/netzentgelt_modul3.py; gemeinsame Prüfwerte:
-- docs/contracts/netzentgelt-modul3-vectors.json. Ergebnis: (Stufe - normale Stufe) x (1 + USt) in ct/kWh.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION netz_modul3_im_fenster(p_fenster TEXT, p_minute INTEGER) RETURNS BOOLEAN
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT EXISTS (
        SELECT 1
          FROM unnest(string_to_array(p_fenster, '|')) AS w,
               LATERAL (SELECT split_part(w, ':', 1)::int * 60 + substr(split_part(w, '-', 1), 4, 2)::int AS von,
                               substr(split_part(w, '-', 2), 1, 2)::int * 60
                                   + substr(split_part(w, '-', 2), 4, 2)::int AS bis) z
         WHERE CASE WHEN z.von < z.bis THEN p_minute >= z.von AND p_minute < z.bis
                    WHEN z.von > z.bis THEN p_minute >= z.von OR p_minute < z.bis
                    ELSE FALSE END)
$$;

CREATE OR REPLACE FUNCTION netz_modul3_aufschlag_ct(
    p_netzbetreiber UUID, p_eigen JSONB, p_ust_pct NUMERIC, p_slot TIMESTAMPTZ
) RETURNS NUMERIC LANGUAGE sql STABLE PARALLEL SAFE AS $$
    WITH t AS (
        SELECT extract(year FROM l)::int AS jahr, extract(quarter FROM l)::int AS quartal,
               extract(hour FROM l)::int * 60 + extract(minute FROM l)::int AS minute
          FROM (SELECT p_slot AT TIME ZONE 'Europe/Berlin' AS l) x
    ), s AS (
        SELECT (p_eigen->>'htCt')::numeric AS ht_ct, (p_eigen->>'stCt')::numeric AS st_ct,
               (p_eigen->>'ntCt')::numeric AS nt_ct, p_eigen->>'htFenster' AS ht_fenster,
               p_eigen->>'ntFenster' AS nt_fenster, t.minute
          FROM t
         WHERE p_eigen IS NOT NULL AND p_eigen->'quartale' @> to_jsonb(t.quartal)
        UNION ALL
        SELECT m.ht_ct, m.st_ct, m.nt_ct, m.ht_fenster, m.nt_fenster, t.minute
          FROM t
          JOIN netz_modul3 m ON m.netz_betreiber_id = p_netzbetreiber AND m.quartal = t.quartal AND m.aktiv
           AND m.jahr = (SELECT max(j.jahr) FROM netz_modul3 j
                          WHERE j.netz_betreiber_id = p_netzbetreiber AND j.jahr <= t.jahr)
         WHERE p_eigen IS NULL
    )
    SELECT COALESCE((
        SELECT CASE WHEN netz_modul3_im_fenster(s.ht_fenster, s.minute) THEN s.ht_ct - s.st_ct
                    WHEN netz_modul3_im_fenster(s.nt_fenster, s.minute) THEN s.nt_ct - s.st_ct
                    ELSE 0 END
          FROM s), 0) * (1 + p_ust_pct / 100.0)
$$;

COMMENT ON TABLE netz_modul3 IS
    'Zeitvariables Netzentgelt (§ 14a Modul 3) je Netzbetreiber, Jahr und Quartal; Quelle: Par14a-Database (the78mole), CC BY 4.0, Fensterschreibweise übernommen.';
