# Fern-Neustart über MQTT (mqtt-fern-neustart 1.0)

Ein Plattform-Admin startet über die bestehende Cloud-Verbindung einer Box eine von drei festen Stufen: das
Edge-Programm neu, den Wartungstunnel neu oder die ganze Box neu. Anlass (08.12.2026): eine Box war über die Cloud
erreichbar, ihr Wartungstunnel aber von innen tot, und es gab keinen Weg zur Box außer über den Kunden. Schemas:
[Auftrag](mqtt-fern-neustart.schema.json), [Quittung](mqtt-fern-neustart-quittung.schema.json). Stufen, Grenzen,
Vokabular und Fälle: [`fern-neustart-vectors.json`](fern-neustart-vectors.json). HTTP: Tag `fern-neustart` in
[`openapi.yaml`](../openapi.yaml). Betrieb: [Fernwartung](../../fernwartung.md#fern-neustart-über-die-cloud).

**Stand:** gebaut für Edge Light (Go `internal/fernneustart`, `agent/fern_neustart.go`), die API (Tabelle
`fern_neustart_auftrag`, Routen unter `/api/v1/admin/geraete/{ref}/fern-neustart`, Listener) und die Geräteakte im
Portal. Wirksam an einer Box erst mit einem Edge-Release, das die Fähigkeit `fern_neustart` meldet; bis dahin antwortet
die Route 409 `nicht_unterstuetzt`. Die Docker-Box und Edge Industrie (PFC200) melden die Fähigkeit nicht: ihnen fehlt
die Ausführung der Stufen (siehe „Je Box-Art“).

## 1. Topics

| Richtung | Topic | retained | QoS |
|---|---|---|---|
| Cloud → Box | `ems/{tenant}/{site}/{device}/v2/fern-neustart` | **nein**: ein Auftrag läuft nach einem Wiederverbinden nie ein zweites Mal | 1 |
| Box → Cloud | `ems/{tenant}/{site}/{device}/v2/fern-neustart-quittung` | nein | 1 |

Topic- und Payload-Identität (`tenant_id`, `site_id`, `device_id`) müssen übereinstimmen, in beiden Richtungen; sonst
wird die Nachricht still verworfen. Jede Box darf `…/v2/#` (keine Broker-Änderung): der Auftrag kommt nur über den
Backbone-Zugang der API in den Unterbaum der Box, die Box selbst ist per mTLS-Zertifikat und ACL auf ihren eigenen
Unterbaum begrenzt ([MQTT-Sicherheit](../../security-mqtt.md)). Ein anderes Gerät kann einer Box keinen Auftrag senden.

## 2. Auftrag (Cloud → Box)

```json
{
  "schema_version": "1.0",
  "tenant_id": "…", "site_id": "…", "device_id": "…",
  "auftrag_id": "44444444-4444-4444-8444-444444444444",
  "stufe": "tunnel",
  "ausgeloest_am": "2026-12-08T10:00:00Z",
  "gueltig_bis": "2026-12-08T10:02:00Z",
  "ausgeloest_von": "8c4f0d2e-…"
}
```

- `stufe`: `programm` · `tunnel` · `box` (geschlossen). Was eine Stufe tut, steht allein im Programm der Box (§3).
- **Es gibt kein Feld für einen Befehl, ein Argument, eine Schnittstelle oder einen Pfad.** Ein solches Feld überliest
  die Box (Fall `befehl_vorgeben`): kein freier Shell-Befehl, nur die festen Stufen.
- `gueltig_bis` = `ausgeloest_am` + 120 s, nie später (`ungueltig`). Danach beginnt die Box nicht mehr (`abgelaufen`):
  ein Auftrag, den der Broker nach einem Wiederverbinden nachliefert, startet nie etwas.
- `ausgeloest_von`: das JWT-Subject, nur Papier-Spur im Protokoll der Box. Name und Rolle stehen in der Cloud.

## 3. Pflichten der Box

| Regel | Wert (`grenzen`/`stufen` der Vektoren) |
|---|---|
| Identität | fremde oder fehlende Identität, andere `schema_version`, kein JSON, keine `auftrag_id`, fehlende oder unbekannte `stufe` (eine Quittung wäre nicht schema-gültig): still verworfen, mit einer Zeile im Log |
| Frist | nach `gueltig_bis` → `abgelehnt`/`abgelaufen`; Frist > 120 s oder nicht nach `ausgeloest_am` → `abgelehnt`/`ungueltig` |
| Einmal | dieselbe `auftrag_id` führt nie zweimal aus (die Box merkt sich die letzten 8 Aufträge in `fern-neustart.json` im Datenverzeichnis, auch über einen Neustart) |
| Abstand | je Stufe höchstens einer: `programm` und `tunnel` je 5 min, `box` je 15 min (`zu_oft`); dieselben Zahlen prüft die Cloud |
| Gleichzeitig | solange ein Auftrag ausgeführt wird, kein zweiter (`laeuft_schon`) |
| Update | während der Probe einer neuen Fassung (Edge Light: `probe.json` im RAM) keine Stufe `programm` oder `box` (`update_laeuft`): der Loader zählte den Neustart als Absturz der Probe. `tunnel` geht |
| Fähigkeit | eine bekannte Stufe, die diese Box nicht ausführen kann (etwa ohne eingerichteten Tunnel) → `nicht_unterstuetzt` |
| Reihenfolge | prüfen und in `fern-neustart.json` vermerken, dann die MQTT-Nachricht quittieren; danach `angenommen` senden (bis 10 s warten) und erst 2 s später ausführen. Die Box startet nie neu, bevor der Broker den Auftrag als zugestellt kennt, und ein Auftrag, den sie schon vermerkt hat, läuft nie ein zweites Mal |

**Was die Stufen tun (Edge Light, OpenWrt).** Feste Befehle ohne Shell, absolute Pfade, je höchstens 60 s:

| Stufe | Befehle | Quittung |
|---|---|---|
| `programm` | das Programm schickt sich selbst SIGTERM (geordnetes Herunterfahren wie beim Update); procd startet den Loader nach 10 s neu | nach dem Start `ausgefuehrt` mit `laeuft_seit` = Start des neuen Programms; läuft das alte Programm 3 min nach dem Signal noch: `fehlgeschlagen`/`kein_neustart` |
| `tunnel` | `/bin/ubus call network.interface.<schnittstelle> down`, dann `up` (auch nach einem gescheiterten `down`), dann `/etc/init.d/vp-wartung restart` - wie die [Selbstheilung](../../fernwartung.md#selbstheilung-des-tunnels-auf-der-box) genau diese eine Schnittstelle. Nicht `/sbin/ifup`: das lädt in OpenWrt 25.12 vorher das ganze Netz neu, auch die Uplink-Verbindung, über die der Auftrag kam. Die Schnittstelle liest die Box aus `uci vp-wartung.schluessel.schnittstelle` (Vorgabe `wg_wartung`, nur `[a-z0-9_]`, höchstens 15 Zeichen); fehlt sie in `/etc/config/network`, ist die Stufe `nicht_unterstuetzt` | `ausgefuehrt` bzw. `fehlgeschlagen`/`befehl_fehlgeschlagen` |
| `box` | `/sbin/reboot` | nach dem Start `ausgefuehrt` mit `laeuft_seit` = Start der Box (`/proc/uptime`). Ob die Box wirklich neu startete, entscheidet die Boot-Kennung des Kernels (`/proc/sys/kernel/random/boot_id`, bei der Annahme vermerkt), nicht die Uhr - Edge Light hat keine RTC. Gleiche Kennung, oder das Programm läuft 3 min nach `reboot` noch: `fehlgeschlagen`/`kein_neustart` |

Ein Auftrag, der beim Start noch als `angenommen` in `fern-neustart.json` steht, wird nachgemeldet, sobald die
Cloud-Verbindung steht: `programm`/`box` wie oben, `tunnel` als `fehlgeschlagen`/`unterbrochen` (das Programm endete
mitten in der Stufe). Älter als 24 h wird er nur gestrichen. Die Datei schreibt die Box je Auftrag höchstens zweimal
(Annahme, Nachmeldung); die Abstände begrenzen das.

**Je Box-Art.** Die Fähigkeit `fern_neustart` meldet nur Edge Light. Die Docker-Box läuft im Container und kann weder
den Wirt neu starten noch einen Tunnel des Wirts anfassen; Edge Industrie (PFC200) hat ihren Tunnel im Programm
`vp-wartung` ohne die OpenWrt-Befehle, und ihr Neustart ist nicht gebaut. Beide abonnieren das Topic nicht.

## 4. Quittung (Box → Cloud)

```json
{
  "schema_version": "1.0", "tenant_id": "…", "site_id": "…", "device_id": "…",
  "auftrag_id": "44444444-…", "stufe": "box",
  "zustand": "ausgefuehrt", "laeuft_seit": "2026-12-08T10:00:40Z",
  "ts": "2026-12-08T10:01:30Z"
}
```

| `zustand` | `grund` |
|---|---|
| `angenommen` (Empfang: geprüft, die Ausführung beginnt) | fehlt |
| `ausgefuehrt` | fehlt |
| `abgelehnt` (nichts ausgeführt) | `abgelaufen` · `zu_oft` · `nicht_unterstuetzt` · `update_laeuft` · `laeuft_schon` · `ungueltig` |
| `fehlgeschlagen` | `befehl_fehlgeschlagen` · `kein_neustart` · `unterbrochen` |

Die Cloud verwirft eine Quittung mit unbekanntem Zustand, unbekannter Stufe, fehlendem oder unpassendem Grund oder
fremder Identität; unbekannte Felder überliest sie. Sie schreibt einen Auftrag nur vorwärts fort (`uebergaenge` der
Vektoren): `gesendet` → `angenommen` → `ausgefuehrt`/`fehlgeschlagen`, oder direkt in einen Endzustand; ein
Endzustand ändert sich nie wieder, und eine Quittung mit anderer Stufe als der Auftrag wird verworfen.

## 5. Cloud: Auslösen, Protokoll, Lesen

| Route (nur Rolle `platform-admin`) | Antwort |
|---|---|
| `GET /api/v1/admin/geraete/{ref}/fern-neustart` | 200: ob und welche Stufen gehen (mit Grund), die letzten 20 Aufträge mit Lesezustand |
| `POST /api/v1/admin/geraete/{ref}/fern-neustart` `{stufe, bestaetigtFuer}` | 202 · 400 `stufe_unbekannt` / `bestaetigung_fehlt` · 404 · 409 `ausgebaut` / `box_offline` / `nicht_unterstuetzt` / `laeuft_schon` · 429 `zu_oft` (`wiederAb`, `Retry-After`) · 503 `nicht_gesendet` |

- **Nur Plattform-Admin.** Der Admin-Baum `/api/v1/admin/**` lässt nur `platform-admin` durch, der Controller prüft
  `hasRole('platform-admin')` zusätzlich. Kunde, Mandanten-Admin, Unterstützer, Release-Publisher und Tunnel-Dienst
  bekommen 403; ein Mandanten-Umschalter ändert daran nichts.
- **Bestätigung:** `bestaetigtFuer` muss die Referenz der Box im Pfad sein (der Dialog nennt Box und Stufe); sonst 400
  und nichts gesendet.
- **Anfrage:** 400 `stufe_unbekannt` (nur `programm`, `tunnel`, `box`), 400 `bestaetigung_fehlt`.
- **Prüfreihenfolge:** 404 (unbekannte oder nie verbundene Box) → 409 `ausgebaut` → `box_offline` (kein Status-Herzschlag seit 5 min) →
  `nicht_unterstuetzt` (Fähigkeit fehlt im Herzschlag) → `laeuft_schon` (ein Auftrag dieser Box ist noch offen: gesendet
  ohne Quittung bis 60 s, angenommen bis zur Rückmeldefrist der Stufe) → `zu_oft` (Abstand der Stufe, gezählt über alle
  Aufträge dieser Stufe, die die Box nicht abgelehnt hat). Unter einer Advisory-Sperre je Box (die Gerätezeile selbst
  bleibt frei, der Herzschlag schreibt weiter): zwei Admins zugleich senden nie zwei Aufträge.
- **Protokoll:** jede Zeile von `fern_neustart_auftrag` ist der Protokolleintrag: wer (Subject und Name), wann, welche
  Box (Referenz, Gerät, Mandant, Anlage), welche Stufe, Zustand, Grund, wann angenommen und beendet. Die Zeile entsteht
  in derselben Transaktion wie der Versand; erreicht der Auftrag den Broker nicht, rollt sie zurück (503
  `nicht_gesendet`, nichts ausgelöst). Ein Trigger hält wer, wann, Box und Stufe fest und lässt einen Endzustand nie mehr ändern; es gibt
  kein `DELETE`-Recht. Die App-Rolle hat kein Recht auf die Tabelle (RLS ohne Policy als zweiter Riegel).
- **Lesezustand** (gelesen, nie gespeichert): `keine_antwort` (gesendet, 60 s ohne Quittung), `keine_rueckmeldung`
  (angenommen, ohne Ausführung länger als die Rückmeldefrist der Stufe: `programm` 5 min, `tunnel` 3 min, `box` 10 min).
  Eine spätere Quittung gilt noch.

## Prüfen

```bash
(cd edge-app/core && go test ./internal/fernneustart/ ./internal/cloud/ ./internal/agent/ -run 'FernNeustart|BuiltSupports')
(cd services/api && ./mvnw test -Dtest='FernNeustartVertragTest')
(cd services/api && ./mvnw test -Dtest='FernNeustartApiTest')   # Testcontainers
(cd frontend/portal && npx vitest run src/fernNeustart.test.ts src/pages/admin/FernNeustartKarte.test.tsx)
```
