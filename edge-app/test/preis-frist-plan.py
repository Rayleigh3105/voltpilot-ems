"""Der v2-Plan für ein Zuhause OHNE Speicher: Heizstab und Wallbox nach Preis und Frist.

Rig-Helfer von `preis-frist-probe.sh`. Er erfindet nichts: die Börsenpreise
sind die echten Day-ahead-Preise eines Tages (Energy-Charts, DE-LU,
EUR/MWh, 96 Viertelstunden; Datei `--preise`), Profile und Dokumente sind
die, die die API für „Günstig" und „Fertig bis" anlegt (Fälle `guenstig` und
`guenstig-mit-ziel` in `docs/contracts/v2/ladepunkt-profil-vectors.json`).
Daraus entsteht der Plan über genau die Funktionen, die der Optimierer im
Takt aufruft: `compile_consumer` -> `co_optimize` (`storages=()`, wie
`engine._shadow_publish_v2` für eine Anlage ohne Speicher) ->
`build_plan_v2_payload`.

Der Bezugspreis ist der Börsenpreis plus 20 ct/kWh Aufschlag (der Aufschlag
ist hier festgelegt; die Anlage hat im Feld ihren eigenen Tarif).

Ausgabe:
  --out        der ganze Tagesplan (96 Slots à 15 Minuten) mit echten Zeiten
  --replay     dieselben Befehle auf eine Minute je Slot gerafft, ab jetzt,
               damit die Box sie in wenigen Minuten wirklich ausführt
  --erwartung  JSON: welche Slots der Optimierer für Heizstab und Wallbox
               auf EIN setzt, und die geladene Energie der Wallbox
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from voltpilot_optimization.co_solver import co_optimize
from voltpilot_optimization.consumer_inputs import ConsumerProfileRow, compile_consumer
from voltpilot_optimization.domain import horizon_slot_starts
from voltpilot_optimization.entities import CoOptimizationInput, ProducerEntity
from voltpilot_optimization.publisher_v2 import build_plan_v2_payload

SLOTS = 96
AUFSCHLAG_CT = 20.0
GRENZE_CT = 32.0
VECTORS = (Path(__file__).resolve().parents[2]
           / "docs" / "contracts" / "v2" / "ladepunkt-profil-vectors.json")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--preise", required=True)
    ap.add_argument("--tenant", required=True)
    ap.add_argument("--site", required=True)
    ap.add_argument("--device", required=True)
    ap.add_argument("--wallbox", required=True)
    ap.add_argument("--heizstab", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--replay", required=True)
    ap.add_argument("--erwartung", required=True)
    ap.add_argument("--fenster", type=int, default=8)
    a = ap.parse_args()

    tag = json.loads(Path(a.preise).read_text(encoding="utf-8"))
    assert tag["unit"].replace(" ", "") == "EUR/MWh" and len(tag["price"]) == SLOTS
    start = datetime.fromtimestamp(tag["unix_seconds"][0], timezone.utc)
    slots = horizon_slot_starts(start, SLOTS)
    spot_ct = [p / 10.0 for p in tag["price"]]
    imp_ct = [p + AUFSCHLAG_CT for p in spot_ct]

    vektoren = json.loads(VECTORS.read_text(encoding="utf-8"))
    fall = {f["name"]: f for f in vektoren["faelle"]}
    prof = fall["guenstig-mit-ziel"]["profil"]

    # Wallbox: günstige Stunden plus Frist (20 kWh bis 06:00 Uhr).
    wb_doc = dict(fall["guenstig-mit-ziel"]["dokument"], entity_id=a.wallbox)
    wb_doc["requirements"][0]["condition"]["value"] = GRENZE_CT
    wb = compile_consumer(
        ConsumerProfileRow(entity_id=a.wallbox, control_kind=prof["control_kind"],
                           rated_power_kw=float(prof["rated_power_kw"])),
        wb_doc, slots, 15, spot_ct, imp_ct)

    # Heizstab am Shelly: Schaltlast 3 kW, günstige Stunden und ein festes
    # Zeitfenster 12:00 bis 13:00 Uhr.
    rod_doc = {
        "schema_version": "1.0", "entity_id": a.heizstab, "timezone": "Europe/Berlin",
        "requirements": [
            {"id": "guenstig", "name": "Günstige Stunden", "kind": "reactive",
             "enforcement": "opportunistic",
             "condition": {"signal": "market.import_price_ct_kwh", "operator": "lt",
                           "value": GRENZE_CT},
             "target": {"kind": "on_off", "value": True}},
            {"id": "mittag", "name": "Mittags 12 bis 13 Uhr", "kind": "fixed_window",
             "enforcement": "must_run",
             "recurrence": {"days": "daily", "from": "12:00", "to": "13:00"},
             "target": {"kind": "on_off", "value": True}},
        ],
    }
    rod = compile_consumer(
        ConsumerProfileRow(entity_id=a.heizstab, control_kind="on_off", rated_power_kw=3.0),
        rod_doc, slots, 15, spot_ct, imp_ct)
    if wb is None or rod is None:
        print("preis-frist-plan: Verbraucher nicht im Plan", file=sys.stderr)
        return 2

    inp = CoOptimizationInput(
        tenant_id=UUID(a.tenant), site_id=UUID(a.site), device_id=UUID(a.device),
        slot_starts=slots,
        prices_eur_mwh=[p * 10.0 for p in spot_ct],
        base_load_kw=[0.5] * SLOTS,
        # Wie im Engine-Lauf: die PV-Prognose (hier im Dezember ohne Ertrag) ist
        # der Erzeuger, der den Plan ohne Speicher moeglich macht.
        storages=(),
        producers=(ProducerEntity(entity_id="pv-rig", generation_kw=[0.0] * SLOTS),),
        controllable_loads=(wb, rod),
        import_price_eur_mwh=[p * 10.0 for p in imp_ct],
    )
    plan = co_optimize(inp, uuid4(), start)
    payload = build_plan_v2_payload(plan)
    Path(a.out).write_text(json.dumps(payload), encoding="utf-8")

    def kw(entity: str, cmd: str) -> list[float]:
        (e,) = [e for e in payload["entities"] if e["entity_id"] == entity]
        by = {datetime.fromisoformat(s["start"].replace("Z", "+00:00")): s["commands"]
              for s in e["slots"]}
        out = []
        for t in slots:
            c = by.get(t, {})
            v = c.get(cmd)
            out.append(float(v) if v not in (None, False) else 0.0)
        return out

    wb_kw = kw(a.wallbox, "setpoint_kw")
    rod_on = kw(a.heizstab, "on_off")
    wb_kwh = sum(wb_kw) * 0.25
    zone = ZoneInfo("Europe/Berlin")
    lokal = [t.astimezone(zone).strftime("%H:%M") for t in slots]
    erwartung = {
        "tag": lokal[0], "grenze_ct": GRENZE_CT, "aufschlag_ct": AUFSCHLAG_CT,
        "wallbox_kwh": wb_kwh,
        "wallbox_slots": [lokal[i] for i, v in enumerate(wb_kw) if v > 0],
        "heizstab_slots": [lokal[i] for i, v in enumerate(rod_on) if v > 0],
        "wallbox_kw_je_slot": wb_kw, "heizstab_ein_je_slot": rod_on,
        "bezug_ct": imp_ct,
    }
    Path(a.erwartung).write_text(json.dumps(erwartung), encoding="utf-8")

    # Raffung: ein Fenster ab zwei Slots vor dem ersten Einschalten von
    # Wallbox oder Heizstab, eine Minute je Slot.
    erste = min(i for i in range(SLOTS) if wb_kw[i] > 0 or rod_on[i] > 0)
    von = max(0, erste - 1)
    bis = min(SLOTS, von + a.fenster)
    jetzt = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(seconds=10)
    replay = copy.deepcopy(payload)
    replay["generated_at"] = jetzt.strftime("%Y-%m-%dT%H:%M:%SZ")
    replay["horizon_slots"] = bis - von
    replay["slot_minutes"] = 1
    for e in replay["entities"]:
        neu = []
        for s in e["slots"]:
            t = datetime.fromisoformat(s["start"].replace("Z", "+00:00"))
            i = slots.index(t)
            if von <= i < bis:
                s = dict(s, start=(jetzt + timedelta(minutes=i - von)).strftime("%Y-%m-%dT%H:%M:%SZ"))
                neu.append(s)
        e["slots"] = neu
    Path(a.replay).write_text(json.dumps(replay), encoding="utf-8")
    print(json.dumps({"fenster": [lokal[von], lokal[bis - 1]], "wallbox_kwh": wb_kwh,
                      "wallbox_slots": erwartung["wallbox_slots"],
                      "heizstab_slots": erwartung["heizstab_slots"],
                      "replay_von_index": von, "replay_bis_index": bis}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
