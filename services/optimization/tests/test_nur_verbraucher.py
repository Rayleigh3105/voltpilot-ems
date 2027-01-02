"""Heizstab und Wallbox nach Preis, Uhrzeit und Frist - auch ohne Speicher.

Quelle der Absicht (VOE-156, Teil preis-frist): In Basis Zuhause laufen Heizstab
und Wallbox auch nach Preis und Frist; der Preis-Modus hat keinen Ausfuehrer auf
der Box, erst der Optimierer macht daraus ein Zeitfenster. Der Optimierer plant
fuer Basiskunden nur diese Verbraucher, nie den Speicher; wer das Modul
``speicher-fahrplan`` gebucht hat, bekommt beides zusammen; Anlagen ohne Speicher
werden auch geplant.

Die DB-Grenze ist ersetzt, Persistenz und Veroeffentlichung sind die
Aufzeichner; der Verbraucher ist das Dokument, das die API fuer den Ladepunkt
schreibt (``ladepunkt-profil-vectors.json``), durch den echten Compiler und
den echten Loeser."""

from __future__ import annotations

import importlib.util
import json
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import pytest

import voltpilot_optimization.engine as engine
from voltpilot_optimization import modul
from voltpilot_optimization.consumer_inputs import ConsumerProfileRow, compile_consumer
from voltpilot_optimization.domain import (
    BatteryParams,
    OptimizationInput,
    horizon_slot_starts,
)
from voltpilot_optimization.inputs import BatterySite
from voltpilot_optimization.persistence import InMemoryScheduleRepository
from voltpilot_optimization.persistence_v2 import InMemorySitePlanRepository
from voltpilot_optimization.publisher import RecordingSchedulePublisher
from voltpilot_optimization.publisher_v2 import RecordingPlanV2Publisher

pytestmark = pytest.mark.skipif(
    importlib.util.find_spec("highspy") is None,
    reason="HiGHS wheel unavailable on this platform",
)

NOW = datetime(2026, 12, 17, 5, 53, tzinfo=timezone.utc)
VECTORS = (
    Path(__file__).resolve().parents[3]
    / "docs" / "contracts" / "v2" / "ladepunkt-profil-vectors.json"
)
BATTERY = BatteryParams(capacity_kwh=10, max_charge_kw=5, max_discharge_kw=5)
WALLBOX = "11111111-1111-4111-8111-111111111111"


def _site(*, speicher_geplant=True, device=True) -> BatterySite:
    return BatterySite(
        tenant_id=uuid4(),
        site_id=uuid4(),
        device_id=uuid4() if device else None,
        bidding_zone="DE-LU",
        battery=BATTERY,
        netzladen_erlaubt=True,
        speicher_geplant=speicher_geplant,
    )


