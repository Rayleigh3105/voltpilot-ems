"""Bezugsgrenze nur in Hochlastzeiten (VOE-590: "Der Speicher haelt den
Netzbezug in den Hochlastzeiten unter einer Grenze"): der Plan begrenzt nur in
den Fenstern, haelt vorher genug Ladung bereit und laedt danach ohne neue
Jahresspitze. Die Box bekommt die Fenster als ``grid_import_windows``.

Die Zahlen sind von Hand gerechnet: ein Betrieb mit 60 kWh / 60 kW Speicher,
165 kW Last, Grenze 150 kW, Fenster von zwei Stunden (acht Viertelstunden).
"""

from __future__ import annotations

import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest

from voltpilot_optimization.domain import (
    BatteryParams,
    OptimizationInput,
    horizon_slot_starts,
)
from voltpilot_optimization.entities import from_v1_input
from voltpilot_optimization.hochlast import HochlastFenster
from voltpilot_optimization.publisher import build_schedule_payload
from voltpilot_optimization.publisher_v2 import build_plan_v2_payload
from voltpilot_optimization.solver import optimize

needs_highs = pytest.mark.skipif(
    importlib.util.find_spec("highspy") is None,
    reason="HiGHS wheel unavailable on this platform",
)

# Januar, 07:00 UTC = 08:00 Berlin.
T0 = datetime(2027, 1, 12, 7, 0, tzinfo=timezone.utc)
SLOT = timedelta(minutes=15)
GRENZE = 150.0


def fenster(ab_slot: int, slots: int, grenze: float = GRENZE) -> HochlastFenster:
    return HochlastFenster(T0 + ab_slot * SLOT, T0 + (ab_slot + slots) * SLOT, grenze)


def eingabe(
    load: list[float],
    *,
    hochlast: tuple[HochlastFenster, ...],
    prices: list[float] | None = None,
    soc0_kwh: float = 10.0,
    netzladen: bool = True,
    peak_so_far: float = 200.0,
    laeuft: bool = False,
) -> OptimizationInput:
    n = len(load)
    return OptimizationInput(
        tenant_id=uuid4(),
        site_id=uuid4(),
        device_id=uuid4(),
        battery=BatteryParams(
            capacity_kwh=60.0,
            max_charge_kw=60.0,
            max_discharge_kw=60.0,
            roundtrip_efficiency=0.92,
        ),
        slot_starts=horizon_slot_starts(T0, n),
        prices_eur_mwh=prices if prices is not None else [100.0] * n,
        load_kw=load,
        pv_kw=[0.0] * n,
        initial_soc_kwh=soc0_kwh,
        netzladen_erlaubt=netzladen,
        leistungspreis_eur_kw=120.0,
        peak_so_far_kw=peak_so_far,
        hochlast_fenster=hochlast,
        hochlast_laeuft=laeuft,
    )


def plane(inp: OptimizationInput):
    return optimize(inp, plan_id=uuid4(), generated_at=T0)


@needs_highs
def test_im_fenster_unter_der_grenze_und_vorher_voll() -> None:
    # 165 kW Last, Fenster ab Slot 8 ueber acht Slots: 15 kW ueber zwei Stunden
    # sind 30 kWh am Netzpunkt.
    load = [100.0] * 8 + [165.0] * 8 + [100.0] * 8
    plan = plane(eingabe(load, hochlast=(fenster(8, 8),)))

    im_fenster = plan.slots[8:16]
    assert all(s.grid_kw <= GRENZE + 1e-3 for s in im_fenster)
    # Nur so viel wie noetig: 15 kW, nicht die volle Entladeleistung.
    assert [round(s.battery_kw, 2) for s in im_fenster] == [-15.0] * 8
    # Am Fensterbeginn voll (95 % von 60 kWh), obwohl das Fenster nur 30 kWh braucht.
    assert plan.slots[7].soc_kwh == pytest.approx(57.0, abs=0.01)


@needs_highs
def test_ausserhalb_wird_nicht_gekappt_und_laden_macht_keine_neue_spitze() -> None:
    load = [100.0] * 4 + [165.0] * 8 + [100.0] * 4
    # Jahresspitze 120 kW, hoechste Netzlast 165 kW: Laden darf bis 165 kW.
    plan = plane(eingabe(load, hochlast=(fenster(4, 8),), peak_so_far=120.0))

    ausserhalb = plan.slots[:4] + plan.slots[12:]
    assert all(s.grid_kw <= 165.0 + 1e-3 for s in ausserhalb)
    # 47 kWh in einer Stunde: ueber 120 kW, also kappt die alte Spitze nicht.
    assert max(s.grid_kw for s in plan.slots[:4]) > 140.0
    assert plan.peak_target_kw == pytest.approx(165.0)


@needs_highs
def test_ohne_netzladen_bleibt_die_grenze_wo_die_energie_reicht() -> None:
    load = [165.0] * 8
    plan = plane(
        eingabe(load, hochlast=(fenster(0, 8),), soc0_kwh=57.0, netzladen=False)
    )

    assert all(s.grid_kw <= GRENZE + 1e-3 for s in plan.slots)


