#!/usr/bin/env python3
"""Was das Portal nach einem Herzschlag über eine Box weiß (docs/contracts/mqtt-status-bloecke.md).

  herzschlag_stand.py < schläge                 eine Nachricht je Zeile; gibt den Stand nach der letzten aus,
                                                ohne Nachricht nichts
  herzschlag_stand.py <port> <basis> <datei>    hört auf 127.0.0.1 unter <basis>/status mit und hält den Stand in
                                                der Datei (braucht paho-mqtt)

Alle Prüfstände lesen den Herzschlag hierüber: wer nur die letzte Nachricht ansieht, hält einen weggelassenen Block
für "gibt es nicht", obwohl er unverändert ist.
"""
import json
import os
import sys

# §2 des Vertrags. Jeder andere Block gilt nur, wenn der Schlag ihn trägt.
NUR_BEI_AENDERUNG = ("entities", "sources", "supports", "update", "flows", "flow_node_status")


def teil(schlag):
    return (schlag.get("bloecke") or {}).get("stand") == "teil"


def fortschreiben(stand, schlag):
    """Der Stand nach diesem Schlag: in einem Teil-Schlag bleibt ein fehlender Block, wie er war."""
    if not teil(schlag):
        return schlag
    return {**{k: stand[k] for k in NUR_BEI_AENDERUNG if k in stand}, **schlag}


def mithoeren(port, basis, datei):
    import paho.mqtt.client as mqtt

    stand = {}

    def on_message(c, _u, msg):
        nonlocal stand
        schlag = json.loads(msg.payload)
        if not stand and teil(schlag):
            # Der volle Schlag beim Verbinden der Box ging vor diesem Zuhörer raus. Wie die API (§5) um einen neuen
            # bitten und bis dahin keinen Stand ablegen: er wäre lückenhaft, ohne dass man es ihm ansieht.
            c.publish(basis + "/v2/status-anforderung", '{"schema_version":"1.0"}', qos=1)
            return
        stand = fortschreiben(stand, schlag)
        with open(datei + ".tmp", "w") as f:
            json.dump(stand, f)
        os.replace(datei + ".tmp", datei)

    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="herzschlag-hoerer")
    c.on_connect = lambda cl, *_: cl.subscribe(basis + "/status", 1)
    c.on_message = on_message
    c.connect("127.0.0.1", port)
    c.loop_forever()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        mithoeren(int(sys.argv[1]), sys.argv[2], sys.argv[3])
    else:
        stand = {}
        for zeile in sys.stdin:
            stand = fortschreiben(stand, json.loads(zeile))
        if stand:
            print(json.dumps(stand, separators=(",", ":"), ensure_ascii=False))
