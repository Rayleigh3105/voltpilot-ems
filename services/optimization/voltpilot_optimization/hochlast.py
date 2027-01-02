"""Bezugsgrenze nur in Hochlastzeiten (Vertrag ``grid_import_windows``).

Neben der Lastspitzenkappung (``PeakShavingModule``): dort zaehlt jede
Viertelstunde des Jahres, hier nur die Hochlastzeitfenster des Netzbetreibers
(``site_hochlast_fenster``). Laeuft „Hochlastzeiten meiden“ an der Anlage, auch
ohne Fenster in den naechsten :data:`VORSCHAU`, ersetzt diese Regel das
Leistungspreis-Epigraph:

- im Fenster: Netzbezug <= Grenze (weich, :data:`UEBER_EUR_PER_KWH`),
- im Fenster: der Speicher gibt nur her, was ueber der Grenze liegt
  (``hochlast_halten``) - so rechnet auch die Box (``guards.HoldForWindow``),
  und die Energie reicht bis zum Fensterende,
- am Fensterbeginn: Speicher voll (weich, :data:`FEHLT_EUR_PER_KWH`),
- ausserhalb: Netzbezug <= bisherige Jahresspitze bzw. hoechste Netzlast des
  Horizonts (weich). Laden macht also keine neue Spitze, gekappt wird dort
  nichts. Dieser Wert geht als ``grid_import_limit_kw`` an die Box.

:func:`baue` ist die EINE Umsetzung fuer ``solver.build_model`` und
``modules.HochlastModule``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Sequence

from pyomo.environ import ConcreteModel, Constraint, NonNegativeReals, Var, value

#: Wie weit im Voraus die Box die Fenster bekommt: So lange haelt sie die
#: Grenze auch ohne neuen Fahrplan.
VORSCHAU = timedelta(days=14)

#: So viele Fenster erlaubt der Vertrag (``grid_import_windows.windows``).
MAX_FENSTER = 96

#: Preis einer kWh ueber der Grenze (EUR/kWh). Liegt ueber jedem Strompreis,
#: den der Plan sonst sieht, damit er die Grenze nie gegen Erloes tauscht.
UEBER_EUR_PER_KWH = 10.0

#: Preis einer am Fensterbeginn fehlenden gespeicherten kWh (EUR/kWh). Liegt
#: ueber jedem Strompreis (Day-ahead hoechstens 4 EUR/kWh) und unter
#: :data:`UEBER_EUR_PER_KWH`: Kein Erloes kostet die Bereitschaft, und fuer
#: sie laedt der Plan nicht ueber den Bezugsdeckel.
FEHLT_EUR_PER_KWH = 5.0

#: So lange vor einem Fenster haelt eine Anlage ohne Netzladen die Ladung
#: (``windowPrepareLead`` der Box, ``edge-app/core/internal/agent/hochlast.go``).
VORBEREITUNG = timedelta(hours=24)


@dataclass(frozen=True)
class HochlastFenster:
    """Ein Fenster ``[beginn, ende)`` mit seiner Bezugsgrenze am Netzpunkt."""

    beginn: datetime
    ende: datetime
    grenze_kw: float


def grenzen_je_slot(
    fenster: Sequence[HochlastFenster],
    slot_starts: Sequence[datetime],
    slot_minutes: int,
) -> list[float | None]:
    """Je Slot die engste Grenze der Fenster, die ihn beruehren, sonst None.
    Ein angeschnittener Slot zaehlt ganz: Abgerechnet wird die Viertelstunde."""
    dauer = timedelta(minutes=slot_minutes)
    out: list[float | None] = []
    for start in slot_starts:
        treffer = [
            f.grenze_kw for f in fenster if f.beginn < start + dauer and f.ende > start
        ]
        out.append(min(treffer) if treffer else None)
    return out


def ohne_deckung(
    fenster: Sequence[HochlastFenster],
    slot_starts: Sequence[datetime],
    slot_minutes: int,
    netzladen_erlaubt: bool,
) -> set[int]:
    """Die Slots, in denen die Defizitdeckung der Box nicht gilt: im Fenster
    (sie gibt dort nur her, was ueber der Grenze liegt) und, ohne Netzladen, in
    den :data:`VORBEREITUNG` davor (sie haelt die Ladung, weil nichts sie
    nachfuellt). Mit Netzladen haelt der Plan durch Laden, wie sonst auch."""
    out = {
        t
        for t, grenze in enumerate(
            grenzen_je_slot(fenster, slot_starts, slot_minutes)
        )
        if grenze is not None
    }
    if not netzladen_erlaubt:
        out |= {
            t
            for t, start in enumerate(slot_starts)
            if any(start < f.beginn <= start + VORBEREITUNG for f in fenster)
        }
    return out


def bezugsdeckel_kw(
    load_kw: Sequence[float], pv_kw: Sequence[float], peak_so_far_kw: float
) -> float:
    """Der Netzbezug, den Laden ausserhalb der Fenster nicht ueberschreiten
    soll: die gemessene Spitze der Abrechnungsperiode, mindestens aber die
    hoechste Netzlast, die ohne Speicher ohnehin kommt."""
    netz = max((max(l, 0.0) - max(p, 0.0) for l, p in zip(load_kw, pv_kw)), default=0.0)
    return max(peak_so_far_kw, netz, 0.0)


def baue(
    m: ConcreteModel,
    *,
    grenze_kw: Sequence[float | None],
    load_kw: Sequence[float],
    pv_kw: Sequence[float],
    deckel_kw: float,
    netz_grenze_kw: float | None,
    gesteuert: bool,
    soc_voll_kwh: float,
    soc_beginn: Callable[[int], Any],
) -> None:
    """Die Regel ins Modell ``m`` bauen. ``soc_beginn(t)`` ist der Ladestand
    (bei mehreren Speichern die Summe) am Beginn von Slot ``t``.
    ``netz_grenze_kw`` ist die harte §14a-Grenze dieses Laufs: Mehr, als sie
    zulaesst, kann kein Slot beziehen, auch nicht der, in dem der Speicher
    gehalten wird. ``gesteuert = False`` (ruhender oder nur beobachteter
    Speicher) baut nur die Bezugsgrenzen - seine Bahn liegt per Schranke fest."""
    slots = range(len(grenze_kw))
    m.hochlast_ueber = Var(slots, domain=NonNegativeReals)
    m.hochlast_bezug = Constraint(
        slots,
        rule=lambda model, t: model.grid_import[t]
        <= (deckel_kw if grenze_kw[t] is None else grenze_kw[t])
        + model.hochlast_ueber[t],
    )
    if not gesteuert:
        return
    halten = {}
    for t in slots:
        if grenze_kw[t] is None:
            continue
        netz = max(max(load_kw[t], 0.0) - max(pv_kw[t], 0.0), 0.0)
        mindestens = min(netz, grenze_kw[t])
        if netz_grenze_kw is not None:
            mindestens = min(mindestens, netz_grenze_kw)
        if mindestens > 0.0:
            halten[t] = mindestens
    if halten:
        m.hochlast_halten = Constraint(
            sorted(halten),
            rule=lambda model, t: model.grid_import[t] >= halten[t],
        )
    # Ein Fenster, das schon laeuft (Slot 0), braucht keine Bereitschaft mehr.
    beginne = [
        t
        for t in slots
        if t > 0 and grenze_kw[t] is not None and grenze_kw[t - 1] is None
    ]
    if beginne:
        m.hochlast_fehlt = Var(beginne, domain=NonNegativeReals)
        m.hochlast_bereit = Constraint(
            beginne,
            rule=lambda model, t: soc_beginn(t) + model.hochlast_fehlt[t]
            >= soc_voll_kwh,
        )


def kosten(m: ConcreteModel, slot_hours: float):
    """Der Zielfunktionsterm der beiden weichen Grenzen (0.0 ohne Regel)."""
    if not hasattr(m, "hochlast_ueber"):
        return 0.0
    out = UEBER_EUR_PER_KWH * slot_hours * sum(m.hochlast_ueber.values())
    if hasattr(m, "hochlast_fehlt"):
        out = out + FEHLT_EUR_PER_KWH * sum(m.hochlast_fehlt.values())
    return out


def ueberschreitung_kwh(m: ConcreteModel, grenze_kw, slot_hours: float) -> float:
    """Die im geloesten Modell ueber der Fenstergrenze bezogene Energie."""
    if not hasattr(m, "hochlast_ueber"):
        return 0.0
    return (
        sum(
            float(value(m.hochlast_ueber[t]))
            for t in m.hochlast_ueber
            if grenze_kw[t] is not None
        )
        * slot_hours
    )


def fenster_payload(
    fenster: Sequence[HochlastFenster],
    *,
    ready_soc_pct: float | None,
    capacity_kwh: float | None,
) -> dict:
    """Der Vertragsblock ``grid_import_windows``: absolute Zeitpunkte in UTC,
    halboffen, hoechstens :data:`MAX_FENSTER` (die fruehesten zuerst)."""
    block: dict = {
        "windows": [
            {
                "start": _rfc3339(f.beginn),
                "end": _rfc3339(f.ende),
                "limit_kw": round(f.grenze_kw, 3),
            }
            for f in sorted(fenster, key=lambda f: f.beginn)[:MAX_FENSTER]
        ]
    }
    if ready_soc_pct is not None:
        block["ready_soc_pct"] = round(ready_soc_pct, 2)
    if capacity_kwh is not None:
        block["battery_capacity_kwh"] = round(capacity_kwh, 3)
    return block


def _rfc3339(at: datetime) -> str:
    return at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
