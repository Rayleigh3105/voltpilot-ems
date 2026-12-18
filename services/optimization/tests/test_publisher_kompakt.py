"""Auftrag "Nebenposten" (Fahrplan ohne Leerzeichen): was an den Broker geht, ist
dasselbe JSON wie vorher, nur ohne die Leerzeichen nach ``,`` und ``:``.

Fangt die Nutzlast an der Stelle ab, an der paho sie bekommt, fuer die drei
Wege (v1-Fahrplan, v2-Plan, v2-Dokument je Box) mit den Plaenen der
Vertragstests.
"""

from __future__ import annotations

import json
import sys
import types

import pytest
import test_contract as v1
import test_contract_v2 as v2

from voltpilot_optimization.publisher import MqttSchedulePublisher, build_schedule_payload
from voltpilot_optimization.publisher_v2 import (
    BoxDokument,
    MqttPlanV2Publisher,
    build_plan_v2_payload,
    plan_v2_topic,
)


@pytest.fixture()
def gesendet(monkeypatch):
    """Ersetzt paho: jede ``publish``-Nutzlast landet in der Liste."""
    nutzlasten: list[str] = []

    class _Info:
        def wait_for_publish(self, timeout=None):
            return None

        def is_published(self):
            return True

    class _Client:
        def __init__(self, *a, **k):
            pass

        def username_pw_set(self, *a):
            pass

        def connect(self, *a, **k):
            pass

        def loop_start(self):
            pass

        def loop_stop(self):
            pass

        def disconnect(self):
            pass

        def publish(self, topic, payload, qos=0, retain=False):
            nutzlasten.append(payload)
            return _Info()

    mqtt = types.SimpleNamespace(
        Client=_Client,
        CallbackAPIVersion=types.SimpleNamespace(VERSION2=2),
        MQTTv5=5,
    )
    paho = types.ModuleType("paho")
    paho_mqtt = types.ModuleType("paho.mqtt")
    paho_client = types.ModuleType("paho.mqtt.client")
    paho_client.__dict__.update(vars(mqtt))
    monkeypatch.setitem(sys.modules, "paho", paho)
    monkeypatch.setitem(sys.modules, "paho.mqtt", paho_mqtt)
    monkeypatch.setitem(sys.modules, "paho.mqtt.client", paho_client)
    return nutzlasten


def _ohne_leerzeichen(text: str) -> bool:
    # Die Plaene enthalten in ihren Texten keine ", " oder ": " - ein Treffer
    # waere ein Trennzeichen aus json.dumps.
    return ", " not in text and ": " not in text


def test_v1_fahrplan_gleicher_inhalt_ohne_leerzeichen(gesendet):
    plan = v1.make_plan()
    MqttSchedulePublisher("h", 1).publish(plan)
    (text,) = gesendet
    assert json.loads(text) == json.loads(json.dumps(build_schedule_payload(plan)))
    assert _ohne_leerzeichen(text)
    assert len(text) < len(json.dumps(build_schedule_payload(plan)))


def test_v2_plan_gleicher_inhalt_ohne_leerzeichen(gesendet):
    plan = v2.make_plan(n=96)
    MqttPlanV2Publisher("h", 1).publish(plan)
    (text,) = gesendet
    assert json.loads(text) == json.loads(json.dumps(build_plan_v2_payload(plan)))
    assert _ohne_leerzeichen(text)


def test_v2_dokument_gleicher_inhalt_ohne_leerzeichen_und_leeres_bleibt_leer(gesendet):
    plan = v2.make_plan(n=96)
    body = build_plan_v2_payload(plan)
    MqttPlanV2Publisher("h", 1).publish_dokument(BoxDokument(plan.device_id, plan_v2_topic(plan), body))
    MqttPlanV2Publisher("h", 1).publish_dokument(BoxDokument(plan.device_id, plan_v2_topic(plan), None))
    text, leer = gesendet
    assert json.loads(text) == json.loads(json.dumps(body))
    assert _ohne_leerzeichen(text)
    assert leer == b""
