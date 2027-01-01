#!/usr/bin/env python3
# Gestellte Anlage zu hochlast-probe.sh: Last, Speicher und Netzzaehler. Sie
# misst der Box, fuehrt deren Sollwert aus und prueft den Netzbezug.
#
# Phasen: plan <datei> <fenster-start> <fenster-ende> | lauf <plan-datei> <bus-port> <web-port>
import datetime
import json
import sys
import time
import urllib.request

LIMIT_KW = 135.0
KAPAZITAET_KWH = 200.0
START_SOC = 50.0
REAKTION_S = 3.0  # so lange darf der Bezug nach einem Lastsprung ueber der Grenze stehen
TENANT = "00000000-0000-0000-0000-000000000001"
SITE = "00000000-0000-0000-0000-000000000002"
DEVICE = "00000000-0000-0000-0000-000000000003"
# Lastgang im Fenster als Anteile seiner Dauer: Grundlast, Spitzen, und am Ende
# eine Spitze nahe der Entladeleistung (50 kW), vor der die Box warnen muss.
IM_FENSTER = [(0.2, 100), (0.2, 165), (0.15, 100), (0.2, 178), (0.1, 110), (0.15, 182)]


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def zeit(text):
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def plan(datei, start, ende):
    jetzt = time.time()
    # Die Slots liegen in der Vergangenheit: die Box hat fuer das Fenster keinen
    # Fahrplan, nur noch die Bezugsgrenze.
    erster = int(jetzt // 900) * 900 - 7200
    p = {
        "schema_version": "1.0", "tenant_id": TENANT, "site_id": SITE, "device_id": DEVICE,
        "plan_id": "a81bc81b-dead-4e5d-abff-90865d1e13b1", "generated_at": iso(jetzt),
        "horizon_slots": 1, "slot_minutes": 15, "grid_charge_allowed": False,
        "slots": [{"start": iso(erster), "battery_setpoint_kw": 0}],
        "grid_import_windows": {
            "ready_soc_pct": 80, "battery_capacity_kwh": KAPAZITAET_KWH,
            "windows": [{"start": iso(start), "end": iso(ende), "limit_kw": LIMIT_KW}],
        },
    }
    with open(datei, "w") as f:
        json.dump(p, f)


def last(t, start, ende):
    if t < start or t >= ende:
        return 100.0
    anteil, bis = (t - start) / (ende - start), 0.0
    for dauer, kw in IM_FENSTER:
        bis += dauer
        if anteil < bis:
            return float(kw)
    return float(IM_FENSTER[-1][1])


def lauf(datei, bus_port, web_port):
    import paho.mqtt.client as mqtt

    with open(datei) as f:
        fenster = json.load(f)["grid_import_windows"]["windows"][0]
    start, ende = zeit(fenster["start"]), zeit(fenster["end"])
    soll = {}

    def angekommen(_c, _u, msg):
        soll.update(json.loads(msg.payload))

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2) if hasattr(mqtt, "CallbackAPIVersion") else mqtt.Client()
    c.on_message = angekommen
    c.on_connect = lambda cl, *_: cl.subscribe("edge/setpoint")
    c.connect("127.0.0.1", bus_port)
    c.loop_start()

    soc, batterie, vorher, zuletzt, seit_sprung = START_SOC, 0.0, None, time.time(), time.time()
    reihe = []
    while time.time() < ende + 20:
        jetzt = time.time()
        soc += batterie * (jetzt - zuletzt) / 3600 / KAPAZITAET_KWH * 100
        zuletzt = jetzt
        kw = last(jetzt, start, ende)
        if kw != vorher:
            vorher, seit_sprung = kw, jetzt
        netz = kw + batterie
        c.publish("edge/telemetry", json.dumps({
            "ts": iso(jetzt), "power_kw": netz, "soc_pct": round(soc, 2), "load_kw": kw,
            "pv_power_kw": 0, "battery_power_kw": batterie}))
        time.sleep(1)
        batterie = float(soll.get("battery_setpoint_kw", 0.0))
        with urllib.request.urlopen(f"http://127.0.0.1:{web_port}/api/state", timeout=5) as r:
            stand = json.load(r)
        block = (stand.get("snapshot") or stand.get("state") or stand).get("hochlast") or {}
        phase = "vorher" if jetzt < start else "fenster" if jetzt < ende else "nachher"
        reihe.append({"t": jetzt, "phase": phase, "last": kw, "netz": netz, "batterie": batterie,
                      "ruhig": jetzt - seit_sprung >= REAKTION_S, "meldung": block.get("state")})
    c.loop_stop()
    pruefe(reihe)


def pruefe(reihe):
    fehler = []

    def ok(bedingung, text):
        print(("    ok: " if bedingung else "FEHLER: ") + text)
        if not bedingung:
            fehler.append(text)

    je = {p: [r for r in reihe if r["phase"] == p] for p in ("vorher", "fenster", "nachher")}
    vorher = [r for r in je["vorher"] if r["ruhig"]]
    ok(len(vorher) > 10 and min(r["batterie"] for r in vorher) >= 0,
       f"vor dem Fenster kein Entladen unter den Bereitschafts-Ladestand ({len(vorher)} Messungen, 100 kW Last)")
    ok({r["meldung"] for r in vorher} == {"wartet"}, "vor dem Fenster meldet die Box 'wartet'")
    ruhig = [r for r in je["fenster"] if r["ruhig"]]
    hoechst = max((r["netz"] for r in ruhig), default=float("inf"))
    ok(hoechst <= LIMIT_KW + 0.5,
       f"im ganzen Fenster Netzbezug hoechstens {hoechst:.1f} kW bei Grenze {LIMIT_KW:.0f} kW "
       f"({len(je['fenster'])} Messungen, Last bis {max(r['last'] for r in je['fenster']):.0f} kW)")
    mittel = sum(r["netz"] for r in je["fenster"]) / len(je["fenster"])
    ok(mittel <= LIMIT_KW, f"Mittel ueber das Fenster samt Spruengen {mittel:.1f} kW")
    unter = [r for r in ruhig if r["last"] <= LIMIT_KW]
    ok(unter and max(abs(r["batterie"]) for r in unter) < 0.5,
       "unter der Grenze bleibt die Ladung fuer die naechste Spitze im Speicher")
    knapp = [r for r in ruhig if r["last"] == 182]
    ok(knapp and all(r["meldung"] == "knapp" for r in knapp),
       "bei 182 kW meldet die Box 'knapp', waehrend sie die Grenze noch haelt")
    ok(not any(r["meldung"] == "gerissen" for r in reihe), "die Grenze ist nie gerissen")
    nach = [r for r in je["nachher"] if r["ruhig"]]
    ok(nach and min(r["batterie"] for r in nach) <= -49,
       "nach dem Fenster deckt der Speicher die Last wieder (Eigenverbrauch)")
    sys.exit(1 if fehler else 0)


if sys.argv[1] == "plan":
    plan(sys.argv[2], float(sys.argv[3]), float(sys.argv[4]))
else:
    lauf(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
