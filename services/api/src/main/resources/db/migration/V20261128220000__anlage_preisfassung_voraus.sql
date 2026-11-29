-- =============================================================================
-- V20261128220000 - PREISFASSUNG IN DIE ZUKUNFT (vp-anlage-s4, Bericht
-- vp-anlage-konzept-n1 §6.6/§9 E4): eine Preisänderung darf ab einem Tag NACH
-- heute gelten - „Gilt ab heute · ändern" mit der Antwort „Ab einem Tag" auch
-- in die Zukunft, statt wie bisher (V20261126223000) abgelehnt (22023).
-- -----------------------------------------------------------------------------
-- DER BISHERIGE WEG BLEIBT UNVERÄNDERT: `anlage_preisfassung_ab()` lehnt eine
-- künftige Fassung weiterhin ab, und die Trigger an `site`/`site_supply_price`
-- schreiben weiterhin NUR eine Fassung ab heute oder davor - denn `site` und
-- `site_supply_price` BLEIBEN die heute wirksame Fassung (Kopf von
-- V20261126223000); ein Schreibweg darf sie nie vorzeitig auf einen erst
-- künftig wirksamen Wert setzen, sonst läse der Optimierer und die Box den
-- künftigen Wert schon heute.
--
-- Eine KÜNFTIGE Fassung schreibt deshalb diese neue Funktion
-- `anlage_preisfassung_voraus_setzen`: dieselbe Fortschreibung wie
-- `anlage_preisfassung_setzen` (jede spätere Fassung ab dem Tag aufheben und mit
-- dem geänderten Teil neu schreiben, sonst eine neue Fassung an der Basis
-- einfügen), aber mit den NEUEN Werten als Parameter statt aus `site` /
-- `site_supply_price` gelesen - denn diese Spalten behalten ja ihren heutigen
-- Stand, bis der Tag kommt. Der Aufrufer (die drei Preis-Controller) lässt
-- `site`/`site_supply_price` bei einer künftigen Änderung unverändert und ruft
-- stattdessen diese Funktion mit den gewünschten neuen Werten.
--
-- WER DIE KÜNFTIGE FASSUNG DANN ZUSTELLT (an `site`/`site_supply_price`, wenn
-- ihr Tag „heute" wird): `PreisfassungZustellungLaeufer` (Java), nach dem
-- Muster von `LadeparkGrenzeLaeufer` - ein zustandsloser Vergleich „die jetzt
-- wirksame Fassung gegen den heutigen Stand von site/site_supply_price", der
-- bei einem Unterschied den normalen (unveränderten) Schreibweg aufruft. Kein
-- neues Feld „zugestellt" nötig: der Vergleich holt nach einem Ausfall selbst
-- nach, wie beim Ladepark-Läufer.
--
-- Zusätzlich liest `SlotEconomics.heutigePreisFassungJoinSql` künftig den
-- Zeitraum, der JETZT gilt (wie `preisFassungJoinSql` mit `now()`), statt sich
-- auf „die letzte Fassung endet nie" zu verlassen - eine künftige Fassung wäre
-- sonst für "heute" gehalten worden. Reiner Java-Zwilling, keine SQL-Änderung.
-- =============================================================================

CREATE OR REPLACE FUNCTION anlage_preisfassung_voraus_setzen(
    p_site UUID, p_teil TEXT, p_ab DATE,
    p_tarif_art TEXT, p_tarif_param_ct_kwh NUMERIC,
    p_preisblatt BOOLEAN, p_netzentgelt_arbeitspreis_ct NUMERIC, p_stromsteuer_ct NUMERIC,
    p_konzessionsabgabe_ct NUMERIC, p_umlagen_ct NUMERIC, p_vertriebsaufschlag_ct NUMERIC,
    p_ust_pct NUMERIC, p_komponenten_stand DATE,
    p_einspeiseverguetung_ct_kwh NUMERIC, p_inbetriebnahme_ab_solarspitzengesetz BOOLEAN
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    heute  DATE := (now() AT TIME ZONE 'Europe/Berlin')::date;
    f      anlage_preisfassung%ROWTYPE;
    basis  anlage_preisfassung%ROWTYPE;
    am_tag BOOLEAN := FALSE;
BEGIN
    IF p_teil NOT IN ('tarif', 'preisblatt', 'verguetung') THEN
        RAISE EXCEPTION 'Unbekannter Preisteil %', p_teil USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF p_ab IS NULL OR NOT isfinite(p_ab) OR p_ab <= heute THEN
        RAISE EXCEPTION 'Eine künftige Preisfassung gilt erst ab einem Tag nach heute, nicht ab %', p_ab
            USING ERRCODE = 'invalid_parameter_value', CONSTRAINT = 'anlage_preisfassung_tag';
    END IF;
    -- Dieselbe Sperre wie der heutige Weg: zwei Änderungen derselben Anlage laufen nacheinander.
    -- Fehlt die Anlage (wird gerade gelöscht), gibt es nichts aufzuzeichnen.
    PERFORM 1 FROM site WHERE id = p_site FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- Die Fassung, die am künftigen Tag gälte, wäre heute schon so (die Basis für die anderen Teile).
    SELECT * INTO basis FROM anlage_preisfassung
     WHERE site_id = p_site AND aufgehoben_am IS NULL
       AND COALESCE(gueltig_ab, '-infinity'::date) <= p_ab
     ORDER BY COALESCE(gueltig_ab, '-infinity'::date) DESC LIMIT 1;
    IF NOT FOUND THEN
        -- Nur denkbar, wenn der Gründungs-Trigger umgangen wurde (siehe Schwester-Funktion).
        RAISE EXCEPTION 'Anlage % hat keine Preisfassung', p_site USING ERRCODE = 'invalid_parameter_value';
    END IF;

    -- Jede schon vorhandene KÜNFTIGE Fassung ab dem Tag: aufheben und mit dem geänderten Teil neu schreiben.
    FOR f IN SELECT * FROM anlage_preisfassung
              WHERE site_id = p_site AND aufgehoben_am IS NULL
                AND COALESCE(gueltig_ab, '-infinity'::date) >= p_ab
              ORDER BY COALESCE(gueltig_ab, '-infinity'::date)
    LOOP
        IF COALESCE(f.gueltig_ab, '-infinity'::date) = p_ab THEN
            am_tag := TRUE;
        END IF;
        UPDATE anlage_preisfassung SET aufgehoben_am = clock_timestamp() WHERE id = f.id;
        f.id := gen_random_uuid();
        f.aufgehoben_am := NULL;
        f.created_at := now();
        IF p_teil = 'tarif' THEN
            f.tarif_art := p_tarif_art;
            f.tarif_param_ct_kwh := p_tarif_param_ct_kwh;
        ELSIF p_teil = 'verguetung' THEN
            f.einspeiseverguetung_ct_kwh := p_einspeiseverguetung_ct_kwh;
            f.inbetriebnahme_ab_solarspitzengesetz := p_inbetriebnahme_ab_solarspitzengesetz;
        ELSE
            f.preisblatt := p_preisblatt;
            f.netzentgelt_arbeitspreis_ct := p_netzentgelt_arbeitspreis_ct;
            f.stromsteuer_ct := p_stromsteuer_ct;
            f.konzessionsabgabe_ct := p_konzessionsabgabe_ct;
            f.umlagen_ct := p_umlagen_ct;
            f.vertriebsaufschlag_ct := p_vertriebsaufschlag_ct;
            f.ust_pct := p_ust_pct;
            f.komponenten_stand := p_komponenten_stand;
        END IF;
        INSERT INTO anlage_preisfassung SELECT f.*;
    END LOOP;

    -- Am Tag selbst gab es noch keine Fassung: die an der Basis geltende mit dem neuen Teil ab dem Tag.
    IF NOT am_tag THEN
        basis.id := gen_random_uuid();
        basis.gueltig_ab := p_ab;
        basis.aufgehoben_am := NULL;
        basis.created_at := now();
        IF p_teil = 'tarif' THEN
            basis.tarif_art := p_tarif_art;
            basis.tarif_param_ct_kwh := p_tarif_param_ct_kwh;
        ELSIF p_teil = 'verguetung' THEN
            basis.einspeiseverguetung_ct_kwh := p_einspeiseverguetung_ct_kwh;
            basis.inbetriebnahme_ab_solarspitzengesetz := p_inbetriebnahme_ab_solarspitzengesetz;
        ELSE
            basis.preisblatt := p_preisblatt;
            basis.netzentgelt_arbeitspreis_ct := p_netzentgelt_arbeitspreis_ct;
            basis.stromsteuer_ct := p_stromsteuer_ct;
            basis.konzessionsabgabe_ct := p_konzessionsabgabe_ct;
            basis.umlagen_ct := p_umlagen_ct;
            basis.vertriebsaufschlag_ct := p_vertriebsaufschlag_ct;
            basis.ust_pct := p_ust_pct;
            basis.komponenten_stand := p_komponenten_stand;
        END IF;
        INSERT INTO anlage_preisfassung SELECT basis.*;
    END IF;
END $$;

COMMENT ON FUNCTION anlage_preisfassung_voraus_setzen(UUID, TEXT, DATE, TEXT, NUMERIC, BOOLEAN, NUMERIC,
    NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, DATE, NUMERIC, BOOLEAN) IS
    'vp-anlage-s4: schreibt eine Preisfassung ab einem Tag NACH heute, mit den neuen Werten als Parameter'
    ' (site/site_supply_price bleiben unverändert, bis der Tag kommt - PreisfassungZustellungLaeufer stellt sie zu).';
