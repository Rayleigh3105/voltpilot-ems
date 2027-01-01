# UEMS-Zugriff-Kontext je Anfrage und die Selbstauskunft `/me` (AP-03 IP-4)

Neu angelegt am 15.09.2026. Spezifikation: AP-03 §6.2 (Punkte 1–2, Schnittstellen-Tabelle), W3, §8 IP-4. Code:
`zugriff/ZugriffContext`, `zugriff/ZugriffKontextLader`, `zugriff/ZugriffFilter` (in `SecurityConfig` direkt nach dem
`TenantFilter`), `tenant/TenantAwareDataSource` (Sitzungs-Einstellungen), `zugriff/Selbstauskunft`, `web/MeController`,
`web/dto/SelbstauskunftDto`, `zugriff/RechteMatrixDatei`. Schnittstelle: OpenAPI `/api/v1/me`, `Selbstauskunft*`,
Parameter `Kundenbereich`, Tag `zugriff`; Typen `Selbstauskunft*` in `frontend/portal/src/api.ts`. Beweis:
`TenantAwareDataSourceSitzungTest`, `SelbstauskunftApiTest` (gegen `rechte-vectors.json`), `ZugriffZaunApiTest` (alle
Routen), `SelbstauskunftSchnittstelleVertragTest`, `RechteKennungenDerRoutenTest`.

## Was gilt

- Je Anfrage unter `/api/v1/` (nicht `/api/v1/admin/**`) lädt der Filter den `ZugriffContext`. Er enthält die
  Kontoart aus `KONTO_*`, den Kundenbereich, die wirksamen Zuweisungen und den Zugang:
  - `konto`: das Kundenkonto. Der Kundenbereich kommt aus dem Token, geladen werden alle wirksamen Zuweisungen. Ein
    Kundenkonto wird nie abgewiesen.
  - `unterstuetzung`: Partner oder Plattform mit `X-Kundenbereich`. Der Kopf wird NUR gegen eine wirksame
    Unterstützung in genau diesem Kundenbereich angenommen (Partner: `installateur`; Plattform: `voltpilot` oder
    `notfall`). Dann setzt der Filter den `TenantContext`.
  - `umschalter`: die Plattform ohne `X-Kundenbereich` mit `X-Tenant-Id` — oder mit `X-Kundenbereich` ohne wirksame
    Unterstützung, solange `umschalter-enabled` offen ist (W3, IP-8). Das ist der **Mandantensprung**: seit 29.10.2026
    handelt die Plattform dort als Kundenadministrator, unternehmensweit (`RechtPruefung.SPRUNGRECHT`, siehe unten).
- **Abgewiesen** werden ein Partner ohne Kopf und Partner oder Plattform mit einem Kopf ohne wirksame Unterstützung.
  Die Antwort ist 404 per `sendError` auf JEDER Kundenroute, auch für Methoden, die es dort nicht gibt. Nur
  `/api/v1/me` antwortet 200 ohne Kundenbereich.
- **Widerspruch (400):** nennen `X-Tenant-Id` (nur Plattform, `TenantFilter`) und `X-Kundenbereich` ZWEI verschiedene
  Kundenbereiche, nimmt die API keinen von beiden - 400 `kundenbereich_widerspruch` auf jeder Kundenroute, auch
  `/api/v1/me` (Befund vp-kundenakte-fremde-personen: vorher gewann der Kopf still, und die Kundenakte von Kunde B las
  bei offenem Umschalter auf A die Personen von A). Das Portal lässt den Umschalter-Kopf bei Aufrufen mit eigenem
  `X-Tenant-Id`-Kopf weg (`expliziterMandant` in `api.ts`); gleiche Werte in beiden Köpfen bleiben erlaubt. Für einen
  Partner ignoriert der `TenantFilter` `X-Tenant-Id` weiterhin - er kann den Widerspruch nicht auslösen.
- **Sitzungs-Einstellungen** in derselben `set_config`-Anweisung wie `app.tenant_id`, zusammen zurückgesetzt, bevor
  die Verbindung in den Pool geht (in einer Anfrage einmal am Ende, `AnfrageVerbindung`; der Griff nach dem Laden des
  Zugriffs setzt neu, weil sich der Zugriff geändert hat):
  - `app.zugriff` ist `unternehmen` bei einem Kundenkonto mit wirksamer mandantenweiter Zuweisung oder ganz ohne je
    eine Zuweisung (E12, seit IP-5; seit 16.09.2026 nur, solange der Kundenbereich keinen Stichtag hat —
    `uems-zugriff-stichtag.md`) und am Umschalter, sonst `standorte`.
  - `app.standort_ids` ist das Array-Literal `{uuid,…}` der standortbezogenen Zuweisungen, sortiert, auch `{}`.
