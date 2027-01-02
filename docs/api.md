# API, Anmeldung und Datenbank

Die Spring-Boot-API verbindet Portal, Geräteverwaltung und Betriebsfunktionen. [OpenAPI](contracts/openapi.yaml) beschreibt die HTTP-Verträge; Controller, DTOs und Integrationstests belegen das Verhalten.

## Anmeldung und Mandant

```mermaid
sequenceDiagram
    participant P as Portal
    participant K as Keycloak
    participant A as API
    participant D as Postgres
    P->>K: Anmeldung mit PKCE
    K-->>P: Token mit tenant_id
    P->>A: Bearer-Token
    A->>A: Signatur, Issuer und Rollen prüfen
    A->>D: Verbindung mit app.tenant_id
    D-->>A: Durch RLS sichtbare Zeilen
    A-->>P: Mandantengebundene Antwort
    A->>D: Tenant-Kontext beim Rückgeben zurücksetzen
```

- OIDC ist standardmäßig aktiv. Tests können es ausdrücklich deaktivieren.
- Der öffentliche Issuer und die interne JWKS-Adresse dürfen unterschiedliche Hosts verwenden. Der erwartete Issuer muss zum Token passen.
- `voltpilot_app` ist weder Superuser noch `BYPASSRLS`; ohne gesetzten Mandanten liefern geschützte Tabellen keine Kundenzeilen.
- Plattformverwaltung verwendet `voltpilot_admin` mit `BYPASSRLS` hinter einem Rollencheck. Kundenpfade verwenden diese Verbindung nicht.
- Die Selbst-Liste externer Konten (`/me.kundenbereiche`) ist die schmale Ausnahme für eigene Zugangsmetadaten: rollenbewacht, ausschließlich das verifizierte Subject, keine Kundendaten oder Freigabe. [Leser und Nachweise](agents/root/uems-unterstuetzung-portal.md).
- Standort-/Gerätebesitz wird aus dem authentifizierten Kontext bestimmt. Fremde, durch RLS unsichtbare Objekte erscheinen als 404.
- Filter entscheiden über den Pfad nur mit `web/Anfragepfad` (dekodiert wie beim Zuordnen der Route), nie mit `getRequestURI()`.
  Ein prozentkodierter Buchstabe unter `/api/` ist 400 `pfad_kodiert`.
  Fehlt einem Konto auf einer Kundenroute der Zugriff-Kontext, gibt `RechtPruefung` nichts frei (404).

Quellen: `TenantFilter`, `TenantAwareDataSource`, `SecurityConfig`, Migrationen und `PortalApiTest` im [API-Service](../services/api/).

## Registrierung und Sitzung

`POST /api/v1/registration` erstellt Mandant und Keycloak-Benutzer. Schlägt Keycloak fehl, wird der neue Mandant kompensierend gelöscht; Cleanup-Fehler dürfen den ursprünglichen Fehler nicht verdecken.

Die öffentliche Registrierung ist schaltbar und durch ein adressbezogenes sowie globales In-Memory-Limit begrenzt. Vertrauenswürdige Proxy-Hops müssen zur Infrastruktur passen. Anonyme Validierungsfehler brauchen einen erlaubten ERROR-Dispatch, sonst kann Spring sie als 401 verdecken.

Das Portal kann nach Registrierung direkt einloggen. Im Browser-Tab hält `sessionStorage` die Tokens tabbezogen, in der installierten App `localStorage` (nie für `platform-admin`); beide werden über Refresh aktualisiert; bei normalem Login gibt es zusätzlich die Keycloak-SSO-Sitzung. Realm-Änderungen wirken bei bestehenden Instanzen nicht durch erneuten Import. Details der Sitzungs-/Brute-Force-Einstellungen: [Keycloak](../infra/prod/keycloak/README.md).

## Geräteidentität

| Fall beim Claim | Verhalten |
|---|---|
| Referenz bereits im eigenen Mandanten | Vorhandenes Gerät am bisherigen Standort zurückgeben |
| Referenz in fremdem Mandanten | 409 `kennung_nicht_verbindbar` |
| `VP-`-Sticker | Großschreibung, Eintrag in der Geräte-Registry erforderlich |
| Generierte `edge-`-Referenz | Kleinschreibung, sechs Nutzzeichen plus Prüfzeichen |
| Unbekannter Sticker | 409 `kennung_nicht_verbindbar`, dieselbe Antwort wie für eine fremde Box |
| Falsche Prüfziffer | 422 |
| Zu viele abgelehnte Kennungen (10 je Mandant, 30 je Client-Adresse und Stunde) | 429 |

