"""Das einmalige Speicher-Ziel des Kunden: Ladestand bis Uhrzeit.

Eine Umsetzung fuer ``solver.build_model`` und den Co-Optimierer; beide reichen
ihre Variablen herein.

**Haltegrund bis zur Uhrzeit.** In jedem Slot vor der Uhrzeit gibt der Speicher
nur Energie UEBER dem Ziel ab. Ohne diese Zeile gaebe die Box das Geladene vor
der Uhrzeit wieder ins Haus (Defizitdeckung). Nach der Uhrzeit gibt es keine
Untergrenze.

**Weiche Bedingung ohne Strafterm.** Zuerst bestimmt ein eigener Lauf den
hoechsten Ladestand, der zur Uhrzeit moeglich ist; erst dann verlangt das Modell
``min(Ziel, moeglich)`` und optimiert die Kosten. Ein Strafterm in der
Kostenfunktion staende sonst in den Duals und damit im angezeigten Wert des
gespeicherten Stroms.

**Uhrzeit hinter dem Plan.** Der Fahrplan reicht nur so weit wie die bekannten
Preise. Liegt die Uhrzeit dahinter, verlangt das Planende nur, was sich danach
nicht mehr laden laesst; die Ladezeit folgt mit den naechsten Preisen. Bei „nur
Sonnenstrom“ ist die Sonne jenseits des Plans unbekannt, dort gilt das ganze
Ziel am Planende.

**Vorrang.** § 14a, Einspeisegrenze und „nur Sonnenstrom“ sind im Modell ohnehin
hart. Lastspitzenziel und Hochlastfenster sind Preise, keine Deckel, und der Lauf
zum Hoechststand kennt keine Preise: Der Aufrufer loest deshalb zuerst OHNE Ziel,
und was dieser Lauf ueber Spitze oder Grenze bezieht, darf das Ziel nicht heben.
Bezug ueber der Spitze, der Fenstergrenze oder der §14a-Grenze deckt der Speicher
auch unter dem Ziel.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Callable, Sequence

from pyomo.environ import (
    Binary,
    ConcreteModel,
    Constraint,
    Objective,
    Var,
    maximize,
    value,
)

from voltpilot_optimization.domain import (
    BatteryParams,
    SpeicherZiel,
    ZielErgebnis,
)

GRUND_SONNENSTROM = "nur_sonnenstrom"
GRUND_NETZGRENZE = "grenze_14a"
GRUND_LASTSPITZE = "lastspitze"
GRUND_LEISTUNG = "leistung"
GRUENDE = (GRUND_SONNENSTROM, GRUND_NETZGRENZE, GRUND_LASTSPITZE, GRUND_LEISTUNG)

#: Um so viel bleibt die Forderung unter dem moeglichen Hoechststand (kWh). An
#: der exakten Grenze waeren alle Lade-Slots voll, die Duals entartet und der
#: Wert des gespeicherten Stroms beliebig; mit diesem Spielraum bleibt ein
#: Lade-Slot marginal und traegt seinen echten Preis.
MARGE_KWH = 0.01
#: Ab diesem Rueckstand zum Ziel nennt der Plan die erreichbare Zahl (kWh).
ERREICHT_TOLERANZ_KWH = 0.02

#: Welche Grenze nacheinander wegfaellt, um den Grund zu benennen.
_GRENZEN = (
    (GRUND_SONNENSTROM, ("solar_only_charge", "strenge_ausschliesslichkeit")),
    (GRUND_NETZGRENZE, ("grid_import_cap", "grid_export_cap")),
    (GRUND_LASTSPITZE, ("ziel_spitze",)),
)


def ziel_slots(
    slot_starts: list[datetime], slot_minutes: int, ends_at: datetime
) -> int:
    """Wie viele Slots bis zur Uhrzeit enden (= Index des SoC-Knotens)."""
    dauer = timedelta(minutes=slot_minutes)
    return sum(1 for start in slot_starts if start + dauer <= ends_at)


def rest_stunden(
    slot_starts: list[datetime], slot_minutes: int, ends_at: datetime
) -> float:
    """Wie lange nach dem letzten Slot noch bis zur Uhrzeit bleibt (h)."""
    if not slot_starts:
        return 0.0
    planende = slot_starts[-1] + timedelta(minutes=slot_minutes)
    return max((ends_at - planende).total_seconds() / 3600.0, 0.0)


def ziel_kwh(ziel: SpeicherZiel, params: BatteryParams) -> float:
    """Das Ziel in kWh, begrenzt durch Reserve und Hoechststand des Speichers."""
    boden = params.capacity_kwh * params.effective_floor_soc_pct / 100.0
    return min(
        max(params.capacity_kwh * ziel.soc_pct / 100.0, boden), params.soc_max_kwh
    )


def halten_von(inp, params: BatteryParams) -> tuple[int, float] | None:
    """``(Slots bis zur Uhrzeit, Ziel in kWh)`` eines Eingangs, sonst ``None``."""
    ziel = inp.speicher_ziel
    if ziel is None:
        return None
    return (
        ziel_slots(inp.slot_starts, inp.slot_minutes, ziel.ends_at),
        ziel_kwh(ziel, params),
    )


def baue_halten(
    m: ConcreteModel,
    *,
    slots: int,
    ziel: float,
    untergrenze_kwh: float,
    load_kw: list[float],
    pv_kw: list[float],
    max_discharge_kw: float,
    netz_deckel_kw: float | None,
    fenster_grenzen_kw: Sequence[float | None],
    discharge: Callable[[int], Any],
    soc_ende: Callable[[int], Any],
) -> None:
    """Der Haltegrund fuer die ersten ``slots`` Slots."""
    if slots <= 0:
        return
    m.ziel_frei = Var(range(slots), domain=Binary)

    def _spitze(t: int) -> float:
        grenzen = [netz_deckel_kw]
        if fenster_grenzen_kw:
            grenzen.append(fenster_grenzen_kw[t])
        deckel = min((kw for kw in grenzen if kw is not None), default=None)
        if deckel is None:
            return 0.0
        return max(max(load_kw[t], 0.0) - max(pv_kw[t], 0.0) - deckel, 0.0)

    m.ziel_halten = Constraint(
        range(slots),
        rule=lambda model, t: discharge(t)
        <= _spitze(t) + max_discharge_kw * model.ziel_frei[t],
    )
    m.ziel_boden = Constraint(
        range(slots),
        rule=lambda model, t: soc_ende(t)
        >= untergrenze_kwh + (ziel - untergrenze_kwh) * model.ziel_frei[t],
    )
    # Nur die Entladung senkt den Ladestand, und unter das Ziel darf sie nur fuer
    # die Spitze: Ein erreichtes Ziel bleibt also frei. Die Zeile streicht keine
    # Loesung; ohne sie probiert der Loeser jede Folge der Schalter durch und
    # bleibt bei fernen Uhrzeiten minutenlang stehen.
    m.ziel_bleibt = Constraint(
        range(1, slots),
        rule=lambda model, t: Constraint.Skip
        if _spitze(t) > 0
        else model.ziel_frei[t] >= model.ziel_frei[t - 1],
    )


def deckle_fenster(m: ConcreteModel, ohne: ConcreteModel) -> None:
    """Das Ziel bezieht in keinem Slot mehr ueber Fenstergrenze oder Bezugsdeckel
    (:mod:`voltpilot_optimization.hochlast`) als der geloeste Lauf ``ohne``."""
    if not hasattr(ohne, "hochlast_ueber"):
        return
    m.ziel_spitze = Constraint(
        list(ohne.hochlast_ueber),
        rule=lambda model, t: model.hochlast_ueber[t]
        <= float(value(ohne.hochlast_ueber[t])) + 1e-6,
    )


def verlange(
    m: ConcreteModel,
    *,
    ziel: SpeicherZiel,
    params: BatteryParams,
    slots: int,
    rest_h: float,
    soc_knoten: Callable[[int], Any],
    loese: Callable[[ConcreteModel], None],
) -> ZielErgebnis:
    """Den hoechsten moeglichen Stand zur Uhrzeit bestimmen und verlangen.

    Das Modell traegt danach ``ziel_stand``; der Aufrufer loest die Kosten.
    ``InfeasiblePlanError`` des Loesers geht durch, damit der §14a-Rueckfall
    des Aufrufers greift.
    """
    gewollt = ziel_kwh(ziel, params)
    nur_sonne = any(
        c is not None and c.active
        for c in (m.component(n) for n in _GRENZEN[0][1])
    )
    # Was sich nach dem Planende noch laden laesst (kWh im Speicher).
    rest_kwh = (
        0.0
        if nur_sonne
        else rest_h * params.max_charge_kw * params.one_way_efficiency
    )
    am_planende = gewollt - rest_kwh
    if slots <= 0:
        stand = float(value(soc_knoten(0)))
        return _ergebnis(ziel, params, gewollt, stand, GRUND_LEISTUNG)

    kosten = list(m.component_data_objects(Objective, active=True))
    for objective in kosten:
        objective.deactivate()
    m.ziel_max = Objective(expr=soc_knoten(slots), sense=maximize)
    abgeschaltet: list[Any] = []
    try:
        loese(m)
        moeglich = float(value(soc_knoten(slots)))
        grund = None
        if moeglich < am_planende - ERREICHT_TOLERANZ_KWH:
            grund = GRUND_LEISTUNG
            for name, komponenten in _GRENZEN:
                vorhanden = [
                    c
                    for c in (m.component(n) for n in komponenten)
                    if c is not None and c.active
                ]
                if not vorhanden:
                    continue
                for c in vorhanden:
                    c.deactivate()
                    abgeschaltet.append(c)
                loese(m)
                if float(value(soc_knoten(slots))) > moeglich + ERREICHT_TOLERANZ_KWH:
                    grund = name
                    break
    finally:
        for c in abgeschaltet:
            c.activate()
        m.del_component(m.ziel_max)
        for objective in kosten:
            objective.activate()
    m.ziel_stand = Constraint(
        expr=soc_knoten(slots) >= min(am_planende, moeglich) - MARGE_KWH
    )
    return _ergebnis(ziel, params, gewollt, moeglich + rest_kwh, grund)


def _ergebnis(
    ziel: SpeicherZiel,
    params: BatteryParams,
    gewollt: float,
    moeglich: float,
    grund: str | None,
) -> ZielErgebnis:
    erreicht = moeglich >= gewollt - ERREICHT_TOLERANZ_KWH
    stand = gewollt if erreicht else moeglich
    return ZielErgebnis(
        soc_pct=ziel.soc_pct,
        ends_at=ziel.ends_at,
        erreichbar_soc_pct=round(stand / params.capacity_kwh * 100.0, 1),
        begrenzt_durch=None if erreicht else grund,
    )
