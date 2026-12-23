"""VOE-156 (modul-sperre): der Optimierer liest dieselbe Buchung wie die api.

Ohne Speicher-Fahrplan kein Plan für den Speicher (die Box regelt ihn selbst), ohne das Modul der
``nach_ziel_regel`` kein Verbraucher in der Planung. Mit ausgeschalteter Durchsetzung bleibt jede Abfrage,
wie sie vor den Modulen war. Der Vertrag ist ``docs/contracts/v2/modul-katalog.json``; die Konstanten des
Python-Schnitts werden an ihn gebunden. Die Abfragen werden gegen ein Ersatz-``psycopg`` geprüft, damit sie in
jeder CI laufen.
"""

from __future__ import annotations

import json
import sys
import types
from pathlib import Path

import pytest

from voltpilot_forecast import kundenbereich as kb
from voltpilot_optimization import consumer_inputs, inputs, verbund

VERTRAG = Path(__file__).resolve().parents[3] / "docs" / "contracts" / "v2" / "modul-katalog.json"


@pytest.fixture
def katalog():
    return json.loads(VERTRAG.read_text(encoding="utf-8"))


class _Conn:
    def __init__(self) -> None:
        self.statements: list[str] = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def cursor(self):
        return self

    #: Was die Frage nach dem Schalter der Umstellung antwortet (``None`` = keine Zeile).
    umstellung: tuple | None = None

    def execute(self, sql, params=None):
        self._frage_schalter = "modul_umstellung" in sql
        if not self._frage_schalter:
            self.statements.append(sql)
        return self

    def fetchone(self):
        return self.umstellung

    def fetchall(self):
        return []


@pytest.fixture
def fake_db(monkeypatch):
    kb.schalter_vergessen()
    conn = _Conn()
    fake = types.ModuleType("psycopg")
    fake.connect = lambda dsn: conn
    monkeypatch.setitem(sys.modules, "psycopg", fake)
    monkeypatch.setattr(inputs, "load_grenzblaetter", lambda *a, **k: {})
    monkeypatch.setattr(inputs, "load_fuehrende_boxen", lambda *a, **k: {})
    monkeypatch.setattr(inputs, "load_wechselrichter_untergrenzen", lambda *a, **k: {})
    monkeypatch.setattr(inputs, "load_pv_einheiten", lambda *a, **k: {})
    monkeypatch.setattr(verbund, "load_verbund", lambda *a, **k: {})
    return conn


def test_die_konstanten_folgen_dem_vertrag(katalog):
    assert katalog["basen"]["basis-zuhause"]["segment"] == kb.SEGMENT_ZUHAUSE
    regel = katalog["nach_ziel_regel"]
    assert regel["heizstab ueber Shelly"]["in_basis"] == ["basis-zuhause"]
    assert regel["wallbox"]["in_basis"] == ["basis-zuhause"]
    assert kb.MODUL_JE_TYP["heating-rod"] == regel["heizstab ueber Shelly"]["sonst"]
    assert kb.MODUL_JE_TYP["wallbox"] == kb.MODUL_JE_TYP["ev-charger"] == regel["wallbox"]["sonst"]
    assert kb.MODUL_ANDERES == regel["jedes andere geraet"]["sonst"]
    assert set(kb.TYPEN_IN_BASIS_ZUHAUSE) == {"heating-rod", "wallbox", "ev-charger"}
    assert regel["speicher"]["sonst"] == "speicher-fahrplan"


def test_ausgeschaltet_ist_jede_bedingung_wahr(monkeypatch):
    monkeypatch.delenv(kb.MODUL_DURCHSETZUNG_ENV, raising=False)
    assert kb.modul_gebucht("speicher-fahrplan") == "TRUE"
    assert kb.verbraucher_im_paket("mp.entity_type") == "TRUE"


def test_der_schalter_liest_dieselbe_umgebungsvariable_wie_die_api():
    assert kb.MODUL_DURCHSETZUNG_ENV == "VOLTPILOT_MODULE_DURCHSETZUNG"
    assert kb.durchsetzung_an({"VOLTPILOT_MODULE_DURCHSETZUNG": "true"}) is True
    assert kb.durchsetzung_an({"VOLTPILOT_MODULE_DURCHSETZUNG": "false"}) is False
    assert kb.durchsetzung_an({}) is False
    assert kb.durchsetzung_an({"VOLTPILOT_MODULE_DURCHSETZUNG": "on"}) is True
    assert kb.durchsetzung_an({"VOLTPILOT_MODULE_DURCHSETZUNG": " 1 "}) is True
    with pytest.raises(ValueError):
        kb.durchsetzung_an({"VOLTPILOT_MODULE_DURCHSETZUNG": "an"})


def test_die_speicherliste_filtert_nie_nach_speicher_fahrplan(fake_db, monkeypatch):
    monkeypatch.delenv(kb.MODUL_DURCHSETZUNG_ENV, raising=False)
    assert inputs.load_battery_sites("dsn") == []
    (aus,) = fake_db.statements
    assert "tenant_modul" not in aus

    fake_db.statements.clear()
    monkeypatch.setenv(kb.MODUL_DURCHSETZUNG_ENV, "true")
    assert inputs.load_battery_sites("dsn") == []
    (an,) = fake_db.statements
    assert "m.modul = 'speicher-fahrplan'" not in an  # nur die Lastspitzen fragen die Buchung
    assert "m.modul = 'lastspitzen'" in an
    assert "m.endet_am IS NULL OR m.endet_am >=" in an  # der letzte Tag zählt noch mit
    assert "t.id" in an and kb.NICHT_BEENDET in an


