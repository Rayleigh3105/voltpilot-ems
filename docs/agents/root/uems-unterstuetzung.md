# UEMS-Unterstützung: gewähren, verlängern, beenden, Anfrage und Notfall-Zugriff (AP-03 IP-8)

Neu angelegt am 16.09.2026. Spezifikation: AP-03 §4.6 (Unterstützungszugriff), §4.7 (Entzug), §4.8, E6–E9,
A4/A5/A14, §8 IP-8. Code: `unterstuetzung/` (`UnterstuetzungService`, `UnterstuetzungRepository`,
`UnterstuetzungAbgelehnt`, `AblaufLaeufer`, `UnterstuetzungSchedulingConfig`),
`web/UnterstuetzungController`, `web/AdminUnterstuetzungController`, `web/dto/UnterstuetzungDto`,
Migration `V20260916070000`. Beweis: `UnterstuetzungApiTest` (A4, A5, A14, Sprung der Plattform), `UnterstuetzungWiringTest`,
`UnterstuetzungSchnittstelleVertragTest`.

## Was gilt

- **Eine Unterstützung IST eine Zuweisung, nichts daneben.** Sie entsteht als eine Zeile `zugriff` je Standort
  (Rolle `unterstuetzer`, Art, Umfang, Ende) — dieselbe Tabelle aus IP-2. Wer hineindarf, entscheidet allein
  `zugriff_zeitraum(gueltig_ab, endet_am, beendet_am) @> jetzt`, gefragt bei JEDER Anfrage (IP-4). Die beiden
  neuen Tabellen sind Wunsch und Postfach, nie Erlaubnis.
- **Ihr GRIFF ist die kleinste `zugriff.id` der Gewährung** — der Zeilen, die Person, Art, Umfang und Zeit
  teilen (dieselbe Gruppierung, mit der die Selbstauskunft ihre Banner baut). Es gibt KEINE eigene Tabelle und
  KEIN eigenes Kennzeichen für die Gewährung; weil eine Zeile nie umgeschrieben wird, bleibt der Griff stabil,
  auch nachdem sie endete.
- **Sie endet von selbst.** Der Ablauf braucht keinen Läufer: die Zeile ist mit ihrem `endet_am` unwirksam.
  `AblaufLaeufer` (minütlich, `voltpilot.uems.unterstuetzung.enabled`, im Testlauf AUS, in Produktion AN) trägt
  nur NACH, was die Uhr getan hat: Protokollwort `ablaufen` („Endete am … durch Zeitablauf“) und ein Hinweis —
  und er erinnert 7 Tage vorher (E6). **Ein ausgefallener Läufer ist ein fehlender Protokolleintrag, nie ein
  offener Zugang.**
- **Der Notfall-Zugriff ist eng und laut** (E8): `POST /api/v1/admin/tenants/{t}/unterstuetzung/notfall` —
  genau 24 h (`gueltig_bis` gibt es dort nicht, nur `endet_am`), **Grund Pflicht** (ohne ihn 422 `grund_fehlt`,
  und es wird NICHTS angelegt), Banner bei allen Benutzern, ein Hinweis an jeden Kundenadministrator. Beenden
  kann ihn der Kundenadministrator wie jede Unterstützung; verlängert wird er nie (409).
- **VoltPilot gewährt sich nichts selbst.** `…/unterstuetzung/anfrage` legt einen Wunsch an (Zustand
  ABGELEITET: ohne Entscheidung `offen`, mit Zugriff `bestaetigt`, ohne `abgelehnt`) plus Hinweise. Erst
  `POST /api/v1/unterstuetzung` mit `anfrage_id` durch den Kundenadministrator macht daraus einen Zugang — mit
  geändertem Umfang oder anderer Dauer, wie §4.6 es erlaubt. Ohne `anfrage_id` gibt es keine
  VoltPilot-Unterstützung (400 `anfrage_id`).
- **Verlängern ist ein NEUES Enddatum** (AP-00 Invariante 4): die laufende Gewährung wird jetzt beendet, eine
  neue beginnt lückenlos — die Route antwortet darum einen neuen Griff. Im Protokoll steht `verlaengern`, nicht
  `entziehen`.
