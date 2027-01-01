# Eine Box verbinden

Für Kundenboxen ist HTTPS-Enrollment mit anschließendem MQTT-mTLS der normale Weg. Die Box erzeugt ihren privaten Schlüssel selbst; im Portal wird ihre Geräte-ID der Anlage zugeordnet.

```mermaid
sequenceDiagram
    participant B as Box
    participant A as API
    participant P as Portal
    B->>B: Schlüssel erzeugen und lokal speichern
    B->>A: CSR für die eigene Referenz hochladen
    A-->>B: Pending
    P->>A: Referenz mit Anlage verbinden
    B->>A: Zertifikat erneut abfragen
    A-->>B: Zertifikat, Identität und Broker-Adresse
    B->>B: MQTT-mTLS-Verbindung aufbauen
```

## Kundenweg

1. [Box installieren](../edge-app/DEPLOY.md) und `http://<box>:8484` öffnen.
2. Geräte-ID exakt übernehmen. Im Portal eine Anlage anlegen beziehungsweise wählen und die Box verbinden.
3. Warten, bis Zertifikat und Cloud-Verbindung bestätigt sind.
4. Komponenten zuordnen und frische Messwerte prüfen. Erst anschließend gegebenenfalls physische Steuerung freigeben.

`VP-`-Sticker müssen in der Plattform-Registry existieren. Selbst erzeugte `edge-`-IDs haben sechs Nutzzeichen plus Prüfzeichen. Erneuter Claim im eigenen Mandanten liefert dasselbe Gerät; fremder Besitz und unbekannter Sticker ergeben dieselbe Antwort 409, eine falsche Prüfziffer 422. Nach zu vielen abgelehnten Kennungen antwortet die Route eine Zeit lang mit 429.

## Technischer Vertrag

| Schritt | Endpunkt |
|---|---|
| CSR senden | `POST /api/v1/enrollment/{ref}/csr` |
| Zertifikat holen | `GET /api/v1/enrollment/{ref}/certificate` |
| Gerät beanspruchen | `POST /api/v1/devices/claim` |

Bis zum Claim bleibt die Zertifikatsabfrage pending. Die API bestimmt Zertifikatsidentität aus dem registrierten Gerät, nicht aus frei gewählten CSR-Subject-Feldern. Zulässige Schlüssel und Rückgaben stehen in [OpenAPI](contracts/openapi.yaml) und `EnrollmentApiTest`.

### Die erste Anfrage bleibt

Die Zertifikatsanfrage braucht kein Konto.
Deshalb gilt je Kennung die erste Anfrage, auch schon bevor ein Zertifikat ausgestellt ist:

| Neue Anfrage zur selben Kennung | Antwort |
|---|---|
| derselbe Schlüssel (Neustart der Box) | `202`, Anfrage und Fassung werden erneuert |
| anderer Schlüssel | `409`, `code=anfrage_liegt_vor`; die erste Anfrage bleibt |
| anderer Schlüssel, Wechsel mit dem bisherigen unterschrieben | `202`, der neue Schlüssel gilt |
| Schlüssel von der Werkstatt festgehalten (D2, [Vertrag](contracts/werkstatt-einloesen-v1.md)) | nur er: er ersetzt jede wartende Anfrage, jeder andere bekommt `409` `schluessel_festgehalten` |
| Zertifikat schon ausgestellt | `409`, der Schlüssel steht fest |

Für den unterschriebenen Wechsel trägt die Anfrage `previousKeySignature`: Base64 der Signatur des bisherigen Schlüssels (SHA-256 mit ECDSA bzw. RSA) über `voltpilot-csr-wechsel-v1`, Zeilenumbruch, Kennung in der Schreibweise der `202`-Antwort (`ref`), Zeilenumbruch, `csrPem` Byte für Byte wie gesendet.
Die Box-Programme senden das Feld nicht.

### Box vor dem Anschluss neu aufgesetzt

Ob eine Freigabe nötig ist, hängt davon ab, was die neu aufgesetzte Box behalten hat.
Kennung (`ref`) und Schlüssel (`identity/`) liegen im Datenverzeichnis der Box:

