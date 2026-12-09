# Firstmate-Leserolle (`firstmate-lesen`)

Firstmate ist der Wartungsagent des Betreibers auf der Firstmate-VM.
Für seine Wartungs-Checks liest er Portal-Daten über alle Mandanten: meldet eine Box ihr zugewiesenes Release, liefert sie Werte, wie steht die Fernwartung, dazu Diagnose, Verlauf, Erträge, Prognosen und Regel-Ereignisse.
Bis zu dieser Rolle brauchte das die Admin-Anmeldung des Betreibers mit einem alle 12 Stunden erneuerten Passwort-Grant; jetzt hat Firstmate ein eigenes technisches Konto nach dem Muster der übrigen Dienstkonten (Tunnel-Dienst, Werkstatt-Dienst, Release-Publisher).

## Wie die Rolle wirkt

Der vertrauliche Keycloak-Client `voltpilot-firstmate` (nur Client Credentials, kein Login, kein Passwort-Grant) hat ein Servicekonto mit genau einer Realm-Rolle: `firstmate-lesen`.
Die Rechte der Rolle schneidet zentral `FirstmateLeseFilter` in der API, nicht eine Annotation je Route:

1. Nur GET: jede andere Methode ist 403 (`firstmate_nur_lesen`), bevor ein Controller sie sieht.
2. Keine Geheimnis-Route: GET-Routen, deren Antwort Geheimnisse oder Zugangsdaten trägt oder die beim Lesen etwas schalten, sind 403 (`firstmate_geheimnis_route`); die Liste steht in `FirstmateLeseFilter.GEHEIMNIS_ROUTEN`.
   Gesperrt sind das Werkstatt-Register (`/api/v1/admin/werkstatt/boxen**`, age-verschlüsselte Box-Passwörter in den Abnahmen), der Gesamtabzug (`/api/v1/unternehmen/abzug`, Webhook-Geheimnis und Push-Abo-Schlüssel im ZIP, schreibt beim Abruf), die eigenen Zustellwege (`/api/v1/zustellwege**`, Push-Endpunkte und Webhook-URLs mit eingebetteten Geheimnissen, `GET /bestaetigen` schaltet) und die Token-GETs der externen Meldungs-Empfänger (`/api/v1/meldungen/externe-empfaenger/bestaetigen|abbestellen`).
3. Sonst läuft die Anfrage mit der Lesesicht des Portal-Admins weiter: `X-Tenant-Id` wählt den Kundenbereich wie am Mandanten-Umschalter, und die GET-Routen des Admin-Baums antworten wie dem Portal-Admin.

Die Dienst-Bäume `/api/v1/fernwartung/**` (Schlüsselausgabe der Fernwartung) und `/api/v1/werkstatt-dienst/**` (Einmal-Codes der Werkstatt) bleiben zusätzlich durch ihre eigenen Rollen in `SecurityConfig` gesperrt.
Geprüft wird das alles in `FirstmateLeserolleApiTest`.

## Abschalten

In Keycloak den Client `voltpilot-firstmate` deaktivieren (Clients → `voltpilot-firstmate` → Enabled aus).
Laufende Tokens verfallen spätestens nach der Token-Lebensdauer von 900 Sekunden; neue gibt es nicht mehr.

## Einrichtung auf einem bestehenden Realm

Der Realm-Import legt Rolle und Client nur in einem **neuen** Realm an; auf dem Live-Realm sind sie einmal von Hand anzulegen (wie bei `partner`, Tunnel- und Werkstatt-Dienst).

1. Realm `voltpilot` → Realm roles → Create role → Name `firstmate-lesen`, Beschreibung aus [`infra/prod/keycloak/voltpilot-realm.json`](../infra/prod/keycloak/voltpilot-realm.json).
2. Clients → Create client → Client ID `voltpilot-firstmate`, Client authentication **an** (vertraulich), Standard flow **aus**, Direct access grants **aus**, Service accounts roles **an**.
3. Clients → `voltpilot-firstmate` → Service account roles → Assign role → `firstmate-lesen`.
4. Clients → `voltpilot-firstmate` → Credentials → Client Secret kopieren.
5. Auf der Firstmate-VM das Secret verdeckt einlesen und mit Rechten 600 ablegen:

```sh
( umask 077; IFS= read -rs -p 'Client-Secret: ' S; printf '%s' "$S" \
  > /home/mamotec/firstmate/config/portal-firstmate-client.secret ); echo
```

Der Token-Abruf (Client-Credentials-Grant, ohne Secret im Prozess-Argument sichtbar zu lassen, über `--data-urlencode` aus der Datei):

```sh
curl -s https://<keycloak>/realms/voltpilot/protocol/openid-connect/token \
  -d grant_type=client_credentials -d client_id=voltpilot-firstmate \
  --data-urlencode "client_secret@/home/mamotec/firstmate/config/portal-firstmate-client.secret"
```

Die Antwort trägt `access_token` (900 Sekunden gültig); jede API-Anfrage sendet ihn als `Authorization: Bearer <token>`, Kundenrouten zusätzlich `X-Tenant-Id: <Mandanten-UUID>`.