- **Der Hinweis ist der Weg ohne SMTP.** `unterstuetzung_hinweis` ist der Ausgang: je Anlass und Empfänger EINE
  Zeile (zwei Teil-Indizes halten das, damit ein zweiter Takt nicht doppelt meldet). `email_versandt_am` bleibt
  NULL, solange kein SMTP steht (`vp-login-smtp-reset-d6`); steht es, versendet der Sender dieselben Zeilen und
  trägt es nach. Gelesen wird nur das EIGENE Postfach (`konto.eigenes`, das Subject des Aufrufers — nie ein
  Pfad-Parameter).
- **Das Recht ist `unterstuetzung.verwalten`** (Matrix-Zelle U = nur Kundenadministrator, E2) — an den
  Schreibwegen über `@Recht`, an den Lesewegen über `RechtPruefung.pruefen` im Rumpf (der Interceptor bindet
  nur Schreibwege). Ein Unterstützer gewährt nie eine Unterstützung.
- **Zwei neue Protokollwörter** im `aenderung`-Vokabular des Rechte-Vertrags: `verlaengern` und `ablaufen`.
  Zwillinge: `rechte-vectors.json`, `rechte.schema.json`, `RechteAbleitung.AenderungsArt`, `rechte.ts`,
  `zugriff_vokabular()`. `zugriff_protokoll_zugriff_chk` nennt sie mit (beide tragen ihre Zuweisung).

## Fallen

- **Ein Installateur kommt nur über eine Einladung an die eigene Adresse an sein Konto** (`InstallateurEinladung`).
  Die API legt es ohne Passwort und mit unbestätigter Adresse an, Keycloak verschickt über das Realm-SMTP einen
  7 Tage gültigen Link (Adresse bestätigen, Passwort setzen). Der Kunde sieht nie ein Passwort.
- **Wiederverwendet wird nur ein Partner-Konto** (Rolle `partner`, kein `tenant_id`, kein `platform-admin`);
  jedes andere Konto zur Adresse: 422 `adresse_nicht_einladbar`, nichts wird geändert. Ohne Einladung gilt es nur
  mit Einladungs-Merkmal (`einladung_adresse`), bestätigter Adresse und ohne offene Pflichtaktion. Ein Konto alten
  Wegs (ohne Merkmal) verliert beim nächsten Gewähren Passwort und Sitzungen und wird eingeladen.
- **Vorher gibt eine Gewährung kein Recht:** ohne Passwort keine Anmeldung, und `ZugriffKontextLader` wie
  `EigeneKundenbereiche` weisen ein Partner-Token ohne `email_verified` ab. Der Spiegel steht bis dahin auf
  `angelegt`; die Liste nennt dann `einladung`, und `POST …/{id}/einladung` verschickt erneut.
- **Die Annahme ist erst mit gesetztem Passwort fertig:** Keycloak bestätigt die Adresse schon mit der ersten Seite des
  Links, darum trägt das Konto zusätzlich die Pflichtaktion `UPDATE_PASSWORD`.
- **Ein Token von vor der Gewährung öffnet nichts, solange der Spiegel `angelegt` ist** (`ZugriffKontextLader`,
  `EigeneKundenbereiche`): ein Konto alten Wegs trägt sonst bis zum Ablauf weiter eine bestätigte Adresse.
- **Bis zum ersten Besuch kein Banner und kein Keycloak in `/me`:** die Selbstauskunft verlässt sich allein auf
  `angelegt`. Eine neue Einladung setzt auch einen schon aktiven Spiegel darauf zurück. Hinweis, Erinnerung,
  Verlängerung und das Listenfeld `banner` sagen für eine wartende Gewährung nur, dass eingeladen ist.
- **Erst senden, dann vermerken, beides zuletzt:** scheitert der Versand, ist nichts gewährt (502
  `einladung_nicht_gesendet`), ein neu angelegtes Konto wird gelöscht und ein bestehendes behält sein Passwort.
- ⚠ **Ist Keycloak nicht erreichbar, wird NICHTS gewährt** (502 `konto_nicht_erreichbar`) — sonst entstünde für
  dieselbe Person ein zweites Konto, sobald die Suche nach der Adresse still leer zurückkäme.
