"""Netzentgelt nach Uhrzeit (§ 14a Modul 3) im Planer.

Intent: Auftrag VOE-635 - der Preis jeder Viertelstunde ist der heutige Preis + (Stufe - normale Stufe) x (1 + USt),
bei festem, dynamischem und manuellem Tarif; ohne Wahl bleibt jede Zahl gleich; Fahrplan und Erlöse rechnen mit
denselben Prüfwerten (``docs/contracts/netzentgelt-modul3-vectors.json``, SQL-Seite in der api).
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from voltpilot_optimization.netzentgelt_modul3 import Abschnitt, Stufen, aufschlag_ct_kwh, eigene_jahre
from voltpilot_optimization.consumer_inputs import load_consumer_entities
from voltpilot_optimization.pricing import SiteTariff, guenstige_slots, import_prices

VEKTOREN = json.loads(
    (Path(__file__).parents[3] / "docs/contracts/netzentgelt-modul3-vectors.json").read_text(encoding="utf-8"))


def _abschnitt(fall) -> Abschnitt:
    if fall.get("eigen"):
        jahre = eigene_jahre(VEKTOREN["eigen"])
    else:
        netz = VEKTOREN["netze"][fall["netz"]]
        jahre = {
            (netz["jahr"], q["quartal"]): Stufen(q["htCt"], q["stCt"], q["ntCt"], q["htFenster"], q["ntFenster"])
            if q["aktiv"] else None
            for q in netz["quartale"]
        }
    return Abschnitt(None, None, fall["ustPct"], jahre)


def _zeit(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


@pytest.mark.parametrize("fall", VEKTOREN["faelle"], ids=lambda f: f["fall"])
def test_aufschlag_je_viertelstunde(fall):
    assert aufschlag_ct_kwh((_abschnitt(fall),), _zeit(fall["slot"])) == pytest.approx(fall["aufschlagCtKwh"])


NERGIE = _abschnitt({"netz": "nergie", "ustPct": 19})
# 16:45 und 17:00 Berlin: die letzte normale und die erste teure Viertelstunde.
SLOTS = [datetime(2027, 1, 15, 15, 45, tzinfo=timezone.utc) + timedelta(minutes=15 * i) for i in range(2)]


def _tarif(art, param, modul3=()):
    return SiteTariff(plant_kind="eigenverbrauch", tarif_art=art, tarif_param_ct_kwh=param,
                      anzulegender_wert_ct_kwh=None, commissioned_on=None, pv_capacity_kwp=None, modul3=modul3)


def test_fester_preis_bekommt_die_stufe_dazu():
    # 32 ct -> ab 17:00 38,4141 ct = 384,141 EUR/MWh.
    preise = import_prices(_tarif("fest", 32.0, (NERGIE,)), [90.0, 90.0], slot_starts=SLOTS)

    assert preise == pytest.approx([320.0, 384.141])


def test_dynamischer_preis_bekommt_die_stufe_dazu():
    preise = import_prices(_tarif("dynamisch", 18.0, (NERGIE,)), [90.0, 90.0], slot_starts=SLOTS)

    assert preise == pytest.approx([270.0, 334.141])


def test_ohne_hinterlegten_preis_kommt_die_stufe_dazu():
    # (9 ct Börse + 15,686 ct Standardbestandteile) x 1,19 = 29,37634 ct; ab 17:00 35,79044 ct.
    preise = import_prices(_tarif("ohne", None, (NERGIE,)), [90.0, 90.0], slot_starts=SLOTS)

    assert preise == pytest.approx([293.7634, 357.9044])


def test_ohne_wahl_bleibt_jede_zahl_gleich():
    assert import_prices(_tarif("fest", 32.0), [90.0, 90.0], slot_starts=SLOTS) == pytest.approx([320.0, 320.0])
    assert import_prices(_tarif("dynamisch", 18.0), [90.0, 90.0]) == pytest.approx([270.0, 270.0])


def test_die_wahl_gilt_erst_ab_ihrem_tag():
    ab = Abschnitt(SLOTS[1] + timedelta(hours=1), None, 19, NERGIE.jahre)

    assert import_prices(_tarif("fest", 32.0, (ab,)), [90.0, 90.0], slot_starts=SLOTS) == pytest.approx([320.0, 320.0])


# Intent: Entscheid zu „Günstig" beim festen Preis - den günstigen Zeiten folgen, ohne solche zum normalen Preis laden.
# Ein Januartag ab 00:00 Berlin; Nergie: günstig 00-06, 11-15 und 23-24 Uhr, teuer 17-21 Uhr.
TAG = [datetime(2027, 1, 14, 23, 0, tzinfo=timezone.utc) + timedelta(minutes=15 * i) for i in range(96)]
GUENSTIG_REGEL = {"entity_id": "w", "requirements": [{
    "id": "guenstig", "kind": "reactive", "enforcement": "opportunistic",
    "condition": {"signal": "market.import_price_ct_kwh", "operator": "lt", "value": 30.02},
    "target": {"kind": "on_off", "value": True}}]}


class _Verbindung:
    """psycopg-Ersatz mit einer Zeile, wie ``_CONSUMER_SQL`` sie liefert."""

    def __init__(self, entity_type):
        self._zeile = ("w", "continuous", 11.0, None, None, None, "consumer_first", "allow", False, None, None, None,
                       None, json.dumps(GUENSTIG_REGEL), entity_type)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params):
        assert "mp.entity_type" in sql
        return SimpleNamespace(fetchall=lambda: [self._zeile])


def _ladefenster(tarif, preis_ct, entity_type="wallbox"):
    with pytest.MonkeyPatch.context() as mp:
        mp.setitem(sys.modules, "psycopg", SimpleNamespace(connect=lambda dsn: _Verbindung(entity_type)))
        (entity,) = load_consumer_entities("dsn", uuid4(), TAG, 15, [9.0] * 96, [preis_ct] * 96,
                                           guenstige_slots(tarif, TAG))
    return [i for r in entity.requirements for i in r.window_slots]


LADEPUNKTE = ("ev-charger", "wallbox")
UEBRIGE = ("heating-rod", "heat-pump-sgready", "switch", "pump", "generic-load")


def _fest_mit_wahl(abschnitte, preis_ct=32.0):
    return SiteTariff(plant_kind="eigenverbrauch", tarif_art="fest", tarif_param_ct_kwh=preis_ct,
                      anzulegender_wert_ct_kwh=None, commissioned_on=None, pv_capacity_kwp=None, modul3=abschnitte,
                      guenstig_nach_netzentgelt=True)


def _stunden(*bereiche):
    return [i for von, bis in bereiche for i in range(von * 4, bis * 4)]


@pytest.mark.parametrize("preis_ct", [25.0, 32.0, 40.0])
def test_guenstig_beim_festen_preis_folgt_den_guenstigen_zeiten(preis_ct):
    # Die bei 32 ct gespeicherte Grenze von 30,02 ct zählt nach einer Preisänderung nicht mehr.
    for entity_type in LADEPUNKTE + UEBRIGE:
        assert _ladefenster(_fest_mit_wahl((NERGIE,), preis_ct), preis_ct, entity_type) == _stunden(
            (0, 6), (11, 15), (23, 24))


AUSGESETZT = Abschnitt(None, None, 19, {(2027, 1): None})
OHNE_NT = Abschnitt(None, None, 19, {(2027, 1): Stufen(10.78, 5.39, 5.39, "17:00-21:00", "")})
# Die Wahl ist zurückgenommen: kein Abschnitt mehr.
OHNE_GUENSTIGE_STUFE = (((AUSGESETZT,), ((0, 24),)), ((OHNE_NT,), ((0, 17), (21, 24))), ((), ((0, 24),)))


@pytest.mark.parametrize("entity_type", LADEPUNKTE)
def test_guenstig_ohne_guenstige_stufe_laedt_ein_auto_zum_normalen_preis(entity_type):
    for abschnitte, stunden in OHNE_GUENSTIGE_STUFE:
        assert _ladefenster(_fest_mit_wahl(abschnitte), 32.0, entity_type) == _stunden(*stunden)


# Intent: Entscheid zu Heizstab, Wärmepumpe und Schaltlast - ohne günstige Stufe warten sie.
@pytest.mark.parametrize("entity_type", UEBRIGE)
def test_guenstig_ohne_guenstige_stufe_warten_die_uebrigen_geraete(entity_type):
    for abschnitte, _ in OHNE_GUENSTIGE_STUFE:
        assert _ladefenster(_fest_mit_wahl(abschnitte), 32.0, entity_type) == []


def test_guenstig_ohne_wahl_und_dynamisch_behaelt_die_preisgrenze():
    assert guenstige_slots(_tarif("fest", 32.0), TAG) is None
    assert guenstige_slots(SiteTariff(tarif_art="dynamisch", modul3=(NERGIE,), guenstig_nach_netzentgelt=True),
                           TAG) is None
