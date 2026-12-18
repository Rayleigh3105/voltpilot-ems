"""Die Anlagenliste ohne Speicher gegen einen ECHTEN Wegwerf-Postgres.

Quelle: Ziel der Aufgabe "Heizstab und Wallbox nach Preis und Frist in der
Basis" - "Auch Anlagen ohne Speicher werden geplant". Die Abfragen
``load_verbraucher_sites`` und ``mandanten_mit_speicher_fahrplan`` stehen
sonst nur hinter vorgetäuschten Ladern; hier läuft das echte SQL.

Gleiches Wegwerf-Muster wie ``test_kundenbereich_db.py``; überspringt sich
ohne psycopg oder Docker.
"""

from __future__ import annotations

import shutil
import subprocess
import time
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from uuid import UUID

import pytest
from wegwerf_netz import postgres_netz

psycopg = pytest.importorskip("psycopg")

from voltpilot_optimization.inputs import (  # noqa: E402
    load_battery_sites,
    load_verbraucher_sites,
)
from voltpilot_optimization.modul import mandanten_mit_speicher_fahrplan  # noqa: E402

IMAGE = "timescale/timescaledb:2.17.2-pg16"
DDL = Path(__file__).resolve().parents[3] / "infra" / "local" / "timescale"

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
ALTER TABLE site ADD COLUMN IF NOT EXISTS lead_device_id UUID;
ALTER TABLE device ADD COLUMN IF NOT EXISTS ausgebaut_am TIMESTAMPTZ;
CREATE TABLE measurement_point (
    id UUID PRIMARY KEY, site_id UUID NOT NULL, entity_type TEXT,
    edge_source_id TEXT, device_id UUID);