- **Datenverzeichnis ganz verloren, Kennung nicht vorgegeben:** Die Box erzeugt eine neue Kennung und wird angenommen. Sie wird unter der neuen Kennung verbunden, die sie anzeigt; eine Freigabe braucht es nicht.
- **Datenverzeichnis erhalten** (beim PFC200 auch nach einem Werksreset): Kennung und Schlüssel bleiben, es ist nichts zu tun.
- **Kennung behalten, Schlüssel verloren** (Kennung vorgegeben durch `VP_REF` bzw. Aufkleber, oder nur `identity/` verloren): Die Box fragt mit einem neuen Schlüssel an und wird abgewiesen.

Im letzten Fall **die Kennung freigeben, bevor die Box beim Kunden verbunden wird:**

1. Portal als Plattform-Administration → Geräte → „Nicht bei Kunden“ → im Menü der Kennung „Box löschen“ (`DELETE /api/v1/admin/enrollments/pending/{ref}`). Gelöscht wird nur die wartende Anfrage; ein Werkstatt-Eintrag und ein festgehaltener Schlüssel bleiben.
2. Die Box neu starten. Nach einem `409` fragt sie nur noch nach dem Zertifikat und schickt ihre Anfrage erst beim nächsten Start wieder.
3. Erst dann die Box im Portal verbinden.

Ist die Kennung schon bei einem Kunden verbunden, aber noch ohne Zertifikat, die Box dort zuerst lösen.
Ist das Zertifikat schon ausgestellt, gibt es keine Freigabe; verbindet man eine neu aufgesetzte Box ohne Freigabe, stellt die Plattform das Zertifikat für den alten Schlüssel aus und die Box meldet `schluessel_konflikt`.
Hat die Werkstatt den Schlüssel der Box festgehalten (D2), helfen die Schritte 1 bis 3 nicht: Die Box braucht den Code für einen Tausch ([Vertrag](contracts/werkstatt-einloesen-v1.md)).
Die Einlösung ersetzt die wartende Anfrage selbst, eine Freigabe braucht es dann nicht.
Wer die Kennung nicht selbst aufgesetzt hat und trotzdem ein `409` im Log sieht, gibt sie ebenso frei: dann kam eine fremde Anfrage zuerst.

Die Box benötigt ausgehendes HTTPS und MQTT-mTLS `8883`. Ihre lokalen Web-/OCPP-Ports gehören ins Kundennetz; für Enrollment ist keine öffentliche Weiterleitung zur Box nötig.

## Diagnose

| Symptom | Ursache eingrenzen |
|---|---|
| ID nicht bekannt | Sticker-Registry oder Prüfziffer prüfen |
| Zertifikat bleibt aus | Claim, Referenznormalisierung und Portal-URL prüfen |
| Box-Log „certificate already issued“, aber nichts ausgestellt | Es liegt eine Anfrage mit anderem Schlüssel vor ([Freigabe](#box-vor-dem-anschluss-neu-aufgesetzt)); das API-Log nennt `Enrollment CSR for ref … refused` |
| Zertifikat vorhanden, MQTT scheitert | Broker-DNS/Port, CA, Zertifikatsidentität und ACL-Reload prüfen |
| Verbunden, keine Daten | Lokale Quelle, Protokoll, Gerätezuordnung und Ingest-/Writer-Pfad prüfen |

Plattformverwaltung kann ausstehende Enrollments ohne Claim sehen. Nicht als Abhilfe eine zweite ähnliche Referenz anlegen.

## Integrationen und Testgeräte

Der ältere `provision/{ref}/hello` → retained `provision/{ref}/config`-Handshake existiert weiterhin für Integrationen/Tests am dafür vorgesehenen Broker. Er ersetzt nicht die Authentifizierung durch Kunden-Enrollment/mTLS.

Für explizit vorprovisionierte mTLS-Geräte stehen [PKI-Werkzeuge](../tools/pki/README.md) bereit. Der [Standalone-Simulator](../tools/edge-simulator/README.md) unterstützt entsprechende Testpfade. Brokerkonfiguration und Widerruf: [MQTT-Sicherheit](security-mqtt.md).