Die Prüfziffer gilt für Referenzen im generierten Format; freie Integrationsreferenzen bleiben kompatibel. Go-Generator und Java-Validator nutzen dieselben Vektoren. Das Portal normalisiert dieselben Präfixe. Enrollment ohne passenden Claim ist in der Plattformverwaltung sichtbar. Ablauf: [Geräte verbinden](connect-a-device.md).

## Schema und Migrationen

| Bestandteil | Regel |
|---|---|
| `db/migration` | Produktionsfähige API-Migrationen; angewandte Dateien unveränderlich |
| `db/dev` | Nur Profil `local`; Seeds müssen fehlende Demomandanten tolerieren |
| `infra/local/timescale` | Bootstrap für neue lokale Volumes; kein Updatepfad |
| Runtime / Flyway | Getrennte Zugangsdaten: eingeschränkte App-Rolle / Schemaeigentümer |
| Neue Kundentabelle | Rechte, RLS-Policy und `FORCE ROW LEVEL SECURITY` zusammen ergänzen |

`out-of-order: true` erlaubt später gemergte Migrationen mit kleinerer Versionsnummer. Eine neue Migration muss unabhängig von der Ankunftsreihenfolge funktionieren. Versionskollisionen und veraltete Buildkopien werden durch `MigrationHygieneTest` geprüft.

`UemsProduktionsreihenfolgeMigrationTest` spielt zusätzlich den vollständigen, eingecheckten
`main`-Migrationssatz und danach alle übrigen Migrationen mit `out-of-order` ein. Er vergleicht
Tabelleninhalte (`Bestandsschutz`), Spalten und Constraints einschließlich CHECK-Definitionen mit
einer frisch in Versionsreihenfolge migrierten Datenbank. Rollenereignisse werden vor dem Nachzug
gesät. Pflege der Liste und die einmalige Prüfsummenänderung der noch nicht produktiven
`V20260916150000`: [Produktionsreihenfolge](agents/root/uems-migration-produktionsreihenfolge.md).

Die `SelfHealingFlywayMigrationStrategy` prüft vor Migration und jeder Reparatur lesend die
Historie: unbekannte angewandte Kernversionen (`FUTURE_*` und `MISSING_*`) sowie offene physische
`DELETE`-Marker verweigern den Start. Auch eine unlesbare Diagnose bricht ab.
Geheilt und damit zulässig ist ein Marker nur, wenn die jüngste Zeile seiner Version eine erfolgreiche `SQL`-Neuanwendung mit gleicher Prüfsumme, Beschreibung und gleichem Skript ist.
So steht es seit dem 02.08.2026 in der Produktion: 15 Marker auf drei Versionen, jeder identisch neu angewandt, von Builds ohne Wächter.
Die Neuausführung liegt dort in der Vergangenheit; ein offener Marker verweigert weiter und verhindert so genau diese Neuausführung.
Ein älteres Image kann so keine neuere Historie reparieren und danach Bereitschaft melden. Eine datenbankweite
Advisory-Sperre hält Diagnose und Flyway-Aufrufe für alle Starts mit dieser Strategie zusammen;
ihr Schlüssel bleibt über Releases stabil. Sie liegt auf einer separaten lesenden Transaktion,
die auch bei Startabbruch endet. Manuelle Flyway-Aufrufe und alte Builds ohne Wächter nehmen
nicht an dieser Sperre teil und müssen betrieblich ausgeschlossen werden. Das schützt erst
Builds, die den Wächter enthalten; bereits laufende Prozesse hält er nicht an.

Bekannte Prüfsummen-/Beschreibungs-/Typabweichungen werden weiterhin einmal laut repariert.
Das richtet Metadaten aus, führt geändertes SQL aber nicht aus. Flyway `repair()` kann fehlende
Versionen außerdem als `DELETE` markieren; deshalb steht der Wächter vor diesem Schreibweg.
SQL-Fehler und `IGNORED`-Ankünfte ohne Out-of-Order-Freigabe sind keine heilbare Drift.

