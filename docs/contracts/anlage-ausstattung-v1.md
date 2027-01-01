# Ausstattung einer Anlage (v1)

**Was gehört zur Anlage?** Eine Angabe je Anlage aus einer geschlossenen Liste von Arten. Jede Art trägt ihre
Eigenschaften; Assistent, Gerätekatalog, Cockpit-Bereiche, Zustand, Prognose und Wörter leiten sich später daraus ab
(Pakete P3–P7). Was die Box misst, gilt weiter und hat Vorrang.

Herkunft: Konzept `vp-portal-anlagenarten-konzept`, entschieden am 08.12.2026 (AK-1 … AK-8 = A). Dieser Vertrag ist
P1 (Wort und Liste) und P2 (Speichern und Route). Begriff: [Glossar › Ausstattung](../fachmodell/glossar.md).

Vektoren: [`anlage-ausstattung-vectors.json`](anlage-ausstattung-vectors.json). Zwillinge:
`services/api/src/main/java/com/voltpilot/api/ausstattung/AusstattungRegel.java` (alle Abschnitte) und
`frontend/portal/src/ausstattung.ts` (Liste, Prüfung einer Angabe, Fähigkeiten, wirksame Ausstattung §5 nur als
Vorschau). Beide Tests lesen die Datei.

## 1 · Die Arten (AK-2 A: alle neun ab dem ersten Bau)

| `id` | Wort | Rolle | Größe | Prognose heute | Erster Katalogweg |
|---|---|---|---|---|---|
| `solar` | Solar | erzeugt | kWp | Sonne | Wechselrichter und Speicher |
| `bhkw` | BHKW / Biogas | erzeugt | kW elektrisch | keine | Anlagensteuerung |
| `wind` | Wind | erzeugt | kW | keine | Anlagensteuerung, Stromzähler |
| `wasserkraft` | Wasserkraft | erzeugt | kW | keine | Anlagensteuerung, Stromzähler |
| `batteriespeicher` | Batteriespeicher | speichert | kWh und kW | keine (Fahrplan folgt aus „speichert“) | Wechselrichter und Speicher |
| `wallbox` | Wallbox | verbraucht, steuerbar | kW | Verbrauch | Wallbox |
| `waermepumpe` | Wärmepumpe | verbraucht, steuerbar | kW | Verbrauch | Wärmepumpe |
| `heizstab` | Heizstab | verbraucht, steuerbar | kW | Verbrauch | Heizstab |
| `nur_verbrauch` | Nur Verbrauch | keine | – | Verbrauch | Stromzähler |

- Die Reihenfolge der Liste ist die Reihenfolge jeder Antwort.
- `nur_verbrauch` steht **allein** (`"allein": true`): „nur Verbrauch“ ist eine ausdrückliche Angabe, keine leere.
- Wind und Wasserkraft haben heute keine Prognose; das sagt die Liste ehrlich (`"prognose": "keine"`).
- `groessen` nennt nur die Einheiten. Ob der Assistent eine Zahl verlangt und wo sie gespeichert wird, legt P3 fest;
  heute leben kWp, kWh/kW und kW elektrisch in `asset` (`pv`, `battery`, `bhkw`), für Wind, Wasserkraft und die
  Verbraucher gibt es noch keine Spalte.
- `katalog` sind Wege des Gerätekatalogs: `wechselrichter_speicher` (heute Kachel „Wechselrichter und Speicher“),
  `anlagensteuerung` (heute Weg „Anlagensteuerung (SPS mit VoltPilot-Bild)“), `stromzaehler` („Stromzähler“),
  `wallbox` („Wallbox“), `waermepumpe` (heute ohne eigene Kachel), `heizstab` („Heizstab“). Die Kacheln baut P4.
- Der MaStR-Energieträger wird auf die Art abgebildet (§8, P6).

Eine neue Art ist eine Zeile mehr: in `arten`, in beiden Zwillingen und im CHECK `site_ausstattung_chk` (neue
Migration auf dem dann aktuellen Schema).

## 2 · Die Angabe

Eine Angabe ist eine nicht leere Menge von `id`s. Geprüft wird in dieser Reihenfolge:

| Grund | Wann |
|---|---|
| `leer` | keine Art |
| `unbekannt` | eine `id` steht nicht in der Liste (Groß- und Kleinschreibung zählt) |
| `nicht_allein` | eine Art mit `allein` steht neben einer anderen |

Eine gültige Angabe wird **normalisiert**: jede Art einmal, in der Reihenfolge der Liste.

## 3 · Fähigkeiten

Aus einer Menge von Arten (der wirksamen Ausstattung, §5):

| Feld | Bedeutung |
|---|---|
| `erzeugt` | eine Art mit Rolle `erzeugt` |
| `sonne` | eine Art mit Prognose `sonne` |
| `erzeugtOhneSonne` | eine Art mit Rolle `erzeugt` und Prognose `keine` |
| `speichert` | eine Art mit Rolle `speichert` |
| `steuerbareVerbraucher` | eine Art mit Rolle `verbraucht_steuerbar` |
| `prognosen` | die Prognosen außer `keine`, in der Reihenfolge `sonne`, `verbrauch` |

Ist die Ausstattung unbekannt, sind die Fähigkeiten `null`, nie „alles falsch“. Die bisherigen Signale `hasPv` und
`hasStorage` (Anwendungen, Übersicht) bleiben unverändert und lesen weiter, was die Box misst.

## 4 · Ableitung beim Lesen (AK-8 A)

Hat eine Anlage keine Angabe, bekommt sie ihre Ausstattung beim Lesen aus vorhandenen Daten. Es wird nichts in die
Datenbank geschrieben und kein Kunde gefragt. Je Quelle bildet ein Wort auf Arten ab (`ableitung_regeln`):

| Beleg | Quelle | Wörter |
|---|---|---|
| `asset` | Stammdaten: `asset.type` der Anlage | `pv` → Solar, `battery` → Batteriespeicher, `bhkw` → BHKW |
| `registerbild` | Anlagenart der laufenden Registerbild-Fassung einer eingebauten Anlagensteuerung | `pv` → Solar, `bhkw` → BHKW, `gemischt` → Solar und BHKW, `wind` → Wind |
| `messung` | gemessene Rollen der Geräte (dieselbe Regel wie `hasPv`/`hasStorage`, `UsageProfileService.measuredRoles`) | `pv` → Solar, `storage` → Batteriespeicher |
| `geraet` | Gerätetyp einer Komponente der Anlage | `ev-charger`, `wallbox` → Wallbox; `heat-pump-sgready` → Wärmepumpe; `heating-rod` → Heizstab |

Jedes andere Wort trägt nichts bei. Ohne jeden Beleg bleibt die Ausstattung **unbekannt**; die Ableitung erzeugt nie
`nur_verbrauch` (unbekannt ist keine Null). Jede abgeleitete Art nennt ihre Belege in der Reihenfolge `asset`,
`registerbild`, `messung`, `geraet` (die Fläche zeigt sie später als „aus Ihren Geräten übernommen“).

## 5 · Wirksame Ausstattung

| Angabe | Ergebnis | `quelle` |
|---|---|---|
| keine, kein Beleg | `null` | `unbekannt` |
| keine, Belege | die abgeleiteten Arten | `abgeleitet` |
| vorhanden | Angabe ∪ Arten mit einem **Befund**-Beleg (`registerbild`, `messung`, `geraet`); eine Art mit `allein` fällt weg, sobald eine andere dabei ist | `angabe` |

Der Befund ergänzt die Angabe und hat Vorrang: eine gemessene PV-Anlage bleibt Solar, auch wenn „nur Verbrauch“
angegeben ist. Stammdaten aus `asset` allein ergänzen eine Angabe nicht; sie sind selbst eine frühere Angabe
(MaStR, Assistent).

Das Portal rechnet §5 nur für die Vorschau unter Anlage › Einstellungen nach (`wirksameAusstattung`, gegen
`wirksam` der Vektoren): was eine geänderte Angabe im Portal ändern würde, bevor sie gespeichert ist (P5). Gezeigt
wird danach immer die Antwort der Route.

## 6 · Speichern

Migration `V20261208140000__site_ausstattung.sql`, nur hinzufügend:

- `site.ausstattung TEXT[]` – die normalisierte Angabe, `NULL` = keine Angabe.
- `site.ausstattung_angegeben_am TIMESTAMPTZ` – wann sich die Angabe zuletzt geändert hat.
- CHECK `site_ausstattung_chk`: beide leer oder beide gesetzt, eine einfache Liste mit mindestens einer Art, nur Arten der Liste,
  `nur_verbrauch` allein.

`asset` wird nicht geschrieben: die Inventur aller Leser (P2) zeigt drei Laufzeitstellen ohne Typfilter
(`AssetRepository.findForSite` → Portal, `BoxTauschService`, `DeviceRepository`), die jede neue Zeile sähen. Eine
Angabe zurückzunehmen hätte dort außerdem Stammdaten (kWp, MaStR-Verknüpfung) gelöscht.

## 7 · Route

`GET /api/v1/sites/{siteId}/ausstattung` und `PUT` mit `{"arten": [...]}` oder `{"arten": null}` (Angabe
zurücknehmen, zurück zur Ableitung). Antwort (Schema `AnlageAusstattung` in [openapi.yaml](openapi.yaml)):

```json
{
  "arten": ["bhkw"],
  "quelle": "angabe",
  "angabe": { "arten": ["bhkw"], "angegebenAm": "2026-12-08T13:00:00Z" },
  "abgeleitet": [{ "art": "bhkw", "belege": ["asset", "registerbild"] }],
  "faehigkeiten": { "erzeugt": true, "sonne": false, "erzeugtOhneSonne": true, "speichert": false,
                    "steuerbareVerbraucher": false, "prognosen": [] }
}
```

- Mandantenbegrenzt wie jede `/api/v1/sites/**`-Route: Anmeldung, Standort-Zaun und RLS; eine fremde Anlage ist 404.
- Ändern braucht `anlage.verwalten` an der Anlage (das bestehende Recht für die Stammdaten), Lesen nur den Zaun.
- Eine ungültige Angabe ist 400 mit `grund` (§2) und deutschem Satz; ein fehlendes Feld `arten` ist 400, nie ein
  stilles Zurücknehmen.
- Eine unveränderte Angabe lässt `angegebenAm` stehen.
- Der Voll-PUT der Anlage (`PUT /api/v1/sites/{id}`) schreibt die Spalten nie.

## 8 · Energieträger aus dem Register (P6, Fassung 1.1)

Der öffentliche MaStR-Abruf (`MastrJsonClient`) liest den Energieträger der Einheit (`EnergietraegerName`). Vorher
wurde jede Einheit, die kein Speicher ist, eine PV-Einheit; ein Windrad erschien mit seinen kW als kWp. Jetzt gilt:

| Energieträger | Art | Vorschau `kind` |
|---|---|---|
| Solare Strahlungsenergie | `solar` | `pv` |
| Speicher | `batteriespeicher` | `storage` |
| Biomasse | `bhkw` | `erzeuger` |
| Wind | `wind` | `erzeuger` |
| Wasser | `wasserkraft` | `erzeuger` |
| jeder andere, auch ein fehlender | – (`null`) | `erzeuger` |

- Nur der Server bildet ab (`AusstattungRegel.artAusMastrEnergietraeger`, Vektoren `mastr_energietraeger`). Die
  Register-Vorschau (openapi `MastrPreview`) trägt die Art im Feld `art`; das Portal leitet sie nicht erneut her.
- Eine Einheit mit `kind: erzeuger` wird nie als PV- oder Speicher-Stammdatum übernommen und im Register-Abgleich
  nicht als Einheit vorgeschlagen; für sie gibt es keine Spalte (§1).
- „Aus dem Register holen“ füllt die Angabe über die Route (§7): bisherige Angabe (ohne eine, die wirksame
  Ausstattung) ∪ die Arten der übernommenen Einheiten, normalisiert nach §2. `nur_verbrauch` fällt dabei weg, weil
  eine Einheit aus dem Register etwas erzeugt oder speichert. Ohne Art in der Übernahme wird nichts geschrieben.
- Der SOAP-Abruf mit Zugangsdaten (`MastrSoapClient`) fragt weiter nur Solar- und Speicher-Einheiten ab; eine andere
  Einheit ist dort „nicht gefunden“, nie Solar.
