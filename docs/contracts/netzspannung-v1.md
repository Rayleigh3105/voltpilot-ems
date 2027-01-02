# Netzspannung je Phase (v1)

`GET /api/v1/sites/{siteId}/netzspannung` liefert die Spannung der drei Phasen einer Anlage aus den Messwerten der Box.
Die Grenzen stehen im [Vektor](netzspannung-vectors.json); API (`NetzspannungRegeln`) und Portal (`netzspannung.ts`) prüfen sich daran und werden gemeinsam geändert.

## Quelle

Je Anlage gilt die beste Stufe, für die Werte vorliegen.

| `quelle` | Gerät | Messpunkte |
|---|---|---|
| `netzzaehler` | eigener Netzzähler: Shelly Pro 3EM, SunSpec-Zähler, WAGO-Energiekarte 750-495 (bei der 750-494 ist die Skala der Spannung im Katalog unbelegt) | `em[*].{a,b,c}_voltage`, `model_203/213`, `karte[n].voltage_l1..3` |
| `hybrid` | Netzseite des Hybrid-Wechselrichters: Deye `hybrid_3p`, SunSpec | `grid.grid-l1..3-voltage`, `model_103/113` |
| `solar` | Solar-Wechselrichter: SunSpec, Deye `hybrid_3p` | wie `hybrid` |

Ein Gerät, das seine Spannung selbst als Messwert meldet (`grid_voltage_l1_v` bis `l3_v` in `telemetry_v2`: Geräteprofil, SMA Energy Meter), zählt in seiner Stufe ohne Messpunkte; im Messplan wird dafür nichts eingeschaltet.

Ein Netzzähler, der aus den Werten des Wechselrichters zusammengesetzt ist, zählt nicht als eigener Zähler.

## Regeln

- Bewertet wird der auf ganze Volt gerundete Wert, also die Zahl, die im Portal steht.
- 0 V, negative Werte und Werte über 500 V sind keine Messung: die Phase fehlt, sie wird nie als 0 V gezeigt.
- Werte, die älter als 15 Minuten sind, zeigt das Portal mit ihrem Alter und ohne Ampel.
- Die Cloud schaltet nur die Punkte der besten Stufe ein, nur lesend, mit 60 s Takt und unter der weichen Grenze von 120 Werten je Minute.
  Bei SunSpec sind es je Phase beide Kodierungen (`model_10x` und `11x`, `20x` und `21x`); die Box liest nur das Modell, das das Gerät hat.
  Die Punkte der anderen Kodierung bleiben ausgewählt und liefern nichts.
- SunSpec-Punkte gelten nur von einer Box, die `sunspec_modellbeginn` meldet ([edge-supports](v2/edge-supports.md)).
  Ein älterer Box-Stand liest sie zwei Register zu weit; dann zählt die nächste Quelle, sonst gibt es keine Zeile.
- Eine Abwahl von Hand bleibt stehen.
- Anlagen, die es vor der Einführung gab (`site.netzspannung_bestand`), werden erst mit `VOLTPILOT_NETZSPANNUNG_BESTAND=true` eingeschaltet.