`*:missing` bleibt für den Profilwechsel erhalten, wird aber durch eine explizite Ausnahme im
Wächter begrenzt: die acht Dateien unter `db/dev` (Version UND exakter Skriptname) sowie
`V20260702000100__dev_provisioned_devices.sql` aus `8766260c` (heutige Fassung
`V20260702020100` aus `ec6d93a7`). Die Git-Historie enthält keine weiteren entfernten Dev-Seeds;
entfernte Kernskripte sind ausdrücklich keine Ausnahme. Ein leeres Produktionsprofil entfernt
keine vorhandenen Demodaten. Neue Dev-Seeds benötigen eine bewusste Aktualisierung dieser Liste.

**Lokaler Zweigwechsel:** `docker-compose.yml` setzt für die API ausdrücklich
`SPRING_PROFILES_ACTIVE=local`; die Produktionsvorlage lässt das Profil leer. Eine bleibende
Entwicklungsdatenbank kann Kernmigrationen eines anderen Zweigs tragen. Ausschließlich wenn
`local` das **einzige aktive Profil** ist UND `voltpilot.flyway.startwaechter=nur-warnen` gilt,
warnt der Wächter deshalb laut und setzt nach den bisherigen Flyway-Regeln fort. `application-local.yml`
belegt diesen Schalter vor; `VOLTPILOT_FLYWAY_STARTWAECHTER=streng` schaltet lokal auf den strengen
Wächter zurück. Vorgabe, leeres Profil, nur ein Default-Profil sowie gemischte Profile bleiben
streng, selbst mit `nur-warnen`. Niedrige unbekannte Versionen können lokal durch `*:missing`
weiter toleriert werden; FUTURE-Versionen und DELETE-Marker werden mit Versionen ausdrücklich
gewarnt. Eine lokale Reparatur kann dabei DELETE-Marker erzeugen und einen späteren Start brechen;
der Modus ist kein Kompatibilitätsnachweis und ausschließlich für Entwicklungsdaten gedacht.
SQL-Fehler oder unlesbare Diagnosen bleiben Startfehler, die Startsperre bleibt aktiv.

**Erste Migration ohne TimescaleDB-Jobs:** `ErsteMigrationOhneHintergrundJobs` (Flyway-Callback aus `FlywayConfig`) hält den TimescaleDB-Scheduler der Datenbank an, solange Flyway eine Datenbank ohne angewandte Migration migriert.
Einen Job, den eine Migration mit `add_job` anlegt, startet TimescaleDB sofort; auf einer leeren Datenbank verklemmte sich so `device_measurement_rollup_job` aus `V20260848000000` mit `V20260850000000` („deadlock detected“).
Eine Datenbank mit Historie migriert ohne Pause: das Anhalten beendet laufende Jobs, und TimescaleDB startet einen so beendeten Job erst fünf Minuten später wieder.
Nach jedem Migrationslauf, auch einem gescheiterten, ruft die API `_timescaledb_functions.start_background_workers()`; läuft der Scheduler schon, ändert das nichts.
So holt der nächste Start das Starten nach, wenn ein Prozess mitten im ersten Lauf endete.
Nach einer gelungenen ersten Migration wartet der Start höchstens zwei Minuten, bis jeder fällige Job aus den Migrationen einmal gelaufen ist; ohne Pause lief dieser erste Lauf schon während der Migration.
Beides verlangt einen Superuser als Flyway-Benutzer; ohne dieses Recht migriert Flyway wie zuvor und warnt.
Meldet das Log „ließen sich nach der ersten Migration nicht wieder starten“, laufen bis zum nächsten Start der API oder der Datenbank keine Jobs; von Hand: `SELECT _timescaledb_functions.start_background_workers();` als Superuser in dieser Datenbank.
Reine Flyway-Läufe ohne die API haben diese Pause nicht; in den API-Tests ruht der Scheduler darum jeder Datenbank der `TestDatenbank`, bis die Klasse ihn startet oder die API migriert.

Bei einem Rolling Update mit neuer Migration kann ein neu startender alter Pod bis zu seiner
Ersetzung in CrashLoop gehen; er meldet keine Readiness. Der neue Pod kennt die Migrationen und
kann weiter starten. API-Welle 0 mit Readiness und `maxSurge: 1`/`maxUnavailable: 0` erlaubt diesen
Austausch, garantiert bei gleichzeitigem Ausfall des alten Pods aber keine unterbrechungsfreie
Verfügbarkeit. Sync-Wellen stoppen keine bereits laufenden alten Prozesse. Für den inkompatiblen
UEMS-Umstieg bleibt daher der nachgewiesene Nullbestand von API/Writer im Wartungsfenster nötig.
[Nachher-Blatt Z08](../tools/betriebsabfragen/README.md) prüft die Marker; bei Schaden vor Öffnung:
API/Writer anhalten, Befund sichern und geübten Rückweg auf den Wiederherstellungspunkt nutzen.

