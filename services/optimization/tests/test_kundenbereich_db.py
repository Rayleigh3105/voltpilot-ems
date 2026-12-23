"""UEMS AP-20 E10 = A against a REAL Postgres: the optimizer gives a
"beendet" or deleted customer area no plan, the neighbour keeps its plan.

Same throw-away ``timescale/timescaledb`` container pattern as
``services/forecast/tests/test_kundenbereich_db.py`` (dev bootstrap DDL from
``infra/local/timescale`` plus the columns the api adds). Self-skips without
psycopg (CI installs ``dev,solver``) or without Docker::

    uv run --extra dev --extra db --with-editable ../forecast \\
        pytest tests/test_kundenbereich_db.py
"""

from __future__ import annotations

import shutil
import subprocess
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from wegwerf_netz import postgres_netz

psycopg = pytest.importorskip("psycopg")

from voltpilot_optimization.domain import (  # noqa: E402
    BatteryParams,
    PlanSlot,
    SchedulePlan,
)
from voltpilot_optimization.entities import LoadDispatch, LoadSlot, SitePlan  # noqa: E402
from voltpilot_optimization.cli import replan_load_site, whatif_load_site  # noqa: E402
from voltpilot_optimization.consumer_inputs import consumer_sql  # noqa: E402
from voltpilot_optimization.inputs import (  # noqa: E402
    load_battery_sites,
    load_verbraucher_sites,
)
from voltpilot_optimization.modul import speicher_nach_modul  # noqa: E402
from voltpilot_optimization.persistence import TimescaleScheduleRepository  # noqa: E402
from voltpilot_optimization.persistence_v2 import TimescaleSitePlanRepository  # noqa: E402
from voltpilot_optimization.whatif import WhatIfUnavailable  # noqa: E402

IMAGE = "timescale/timescaledb:2.17.2-pg16"
DDL = Path(__file__).resolve().parents[3] / "infra" / "local" / "timescale"
T0 = datetime(2026, 9, 25, 12, 0, tzinfo=timezone.utc)

#: What the api migrations add on top of the dev bootstrap for these paths.
_API_ZUSATZ = """
ALTER TABLE tenant ADD COLUMN IF NOT EXISTS beendet_am TIMESTAMPTZ;
ALTER TABLE site ADD COLUMN IF NOT EXISTS netzladen_erlaubt BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE site ADD COLUMN IF NOT EXISTS latitude NUMERIC(9, 6);
ALTER TABLE site ADD COLUMN IF NOT EXISTS longitude NUMERIC(9, 6);
ALTER TABLE site ADD COLUMN IF NOT EXISTS plant_kind TEXT;
ALTER TABLE site ADD COLUMN IF NOT EXISTS tarif_art TEXT;
ALTER TABLE site ADD COLUMN IF NOT EXISTS tarif_param_ct_kwh NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS anzulegender_wert_ct_kwh NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS einspeiseverguetung_ct_kwh NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS inbetriebnahme_ab_solarspitzengesetz BOOLEAN;
ALTER TABLE site ADD COLUMN IF NOT EXISTS backup_reserve_soc_pct NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS max_feed_in_kw NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS leistungspreis_eur_kw NUMERIC;
ALTER TABLE site ADD COLUMN IF NOT EXISTS abrechnung_leistung TEXT;
ALTER TABLE site ADD COLUMN IF NOT EXISTS peak_reserve_soc_pct NUMERIC;
ALTER TABLE asset ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE asset ADD COLUMN IF NOT EXISTS commissioned_on DATE;
ALTER TABLE asset ADD COLUMN IF NOT EXISTS pv_capacity_kwp NUMERIC;
ALTER TABLE asset ADD COLUMN IF NOT EXISTS soc_min_pct NUMERIC;
ALTER TABLE asset ADD COLUMN IF NOT EXISTS soc_max_pct NUMERIC;
CREATE TABLE site_supply_price (
    site_id UUID PRIMARY KEY, netzentgelt_arbeitspreis_ct NUMERIC,
    stromsteuer_ct NUMERIC, konzessionsabgabe_ct NUMERIC, umlagen_ct NUMERIC,
    vertriebsaufschlag_ct NUMERIC, ust_pct NUMERIC, komponenten_stand TEXT);
CREATE TABLE plan_zustellung (
    device_id UUID NOT NULL REFERENCES device (id) ON DELETE CASCADE,
    plan_id UUID NOT NULL, tenant_id UUID NOT NULL, site_id UUID NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL, veroeffentlicht_um TIMESTAMPTZ,
    PRIMARY KEY (device_id, plan_id));
"""

