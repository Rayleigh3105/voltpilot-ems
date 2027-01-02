#!/usr/bin/env python3
# Gestellte Anlage zu hochlast-probe.sh: Last, Speicher und Netzzaehler. Sie
# misst der Box, fuehrt deren Sollwert aus und prueft den Netzbezug.
#
# Phasen: plan <datei> <fenster-start> <fenster-ende> [ohne-fenster]
#         lauf <plan-datei> <bus-port> <web-port> <halten|ohne-fenster|herzschlag>
#         vertrag <bus-port> <ja|nein>   (nennt der Herzschlag das Merkmal?)
import datetime
import json
import sys
import time
import urllib.request

LIMIT_KW = 135.0
# Der Speicher waechst mit der Fensterlaenge (45 min: 60 kWh): Er reicht dann
# gerade fuer die Spitzen ueber der Grenze, aber nicht fuer den ganzen Verbrauch.
KWH_JE_FENSTERSEKUNDE = 60.0 / 2700
MERKMAL = "bezugsgrenze_zeitfenster"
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


def plan(datei, start, ende, ohne_fenster):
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
            "ready_soc_pct": 80, "battery_capacity_kwh": round((ende - start) * KWH_JE_FENSTERSEKUNDE, 3),
            "windows": [{"start": iso(start), "end": iso(ende), "limit_kw": LIMIT_KW}],
        },
    }
    # Die Fensterzeiten bleiben fuer die gestellte Anlage daneben liegen.
    with open(datei + ".fenster", "w") as f:
        json.dump(p["grid_import_windows"], f)
    if ohne_fenster:
        del p["grid_import_windows"]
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


def bus(bus_port, themen, angekommen):
    import paho.mqtt.client as mqtt

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2) if hasattr(mqtt, "CallbackAPIVersion") else mqtt.Client()
    c.on_message = angekommen
    c.on_connect = lambda cl, *_: cl.subscribe([(t, 1) for t in themen])
    c.connect("127.0.0.1", bus_port)
    c.loop_start()
    return c


def thema(rest):
    return f"ems/{TENANT}/{SITE}/{DEVICE}/{rest}"


def vertrag(bus_port, erwartet):
    supports = []

    def angekommen(_c, _u, msg):
        supports.extend(json.loads(msg.payload).get("supports") or [])

    c = bus(bus_port, [thema("status")], angekommen)
    for _ in range(30):
        if supports:
            break
        c.publish(thema("v2/status-anforderung"), "{}", qos=1)
        time.sleep(2)
    c.loop_stop()
    ok = bool(supports) and (MERKMAL in supports) == (erwartet == "ja")
    print(("    ok: " if ok else "FEHLER: ") + f"Herzschlag mit {len(set(supports))} Merkmalen, "
          f"{MERKMAL} {'genannt' if MERKMAL in supports else 'nicht genannt'}")
    sys.exit(0 if ok else 1)


def lauf(datei, bus_port, web_port, fall):
    with open(datei + ".fenster") as f:
        block_plan = json.load(f)
    fenster, kapazitaet = block_plan["windows"][0], block_plan["battery_capacity_kwh"]
    start, ende = zeit(fenster["start"]), zeit(fenster["end"])
    soll, herzschlag = {}, []

    def angekommen(_c, _u, msg):
        daten = json.loads(msg.payload)
        if msg.topic == "edge/setpoint":
            soll.update(daten)
        else:
            herzschlag.append((daten.get("hochlast") or {}).get("state"))

    c = bus(bus_port, ["edge/setpoint", thema("status")], angekommen)

    soc, batterie, vorher, zuletzt, seit_sprung = START_SOC, 0.0, None, time.time(), time.time()
    reihe = []
    while time.time() < ende + 20:
        jetzt = time.time()
        soc = max(min(soc + batterie * (jetzt - zuletzt) / 3600 / kapazitaet * 100, 100.0), 0.0)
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
        # Wurde der Stand erst nach der Phasengrenze gelesen, beschreibt er schon die naechste.
        grenze = start if jetzt < start else ende if jetzt < ende else float("inf")
        meldung = block.get("state") if time.time() < grenze else None
        reihe.append({"t": jetzt, "phase": phase, "last": kw, "netz": netz, "batterie": batterie,
                      "ruhig": jetzt - seit_sprung >= REAKTION_S, "meldung": meldung,
                      "gelesen": time.time() < grenze})
    c.loop_stop()
    pruefe(reihe, fall, herzschlag)