Nachweise: `FlywayStartupGuardTest` (vollständiger main-Satz → UEMS → alter Start ohne Schreibzugriff
→ neuer Start, kanonischer Historienfingerabdruck; Produktionsmuster der geheilten Marker und jede
Abweichung davon), `SelfHealingFlywayMigrationStrategyTest`,
`FlywayIgnoreMissingBootTest`, `FlywayOutOfOrderBootTest`, `BetriebsabfragenBlaetterTest`,
`ErsteMigrationOhneHintergrundJobsTest` (erzwungene Reihenfolge des Befunds auf leerer Datenbank, erste Läufe vor dem Weiterstarten).

## Betrieb und Änderungspunkte

- API ist derzeit ein Singleton: In-Memory-Zustände, Listener und periodische Aufgaben vor Replikation prüfen.
- MQTT-Listener und Publisher müssen v1/v2-Topic-, Mandanten- und Geräteidentität erhalten.
- Löschungen berücksichtigen abhängige Daten, retained Konfiguration, Gerätezuordnung und Audit. Eine Löschvorschau ist keine Löschung.
- Geräte-/Messpunktbindungen über stabile Referenzen pflegen. Eine Aliasänderung darf weder Telemetrie trennen noch eine physische Verbindung neu anlegen.
- Begrenzte Zeitfenster und vorhandene Rollups für Historie/Erlöse verwenden; keine unbeschränkten Hypertable-Lesungen in regelmäßig abgefragten Portalpfaden.

Gezielte Belege: `PortalApiTest`, `RegistrationApiTest`, `AdminApiTest`, `EnrollmentApiTest`, `DevSeedGuardTest`, `FlywayOutOfOrderBootTest` und `SelfHealingFlywayMigrationStrategyTest`.

## Meldungen je Ding

- **Abfrage:** `GET /api/v1/meldungen/dinge?anlage=` liefert je Ding der Anlage (jede Box, jeder Wechselrichter, Speicher, jede Wallbox, jeder Motor, Gasspeicher, Strompreis, Netzanschluss, Direktvermarktung, Anlage) die fertigen Ereignisse mit an/aus, Wartezeit, Wichtigkeit und Empfängern. Unter `weitere` steht an jedem Ding, was kein fertiges Ereignis ist (selbst angelegte und ältere Überwachungen), soweit es dieses Ding betrifft, sonst an der Anlage. Ohne `anlage` kommen die Messstellen, Kennzahlen und Energieziele, die der Aufrufer lesen darf. Eine Messstelle ohne Standort (berechnet, am Unternehmen oder ohne Ort) sieht nur, wer unternehmensweit berechtigt ist; ab Werk bekommt nur die gemessene ohne Ort ihre Meldungen erst mit dem Ort. `GET .../dinge/{ding}` liefert eines. Reine Messkunden (eine nicht archivierte Funktion „Messen“ an einem nicht archivierten Standort und keine Teilnahme am Steuern) sehen keine Strompreis- und Lastspitzen-Ereignisse, die sie nicht schon eingerichtet haben.
- **Ändern:** `PUT .../dinge/{ding}/{ereignis}` mit `anlage`, `an`, `wartezeitS`, `wichtigkeit`, `empfaenger`, `grenze`; was fehlt, bleibt. Rechte wie bei jeder Regel. 409 mit Grund, wenn von diesem Ding dafür keine Daten kommen oder die Prüfung beim Einschalten nicht läuft.
- **Vererbung:** Die Regel ab Werk der Anlage gilt für jedes gleiche Ding und wird je Ding ausgewertet (`bezug_kennung = anlage:<id>;ding=<art>:<kennung>`). Erst eine Änderung gibt einem Ding seine eigene Zeile (`bezug.ding`), samt Vertretung, Ruhezeit, bestätigten externen Empfängern, Stummschaltung und offener Meldung.
- **Verfügbar** ist ein Ereignis nur, wenn seine Prüfung läuft (`voltpilot.pv-befund.enabled`, `strings`, `biogas-befund`, `geraete-stoerung`). Beim Einschalten einer Prüfung stehen schon bestehende Zustände mit ihrem echten Beginn nur im Portal, ohne E-Mail und Push (`ueberwachung_pruefung`); der Zustellstand nennt dafür `still = bestand`. Zum Bestand gehört, was vorher begann oder was es beim Einschalten schon gab und seither nie in Ordnung war; ein später hinzugekommenes Gerät meldet wie sonst. `GET /api/v1/meldungen/regeln` nennt je Regel `nichtVerfuegbar`, wenn genau diese Regel nicht ausgewertet wird (Prüfung aus oder ihr Modul nicht gebucht). Regeln ab Werk von Messstellen, Kennzahlen und Energiezielen nennen dort zusätzlich `ereignisName` und `dingName`.
- **Vorgaben** (`Fertigmeldungen`) gelten für neue Kundenbereiche. Für Kundenbereiche in `meldungen_bestand` (beim Einspielen vorhanden) schaltet sich keine neue Meldungsart von selbst ein.
- Nicht mehr angebotene Wertarten tragen im Wertekatalog `nicht_angeboten` mit Begründung; Anlegen ergibt 409 mit dieser Begründung.