- Die erste verifizierte `/me`-Anfrage im angenommenen Kundenbereich aktiviert den Spiegel und protokolliert die
  erste Anmeldung.
- Lokal (Dev-Compose) hat der Realm kein SMTP: neue Einladungen scheitern dort, der Demo-Partner gilt als bestätigt.

- **Der Mandanten-Umschalter ist seit dem 26.10.2026 wieder offen** (`voltpilot.uems.unterstuetzung.umschalter-enabled`,
  Vorgabe AN; von IP-15 bis dahin AUS). Entscheidung des Betreibers vom 26.10.2026: die Plattform-Administration
  springt wieder in jeden Kundenbereich, alle Kunden haben dafür eingewilligt. Offen nimmt `ZugriffKontextLader`
  eine Plattform über `X-Tenant-Id` UND über `X-Kundenbereich` ohne wirksame Unterstützung an, beides als Zugang
  `umschalter` (ganzer Kundenbereich, Urheber „VoltPilot-Betrieb“ im Protokoll, keine Rechteprüfung wie vor IP-6).
  Eine wirksame Unterstützung der Plattform geht vor (Zugang `unterstuetzung`, ihre Standorte). Ein Partner braucht
  IMMER eine Gewährung; der Schalter betrifft ihn nie. AUS ist der Not-Aus: dann wieder nur Unterstützung oder
  Notfall-Zugriff, sonst 404. In Produktion steht der Wert ausdrücklich im GitOps-Repository
  (`apps/voltpilot/base/api/api.env`); die Vorgabe in `application.yml` gilt dort nur ohne diese Zeile.
  `/api/v1/admin/**` bleibt am eigenen Plattform-Zaun. [Portal-Wege und Konfiguration](uems-unterstuetzung-portal.md).
- ⚠ **Die Migration BAUT AUF `V20260915030000` AUF** (Fremdschlüssel auf `zugriff`, das geschärfte
  `zugriff_protokoll_zugriff_chk`, das erweiterte Vokabular). In der späten Ankunft der IP-2-Migration kommt sie
  darum MIT ihr: `UemsZugriffMigrationTest.BAUEN_DARAUF_AUF`. Wer eine weitere Migration auf `zugriff` setzt,
  trägt sie dort ein.
- ⚠ **Das Offboarding räumt die beiden Tabellen VOR `zugriff` ab** (`TenantRepository.offboard`): ein Hinweis
  nennt seinen Zugriff und seine Anfrage, eine Anfrage ihren Zugriff und ihre Standorte — alles RESTRICT.
- ⚠ **`grundDerZuweisung` war nicht null-fest.** Es gibt die Protokollzeile fast immer, nur ihr `grund` ist meist
  leer — `findFirst` auf einer Liste mit `null` darin wirft. Bis IP-8 fiel das nicht auf, weil die
  Selbstauskunft nur für den Notfall-Zugriff fragte und der seinen Grund immer trägt.
- ⚠ **Die Ende-Sätze nennen das ENDDATUM, nicht den Zeitpunkt danach.** „bis 15.12.2026“ heißt `endet_am` =
  16.12.2026 00:00 in der Zeitzone des Kundenbereichs. Sätze holt man bei `RechteAbleitung.unterstuetzung`, nie
  selbst gebaut — sonst steht im Hinweis ein anderer Tag als an der Gewährung.
- **Portal seit IP-15:** [Unterstützung im Portal](uems-unterstuetzung-portal.md). Der Dev-Seed bleibt IP-16. Die Karten-Wortlaute für Anfrage und Erinnerung stehen bis dahin im Dienst
  (`ANFRAGE_SATZ`, `ERINNERUNG_SATZ`) — der Rechte-Vertrag führt für sie keinen Text.

## Prüfen

```bash
(cd services/api && ./mvnw test -Dtest='UnterstuetzungSchnittstelleVertragTest,UnterstuetzungWiringTest')
(cd services/api && ./mvnw test -Dtest='UnterstuetzungApiTest,EinladungKeycloakTest')
(cd services/api && ./mvnw test -Dtest='UemsZugriffMigrationTest,RechteAbleitungVectorsTest')
(cd frontend/portal && npx vitest run src/rechte.test.ts)
```