def viertelstunden(fenster_reihe):
    je = {}
    for r in fenster_reihe:
        je.setdefault(int(r["t"] // 900) * 900, []).append(r["netz"])
    return [(iso(q), len(v), sum(v) / len(v)) for q, v in sorted(je.items())]


def pruefe(reihe, fall, herzschlag):
    fehler = []

    def ok(bedingung, text):
        print(("    ok: " if bedingung else "FEHLER: ") + text)
        if not bedingung:
            fehler.append(text)

    je = {p: [r for r in reihe if r["phase"] == p] for p in ("vorher", "fenster", "nachher")}
    for von, anzahl, wert in viertelstunden(je["fenster"]):
        print(f"    Viertelstunde ab {von}: Mittel {wert:.1f} kW ueber {anzahl} Messungen im Fenster")
    if fall == "ohne-fenster":
        spitze = max((r["netz"] for r in je["fenster"] if r["ruhig"]), default=0.0)
        ok(spitze > LIMIT_KW + 0.5,
           f"ohne Fenster im Fahrplan ist der Speicher vor der Spitze leer: Netzbezug {spitze:.1f} kW "
           f"bei Grenze {LIMIT_KW:.0f} kW")
        sys.exit(1 if fehler else 0)
    if fall == "herzschlag":
        gesehen = [z for i, z in enumerate(herzschlag) if i == 0 or herzschlag[i - 1] != z]
        ok("knapp" in herzschlag and "gerissen" not in herzschlag and "haelt" in herzschlag,
           f"der Herzschlag-Block hochlast meldet: {', '.join(str(z) for z in gesehen)}")
    ok(all(wert <= LIMIT_KW for _, _, wert in viertelstunden(je["fenster"])),
       f"jedes Viertelstundenmittel im Fenster liegt nicht ueber {LIMIT_KW:.0f} kW")
    vorher = [r for r in je["vorher"] if r["ruhig"]]
    ok(len(vorher) > 10 and min(r["batterie"] for r in vorher) >= 0,
       f"vor dem Fenster kein Entladen unter den Bereitschafts-Ladestand ({len(vorher)} Messungen, 100 kW Last)")
    stand = {r["meldung"] for r in vorher if r["gelesen"]}
    ok(stand == {"wartet"}, f"vor dem Fenster meldet die Box 'wartet' (gelesen: {stand})")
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
    knapp = [r for r in ruhig if r["last"] == 182 and r["gelesen"]]
    ok(knapp and all(r["meldung"] == "knapp" for r in knapp),
       f"bei 182 kW meldet die Box 'knapp', waehrend sie die Grenze noch haelt "
       f"(gelesen: {({r['meldung'] for r in knapp})})")
    ok(not any(r["meldung"] == "gerissen" for r in reihe), "die Grenze ist nie gerissen")
    nach = [r for r in je["nachher"] if r["ruhig"]]
    ok(nach and min(r["batterie"] for r in nach) <= -49,
       "nach dem Fenster deckt der Speicher die Last wieder (Eigenverbrauch)")
    sys.exit(1 if fehler else 0)


if sys.argv[1] == "plan":
    plan(sys.argv[2], float(sys.argv[3]), float(sys.argv[4]), sys.argv[5:] == ["ohne-fenster"])
elif sys.argv[1] == "vertrag":
    vertrag(int(sys.argv[2]), sys.argv[3])
else:
    lauf(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5])
