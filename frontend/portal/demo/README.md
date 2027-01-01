# Offene Demo

Das Portal als eigene statische Seite mit erfundenen Daten, ohne Anmeldung und ohne Frage nach Name oder E-Mail.
Sie ruft weder API noch Karten- oder andere fremde Dienste und steht auf `noindex`.
Die Demo ist noch nirgends veröffentlicht.

## Aufbau

- `demo/main.tsx` ist der eigene Einstieg, `vite.demo.config.ts` baut ihn nach `dist-demo/`.
- `src/demo/netz.ts` beantwortet alle API-Aufrufe im Browser; `src/demo/antworten/` liefert die Daten dazu.
- `src/demo/welten.ts` beschreibt die Kacheln und ihre Anlagen, die Namen sind in [NAMEN.md](../src/demo/NAMEN.md) geprüft.
- Schalter wirken nur im Speicher des Browsers, neu laden setzt alles zurück.
- Das Portal selbst enthält keine Demo-Daten.

## Einstiege

- `/` zeigt die erste Seite mit den Kacheln.
- `/?kachel=zuhause`, `betrieb`, `erzeuger` oder `viele` öffnet eine Kachel direkt.
- `/?kachel=viele&sicht=kunde` zeigt die Kundensicht mit einer Anlage.

Der Windpark ist nur überwachbar: Einspeisung, ihr Verlauf und die Meldung bei fehlenden Daten.
Gemessene Erzeugung, einzelne Windräder und Begrenzung zeigt die Demo erst, wenn das Portal sie an echter Technik kann.

## Prüfen

```sh
cd frontend/portal
npm run test:demo                 # jede Seite am Handy und am Computer
npx vitest run src/demo           # Rechte und Netz-Naht
(cd demo/server && go test ./...) # Zähler
```

Fragt eine neue Portalseite etwas, das die Demo nicht kennt, schlägt `test:demo` fehl und nennt den Aufruf.
Dann bekommt `src/demo/antworten/` die passende Antwort.

## Image und Zähler

`Dockerfile.demo` baut Seite und Server (`demo/server`) in ein Image, Bau-Kontext ist `frontend/portal`.

| Port | Zweck |
|---|---|
| 8080 | Seite, `POST /zaehlen`, `/healthz` |
| 9100 | `/metrics` für Grafana, nicht öffentlich weiterleiten |

Der Zähler hält nur die Summe je Kachel und Monat, ohne IP, Cookie, Kennung oder Zugriffsprotokoll.
Er behält 24 Monate in `/data/zaehler.json`.
Wer das Image betreibt, legt `/data` auf ein dauerhaftes Volume (Benutzer 10001) und betreibt genau eine Instanz.
Die Messgröße heißt `voltpilot_demo_kachel_aufrufe{kachel,monat}`.