TABELLEN = ("schedule", "site_plan_run", "entity_plan_slot", "plan_zustellung")
GESCHRIEBEN = {"schedule": 2, "site_plan_run": 1, "entity_plan_slot": 1,
               "plan_zustellung": 1}
NICHTS = dict.fromkeys(TABELLEN, 0)


def _docker_bereit() -> bool:
    if shutil.which("docker") is None:
        return False
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


@pytest.fixture(scope="module")
def dsn():
    if not _docker_bereit():
        pytest.skip("Docker fehlt: kein Wegwerf-Postgres")
    netz = postgres_netz()
    name = f"vp-kundenbereich-optimierer-{uuid.uuid4().hex[:8]}"
    subprocess.run(
        ["docker", "run", "-d", "--rm", "--name", name,
         "-e", "POSTGRES_PASSWORD=pw", *netz.argumente, IMAGE],
        check=True, capture_output=True,
    )
    try:
        port = netz.port(name)
        url = (f"host=127.0.0.1 port={port} user=postgres password=pw "
               "dbname=postgres connect_timeout=2")
        frist = time.monotonic() + 90
        while True:
            try:
                with psycopg.connect(url) as probe:
                    probe.execute("SELECT 1")
                break
            except psycopg.OperationalError:
                if time.monotonic() > frist:
                    raise
                time.sleep(0.5)
        with psycopg.connect(url, autocommit=True) as conn:
            for datei in ("01-init.sql", "04-schedule.sql", "06-consumer-plan.sql"):
                conn.execute((DDL / datei).read_text())
            conn.execute(_API_ZUSATZ)
        yield url
    finally:
        # -v: `docker rm -f` nimmt beim --rm-Container sonst dessen anonymes
        # Datenvolumen nicht mit, und jeder Lauf liesse es auf dem Runner liegen.
        subprocess.run(["docker", "rm", "-f", "-v", name], capture_output=True)


