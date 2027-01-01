# Wallboxen nach Marke

Unter „Gerät hinzufügen“ › „Laden“ wählt man erst die Marke, dann das Modell.
Die Marken, Modelle und die kurzen Anleitungen stehen in `frontend/portal/src/wallboxMarken.ts`.

- Ein Modell mit OCPP 1.6 führt mit seiner Anleitung in den Anbinde-Assistenten.
- Ein Modell ohne OCPP ist nicht wählbar und sagt „Ohne OCPP: geht noch nicht“.
  Wählbar wird es erst, wenn es ein Datenblatt gibt, mit dem die Box es ansprechen kann.
- Jede Anleitung nennt ihre Herstellerunterlage mit Link, Fassung und Seite. Keine Unterlage wird ins Repository kopiert.
- Was eine Unterlage nicht sagt, steht in der Anleitung nicht als Behauptung.

## Nachweisliste der Ladegrenzen

`frontend/portal/src/wallboxNachweise.ts` hält je Modell fest, ob am echten Gerät belegt ist, dass die Wallbox die
vorgegebene Ladegrenze einhält. Sie ist leer.

Ein Eintrag braucht das Modell (`WallboxModell.id`), das Datum, die Firmware des Geräts und den Ort des Belegs
(Messprotokoll mit vorgegebener Grenze und gemessener Leistung). Ein Simulator oder eine Herstellerunterlage zählt nicht.

Unabhängig davon prüft die Box jede OCPP-Wallbox im Betrieb:
[`limit_ignored`](contracts/ocpp-chargers-gruende.md).