@needs_highs
def test_hoher_preis_vor_dem_fenster_verbraucht_die_bereitschaft_nicht() -> None:
    load = [100.0] * 8 + [165.0] * 4
    prices = [900.0] * 8 + [50.0] * 4
    plan = plane(eingabe(load, hochlast=(fenster(8, 4),), prices=prices, soc0_kwh=57.0))

    assert plan.slots[7].soc_kwh == pytest.approx(57.0, abs=0.01)


@needs_highs
def test_ohne_fenster_in_der_vorschau_wird_die_jahresspitze_nicht_gesenkt() -> None:
    """Auftrag VOE-616: ausserhalb der Hochlastzeiten Eigenverbrauch ohne neue
    Jahresspitze. Ausserhalb der Hochlastsaison liegt kein Fenster in der
    Vorschau; die Lastspitzenkappung darf trotzdem nicht einspringen. Der
    Speicher hat 20 kWh und die Spitze aus zwei Viertelstunden zu 180 kW
    liesse sich auf 120 kW kappen - das wuerde den noetigen Abstand zerstoeren."""
    load = [100.0] * 8 + [180.0] * 2 + [100.0] * 6
    plan = plane(eingabe(load, hochlast=(), laeuft=True, soc0_kwh=20.0))

    assert [s.grid_kw for s in plan.slots[8:10]] == pytest.approx([180.0, 180.0])
    assert plan.peak_target_kw == pytest.approx(200.0)
    payload = build_schedule_payload(plan)
    assert payload["grid_import_limit_kw"] == pytest.approx(200.0)
    assert "grid_import_windows" not in payload


def test_ohne_fenster_aendert_sich_nichts_am_dokument() -> None:
    pytest.importorskip("highspy")
    plan = plane(eingabe([100.0] * 8, hochlast=()))

    assert "grid_import_windows" not in build_schedule_payload(plan)


@needs_highs
def test_die_box_bekommt_die_fenster_mit_bereitschaft_und_kapazitaet() -> None:
    morgen = fenster(96, 11, grenze=135.0)  # ausserhalb des Horizonts
    plan = plane(eingabe([100.0] * 8, hochlast=(morgen,)))

    block = build_schedule_payload(plan)["grid_import_windows"]

    assert block == {
        "ready_soc_pct": 95.0,
        "battery_capacity_kwh": 60.0,
        "windows": [
            {
                "start": "2027-01-13T07:00:00Z",
                "end": "2027-01-13T09:45:00Z",
                "limit_kw": 135.0,
            }
        ],
    }
    schema = json.loads(
        (
            Path(__file__).resolve().parents[3]
            / "docs/contracts/mqtt-schedule.schema.json"
        ).read_text()
    )
    jsonschema = pytest.importorskip("jsonschema")
    jsonschema.Draft202012Validator(schema).validate(build_schedule_payload(plan))


@needs_highs
@pytest.mark.parametrize("mehrspeicher", [False, True], ids=["v1", "mehrspeicher"])
def test_eine_unerreichbare_grenze_laesst_den_plan_loesbar(mehrspeicher: bool) -> None:
    # 230 kW Last, der Speicher gibt hoechstens 60 kW: 170 kW Bezug statt 150.
    load = [100.0] * 4 + [230.0] * 2 + [100.0] * 2
    inp = eingabe(load, hochlast=(fenster(4, 2),))

    if mehrspeicher:
        from voltpilot_optimization.co_solver import co_optimize

        slots = co_optimize(
            from_v1_input(inp), plan_id=uuid4(), generated_at=T0
        ).site_slots
    else:
        slots = plane(inp).slots

    assert [round(s.grid_kw, 2) for s in slots[4:6]] == [170.0, 170.0]


@needs_highs
def test_das_mehrspeicher_modell_rechnet_wie_v1() -> None:
    from voltpilot_optimization.co_solver import co_optimize

    load = [100.0] * 8 + [165.0] * 8 + [100.0] * 8
    inp = eingabe(load, hochlast=(fenster(8, 8),))
    v1 = plane(inp)

    co = co_optimize(from_v1_input(inp), plan_id=uuid4(), generated_at=T0)

    assert [round(s.grid_kw, 2) for s in co.site_slots[8:16]] == [
        round(s.grid_kw, 2) for s in v1.slots[8:16]
    ]
    assert co.peak_target_kw == pytest.approx(v1.peak_target_kw)
    payload = build_plan_v2_payload(co)
    assert payload["grid_import_windows"]["windows"][0]["limit_kw"] == GRENZE


@needs_highs
def test_ohne_netzladen_haelt_der_plan_vor_dem_fenster() -> None:
    # Wintermorgen ohne PV und ohne Netzladen: Die Box deckt sonst das Haus aus
    # dem Speicher, bis er leer ist - vor dem Fenster darf sie das nicht.
    load = [100.0] * 8 + [165.0] * 8
    plan = plane(
        eingabe(load, hochlast=(fenster(8, 8),), soc0_kwh=57.0, netzladen=False)
    )

    assert plan.slots[7].soc_kwh == pytest.approx(57.0, abs=0.01)
    assert all(s.grid_kw <= GRENZE + 1e-3 for s in plan.slots[8:])