CREATE TABLE consumer_profile (
    entity_id UUID PRIMARY KEY, site_id UUID NOT NULL, control_kind TEXT NOT NULL,
    rated_power_kw NUMERIC(10, 3), enabled BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE consumer_policy (
    entity_id UUID NOT NULL, lifecycle TEXT NOT NULL, document JSONB NOT NULL);
CREATE TABLE device_charge_point (
    device_id UUID NOT NULL, charge_point_id TEXT NOT NULL, site_id UUID NOT NULL,
    entity_id UUID, PRIMARY KEY (device_id, charge_point_id));
CREATE TABLE tenant_modul (
    tenant_id UUID NOT NULL, modul TEXT NOT NULL, gebucht_ab DATE NOT NULL,
    endet_am DATE);
"""



def _docker_bereit() -> bool:
    if shutil.which("docker") is None:
        return False
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


@pytest.fixture(scope="module")
def dsn():
    if not _docker_bereit():
        pytest.skip("Docker fehlt: kein Wegwerf-Postgres")
    netz = postgres_netz()
    name = f"vp-nur-verbraucher-{uuid.uuid4().hex[:8]}"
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



def _sql(dsn, sql, params=()):
    with psycopg.connect(dsn, autocommit=True) as conn:
        conn.execute(sql, params)



def _tenant(dsn, name):
    with psycopg.connect(dsn, autocommit=True) as conn:
        return conn.execute(
            "INSERT INTO tenant (name) VALUES (%s) RETURNING id", (name,)
        ).fetchone()[0]


def _anlage(dsn, name, *, speicher=False, verbraucher=True, boxen=1,
            tenant=None):
    """Ein Zuhause: optional mit Speicher, Heizstab an der Box, aktiver Steuerart."""
    with psycopg.connect(dsn, autocommit=True) as conn:
        if tenant is None:
            tenant = conn.execute(
                "INSERT INTO tenant (name) VALUES (%s) RETURNING id", (name,)
            ).fetchone()[0]
        site = conn.execute(
            "INSERT INTO site (tenant_id, name) VALUES (%s, %s) RETURNING id",
            (tenant, name),
        ).fetchone()[0]
        devices = [
            conn.execute(
                "INSERT INTO device (tenant_id, site_id) VALUES (%s, %s) RETURNING id",
                (tenant, site),
            ).fetchone()[0]
            for _ in range(boxen)
        ]
        if speicher:
            conn.execute(
                "INSERT INTO asset (tenant_id, site_id, device_id, type, capacity_kwh, "
                "max_charge_kw, max_discharge_kw) VALUES (%s, %s, %s, 'battery', 10, 5, 5)",
                (tenant, site, devices[0]),
            )
        if verbraucher:
            eid = uuid.uuid4()
            conn.execute(
                "INSERT INTO measurement_point (id, site_id, entity_type, device_id) "
                "VALUES (%s, %s, 'heating-rod', %s)", (eid, site, devices[0]))
            conn.execute(
                "INSERT INTO consumer_profile (entity_id, site_id, control_kind, "
                "rated_power_kw, enabled) VALUES (%s, %s, 'on_off', 3, TRUE)",
                (eid, site))
            conn.execute(
                "INSERT INTO consumer_policy (entity_id, lifecycle, document) "
                "VALUES (%s, 'active', '{}')", (eid,))
    return tenant, site, devices


def test_ein_zuhause_ohne_speicher_wird_mit_seiner_box_geplant(dsn):
    tenant, site, (box,) = _anlage(dsn, "ohne Speicher")
    _, speicher_site, _ = _anlage(dsn, "mit Speicher", speicher=True)

    ohne = {s.site_id: s for s in load_verbraucher_sites(dsn)}
    assert site in ohne
    assert ohne[site].device_id == box
    assert ohne[site].speicher_geplant is False
    # Eine Anlage mit Speicher gehört in die Speicherliste, nicht in diese.
    assert speicher_site not in ohne

    mit = {s.site_id: s for s in load_battery_sites(dsn)}
    assert site not in mit
    assert mit[speicher_site].speicher_geplant is True


def test_eine_anlage_ohne_aktiven_verbraucher_wird_nicht_geplant(dsn):
    _, site, _ = _anlage(dsn, "leer", verbraucher=False)
    assert site not in {s.site_id for s in load_verbraucher_sites(dsn)}


def test_zwei_boxen_ohne_wahl_werden_nicht_geplant_die_fuehrende_entscheidet(dsn):
    # Beide Verbraucher-Eintraege haengen an einer Box: eindeutig.
    _, eindeutig, _ = _anlage(dsn, "zwei Boxen, Verbraucher an einer", boxen=2)
    # Ohne jede Zuordnung zu einer Box: nur die fuehrende Box entscheidet.
    tenant, offen, boxen = _anlage(dsn, "zwei Boxen offen", boxen=2)
    _sql(dsn, "UPDATE measurement_point SET device_id = NULL, edge_source_id = 'x' "
              "WHERE site_id = %s", (offen,))
    ids = {s.site_id: s for s in load_verbraucher_sites(dsn)}
    assert eindeutig in ids
    assert offen not in ids
    _sql(dsn, "UPDATE site SET lead_device_id = %s WHERE id = %s", (boxen[1], offen))
    ids = {s.site_id: s for s in load_verbraucher_sites(dsn)}
    assert ids[offen].device_id == boxen[1]


def test_das_modul_wird_fuer_den_tag_gelesen(dsn):
    mit = _tenant(dsn, "mit Modul")
    abgelaufen = _tenant(dsn, "Modul abgelaufen")
    spaeter = _tenant(dsn, "Modul ab morgen")
    ohne = _tenant(dsn, "ohne Modul")
    heute = date(2026, 12, 16)
    _sql(dsn, "INSERT INTO tenant_modul VALUES (%s, 'speicher-fahrplan', %s, NULL)",
         (mit, date(2026, 1, 1)))
    _sql(dsn, "INSERT INTO tenant_modul VALUES (%s, 'speicher-fahrplan', %s, %s)",
         (abgelaufen, date(2026, 1, 1), date(2026, 12, 15)))
    _sql(dsn, "INSERT INTO tenant_modul VALUES (%s, 'speicher-fahrplan', %s, NULL)",
         (spaeter, date(2026, 12, 17)))
    gebucht = mandanten_mit_speicher_fahrplan(dsn, heute)
    assert mit in gebucht
    assert not ({abgelaufen, spaeter, ohne} & set(gebucht))


def test_eine_ausgebaute_box_bekommt_keinen_plan(dsn):
    _, site, (alt, neu) = _anlage(dsn, "Boxtausch", boxen=2)
    # Wie ein echter Ausbau es hinterlaesst: measurement_point.device_id ist
    # leer, aber device_charge_point nennt noch die ausgebaute Box.
    _sql(dsn, "UPDATE measurement_point SET device_id = NULL, edge_source_id = 'x' "
              "WHERE site_id = %s", (site,))
    _sql(dsn, "INSERT INTO device_charge_point (device_id, charge_point_id, site_id, entity_id) "
              "SELECT %s, 'cp-1', site_id, id FROM measurement_point WHERE site_id = %s",
         (alt, site))
    _sql(dsn, "UPDATE device SET ausgebaut_am = now() WHERE id = %s", (alt,))
    _sql(dsn, "UPDATE site SET lead_device_id = %s WHERE id = %s", (neu, site))
    ids = {s.site_id: s for s in load_verbraucher_sites(dsn)}
    assert ids[site].device_id == neu
