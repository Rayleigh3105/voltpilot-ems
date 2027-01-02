"""Publish plans to the edge: retained QoS1 per the frozen schedule contract.

Payload shape is ``docs/contracts/mqtt-schedule.schema.json`` (BINDING). The
message is RETAINED so a (re)connecting edge immediately receives the current
plan, and QoS1 so delivery survives a flaky link; the edge's Default-Watchdog
covers the missing/stale case (see the contract's ``x-failsafe``).

``paho-mqtt`` is a lazy import behind the optional ``mqtt`` extra so the
package (and non-MQTT tests) install without it; the payload builder itself is
pure and dependency-free, which is what the contract test exercises.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Protocol

from voltpilot_optimization.domain import SchedulePlan, ensure_utc
from voltpilot_optimization.hochlast import fenster_payload

logger = logging.getLogger("voltpilot.optimization.publisher")


def kompakt(doc: object) -> str:
    """JSON without the blanks ``json.dumps`` puts after ``,`` and ``:``.

    Every plan is re-published retained every 15 min over the box's mobile
    link; the blanks are about a seventh of a 6-13 KB message and carry no
    meaning. Same content, same key order, same escaping: only the separators
    differ. The edge parses the message and checks no digest over its bytes.
    """
    return json.dumps(doc, separators=(",", ":"))

SCHEMA_VERSION = "1.0"

#: The edge receives at most 24 h of the plan (Captain-Entscheid 28.08.2026).
#:
#: The CLOUD plans up to 48 h so a midday decision already sees the following
#: evening; the CONTRACT toward the box is deliberately unchanged. The edge
#: caches the plan on disk, replays it after a reboot and treats it as stale
#: after 20 min (``mqtt-schedule.schema.json`` ``x-failsafe``), and it re-plans
#: every 15 min anyway - so a second day of slots would only enlarge every
#: retained message and every device's cache for slots the next twenty runs
#: replace. The far half of the horizon is a PLANNING input, not an execution
#: instruction: its whole job is to price the stored kWh the near half acts on.
#:
#: Persistence keeps the FULL horizon (the portal shows it); only this payload
#: is capped, and a plan that is already <= 96 slots is byte-identical to
#: before.
EDGE_PLAN_SLOTS = 96


def schedule_topic(plan: SchedulePlan) -> str:
    return f"ems/{plan.tenant_id}/{plan.site_id}/{plan.device_id}/schedule"


def build_schedule_payload(plan: SchedulePlan) -> dict:
    """The contract payload for a plan (``mqtt-schedule.schema.json``).

    Carries at most :data:`EDGE_PLAN_SLOTS` slots - see that constant for why
    the 48 h cloud horizon does not widen the edge contract.
    """
    if plan.device_id is None:
        raise ValueError("cannot build a schedule payload without a device")
    slots = plan.slots[:EDGE_PLAN_SLOTS]
    payload = {
        "schema_version": SCHEMA_VERSION,
        "tenant_id": str(plan.tenant_id),
        "site_id": str(plan.site_id),
        "device_id": str(plan.device_id),
        "plan_id": str(plan.plan_id),
        "generated_at": _rfc3339(plan.generated_at),
        "horizon_slots": len(slots),
        "slot_minutes": plan.slot_minutes,
        "slots": [
            _slot_payload(slot, _release_floor(plan, i)) for i, slot in enumerate(slots)
        ],
        # Additive safety fact for any edge-side discharge that may start from
        # an idle slot.  Old edges ignore it; new edges refuse the authorization
        # when it is absent, so a mixed-version fleet fails closed.
        "effective_floor_soc_pct": round(plan.battery.effective_floor_soc_pct, 2),
    }
    # OPTIONAL per the contract (P5, additive like pv_limit_kw): the site's
    # EEG posture. false = the edge clamps commanded charge to the MEASURED
    # PV surplus (solar-only charging enforced at execution time, not just in
    # forecast space). None keeps the legacy payload shape byte-identical.
    if plan.grid_charge_allowed is not None:
        payload["grid_charge_allowed"] = plan.grid_charge_allowed
    # OPTIONAL per the contract (PS-1/PS-2, additive - schema_version stays
    # 1.0): present with the site's peak-shaving module
    # (site.leistungspreis_eur_kw set) or with Hochlastzeiten meiden, so every other
    # payload stays byte-identical. grid_import_limit_kw is the run's planned
    # peak target (the solved epigraph variable) - the edge peak-guard's target
    # (PS-3; an old edge ignores both fields safely). At a site with windows it
    # is the charging cap outside them, not a peak to defend.
    if plan.peak_target_kw is not None:
        payload["grid_import_limit_kw"] = round(plan.peak_target_kw, 3)
        if plan.battery.peak_reserve_pct is not None:
            payload["peak_reserve_soc_pct"] = round(
                plan.battery.peak_reserve_pct, 2
            )
    # OPTIONAL per the contract (additive): the import limit per time window of
    # the next 14 days, so the box holds it without a fresh plan. A new plan
    # without the field withdraws it.
    if plan.hochlast_fenster:
        payload["grid_import_windows"] = fenster_payload(
            plan.hochlast_fenster,
            ready_soc_pct=plan.battery.soc_max_fraction * 100.0,
            capacity_kwh=plan.battery.capacity_kwh,
        )
    # OPTIONAL per the contract (dynamische Einspeisebegrenzung, 2026-08-06,
    # additive - schema_version stays 1.0): the site's static feed-in limit at
    # the grid connection point (site.max_feed_in_kw / FK1), so the EDGE can
    # regulate it in real time against the measured connection point instead of
    # only having it planned against every 15 minutes. Present only when the site
    # has it configured, so every other payload stays byte-identical - and a
    # limit is never invented.
    if plan.max_feed_in_kw is not None:
        payload["grid_export_limit_kw"] = round(plan.max_feed_in_kw, 3)
    # OPTIONAL per the contract (Speicher-Ziel, additive): present only while a
    # customer goal runs. It is also the hold reason: until ``until`` the
    # battery gives away only energy above ``target_soc_pct``.
    if plan.ziel is not None:
        goal = {
            "target_soc_pct": int(round(plan.ziel.soc_pct)),
            "until": _rfc3339(plan.ziel.ends_at),
            "reachable_soc_pct": plan.ziel.erreichbar_soc_pct,
        }
        if plan.ziel.begrenzt_durch is not None:
            goal["limited_by"] = plan.ziel.begrenzt_durch
        payload["storage_goal"] = goal
    # OPTIONAL per the contract („Sonne + Speicher", 06.10.2026, additive -
    # schema_version stays 1.0): present only at a site where a charge point
    # runs that source. The top-level pair says the run LOOKED (how much the
    # battery can deliver, or why nothing is released); the per-slot
    # ev_release_floor_soc_pct below is the floor itself. Every other payload
    # stays byte-identical, and an old edge ignores all three - its charge
    # point then runs the "nur_sonne" lane it was sent, the safe fallback.
    release = plan.storage_release
    if release is not None:
        payload["ev_release_max_discharge_kw"] = round(release.max_discharge_kw, 3)
        if release.grund is not None:
            payload["ev_release_reason"] = release.grund
    return payload


def _release_floor(plan: SchedulePlan, index: int) -> float | None:
    release = plan.storage_release
    if release is None or index >= len(release.floor_soc_pct):
        return None
    return release.floor_soc_pct[index]


def _slot_payload(slot, release_floor_pct: float | None = None) -> dict:
    payload = {
        "start": _rfc3339(slot.start),
        "battery_setpoint_kw": round(slot.battery_kw, 3),
    }
    # OPTIONAL per the contract: present only when the plan curtails, so
    # non-curtailing plans publish byte-identical payloads to before Phase 3
    # (and an edge without curtailment support has nothing to ignore).
    limit = slot.pv_limit_kw
    if limit is not None:
        payload["pv_limit_kw"] = round(limit, 3)
    # OPTIONAL per the contract (price-aware in-slot trim, 2026-07-30): present
    # only on slots whose planned charge must NOT be topped up from the grid, so
    # every other slot stays byte-identical (the pv_limit_kw discipline). False
    # and None are the same duty - none - and are therefore both omitted; the
    # contract makes an absent field fail-OPEN precisely so an old edge (and a
    # run without the why-layer) keeps behaving exactly as before.
    if slot.charge_from_surplus_only:
        payload["charge_from_surplus_only"] = True
    # OPTIONAL per the contract (in-slot load following, 2026-07-30): the
    # DISCHARGE-side mirror, present only on slots whose planned discharge may be
    # raised to the measured house deficit. Same omit-unless-true discipline, and
    # absence is fail-OPEN on the edge for the same reason.
    if slot.cover_load_from_battery:
        payload["cover_load_from_battery"] = True
    if slot.unplanned_load_discharge:
        payload["unplanned_load_discharge"] = True
    # OPTIONAL per the contract (Netz-null-Reduzieren, 2026-09-08): the
    # REDUCE-only right, present only on discharging "Netz = 0" slots. Same
    # omit-unless-true discipline as its three siblings, so every other payload
    # stays byte-identical, and absence is fail-OPEN on the edge for the same
    # reason. It may ride ALONGSIDE cover_load_from_battery on the same slot -
    # that one is the economic superset for the DEEPEN half, this one the
    # unconditional right for the REDUCE half.
    if slot.limit_discharge_to_load:
        payload["limit_discharge_to_load"] = True
    # OPTIONAL per the contract (in-slot surplus absorption, 2026-08-02): the
    # charge-side counterpart that RAISES, present only on slots where storing
    # the measured surplus beats selling it. Same omit-unless-true discipline,
    # and absence is fail-OPEN on the edge for the same reason.
    if slot.charge_surplus_to_battery:
        payload["charge_surplus_to_battery"] = True
    # OPTIONAL per the contract (NS-3 B, 16.10.2026): the load the planned
    # charge was computed against, present only where the run took a surplus
    # consumer out of the load and the slot carries the trim duty - the edge
    # then holds the charge against the consumer. Absent = the trim of before,
    # so every other payload stays byte-identical and an old edge ignores it.
    if slot.charge_hold_base_load_kw is not None:
        payload["charge_hold_base_load_kw"] = round(slot.charge_hold_base_load_kw, 3)
    # OPTIONAL per the contract („Sonne + Speicher", 06.10.2026): the battery
    # floor of this slot. Absent = no release in this slot (the plan trades
    # here, or the site does not run the source) - fail-CLOSED on the edge.
    if release_floor_pct is not None:
        payload["ev_release_floor_soc_pct"] = round(release_floor_pct, 1)
    return payload


def _rfc3339(dt) -> str:
    return ensure_utc(dt).isoformat().replace("+00:00", "Z")


class SchedulePublisher(Protocol):
    """Sink for the published side of a plan."""

    def publish(self, plan: SchedulePlan) -> None: ...


class NullSchedulePublisher:
    """No-op publisher for --no-publish runs and repository-only tests."""

    def publish(self, plan: SchedulePlan) -> None:  # pragma: no cover - trivial
        logger.info(
            "publish.skipped",
            extra={"context": {"plan_id": str(plan.plan_id)}},
        )


class RecordingSchedulePublisher:
    """Test double: records (topic, payload, retain, qos) tuples."""

    def __init__(self) -> None:
        self.published: list[tuple[str, dict]] = []

    def publish(self, plan: SchedulePlan) -> None:
        self.published.append((schedule_topic(plan), build_schedule_payload(plan)))


class MqttSchedulePublisher:
    """paho-mqtt publisher: one short-lived connection per run (the optimizer
    is a 15-min-cadence job, not a streaming service)."""

    def __init__(
        self,
        host: str,
        port: int = 1883,
        username: str | None = None,
        password: str | None = None,
        client_id: str = "voltpilot-optimization",
    ) -> None:
        self._host = host
        self._port = port
        self._username = username
        self._password = password
        self._client_id = client_id

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "MqttSchedulePublisher":
        env = dict(os.environ) if env is None else env
        return cls(
            host=env.get("MQTT_HOST", "localhost"),
            port=int(env.get("MQTT_PORT", "1883")),
            username=env.get("MQTT_USERNAME") or None,
            password=env.get("MQTT_PASSWORD") or None,
        )

    def publish(self, plan: SchedulePlan) -> None:
        import paho.mqtt.client as mqtt  # lazy: optional [mqtt] extra

        topic = schedule_topic(plan)
        payload = kompakt(build_schedule_payload(plan))
        client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id=self._client_id,
            protocol=mqtt.MQTTv5,
        )
        if self._username:
            client.username_pw_set(self._username, self._password)
        client.connect(self._host, self._port, keepalive=30)
        client.loop_start()
        try:
            info = client.publish(topic, payload, qos=1, retain=True)
            info.wait_for_publish(timeout=10)
            if not info.is_published():
                raise RuntimeError(f"schedule publish not acknowledged: {topic}")
        finally:
            client.loop_stop()
            client.disconnect()
        logger.info(
            "publish.ok",
            extra={
                "context": {
                    "topic": topic,
                    "plan_id": str(plan.plan_id),
                    "slots": len(plan.slots),
                }
            },
        )