def _inputs(site: BatterySite, now: datetime, *, observed=False, soc_unbekannt=False):
    n = 96
    # Bezugspreis: Viertelstunden 0-23 teuer (32 ct), 24-31 billig (20 ct), dann
    # im Wechsel von je zwei Stunden.
    prices = [320.0 if t < 16 else (200.0 if (t // 8) % 2 else 320.0) for t in range(n)]
    return OptimizationInput(
        tenant_id=site.tenant_id,
        site_id=site.site_id,
        device_id=site.device_id,
        battery=site.battery,
        slot_starts=horizon_slot_starts(now, n),
        prices_eur_mwh=prices,
        load_kw=[0.5] * n,
        pv_kw=[0.0] * n,
        initial_soc_kwh=5.0,
        netzladen_erlaubt=True,
        battery_observed=observed,
        soc_source="unbekannt" if soc_unbekannt else "gemessen",
    )


def _wallbox(name: str):
    """Der Verbraucher einer Vektor-Regel, compiliert wie im Betrieb."""
    fall = next(
        f for f in json.loads(VECTORS.read_text(encoding="utf-8"))["faelle"]
        if f["name"] == name
    )
    profile = ConsumerProfileRow(
        entity_id=WALLBOX,
        control_kind=fall["profil"]["control_kind"],
        rated_power_kw=float(fall["profil"]["rated_power_kw"]),
    )

    def lade(dsn, site_id, slot_starts, slot_minutes, spot_ct, import_ct):
        load = compile_consumer(
            profile, dict(fall["dokument"], entity_id=WALLBOX),
            slot_starts, slot_minutes, spot_ct, import_ct,
        )
        return (load,) if load is not None else ()

    return lade


@pytest.fixture
def verdrahtet(monkeypatch):
    """Eine Anlage ohne Speicher, eine mit Speicher-Fahrplan, eine ohne das Modul."""
    ohne_speicher = _site(speicher_geplant=False)
    mit_modul = _site()
    ohne_modul = _site()
    monkeypatch.setattr(engine, "load_battery_sites", lambda dsn: [mit_modul, ohne_modul])
    monkeypatch.setattr(engine, "load_verbraucher_sites", lambda dsn: [ohne_speicher])
    monkeypatch.setattr(
        engine, "gather_inputs",
        lambda dsn, site, now, horizon_slots, model_choices=None,
        battery_claims=None, battery_controls=None, speicher_ziele=None: _inputs(site, now),
    )
    monkeypatch.setattr(engine, "load_consumer_entities", _wallbox("guenstig"))
    monkeypatch.setattr(engine, "load_model_choices", lambda dsn: None)
    monkeypatch.setattr(engine, "load_battery_claims", lambda dsn: {})
    monkeypatch.setattr(engine, "load_battery_controls", lambda dsn: {})
    monkeypatch.setenv("OPTIMIZER_CONTROLLABLE_LOADS_ENABLED", "true")
    monkeypatch.delenv("VOLTPILOT_V2_PLAN_SITES", raising=False)
    monkeypatch.delenv("VOLTPILOT_MODULE_DURCHSETZUNG", raising=False)
    return ohne_speicher, mit_modul, ohne_modul


def _lauf():
    v1, v1_repo = RecordingSchedulePublisher(), InMemoryScheduleRepository()
    v2, v2_repo = RecordingPlanV2Publisher(), InMemorySitePlanRepository()
    summary = engine.run_cycle(
        "dsn://ignored", v1_repo, v1, now=NOW, v2_publisher=v2, v2_repository=v2_repo
    )
    return summary, v1, v1_repo, v2, v2_repo


def _entities(payload):
    return {e["entity_id"]: e for e in payload["entities"]}


def test_ein_zuhause_ohne_speicher_bekommt_den_preisplan_ihres_ladepunkts(verdrahtet):
    ohne_speicher, _, _ = verdrahtet
    summary, v1, v1_repo, v2, v2_repo = _lauf()

    topic, payload = next(
        (t, p) for t, p in v2.published if f"/{ohne_speicher.site_id}/" in t
    )
    assert topic == (
        f"ems/{ohne_speicher.tenant_id}/{ohne_speicher.site_id}"
        f"/{ohne_speicher.device_id}/v2/plan"
    )
    # Nur der Ladepunkt, kein Speicher.
    assert list(_entities(payload)) == [WALLBOX]
    slots = _entities(payload)[WALLBOX]["slots"]
    # „Günstig" unter 28 ct: die ersten sechs Stunden (32 ct) aus, danach laden
    # genau die Viertelstunden mit 20 ct. Die Preise sind die der Fixture.
    assert [s["commands"]["setpoint_kw"] for s in slots[:24]] == [0.0] * 24
    assert slots[24]["commands"]["setpoint_kw"] == pytest.approx(11.0)
    assert slots[31]["commands"]["setpoint_kw"] == pytest.approx(11.0)
    assert slots[32]["commands"]["setpoint_kw"] == pytest.approx(0.0)
    # Kein v1-Fahrplan fuer diese Anlage.
    assert all(f"/{ohne_speicher.site_id}/" not in t for t, _ in v1.published)
    assert ohne_speicher.site_id not in {p.site_id for p in v1_repo.plans}
    # Der Lauf ist als Plan der Anlage festgehalten und der Box als veroeffentlicht.
    assert [p.site_id for p in v2_repo.plans].count(ohne_speicher.site_id) == 1
    assert len(summary.nur_verbraucher) == 1


def test_ohne_den_hauptschalter_wird_eine_anlage_ohne_speicher_nicht_geplant(
    verdrahtet, monkeypatch
):
    monkeypatch.setenv("OPTIMIZER_CONTROLLABLE_LOADS_ENABLED", "false")
    ohne_speicher, mit_modul, _ = verdrahtet
    summary, v1, _, v2, _ = _lauf()
    assert summary.nur_verbraucher == []
    assert v2.published == []
    assert len(v1.published) == 2  # die beiden Speicheranlagen wie bisher


def test_mit_speicher_fahrplan_wird_speicher_und_ladepunkt_zusammen_geplant(verdrahtet):
    _, mit_modul, _ = verdrahtet
    _, v1, _, v2, _ = _lauf()
    # Ohne Eintrag in VOLTPILOT_V2_PLAN_SITES: der Verbraucher bringt die Anlage in v2.
    topic, payload = next((t, p) for t, p in v2.published if f"/{mit_modul.site_id}/" in t)
    ent = _entities(payload)
    assert WALLBOX in ent and len(ent) == 2
    assert any(f"/{mit_modul.site_id}/" in t for t, _ in v1.published)


def test_ohne_gebuchtes_modul_wird_nur_der_verbraucher_geplant_nie_der_speicher(
    verdrahtet, monkeypatch
):
    _, mit_modul, ohne_modul = verdrahtet
    monkeypatch.setenv("VOLTPILOT_MODULE_DURCHSETZUNG", "true")
    monkeypatch.setattr(
        modul, "mandanten_mit_speicher_fahrplan", lambda dsn, heute: frozenset({mit_modul.tenant_id})
    )
    _, v1, v1_repo, v2, _ = _lauf()
    topic, payload = next((t, p) for t, p in v2.published if f"/{ohne_modul.site_id}/" in t)
    assert list(_entities(payload)) == [WALLBOX]
    assert all(f"/{ohne_modul.site_id}/" not in t for t, _ in v1.published)
    assert ohne_modul.site_id not in {p.site_id for p in v1_repo.plans}
    # Wer das Modul hat, behaelt seinen Speicherplan.
    assert any(f"/{mit_modul.site_id}/" in t for t, _ in v1.published)


def test_solange_die_durchsetzung_aus_ist_plant_jeder_speicher_wie_vorher(verdrahtet):
    _, mit_modul, ohne_modul = verdrahtet
    _, v1, _, _, _ = _lauf()
    for site in (mit_modul, ohne_modul):
        assert any(f"/{site.site_id}/" in t for t, _ in v1.published)


@pytest.mark.parametrize("zustand", ["beobachtet", "ohne_ladestand"])
def test_ein_nicht_gefahrener_speicher_kostet_den_verbraucher_nicht_den_plan(
    verdrahtet, monkeypatch, zustand
):
    """Vorher wurde der ganze v2-Plan uebersprungen, hier fuer beide Gruende;
    jetzt faellt nur der Speicher weg."""
    _, mit_modul, ohne_modul = verdrahtet
    monkeypatch.setattr(
        engine, "gather_inputs",
        lambda dsn, site, now, horizon_slots, model_choices=None,
        battery_claims=None, battery_controls=None, speicher_ziele=None: _inputs(
            site, now, observed=zustand == "beobachtet",
            soc_unbekannt=zustand == "ohne_ladestand",
        ),
    )
    _, _, _, v2, _ = _lauf()
    topic, payload = next((t, p) for t, p in v2.published if f"/{mit_modul.site_id}/" in t)
    assert list(_entities(payload)) == [WALLBOX]


def test_ein_nicht_gefahrener_speicher_ohne_verbraucher_bleibt_ohne_v2_plan(
    verdrahtet, monkeypatch
):
    _, mit_modul, _ = verdrahtet
    monkeypatch.setattr(engine, "load_consumer_entities", lambda *a, **k: ())
    monkeypatch.setattr(
        engine, "gather_inputs",
        lambda dsn, site, now, horizon_slots, model_choices=None,
        battery_claims=None, battery_controls=None, speicher_ziele=None: _inputs(site, now, observed=True),
    )
    monkeypatch.setenv("VOLTPILOT_V2_PLAN_SITES", str(mit_modul.site_id))
    _, _, _, v2, _ = _lauf()
    assert v2.published == []


def test_eine_frist_bekommt_ihr_zeitfenster_auch_ohne_speicher(verdrahtet, monkeypatch):
    monkeypatch.setattr(engine, "load_consumer_entities", _wallbox("guenstig-mit-ziel"))
    ohne_speicher, _, _ = verdrahtet
    _, _, _, v2, _ = _lauf()
    _, payload = next((t, p) for t, p in v2.published if f"/{ohne_speicher.site_id}/" in t)
    slots = _entities(payload)[WALLBOX]["slots"]
    # „Bis 06:00 fertig" mit 20 kWh im Fenster 18:00-06:00 Berlin (17:00-05:00 UTC
    # im Dezember): bis zur Frist sind die 20 kWh geliefert.
    im_fenster = [
        s["commands"]["setpoint_kw"] * 0.25
        for s in slots
        if "2026-12-17T17:00:00Z" <= s["start"] < "2026-12-18T05:00:00Z"
    ]
    assert sum(im_fenster) >= 20.0 - 1e-6


def test_speicher_nach_modul_folgt_den_buchungen_und_dem_schalter(monkeypatch):
    gebucht, ungebucht = _site(), _site()
    sites = [gebucht, ungebucht]
    monkeypatch.setattr(
        modul, "mandanten_mit_speicher_fahrplan", lambda dsn, heute: frozenset({gebucht.tenant_id})
    )
    # Aus (Vorgabe): nichts aendert sich.
    assert modul.speicher_nach_modul(sites, "dsn", NOW, env={}) is sites
    ergebnis = modul.speicher_nach_modul(
        sites, "dsn", NOW, env={"VOLTPILOT_MODULE_DURCHSETZUNG": "true"}
    )
    assert [s.speicher_geplant for s in ergebnis] == [True, False]
    # Nicht lesbare Buchung: der Speicher wird nicht aus Versehen abgeschaltet.
    monkeypatch.setattr(modul, "mandanten_mit_speicher_fahrplan", lambda dsn, heute: None)
    assert modul.speicher_nach_modul(
        sites, "dsn", NOW, env={"VOLTPILOT_MODULE_DURCHSETZUNG": "true"}
    ) is sites


def test_faellt_die_verbraucherliste_aus_laufen_die_speicherplaene_weiter(
    verdrahtet, monkeypatch
):
    def kaputt(dsn):
        raise RuntimeError("Tabelle fehlt")

    monkeypatch.setattr(engine, "load_verbraucher_sites", kaputt)
    _, mit_modul, ohne_modul = verdrahtet
    _, v1, _, _, _ = _lauf()
    for site in (mit_modul, ohne_modul):
        assert any(f"/{site.site_id}/" in t for t, _ in v1.published)


def test_der_neuplan_haelt_das_modul_tor_und_plant_auch_ohne_speicher(
    verdrahtet, monkeypatch
):
    """Der Einzel-Neuplan (jeder Wallbox-Start) laedt die Anlage wie der Takt."""
    from voltpilot_optimization import cli, inputs

    ohne_speicher, mit_modul, ohne_modul = verdrahtet
    monkeypatch.setattr(
        inputs, "load_battery_sites",
        lambda dsn, site_id=None: [s for s in (mit_modul, ohne_modul) if s.site_id == site_id],
    )
    monkeypatch.setattr(
        inputs, "load_verbraucher_sites",
        lambda dsn, site_id=None: [ohne_speicher] if site_id == ohne_speicher.site_id else [],
    )
    monkeypatch.setattr(
        modul, "mandanten_mit_speicher_fahrplan", lambda dsn, heute: frozenset({mit_modul.tenant_id})
    )
    env = {"VOLTPILOT_MODULE_DURCHSETZUNG": "true", "OPTIMIZER_CONTROLLABLE_LOADS_ENABLED": "true"}
    lade = cli.replan_load_site("dsn://ignored", env)
    assert lade(mit_modul.site_id).speicher_geplant is True
    assert lade(ohne_modul.site_id).speicher_geplant is False
    assert lade(ohne_speicher.site_id).speicher_geplant is False
    # Ohne den Verbraucher-Schalter bleibt eine Anlage ohne Speicher ungeplant.
    aus = cli.replan_load_site("dsn://ignored", {"OPTIMIZER_CONTROLLABLE_LOADS_ENABLED": "false"})
    assert aus(ohne_speicher.site_id) is None
