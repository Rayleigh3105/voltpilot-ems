"""Welche Anlagen der Planer als „Netzentgelt nach Uhrzeit gewählt" liest, gegen einen echten Wegwerf-Postgres.

Intent: „Günstig" beim festen Preis lädt ein Auto ohne günstige Zeiten zum normalen Preis - auch nach zurückgenommener
Wahl. Überspringt sich ohne psycopg oder Docker.
"""

from __future__ import annotations

import shutil
import subprocess
import time
import uuid

import pytest
from wegwerf_netz import postgres_netz

from voltpilot_optimization.netzentgelt_modul3 import load_modul3

psycopg = pytest.importorskip("psycopg")

# Nur die Spalten, die load_modul3 liest.
DDL = """
CREATE TABLE anlage_preisfassung (site_id UUID NOT NULL, modul3 BOOLEAN NOT NULL, aufgehoben_am TIMESTAMPTZ);
CREATE TABLE anlage_preiszeitraum (site_id UUID NOT NULL, von TIMESTAMPTZ, bis TIMESTAMPTZ, ust_pct NUMERIC,
    modul3 BOOLEAN NOT NULL, modul3_netzbetreiber_id UUID, modul3_eigen JSONB);
"""


@pytest.fixture(scope="module")
def dsn():
    if shutil.which("docker") is None or subprocess.run(["docker", "info"], capture_output=True).returncode != 0:
        pytest.skip("Docker fehlt: kein Wegwerf-Postgres")
    netz = postgres_netz()
    name = f"vp-modul3-db-{uuid.uuid4().hex[:8]}"
    subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "-e", "POSTGRES_PASSWORD=pw", *netz.argumente,
                    "postgres:16-alpine"], check=True, capture_output=True)
    try:
        url = f"host=127.0.0.1 port={netz.port(name)} user=postgres password=pw dbname=postgres connect_timeout=2"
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
            conn.execute(DDL)
        yield url
    finally:
        subprocess.run(["docker", "rm", "-f", "-v", name], capture_output=True)


def test_auch_eine_zurueckgenommene_wahl_zaehlt_als_gewaehlt(dsn):
    zurueckgenommen, nie = uuid.uuid4(), uuid.uuid4()
    with psycopg.connect(dsn, autocommit=True) as conn:
        conn.execute("INSERT INTO anlage_preisfassung VALUES (%s, TRUE, now()), (%s, FALSE, NULL), (%s, FALSE, NULL)",
                     (zurueckgenommen, zurueckgenommen, nie))

    assert load_modul3(dsn) == {zurueckgenommen: ()}
    assert load_modul3(dsn, nie) == {}
