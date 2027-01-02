"""Der Beispieltag des Konzepts: 15.12.2026 ab 10:00 Uhr, 10-kWh-Speicher bei
37 %, dynamischer Tarif, 7 ct Einspeisung, echte Day-ahead-Preise (SMARD).
Last und PV sind ein Dezember-Profil eines Hauses mit 4.500 kWh und 9,8 kWp."""

from __future__ import annotations

import json
import math
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID

from voltpilot_optimization.domain import (
    BatteryParams,
    OptimizationInput,
    SpeicherZiel,
)

_PREISE = json.loads(
    (Path(__file__).parent / "speicherziel_preise_2026-12-15.json").read_text()
)
START = datetime.fromisoformat(_PREISE["start"])
UM_17_UHR = START + timedelta(hours=7)
#: Index des Slots, der um 17:00 Uhr endet.
SLOT_BIS_17 = 27


def _stunde(slot: datetime) -> float:
    return (slot.hour + 1 + slot.minute / 60) % 24


def eingabe(**abweichend) -> OptimizationInput:
    slots = [START + timedelta(minutes=15 * i) for i in range(len(_PREISE["eur_mwh"]))]
    load, pv = [], []
    for slot in slots:
        h = _stunde(slot)
        load.append(
            0.35
            + 0.35 * math.exp(-((h - 7.5) ** 2) / 2)
            + 0.85 * math.exp(-((h - 18.5) ** 2) / 5)
        )
        pv.append(
            1.7 * math.exp(-((h - 12.2) ** 2) / 4) if 8.5 < h < 16.0 else 0.0
        )
    felder = dict(
        tenant_id=UUID(int=1),
        site_id=UUID(int=2),
        device_id=UUID(int=3),
        battery=BatteryParams(10.0, 5.0, 5.0),
        slot_starts=slots,
        prices_eur_mwh=list(_PREISE["eur_mwh"]),
        load_kw=load,
        pv_kw=pv,
        initial_soc_kwh=3.7,
        netzladen_erlaubt=True,
        import_price_eur_mwh=[p + 240.0 for p in _PREISE["eur_mwh"]],
        export_value_eur_mwh=[70.0] * len(slots),
    )
    felder.update(abweichend)
    return OptimizationInput(**felder)


def ziel(soc_pct: float = 80.0, bis: datetime = UM_17_UHR) -> SpeicherZiel:
    return SpeicherZiel(soc_pct=soc_pct, ends_at=bis)
