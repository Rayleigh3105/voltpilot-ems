# Modul-Katalog

Jeder Kunde hat eine Basis (Zuhause oder Industrie) und bucht Module dazu.
Der Katalog `modul-katalog.json` ist der Vertrag dafür.
Er nennt die Basen, die zehn Module mit Abhängigkeit (`braucht`), Zielgruppe (`fuer`) und Reifegrad (`fertig`), und ordnet jedes der 87 Rechte der [Rechte-Matrix](rechte-matrix.json) und jede der 11 Anwendungen aus `anwendungen/catalog.json` genau einer Stelle zu.

## Regeln

- **Basis:** folgt aus `tenant.segment` (`B2C` ist Zuhause, `CI` ist Industrie) und wird nie gespeichert. Ein unbekanntes Segment hat keine Basis.
- **Zuordnung:** `basis` (in jeder Basis), `immer` (nie an ein Paket gebunden), `nach-ziel` (hängt am Ziel der Steuerung, siehe `nach_ziel_regel`), `plattform` (nur VoltPilot-Betrieb) oder eine Modul-Kennung. Nur Anwendungen kennen zusätzlich `nicht-angeboten`.
- **Buchbar** ist ein Modul, wenn es `fertig` ist, für die Basis gedacht ist, noch nicht gebucht ist und alle seine `braucht` gebucht sind. Nicht fertige Module sind weder buchbar noch angeboten.
- **Buchung:** Tabelle `tenant_modul`, eine Zeile je Buchungszeitraum. `endet_am` ist der letzte Tag, an dem das Modul gilt; Zeiträume desselben Kunden und Moduls überschneiden sich nie. Eine Neubuchung ist eine neue Zeile, so bleibt der Verlauf. Der Kunde liest nur eigene Zeilen, gebucht wird nur von VoltPilot.
- **Schalter:** `voltpilot.module.durchsetzung` (`VOLTPILOT_MODULE_DURCHSETZUNG`, Vorgabe aus). Solange er aus ist, sieht und darf jeder Kunde, was er vor den Modulen sah und durfte. `GET /api/v1/tenant-context` meldet `basis`, `durchsetzung`, `gebuchteModule` und `buchbareModule` unabhängig vom Schalter.
- Das alte Feld `tenant.plan` hat keine Wirkung auf Module.

## Drei Dateien, byte-gleich

`docs/contracts/v2/modul-katalog.json` (Vertrag), `services/api/src/main/resources/modul/modul-katalog.json` (Server), `frontend/portal/src/modul-katalog.json` (Portal-Image ohne `docs/`).
`ModulKatalogTest` und `modulKatalog.sync.test.ts` halten sie gleich und prüfen, dass jedes Recht und jede Anwendung genau einmal vorkommt.
Neues Recht oder neue Anwendung: Eintrag im Katalog zusammen mit der Quelle ergänzen, sonst brechen beide Tests.
