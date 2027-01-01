#!/usr/bin/env python3
"""Schreibt die Vergleichswerte, gegen die die Prüfungen den Rechenkern messen.

referenz.py wochen   bekannte Zukunft: unabhängiges lineares Programm und der Planer aus
                     services/optimization auf vier Wochen je Beispiel
referenz.py jahr     ein Jahr ohne Blick in die Zukunft: planer_ohne_vorausblick.py je Größe

Braucht numpy, scipy, highspy und die Abhängigkeiten von services/optimization.
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

import highspy
import numpy as np

import daten
import planer_ohne_vorausblick

ZIEL = Path(__file__).resolve().parent.parent / "test" / "referenzen"
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "services" / "optimization"))
DT = 0.25
# Wert einer kWh, die am Ende der Woche mehr im Speicher liegt als am Anfang, €
RESTWERT = 0.08
GROESSE = {"haus": 7, "betrieb": 40}
WOCHENSTARTS = (7, 98, 189, 280)


def woche(art, tag):
    f = daten.fall(art)
    w = slice(tag * 96, tag * 96 + 672)
    E = GROESSE[art] * f.mittlere_kapazitaet
    return f, E, E * f.leistung_je_kwh, f.wirkungsgrad ** 0.5, f.last[w], f.solar[w], f.kauf[w], f.erloes[w]


def kosten_ohne(f, L, S, pi, pe):
    netz = np.maximum(L - S, -f.einspeisegrenze)
    return (np.maximum(netz, 0) * pi).sum() * DT - (np.maximum(-netz, 0) * pe).sum() * DT


def lineares_programm(art, tag):
    f, E, P, eta, L, S, pi, pe = woche(art, tag)
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    stand, ziel = E * 0.5, 0
    for t in range(len(L)):
        x = L[t] - S[t]
        laden = h.addVariable(0, P if f.netzladen else min(max(-x, 0), P))
        # nie aus dem Speicher ins Netz
        entladen = h.addVariable(0, min(max(x, 0), P))
        bezug = h.addVariable(0, max(x, 0) + P)
        einsp = h.addVariable(0, min(f.einspeisegrenze, max(-x, 0)))
        abgeregelt = h.addVariable(0, max(-x, 0))
        neu = h.addVariable(0, E)
        h.addConstr(bezug - einsp - abgeregelt == x + laden - entladen)
        if pi[t] < pe[t]:
            # ein Zähler: wenn Bezug billiger ist als Einspeisung, sonst beides zugleich
            zieht = h.addBinary()
            h.addConstr(bezug - zieht * (max(x, 0) + P) <= 0)
            h.addConstr(einsp + zieht * max(-x, 0) <= max(-x, 0))
        h.addConstr(neu == stand + laden * (DT * eta) - entladen * (DT / eta))
        stand = neu
        ziel = ziel + bezug * (pi[t] * DT) - einsp * (pe[t] * DT) + entladen * (f.verschleiss * DT)
    h.minimize(ziel - stand * (RESTWERT * eta))
    assert h.getModelStatus() == highspy.HighsModelStatus.kOptimal
    return kosten_ohne(f, L, S, pi, pe) + E * 0.5 * -(RESTWERT * eta) - h.getObjectiveValue()


def ems_planer(art, tag):
    from voltpilot_optimization.domain import BatteryParams, OptimizationInput
    from voltpilot_optimization.solver import optimize

    f, E, P, eta, L, S, pi, pe = woche(art, tag)
    batterie = BatteryParams(
        capacity_kwh=E, max_charge_kw=P, max_discharge_kw=P, roundtrip_efficiency=eta * eta,
        soc_min_fraction=0.0, soc_max_fraction=1.0, wear_cost_ct_per_kwh=f.verschleiss * 100,
    )
    t0 = datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(days=tag)
    zeiten = [t0 + timedelta(minutes=15 * i) for i in range(len(L))]
    soc, kosten = E * 0.5, 0.0
    for d in range(7):
        w = slice(d * 96, min(len(L), d * 96 + 192))
        plan = optimize(OptimizationInput(
            tenant_id=UUID(int=0), site_id=UUID(int=0), device_id=None, battery=batterie,
            slot_starts=zeiten[w], prices_eur_mwh=list(pi[w] * 1000), load_kw=list(L[w]), pv_kw=list(S[w]),
            initial_soc_kwh=soc, netzladen_erlaubt=f.netzladen,
            max_feed_in_kw=f.einspeisegrenze if f.einspeisegrenze < 1e5 else None,
            import_price_eur_mwh=list(pi[w] * 1000), export_value_eur_mwh=list(pe[w] * 1000),
        ), uuid4(), zeiten[d * 96], explain_plan=False)
        for i, s in enumerate(plan.slots[:96]):
            t = d * 96 + i
            netz = s.grid_kw
            kosten += netz * DT * (pi[t] if netz > 0 else pe[t]) + max(0, -s.battery_kw) * DT * f.verschleiss
        soc = plan.slots[95].soc_kwh
    return kosten_ohne(f, L, S, pi, pe) - kosten + (soc - E * 0.5) * RESTWERT * eta


def wochen():
    werte = []
    for art in GROESSE:
        for tag in WOCHENSTARTS:
            lp = lineares_programm(art, tag)
            ems = ems_planer(art, tag)
            werte.append({"fall": art, "kwh": GROESSE[art], "tag": tag,
                          "loeserEur": round(float(lp), 3), "emsEur": round(float(ems), 3)})
            print(werte[-1])
    (ZIEL / "bekannte-zukunft.json").write_text(json.dumps(werte, indent=1) + "\n")


def _jahr(auftrag):
    art, kwh, anteil = auftrag
    return art, planer_ohne_vorausblick.fahre(daten.fall(art), kwh, anteil)


def jahr():
    auftraege = [("haus", k, 0.0) for k in (5, 6, 7, 8, 9, 10)]
    auftraege += [("betrieb", k, a) for k in (20, 30, 40, 50, 60) for a in (0, 0.25, 0.5, 1)]
    with ProcessPoolExecutor() as p:
        ergebnisse = list(p.map(_jahr, auftraege))
    werte = {}
    for art, e in ergebnisse:
        bisher = werte.setdefault(art, {})
        if e["kwh"] not in bisher or e["vorteil"] > bisher[e["kwh"]]["vorteilEur"]:
            bisher[e["kwh"]] = {"kwh": int(e["kwh"]), "vorteilEur": round(float(e["vorteil"]), 2),
                                "spitzenAnteil": e["anteil"]}
    (ZIEL / "jahr-ohne-vorausblick.json").write_text(
        json.dumps({art: list(w.values()) for art, w in werte.items()}, indent=1) + "\n")


if __name__ == "__main__":
    {"wochen": wochen, "jahr": jahr}[sys.argv[1]]()