- **`GET /api/v1/me`** (Recht `konto.eigenes`) leitet ausschließlich mit `RechteAbleitung` ab:
  - `sichtbareStandorte` liefert Standorte, künftige Zuweisungen, den Satz ohne Standort und die Teilansicht.
  - `darf` für jede Aktion der GANZEN Matrix liefert `rechte` je Standort und `unternehmen_rechte`; dazu `ocppStufe`.
  - `unterstuetzung` liefert die Banner-Sätze.
  - Außerdem: Kundenadministratoren (wirksam), `eigene` Unterstützungen (Partner, Plattform), `gewaehrte` (Kundenkonto).

## ⚠ Fallen für die Folgepakete

- ⚠ **`site_scope` (IP-5, `uems-standort-zaun.md`):** Ohne Zugriff sind beide Einstellungen LEER: `''` nach einem
  Zurücksetzen, NULL auf einer frischen Verbindung. Das betrifft Jobs, Takt, Bestandslauf, Admin-Routen und die
  Plattform ohne Kopf. Die Policy liest leer als „kein Standort-Zaun" (nur Mandant). Ein Kundenkonto, das NIE eine
  Zuweisung hatte, trägt `unternehmen` (Bestandsregel E12 — seit 16.09.2026 nur ohne Stichtag des Kundenbereichs);
  eines mit nur beendeten oder künftigen `standorte` + `{}`.
- ⚠ **Der Bestandsschutz-Vergleich in `ZugriffZaunApiTest` hat seit AP-03 IP-7 GENAU EINE Ausnahme:**
  `GET /api/v1/sites/{siteId}/ocpp/action-permissions` nennt die OCPP-Stufe, und die kommt aus der
  Zuweisung (E13, `uems-rechte-steuerung.md`). Der Test wertet sie nicht als Abweichung, sondern nagelt
  sie als `stufenwechsel` auf `CUSTOMER → SITE_ADMIN` je Kundenkonto fest. **Wer eine weitere Route vom
  Zugriff-Kontext abhängig macht, faellt hier auf und traegt sie ausdruecklich ein** — der Vergleich ist
  die einzige Stelle, die den ganzen Routenbestand gegen „vorher“ haelt.
- ⚠ **Die Steuerungs-Achse folgt erst einer ECHTEN Zuweisung** (firstmate 16.09.2026). E12 gibt einem
  Bestandskonto in `RechtPruefung.benutzer` eine gedachte unternehmensweite Zuweisung `KUNDENADMINISTRATOR` —
  das hält den GELTUNGSBEREICH weit, wie E12 es will. `ocppStufe` nimmt sie aber ausdrücklich NICHT an und gibt
  für ein Bestandskonto leer zurück, so dass `OcppActionPolicy` auf die Realm-Rolle von vor IP-7 zurückfällt.
  Sonst hätte das Ausrollen von IP-7 jedem bestehenden Kundenkonto still SoftReset, ChangeConfiguration,
  ChangeAvailability, ClearCache und SendLocalList an echter Hardware gegeben — heute trägt im Feld noch KEIN
  Konto eine Zuweisung. **Wer die Stufe will, gibt eine Zuweisung** (sich selbst oder einem anderen).
  ⚠ Das ist die EINZIGE Achse mit dieser Ausnahme: Geltungsbereich, Lesen und Schreiben folgen E12 unverändert.
- ⚠ Die Einstellungen gelten nur, wenn der `TenantContext` der Kundenbereich des Zugriffs ist. Ein Hörer, der im
  Anfrage-Thread umschaltet (`ZugriffBestand.beiAnlage`), bekommt sie leer.
- ⚠ **Seit IP-5 liest ein angenommener Unterstützer nur seine Standorte; seit IP-6 schreibt er an den Routen mit
  `@Recht` nur, was sein Umfang erlaubt** (`uems-rechte-schreibrouten.md`). Die Steuerungs-Schreibpfade bindet erst
  IP-7. Heute legt keine Route eine Unterstützung an (IP-8). Wer IP-8 vor IP-7 ausliefert, öffnet genau das.
- ⚠ **Seit IP-6 umgestellt:** `KennzahlAufrufer` (Kennzahlen, Berichte) und `KorrekturRechte.aufrufer` lesen die
  Zuweisungen aus dem Kontext. Nur ohne Kontext gilt weiter `KorrekturRechte.benutzer` (Kundenkonto =
  Kundenadministrator, Plattform = VoltPilot-Unterstützung). Ein Konto auf einer Kundenroute ohne Kontext erreicht diesen
  Rückfall nicht: `RechtPruefung.aufrufer()` antwortet 404. `ProtokollAkteur` legt das Protokoll-Wort weiter fest
  (IP-7). Wer durchsetzt, liest `ZugriffContext.get()`, nie einen Anfragekörper.