def _bereich(dsn: str, name: str) -> tuple[UUID, UUID, UUID]:
    """A fresh customer area: one site, one box, one battery."""
    with psycopg.connect(dsn, autocommit=True) as conn:
        tenant = conn.execute(
            "INSERT INTO tenant (name) VALUES (%s) RETURNING id", (name,)
        ).fetchone()[0]
        site = conn.execute(
            "INSERT INTO site (tenant_id, name) VALUES (%s, %s) RETURNING id",
            (tenant, name),
        ).fetchone()[0]
        device = conn.execute(
            "INSERT INTO device (tenant_id, site_id) VALUES (%s, %s) RETURNING id",
            (tenant, site),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO asset (tenant_id, site_id, device_id, type, capacity_kwh, "
            "max_charge_kw, max_discharge_kw) VALUES (%s, %s, %s, 'battery', 10, 5, 5)",
            (tenant, site, device),
        )
    return tenant, site, device


def _sql(dsn: str, sql: str, params=()) -> None:
    with psycopg.connect(dsn, autocommit=True) as conn:
        conn.execute(sql, params)


def _zeilen(dsn: str, tenant: UUID) -> dict[str, int]:
    with psycopg.connect(dsn) as conn:
        return {
            t: conn.execute(
                f"SELECT count(*) FROM {t} WHERE tenant_id = %s", (tenant,)
            ).fetchone()[0]
            for t in TABELLEN
        }


def _plane(dsn: str, tenant: UUID, site: UUID, device: UUID):
    """Every DB write of one optimizer cycle for one site (engine order)."""
    schedule = SchedulePlan(
        plan_id=uuid4(), tenant_id=tenant, site_id=site, device_id=device,
        generated_at=T0,
        battery=BatteryParams(capacity_kwh=10.0, max_charge_kw=5.0, max_discharge_kw=5.0),
        slots=[PlanSlot(start=T0 + timedelta(minutes=15 * i), battery_kw=1.0,
                        grid_kw=0.0, soc_kwh=5.0, load_kw=1.0, pv_kw=0.0,
                        price_eur_mwh=100.0, cost_eur=0.0, baseline_cost_eur=0.0)
               for i in range(2)],
    )
    site_plan = SitePlan(
        plan_id=uuid4(), tenant_id=tenant, site_id=site, device_id=device,
        generated_at=T0,
        loads=[LoadDispatch(entity_id=f"wp-{site}", control_kind="on_off",
                            slots=[LoadSlot(T0, True, 3.0, "fixed_window", "r")])],
    )
    TimescaleScheduleRepository(dsn).upsert_plan(schedule)
    v2 = TimescaleSitePlanRepository(dsn)
    v2.upsert_site_plan(site_plan)
    lauf_nr = v2.assign_run_number(site_plan)
    v2.record_publication(site_plan, device, T0)
    return lauf_nr


def test_ein_beendeter_bereich_bekommt_keinen_plan(dsn):
    a_tenant, a_site, _ = _bereich(dsn, "A beendet")
    _, b_site, _ = _bereich(dsn, "B Nachbar")
    _sql(dsn, "UPDATE tenant SET beendet_am = now() WHERE id = %s", (a_tenant,))

    ids = {s.site_id for s in load_battery_sites(dsn)}
    assert b_site in ids
    assert a_site not in ids
    # Der Einzel-Neuplan (replan/what-if) findet die Anlage nicht mehr.
    assert load_battery_sites(dsn, a_site) == []


@pytest.mark.parametrize("ende", ["beendet", "geloescht"])
def test_nach_dem_listenlesen_legt_kein_planschreiben_etwas_an(dsn, ende):
    a_tenant, a_site, a_device = _bereich(dsn, f"A {ende}")
    b_tenant, b_site, b_device = _bereich(dsn, "B Nachbar")
    assert {a_site, b_site} <= {s.site_id for s in load_battery_sites(dsn)}

    if ende == "beendet":
        _sql(dsn, "UPDATE tenant SET beendet_am = now() WHERE id = %s", (a_tenant,))
    else:
        _sql(dsn, "DELETE FROM tenant WHERE id = %s", (a_tenant,))

    assert _plane(dsn, a_tenant, a_site, a_device) is None
    assert _plane(dsn, b_tenant, b_site, b_device) == 1
    assert _zeilen(dsn, a_tenant) == NICHTS
    assert _zeilen(dsn, b_tenant) == GESCHRIEBEN


def test_loeschzug_sperrt_zuerst_der_optimierer_laesst_den_bereich_ohne_warten_aus(dsn):
    a_tenant, a_site, a_device = _bereich(dsn, "A im Loeschzug")
    b_tenant, b_site, b_device = _bereich(dsn, "B Nachbar")
    warten = dsn + " options='-c lock_timeout=5000'"
    with psycopg.connect(dsn) as loeschzug:
        loeschzug.execute("SELECT id FROM tenant WHERE id = %s FOR UPDATE", (a_tenant,))
        start = time.monotonic()
        assert _plane(warten, a_tenant, a_site, a_device) is None
        dauer = time.monotonic() - start
        assert _plane(warten, b_tenant, b_site, b_device) == 1
        loeschzug.rollback()

    assert dauer < 2.0, f"Optimierer wartete {dauer:.1f} s auf den Löschzug"
    assert _zeilen(dsn, a_tenant) == NICHTS
    assert _zeilen(dsn, b_tenant) == GESCHRIEBEN


#: Only the columns the booking filters and the consumer query read.
_MODUL_ZUSATZ = """
CREATE TABLE IF NOT EXISTS tenant_modul (
    tenant_id UUID NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
    modul TEXT NOT NULL, gebucht_ab DATE NOT NULL, endet_am DATE);
CREATE TABLE IF NOT EXISTS measurement_point (
    id UUID PRIMARY KEY, entity_type TEXT, edge_source_id TEXT, device_id UUID);
CREATE TABLE IF NOT EXISTS consumer_profile (
    entity_id UUID PRIMARY KEY, site_id UUID NOT NULL, control_kind TEXT,
    rated_power_kw NUMERIC, min_power_kw NUMERIC, levels_kw JSONB,
    power_ranges_kw JSONB, storage_relation TEXT, default_grid_energy_policy TEXT,
    allow_storage_discharge BOOLEAN, default_service_rank INT, min_on_seconds INT,
    min_off_seconds INT, max_starts_per_day INT, enabled BOOLEAN NOT NULL);
CREATE TABLE IF NOT EXISTS consumer_policy (
    entity_id UUID NOT NULL, lifecycle TEXT NOT NULL, document JSONB);
CREATE TABLE IF NOT EXISTS device_charge_point (entity_id UUID, site_id UUID, device_id UUID);
CREATE TABLE IF NOT EXISTS modul_umstellung (id BOOLEAN PRIMARY KEY DEFAULT TRUE, durchsetzung BOOLEAN NOT NULL DEFAULT FALSE);
INSERT INTO modul_umstellung (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
ALTER TABLE device ADD COLUMN IF NOT EXISTS ausgebaut_am TIMESTAMPTZ;
ALTER TABLE site ADD COLUMN IF NOT EXISTS lead_device_id UUID;
"""


def test_ohne_buchung_kein_speicherplan_und_nur_die_verbraucher_der_basis(dsn, monkeypatch):
    """VOE-156 (modul-sperre): the booking filters run as SQL against Postgres."""
    monkeypatch.setenv("VOLTPILOT_MODULE_DURCHSETZUNG", "true")
    _sql(dsn, _MODUL_ZUSATZ)
    tenant, site, device = _bereich(dsn, "Module")
    _sql(dsn, "UPDATE site SET leistungspreis_eur_kw = 120, peak_reserve_soc_pct = 30 "
              "WHERE id = %s", (site,))
    punkte = {typ: uuid4() for typ in ("heating-rod", "pump")}
    for typ, punkt in punkte.items():
        _sql(dsn, "INSERT INTO measurement_point (id, entity_type, device_id) VALUES (%s, %s, %s)",
             (punkt, typ, device))
        _sql(dsn, "INSERT INTO consumer_profile (entity_id, site_id, enabled) VALUES (%s, %s, true)",
             (punkt, site))
        _sql(dsn, "INSERT INTO consumer_policy (entity_id, lifecycle) VALUES (%s, 'active')", (punkt,))

    def verbraucher() -> set[str]:
        with psycopg.connect(dsn) as conn:
            return {r[0] for r in conn.execute(consumer_sql(), (site,)).fetchall()}

    def buchen(modul: str) -> None:
        _sql(dsn, "INSERT INTO tenant_modul VALUES (%s, %s, "
                  "(now() AT TIME ZONE 'Europe/Berlin')::date, NULL)", (tenant, modul))

    def speicher_geplant() -> list[bool]:
        sites = speicher_nach_modul(load_battery_sites(dsn, site), dsn, datetime.now(timezone.utc))
        return [s.speicher_geplant for s in sites]

    assert speicher_geplant() == [False]  # die Anlage bleibt, der Speicher nicht
    with pytest.raises(WhatIfUnavailable, match="Speicher-Fahrplan nicht gebucht"):
        whatif_load_site(dsn)(site)
    assert replan_load_site(dsn, {"VOLTPILOT_MODULE_DURCHSETZUNG": "true"})(site).speicher_geplant is False
    assert verbraucher() == set()  # Basis Industrie controls nothing
    _sql(dsn, "UPDATE tenant SET segment = 'B2C' WHERE id = %s", (tenant,))
    assert verbraucher() == {str(punkte["heating-rod"])}

    buchen("speicher-fahrplan")
    assert speicher_geplant() == [True]
    assert whatif_load_site(dsn)(site).site_id == site
    (ohne_spitzen,) = load_battery_sites(dsn, site)
    assert ohne_spitzen.leistungspreis_eur_kw is None
    assert ohne_spitzen.battery.peak_reserve_pct is None
    buchen("lastspitzen")
    (mit_spitzen,) = load_battery_sites(dsn, site)
    assert mit_spitzen.leistungspreis_eur_kw == 120
    assert mit_spitzen.battery.peak_reserve_pct == 30

    buchen("weitere-geraete-regeln")
    assert verbraucher() == {str(p) for p in punkte.values()}
    _sql(dsn, "UPDATE tenant_modul SET endet_am = (now() AT TIME ZONE 'Europe/Berlin')::date - 1, "
              "gebucht_ab = (now() AT TIME ZONE 'Europe/Berlin')::date - 2 WHERE tenant_id = %s", (tenant,))
    assert speicher_geplant() == [False]
    assert verbraucher() == {str(punkte["heating-rod"])}


def test_ein_zuhause_ohne_speicher_und_modul_behaelt_seinen_heizstab_im_plan(dsn, monkeypatch):
    """VOE-156: Heizstab und Wallbox der Basis Zuhause werden auch ohne Speicher
    nach Preis, Uhrzeit und Frist geplant."""
    monkeypatch.setenv("VOLTPILOT_MODULE_DURCHSETZUNG", "true")
    _sql(dsn, _MODUL_ZUSATZ)
    tenant, site, device = _bereich(dsn, "Ohne Speicher")
    _sql(dsn, "UPDATE tenant SET segment = 'B2C' WHERE id = %s", (tenant,))
    _sql(dsn, "DELETE FROM asset WHERE site_id = %s", (site,))
    punkt = uuid4()
    _sql(dsn, "INSERT INTO measurement_point (id, entity_type, device_id) VALUES (%s, 'heating-rod', %s)",
         (punkt, device))
    _sql(dsn, "INSERT INTO consumer_profile (entity_id, site_id, enabled) VALUES (%s, %s, true)",
         (punkt, site))
    _sql(dsn, "INSERT INTO consumer_policy (entity_id, lifecycle) VALUES (%s, 'active')", (punkt,))

    (anlage,) = load_verbraucher_sites(dsn, site)
    assert (anlage.speicher_geplant, anlage.device_id) == (False, device)
    assert replan_load_site(dsn, {"VOLTPILOT_MODULE_DURCHSETZUNG": "true",
                                  "OPTIMIZER_CONTROLLABLE_LOADS_ENABLED": "true"})(site).site_id == site


def test_die_umstellung_im_portal_schaltet_dieselben_filter_ein_und_zurueck(dsn, monkeypatch):
    """VOE-156 (umstellung): ohne Umgebungsvariable greifen Buchungsfilter, sobald der Schalter in der Datenbank
    an ist, und nach der Rücknahme gilt wieder der alte Stand."""
    from voltpilot_forecast import kundenbereich as kb

    monkeypatch.delenv("VOLTPILOT_MODULE_DURCHSETZUNG", raising=False)
    _sql(dsn, _MODUL_ZUSATZ)
    tenant, site, device = _bereich(dsn, "Umstellung")
    punkt = uuid4()
    _sql(dsn, "INSERT INTO measurement_point (id, entity_type, device_id) VALUES (%s, 'pump', %s)", (punkt, device))
    _sql(dsn, "INSERT INTO consumer_profile (entity_id, site_id, enabled) VALUES (%s, %s, true)", (punkt, site))
    _sql(dsn, "INSERT INTO consumer_policy (entity_id, lifecycle) VALUES (%s, 'active')", (punkt,))

    def verbraucher() -> set[str]:
        kb.schalter_vergessen()
        with psycopg.connect(dsn) as conn:
            return {r[0] for r in conn.execute(consumer_sql(dsn), (site,)).fetchall()}

    def speicher_geplant() -> list[bool]:
        kb.schalter_vergessen()
        sites = speicher_nach_modul(load_battery_sites(dsn, site), dsn, datetime.now(timezone.utc))
        return [s.speicher_geplant for s in sites]

    _sql(dsn, "UPDATE modul_umstellung SET durchsetzung = FALSE")
    assert verbraucher() == {str(punkt)}
    vorher = speicher_geplant()

    _sql(dsn, "UPDATE modul_umstellung SET durchsetzung = TRUE")
    assert verbraucher() == set()  # die Pumpe braucht Weitere Geräte und Regeln
    assert speicher_geplant() == [False]

    _sql(dsn, "UPDATE modul_umstellung SET durchsetzung = FALSE")
    assert verbraucher() == {str(punkt)}
    assert speicher_geplant() == vorher
