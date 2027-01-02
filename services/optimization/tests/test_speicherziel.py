"""Speicher-Ziel bis Uhrzeit (Kundenauftrag, Konzept VOE-591): Ladestand zu
einer Uhrzeit, Vorrang der Grenzen, Haltegrund bis dahin, danach Smart."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from time import monotonic
from uuid import uuid4

import pytest

pytest.importorskip("highspy")

from speicherziel_beispieltag import (  # noqa: E402
    SLOT_BIS_17,
    START,
    eingabe,
    ziel,
)
from voltpilot_optimization.co_solver import co_optimize  # noqa: E402
from voltpilot_optimization.entities import from_v1_input  # noqa: E402
from voltpilot_optimization.hochlast import HochlastFenster  # noqa: E402
from voltpilot_optimization.publisher import build_schedule_payload  # noqa: E402
from voltpilot_optimization.solver import optimize  # noqa: E402
from voltpilot_optimization.whatif import (  # noqa: E402
    WhatIfDeps,
    parse_request,
    run_what_if,
)

#: Ein Tag statt zwei: das Ziel endet nach 7 Stunden, und der Lauf ist so
#: um ein Vielfaches schneller.
EIN_TAG = 96


def tag(**abweichend):
    voll = eingabe()
    felder = dict(
        slot_starts=voll.slot_starts[:EIN_TAG],
        prices_eur_mwh=voll.prices_eur_mwh[:EIN_TAG],
        load_kw=voll.load_kw[:EIN_TAG],
        pv_kw=voll.pv_kw[:EIN_TAG],
        import_price_eur_mwh=voll.import_price_eur_mwh[:EIN_TAG],
        export_value_eur_mwh=voll.export_value_eur_mwh[:EIN_TAG],
    )
    felder.update(abweichend)
    return eingabe(**felder)


def soc_um_17(plan) -> float:
    return plan.slots[SLOT_BIS_17].soc_kwh * 10.0


def entladen_vor_17(plan) -> float:
    return sum(
        -s.battery_kw / 4 for s in plan.slots[: SLOT_BIS_17 + 1] if s.battery_kw < 0
    )


def plane(inp):
    return optimize(inp, uuid4(), START)


def test_beispieltag_erreicht_80_prozent_um_17_uhr():
    ohne = plane(tag())
    mit = plane(tag(speicher_ziel=ziel(80.0)))

    assert soc_um_17(ohne) < 70.0
    assert soc_um_17(mit) >= 79.8
    assert (mit.ziel.erreichbar_soc_pct, mit.ziel.begrenzt_durch) == (80.0, None)


def test_bis_zur_uhrzeit_gibt_der_speicher_nichts_ab_und_danach_wieder():
    ohne = plane(tag())
    mit = plane(tag(speicher_ziel=ziel(80.0)))

    assert entladen_vor_17(ohne) > 0.5
    assert entladen_vor_17(mit) == pytest.approx(0.0, abs=1e-3)
    assert not any(
        s.unplanned_load_discharge or s.cover_load_from_battery
        for s in mit.slots[: SLOT_BIS_17 + 1]
    )
    # Nach der Uhrzeit keine Untergrenze: der Abend laeuft aus dem Speicher.
    assert min(s.soc_kwh for s in mit.slots[SLOT_BIS_17 + 1 :]) < 5.0


def test_ein_speicher_ueber_dem_ziel_darf_den_ueberstand_abgeben():
    mit = plane(tag(initial_soc_kwh=9.0, speicher_ziel=ziel(60.0)))

    assert entladen_vor_17(mit) > 0.5
    assert min(s.soc_kwh for s in mit.slots[: SLOT_BIS_17 + 1]) >= 6.0 - 1e-3


def test_nur_sonnenstrom_nennt_die_erreichbare_zahl_mit_grund():
    mit = plane(tag(netzladen_erlaubt=False, speicher_ziel=ziel(95.0)))

    assert mit.ziel.begrenzt_durch == "nur_sonnenstrom"
    assert mit.ziel.erreichbar_soc_pct < 90.0
    assert soc_um_17(mit) == pytest.approx(mit.ziel.erreichbar_soc_pct, abs=0.3)
    assert all(
        s.battery_kw <= max(s.pv_kw - s.load_kw, 0.0) + 1e-3
        for s in mit.slots[: SLOT_BIS_17 + 1]
    )


def test_die_14a_grenze_geht_dem_ziel_vor():
    mit = plane(
        tag(grid_limit_kw=1.0, speicher_ziel=ziel(95.0, _in_stunden(3)))
    )

    assert mit.ziel.begrenzt_durch == "grenze_14a"
    assert max(s.grid_kw for s in mit.slots) <= 1.0 + 1e-3


def test_die_einspeisegrenze_bleibt_mit_ziel_gehalten():
    mit = plane(tag(max_feed_in_kw=0.3, speicher_ziel=ziel(80.0)))

    assert min(s.grid_kw for s in mit.slots) >= -0.3 - 1e-3
    assert mit.ziel.begrenzt_durch is None


def test_das_ziel_hebt_das_lastspitzenziel_nicht():
    peak = dict(leistungspreis_eur_kw=100.0, peak_so_far_kw=1.5)
    ohne = plane(tag(**peak))
    mit = plane(tag(**peak, speicher_ziel=ziel(95.0, _in_stunden(2))))

    assert mit.peak_target_kw == pytest.approx(ohne.peak_target_kw, abs=1e-3)
    assert mit.ziel.begrenzt_durch == "lastspitze"


def test_zu_wenig_zeit_ist_eine_frage_der_leistung():
    mit = plane(tag(speicher_ziel=ziel(95.0, _in_stunden(0.5))))

    assert mit.ziel.begrenzt_durch == "leistung"


def test_ein_unerreichbares_ziel_verfaelscht_den_speicherwert_nicht():
    """Eine Strafe im Loeser stuende im Dual: auf dem Beispieltag stand so
    1.054 statt rund 50 ct je kWh."""
    mit = plane(tag(netzladen_erlaubt=False, speicher_ziel=ziel(95.0)))

    werte = [s.stored_value_ct_kwh for s in mit.slots]
    assert all(w is not None for w in werte), "Erklaerung fehlt"
    assert max(werte) < 80.0
    assert min(werte) >= 0.0


def test_der_fahrplan_traegt_ziel_uhrzeit_und_grund():
    plan = plane(tag(netzladen_erlaubt=False, speicher_ziel=ziel(95.0)))

    goal = build_schedule_payload(plan)["storage_goal"]
    assert goal["target_soc_pct"] == 95.0
    assert goal["until"] == "2026-12-15T16:00:00Z"
    assert goal["limited_by"] == "nur_sonnenstrom"
    assert "storage_goal" not in build_schedule_payload(plane(tag()))


def test_eine_uhrzeit_hinter_den_preisen_wird_nicht_auf_das_planende_vorgezogen():
    voll = tag()
    # Vor 13 Uhr reichen die Preise nur bis Mitternacht.
    bis_mitternacht = tag(
        **{
            feld: getattr(voll, feld)[:56]
            for feld in (
                "slot_starts",
                "prices_eur_mwh",
                "load_kw",
                "pv_kw",
                "import_price_eur_mwh",
                "export_value_eur_mwh",
            )
        }
    )
    ende = bis_mitternacht.slot_starts[-1] + timedelta(minutes=15)
    plan = plane(
        replace(bis_mitternacht, speicher_ziel=ziel(95.0, ende + timedelta(minutes=30)))
    )
    # In 30 Minuten nach dem Planende laedt er noch 2,4 kWh: dort genuegen 71 %.
    assert plan.slots[-1].soc_kwh * 10.0 == pytest.approx(71.0, abs=0.5)
    assert plan.ziel.erreichbar_soc_pct == 95.0
    assert plan.ziel.begrenzt_durch is None


def test_ein_speicher_ohne_steuerung_verfolgt_kein_ziel():
    plan = plane(tag(battery_observed=True, speicher_ziel=ziel(80.0)))

    assert plan.ziel is None


def test_der_mehrgeraete_loeser_haelt_dasselbe_ziel():
    plan = co_optimize(
        from_v1_input(tag(speicher_ziel=ziel(80.0))), uuid4(), START
    )

    speicher = plan.storages[0].slots
    assert speicher[SLOT_BIS_17].soc_kwh >= 7.98
    assert all(s.setpoint_kw >= -1e-3 for s in speicher[: SLOT_BIS_17 + 1])
    assert plan.ziel.begrenzt_durch is None


def test_die_vorschau_nennt_aufpreis_ladefenster_und_erreichbarkeit():
    antwort = run_what_if(
        parse_request(
            {
                "siteId": "00000000-0000-0000-0000-000000000002",
                "overrides": {
                    "speicherZiel": {"socPct": 95, "endsAt": "2026-12-15T16:00:00Z"}
                },
            }
        ),
        WhatIfDeps(
            load_site=lambda site_id: object(),
            gather=lambda site, now, horizon: tag(netzladen_erlaubt=False),
        ),
        now=START,
    )

    ziel_dok = antwort["variant"]["speicherZiel"]
    assert ziel_dok["limitedBy"] == "nur_sonnenstrom"
    assert ziel_dok["reachableSocPct"] < 90
    assert ziel_dok["chargeFrom"] is not None
    assert antwort["baseline"]["speicherZiel"] is None
    assert antwort["delta"]["netSavingsEur"] <= 0.0


def _in_stunden(stunden: float):
    return START + timedelta(hours=stunden)


def test_eine_ferne_uhrzeit_wird_gerechnet_ohne_alle_schalterfolgen_zu_probieren():
    """Abnahme VOE-591: Vorschau und Neuplan antworten auch fuer ein Ziel fast
    24 Stunden voraus. Ohne die Zeile „ein erreichtes Ziel bleibt frei“ lief
    der Loeser an diesem Tag ueber eine Minute."""
    bis = START + timedelta(hours=23, minutes=45)

    beginn = monotonic()
    mit = plane(tag(speicher_ziel=ziel(60.0, bis)))

    assert monotonic() - beginn < 20.0
    assert mit.slots[94].soc_kwh >= 5.98


def _fenster(ab_slot: int, slots: int, grenze_kw: float):
    viertel = timedelta(minutes=15)
    return (
        HochlastFenster(
            START + ab_slot * viertel, START + (ab_slot + slots) * viertel, grenze_kw
        ),
    )


def _bezug_und_speicher(inp, mehrgeraete: bool):
    """Je Slot Netzbezug und Speicherleistung (laden positiv) sowie das Ziel."""
    if mehrgeraete:
        plan = co_optimize(from_v1_input(inp), uuid4(), START)
        bezug = [s.grid_kw for s in plan.site_slots]
        speicher = [s.setpoint_kw for s in plan.storages[0].slots]
    else:
        plan = plane(inp)
        bezug = [s.grid_kw for s in plan.slots]
        speicher = [s.battery_kw for s in plan.slots]
    return bezug, speicher, plan.ziel


@pytest.mark.parametrize("mehrgeraete", [False, True])
def test_das_hochlastfenster_geht_dem_ziel_vor(mehrgeraete):
    """Auftrag VOE-591: Das Ziel hebt keine Lastspitze, auch nicht die Grenze
    eines Hochlastfensters (VOE-615)."""
    # Ohne Sonne bleibt nur der Netzbezug unter der Grenze.
    inp = tag(
        pv_kw=[0.0] * EIN_TAG,
        hochlast_fenster=_fenster(0, 28, 0.8),
        speicher_ziel=ziel(95.0),
    )

    bezug, _, ergebnis = _bezug_und_speicher(inp, mehrgeraete)

    assert max(bezug[: SLOT_BIS_17 + 1]) <= 0.8 + 1e-3
    assert ergebnis.begrenzt_durch == "lastspitze"
    assert ergebnis.erreichbar_soc_pct < 90.0


@pytest.mark.parametrize("mehrgeraete", [False, True])
def test_unter_dem_ziel_deckt_der_speicher_die_fenstergrenze(mehrgeraete):
    inp = tag(hochlast_fenster=_fenster(20, 8, 0.1), speicher_ziel=ziel(95.0))

    bezug, speicher, _ = _bezug_und_speicher(inp, mehrgeraete)

    im_fenster = slice(20, SLOT_BIS_17 + 1)
    assert max(bezug[im_fenster]) <= 0.1 + 1e-3
    assert min(speicher[im_fenster]) < -0.2


@pytest.mark.parametrize("mehrgeraete", [False, True])
def test_hochlastzeiten_meiden_ohne_fenster_haelt_den_bezugsdeckel(mehrgeraete):
    """Auftrag VOE-591: Das Ziel hebt keine Lastspitze. Läuft „Hochlastzeiten
    meiden“ (VOE-616) ohne Fenster in der Vorschau, gibt es keine
    Spitzenvariable, nur den Bezugsdeckel."""
    inp = tag(
        pv_kw=[0.0] * EIN_TAG,
        leistungspreis_eur_kw=120.0,
        hochlast_laeuft=True,
        speicher_ziel=ziel(95.0),
    )
    deckel = max(inp.load_kw)

    bezug, _, ergebnis = _bezug_und_speicher(inp, mehrgeraete)

    assert max(bezug) <= deckel + 1e-3
    assert ergebnis.begrenzt_durch == "lastspitze"