def test_die_verbraucherliste_bleibt_ausgeschaltet_wie_sie_war(monkeypatch):
    monkeypatch.delenv(kb.MODUL_DURCHSETZUNG_ENV, raising=False)
    assert consumer_inputs.consumer_sql() is consumer_inputs._CONSUMER_SQL


def test_die_verbraucherliste_traegt_die_regel_nach_ziel(monkeypatch):
    monkeypatch.setenv(kb.MODUL_DURCHSETZUNG_ENV, "true")
    sql = consumer_inputs.consumer_sql()
    assert "JOIN tenant t ON t.id = st.tenant_id" in sql
    assert "t.segment = 'B2C' AND mp.entity_type IN ('heating-rod', 'wallbox', 'ev-charger')" in sql
    assert "WHEN 'wallbox' THEN" in sql and "m.modul = 'ladepark'" in sql
    assert "ELSE EXISTS" in sql and "m.modul = 'weitere-geraete-regeln'" in sql
    # Der Rest der Abfrage bleibt wie er war.
    assert sql.count("cp.site_id = %s") == 1
    assert "AND cp.enabled" in sql and sql.rstrip().endswith("ORDER BY cp.entity_id")


def test_die_umstellung_im_portal_schaltet_die_durchsetzung_ein(fake_db):
    """Quelle: VOE-156, Teil umstellung - Start im Portal wirkt ohne Umgebungsvariable."""
    assert kb.durchsetzung_an({}, "dsn") is False  # keine Zeile: aus
    assert kb.durchsetzung_an(dsn="dsn") is False
    kb.schalter_vergessen()
    fake_db.umstellung = (False,)
    assert kb.durchsetzung_an(dsn="dsn") is False
    kb.schalter_vergessen()
    fake_db.umstellung = (True,)
    assert kb.durchsetzung_an(dsn="dsn") is True
    assert kb.durchsetzung_an() is False  # ohne dsn nur die Umgebung


def test_der_schalter_der_umstellung_wird_kurz_gehalten(fake_db):
    fake_db.umstellung = (True,)
    assert kb.durchsetzung_an(dsn="dsn") is True
    fake_db.umstellung = (False,)
    assert kb.durchsetzung_an(dsn="dsn") is True  # noch der gehaltene Wert
    kb.schalter_vergessen()
    assert kb.durchsetzung_an(dsn="dsn") is False


def test_ein_lesefehler_schaltet_die_sperre_nie_ein(monkeypatch):
    kb.schalter_vergessen()
    fake = types.ModuleType("psycopg")

    def kaputt(dsn):
        raise OSError("Datenbank nicht erreichbar")

    fake.connect = kaputt
    monkeypatch.setitem(sys.modules, "psycopg", fake)
    assert kb.durchsetzung_an(dsn="dsn") is False


def test_die_speicherliste_fragt_nach_der_umstellung_im_portal(fake_db, monkeypatch):
    monkeypatch.delenv(kb.MODUL_DURCHSETZUNG_ENV, raising=False)
    fake_db.umstellung = (True,)
    assert inputs.load_battery_sites("dsn") == []
    (an,) = fake_db.statements
    assert "m.modul = 'lastspitzen'" in an


def test_die_verbraucherliste_folgt_der_umstellung_im_portal(fake_db, monkeypatch):
    monkeypatch.delenv(kb.MODUL_DURCHSETZUNG_ENV, raising=False)
    assert consumer_inputs.consumer_sql("dsn") is consumer_inputs._CONSUMER_SQL
    kb.schalter_vergessen()
    fake_db.umstellung = (True,)
    assert "JOIN tenant t ON t.id = st.tenant_id" in consumer_inputs.consumer_sql("dsn")


def test_der_neuplan_auf_anfrage_folgt_dem_schalter_im_portal(fake_db, monkeypatch):
    """Quelle: Prüfung von VOE-168 (F1) - ``replan_load_site`` reicht ``dict(os.environ)`` durch; nach dem Start im
    Portal bekommt auch dort kein Kunde ohne ``speicher-fahrplan`` einen Speicherplan."""
    from dataclasses import dataclass
    from datetime import datetime, timezone

    from voltpilot_optimization import modul

    @dataclass(frozen=True)
    class Anlage:
        tenant_id: str
        speicher_geplant: bool

    monkeypatch.setattr(modul, "mandanten_mit_speicher_fahrplan", lambda dsn, tag: frozenset({"gebucht"}))
    anlagen = [Anlage("gebucht", True), Anlage("ohne", True)]
    umgebung = {"HOME": "/x"}  # wie dict(os.environ): ohne den Schalter der Umgebung
    jetzt = datetime(2026, 12, 23, 9, 0, tzinfo=timezone.utc)

    assert modul.speicher_nach_modul(anlagen, "dsn", jetzt, umgebung) == anlagen  # Portal-Schalter aus

    kb.schalter_vergessen()
    fake_db.umstellung = (True,)
    ergebnis = modul.speicher_nach_modul(anlagen, "dsn", jetzt, umgebung)
    assert [(a.tenant_id, a.speicher_geplant) for a in ergebnis] == [("gebucht", True), ("ohne", False)]