- ⚠ **Mandantensprung (Auftrag vom 29.10.2026, „als Admin in der Mandantensicht alles können“):** im Zugang `umschalter`
  ist der Aufrufer `RechtPruefung.imSprung` — Plattform-Konto mit der gedachten Zuweisung `SPRUNGRECHT`
  (Kundenadministrator, unternehmensweit, seit jeher). `/me` (`Selbstauskunft`), `RechtPruefung.aufrufer()` (Korrektur,
  Kennzahl, Bericht, Überwachung, Stummschaltung) und `ZugriffAenderung` rechnen mit ihm; die `@Recht`-Routen lassen den
  Umschalter weiter ungeprüft durch (das Ergebnis wäre stets „erlaubt“). P-Zeilen bleiben bei `voltpilot_betrieb`, das
  Protokoll-Wort bleibt `voltpilot_betrieb`. Vertragsfälle `sprung-*` in `rechte-vectors.json`, Regel in der
  Matrix-Doku („Mandantensprung“). **Wer eine Sonderprüfung über die PERSON baut** (beendeter Kundenbereich, Gesamtabzug,
  Benutzerverwaltung), fragt `Zugriff#kundenadministrator()` bzw. im Portal `rollen.ts#kundenadministrator` — nie
  `zugang == KONTO`/`konto === 'benutzer'` allein, sonst steht der Admin im Sprung wieder vor „Dafür fehlt Ihnen das
  Recht.“. ⚠ Tests mit `jwt()` statt Konverter tragen kein `KONTO_*` und damit keinen Kontext: dort ist die Plattform
  weiter die Unterstützung von vorher (`KorrekturFreigabeApiTest`, `BerichtApiTest`) — den echten Sprung prüfen
  `SelbstauskunftApiTest`, `RechtAufruferTest`, `BenutzerVerwaltungApiTest`, `ExterneEmpfaengerApiTest`.
- ⚠ **Die Matrix zur Laufzeit** ist die Vertragsdatei selbst: `pom.xml` legt `docs/contracts/v2/rechte-matrix.json`
  als `uems/rechte-matrix.json` ins Jar, das `Dockerfile` kopiert sie in die Build-Stufe. Eine neue Build-Umgebung
  braucht dieselbe Zeile, sonst scheitert NUR `/me` (die Datei wird erst beim ersten Aufruf geladen). Die Routen mit
  wenigen Zeilen behalten ihre gepinnte Kopie.
- ⚠ Name und Zustand kommen aus dem Spiegel `benutzer`; ohne Spiegel gelten der Token-Name und `aktiv`. `angelegt`
  wird seit IP-14 bei der ersten verifizierten `/me`-Anfrage atomar aktiviert und protokolliert; siehe `uems-startpasswort.md`.
- ⚠ Archivierte Standorte zählen nicht, weder als sichtbar noch in `gesamt`.
- ⚠ `eigene` Unterstützungen stehen nur im angenommenen Kundenbereich. Die Liste ALLER Kundenbereiche eines Partners
  (Wechsel) ist IP-8 und braucht einen eigenen, kontogebundenen Leseweg.
- ⚠ `gewaehrte` Unterstützungen erscheinen nur an sichtbaren Standorten, und der Banner-Satz nennt nur sichtbare
  Standortnamen.
- ⚠ **Abweichung vom Vektor:** Bei nicht angenommenem `X-Kundenbereich` fehlt in `/me` die `teilansicht`. Der Vektor
  `voltpilot-ohne-gewaehrung-sieht-nichts` nennt `gesamt`, doch über einen nicht angenommenen Kundenbereich steht
  nichts in der Antwort.
- ⚠ **Tests:** `authentication(new KeycloakRealmRoleConverter().convert(jwt))` statt `jwt()`, sonst fehlt `KONTO_*`
  und damit der Kontext. Die Uhr stellt `ZugriffKontextLader.uhrStellen` (Filter UND `/me`).
- ⚠ **Kosten:** eine Abfrage (`ZugriffRepository.wirksam`) je Kundenanfrage eines Kundenkontos. Ein Lesefehler lässt
  den Kontext eines Kundenkontos ohne Zuweisung und weist Partner oder Plattform ab. Zähler:
  `voltpilot_zugriff_kontext_total{ergebnis="unterstuetzung|abgewiesen|fehler"}`.
- CORS erlaubt `X-Kundenbereich`.

## Prüfen

```bash
(cd services/api && ./mvnw test -Dtest='TenantAwareDataSourceSitzungTest,SelbstauskunftSchnittstelleVertragTest,RechteKennungenDerRoutenTest')
(cd services/api && ./mvnw test -Dtest='SelbstauskunftApiTest')
(cd services/api && ./mvnw test -Dtest='ZugriffZaunApiTest')
```
