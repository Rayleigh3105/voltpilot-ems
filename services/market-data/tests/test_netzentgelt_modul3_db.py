"""Speichern des Netzentgelts (§ 14a Modul 3) gegen einen echten Wegwerf-Postgres.

Intent: Auftrag VOE-635 - ein endgültiges Preisblatt ersetzt ein vorläufiges, nie umgekehrt. Die Tabellen kommen aus
den Migrationen der api. Überspringt sich ohne psycopg oder Docker.
"""

from __future__ import annotations

import dataclasses
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest

from voltpilot_market_data import netzentgelt_modul3 as modul3

psycopg = pytest.importorskip("psycopg")

SERVICES = Path(__file__).resolve().parents[2]
# Wie der Testprozess den Wegwerf-Postgres erreicht (Rechner wie Runner), steht einmal bei der Optimierung.
sys.path.append(str(SERVICES / "optimization" / "tests"))
from wegwerf_netz import postgres_netz  # noqa: E402

MIGRATIONEN = SERVICES / "api" / "src" / "main" / "resources" / "db" / "migration"
IMAGE = "timescale/timescaledb:2.17.2-pg16"


def _anweisungen(muster: str, *beginn: str) -> list[str]:
    datei = next(MIGRATIONEN.glob(muster)).read_text(encoding="utf-8")
    return [re.search(re.escape(b) + r".*?;\n", datei, re.S).group(0) for b in beginn]


@pytest.fixture(scope="module")
def dsn():
    if shutil.which("docker") is None or subprocess.run(["docker", "info"], capture_output=True).returncode != 0:
        pytest.skip("Docker fehlt: kein Wegwerf-Postgres")
    netz = postgres_netz()
    name = f"vp-par14a-{uuid.uuid4().hex[:8]}"
    subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "-e", "POSTGRES_PASSWORD=pw", *netz.argumente,
                    IMAGE], check=True, capture_output=True)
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
            for sql in (_anweisungen("*__hochlastzeiten.sql", "CREATE TABLE netz_betreiber (",
                                     "CREATE UNIQUE INDEX netz_betreiber_name_eins")
                        + _anweisungen("*__netzentgelt_modul3.sql", "ALTER TABLE netz_betreiber ADD COLUMN",
                                       "CREATE UNIQUE INDEX netz_betreiber_par14a_eins", "CREATE TABLE netz_modul3 (")):
                conn.execute(sql)
        yield url
    finally:
        subprocess.run(["docker", "rm", "-f", "-v", name], capture_output=True)


def _stand(status: str, ht: float) -> modul3.Datenstand:
    quartale = tuple(modul3.Quartal(2027, q, True, ht, 5.39, 2.06, "17:00-21:00", "23:00-06:00") for q in (1, 2, 3, 4))
    blatt = modul3.Preisblatt("479", "N-ERGIE Netz GmbH", status, None, quartale)
    return modul3.Datenstand(2027, f"test+{status}", (blatt,), ())


def _gespeichert(dsn):
    with psycopg.connect(dsn) as conn:
        return conn.execute("SELECT DISTINCT status, ht_ct::float FROM netz_modul3").fetchall()


def test_endgueltig_ersetzt_vorlaeufig_und_nie_umgekehrt(dsn):
    vorlaeufig = _stand("vorlaeufig", 10.78)

    assert modul3.speichern(dsn, vorlaeufig) == 4
    assert modul3.speichern(dsn, _stand("endgueltig", 11.5)) == 4
    assert modul3.speichern(dsn, dataclasses.replace(vorlaeufig, stand="test+spaeter")) == 0

    assert _gespeichert(dsn) == [("endgueltig", 11.5)]