## Meldungskette (Überwachung)

- **Vertretung:** `PUT /api/v1/meldungen/regeln/{id}/vertretung` setzt je Überwachung Vertretung und Frist (300 bis 86400 s, Vorgabe 1800 s). Eine dringende Meldung, die nach der Frist niemand als gesehen markiert hat, geht einmal an die Vertretung (Anlass `vertretung`, Wege wie sonst, Ruhezeit und Stumm gelten, dringend durchbricht). Das Setzen schließt keine offene Meldung und beginnt keine neue Fassung der Regel.
- **Lauf:** `UeberwachungsLaeufer` prüft die Kundenbereiche in einem begrenzten Pool (`voltpilot.ueberwachung.parallel`, Vorgabe 3; der Hintergrund-Pool der Datenbank hat 4 Verbindungen, `DB_POOL_BACKGROUND_MAX_SIZE`). Ein scheiternder Kundenbereich hält die anderen nicht auf. Der Messwert `voltpilot_ueberwachung_rueckstand_s` speist die Alarmregel `VoltPilotUeberwachungHinterher` (ab 60 s; Vorschlag für gitops unter [docs/bewertung/vorschlaege/gitops](bewertung/vorschlaege/gitops/README.md)).
- **Beleg:** `GET /api/v1/meldungen/zustellung` liefert zusätzlich `empfaenger` je Meldung: Name, Art (`person`, `vertretung`, `installateur`, `extern`), `ich` und die Wege mit Zeit. Eine Adresse steht nie in der Antwort, eine freie Adresse hat keinen Namen.
- **Installateure:** `GET /regeln/{id}/installateure` nennt die Partner-Konten mit Installateur-Zugriff am Standort der Regel; `POST /regeln/{id}/externe-empfaenger` mit `{"installateur": "<id>"}` trägt sie als externen Empfänger ein, die Bestätigung per Link bleibt.

## Push-Ziele

Ein Push-Abo nimmt nur https-Endpunkte bekannter Push-Dienste an (Google, Mozilla, Apple, Windows), sonst antwortet das Anlegen mit 400.
Die Liste steht in `versand/webpush/PushZielPruefung.java`; sie gilt vor jedem Versand erneut, also auch für früher gespeicherte Abos.
Ein neuer Dienst oder Host muss dort ergänzt werden, sonst bekommen seine Geräte keine Meldungen.
Unbrauchbare Schlüssel (`p256dh`, `auth`) lehnt das Anlegen ebenfalls mit 400 ab; `versand/webpush/PushSchluessel.java` prüft sie auch vor jedem Versand.
Die Push-Probe antwortet nur mit den Codes `push_ziel_nicht_erlaubt`, `push_abo_abgelaufen`, `push_abgelehnt` und `push_nicht_erreichbar`; Einzelheiten stehen im Log der API.
`push_abo_abgelaufen` steht auch für unbrauchbare Schlüssel: in beiden Fällen hilft, Push auf dem Gerät neu einzuschalten.

Ein Versand-Takt trägt die Meldungen aller Kundenbereiche.
Ein Fehler trifft darum nur das eine Gerät oder Ziel, sonst höchstens die eine Meldung, und zählt dort als Versuch (höchstens drei).
Nur wenn sich ein Ergebnis nicht mehr verbuchen lässt, endet der Takt; die übrigen Meldungen folgen nach zwei Minuten (`VersandRepository.PACHT`).
