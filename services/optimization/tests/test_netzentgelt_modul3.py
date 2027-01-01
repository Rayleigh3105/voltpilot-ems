"""Netzentgelt nach Uhrzeit (§ 14a Modul 3) im Planer.

Intent: Auftrag VOE-635 - der Preis jeder Viertelstunde ist der heutige Preis + (Stufe - normale Stufe) x (1 + USt),
bei festem, dynamischem und manuellem Tarif; ohne Wahl bleibt jede Zahl gleich; Fahrplan und Erlöse rechnen mit
denselben Prüfwerten (``docs/contracts/netzentgelt-modul3-vectors.json``, SQL-Seite in der api).
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from voltpilot_optimization.netzentgelt_modul3 import Abschnitt, Stufen, aufschlag_ct_kwh, eigene_jahre
from voltpilot_optimization.pricing import SiteTariff, import_prices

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


def test_ohne_wahl_bleibt_jede_zahl_gleich():
    assert import_prices(_tarif("fest", 32.0), [90.0, 90.0], slot_starts=SLOTS) == pytest.approx([320.0, 320.0])
    assert import_prices(_tarif("dynamisch", 18.0), [90.0, 90.0]) == pytest.approx([270.0, 270.0])


def test_die_wahl_gilt_erst_ab_ihrem_tag():
    ab = Abschnitt(SLOTS[1] + timedelta(hours=1), None, 19, NERGIE.jahre)

    assert import_prices(_tarif("fest", 32.0, (ab,)), [90.0, 90.0], slot_starts=SLOTS) == pytest.approx([320.0, 320.0])
