# PV-Befund v1

Der PV-Befund-Dienst der API bewertet alle 5 Minuten je PV-Einheit, ob sie liefert, was sie liefern müsste.
Er schreibt nur Befunde in die Tabelle `pv_befund`; eine Zeile gibt es nie für „in Ordnung".
Die Wertart-Leser `pv_befund` (Felder `liefert_nichts` und `unter_erwartung`) machen daraus die Meldungen `pv.wechselrichter_liefert_nichts` (Dringend) und `pv.unter_erwartung` (Warnung).
Die Regeln stehen in `PvBefundRegel.java`, ihre Vektoren in [pv-befund-vectors.json](pv-befund-vectors.json); `PvBefundRegelTest` liest die Datei.

## Wechselrichter liefert nichts

Ein Befund entsteht, wenn alle Bedingungen gelten:

1. Die Einheit liegt seit mindestens drei Fenstern (15 Minuten, Fenster = 5 Minuten) unter 1 % ihrer Nennleistung.
2. Die erwartete Leistung liegt in diesen Fenstern über 10 % der Nennleistung.
3. Mindestens eine andere Einheit liefert.

Die Erwartung ist in Stufe 1 der Median der spezifischen Leistung (kW je kWp) der anderen Einheiten mal die Nennleistung der eigenen.
Nach Stufe 2 kommt sie aus dem Satelliten.
Der Verlust in kWh ist die Summe aus (erwartet − gemessen) mal 5/60 über die Fenster des Ausfalls, seit `seit` über alle Tage.
Ein Lauf zählt nur die Nichts-Strecke seines Tages bis zu ihm (bis kurz nach Mitternacht die des alten Tages); was frühere Strecken desselben Befunds verloren, hält `verlust_frueher_kwh`.
Eine Strecke endet über Nacht und an Fenstern mit zu kleiner Erwartung (eine Wolke), der Befund bleibt dabei offen.
Beginnt die Strecke eines Laufs nach der letzten Bestätigung, ist sie neu: der bisherige `verlust_kwh` wird zu `verlust_frueher_kwh`, und `verlust_kwh` ist danach `verlust_frueher_kwh` plus der Verlust der neuen Strecke.
Fenster, die der Dienst nicht bewertet (Nacht, Frost, Datenlücke, zu kleine Erwartung), zählen nichts; der Verlust ist also eine Untergrenze.

Nie bewertet wird (Grund, in dieser Reihenfolge geprüft): `lage` (Lage der Anlage nicht „aktuell"; sie ist die einzige Quelle für den Datenstand), `nacht` (Sonne unter 5°), `wenig_sonne` (Strahlung unter 50 W/m², unbekannte Strahlung bewertet weiter), `abregelung` (geplante Abregelung in der letzten Stunde), `schnee` (Frost der letzten 12 Stunden bis 0,5 °C; der Wetterdienst liefert keinen Schnee), `datenluecke` (in den letzten drei Fenstern fehlt ein Wert), `maximum` (Wert bei mindestens 97 % des eigenen Tagesmaximums, Begrenzung am Maximum), `kein_vergleich` (keine andere Einheit), `wenig_erwartet` (die Einheit liegt in den letzten drei Fenstern unter 1 % der Nennleistung, aber in mindestens einem davon liegt die Erwartung bei höchstens 10 % oder fehlt: Abend, Morgen, Wolken oder eine ganz dunkle Anlage).
Ein offener Befund endet nur auf einen Beleg, nie nach Zeit:
ein bewerteter Lauf ohne Nichts-Strecke, in dem die Einheit in mindestens einem der letzten drei Fenster selbst mindestens 1 % der Nennleistung misst, der Wert am eigenen Tagesmaximum (`maximum`) oder Strom, den die Einheit selbst misst (`liefert_wieder`: in jedem der letzten drei Fenster mindestens 1 % der Nennleistung).
Die letzten beiden Belege gelten auch in einem sonst nicht bewerteten Lauf, denn Frost, Abregelung, ein fehlender Vergleich oder eine zu kleine Erwartung verhindern nur das Urteil über „nichts".
Sonst lässt ein nicht bewerteter Lauf einen offenen Befund unverändert, gleich wie lange; Nacht, Datenlücke, eine nicht aktuelle Lage oder eine Erwartung, die am Abend unter 10 % der Nennleistung sinkt, beenden ihn nie.

## Einheit liegt unter der Erwartung

Der Dienst fragt in der ersten Viertelstunde jeder Stunde den Anlagen-Check.
Zustand `weniger` öffnet den Befund, `wie_erwartet` erledigt ihn, `fehlt` und `offen` bewerten nichts und lassen einen offenen Befund stehen.
Der Verlust ist `max(0, erwartet − gemessen)` in kWh, `null` ohne beide Zahlen.
Schwellen und Fenster bestimmt der Anlagen-Check, nicht dieser Dienst.

## Euro

Der Verlust in Euro ist der Verlust in kWh (bei „liefert nichts" also seit Beginn) mal der Wert je erzeugter kWh der letzten 30 Tage aus der Erlös-Grundlage (`EarningsRepository.aggregateForSite`: Einspeiseerlös plus Eigenverbrauchswert durch eingespeiste plus selbst verbrauchte kWh).
Ohne bepreiste Tage bleibt der Wert `null`; unbekannt ist nicht 0 €.

## Tabelle und Route

`pv_befund` gehört dem Mandanten (Rechte für die App-Rolle, RLS und `FORCE ROW LEVEL SECURITY`).
Je Anlage, Art und Einheit gibt es höchstens einen offenen Befund.
`GET /api/v1/sites/{siteId}/pv-befunde` liefert die offenen Befunde für die Cockpit-Kachel, gleich wann zuletzt bestätigt; eine fremde Anlage ist 404.
`verlustKwh` ist der Verlust seit `seit`.
Die Kachel nennt bei „liefert nichts" den Tag des Beginns, wenn er vor heute liegt („Seit gestern, 14:00 Uhr.", „Seit dem 6.11., 14:00 Uhr.", in einem anderen Jahr mit Jahr), und den Verlust dann „Bisher" statt „Heute".

## Meldung

Der Leser meldet jeden offenen Befund seiner Art, gleich wann der Dienst ihn zuletzt bestätigt hat.
`ok` sagt er nur, wenn kein Befund offen ist und die Lage „aktuell" ist; sonst ist der Wert unbekannt.
Unbekannt hält eine ausgelöste Meldung und löst nie eine aus, wie bei Erzeuger, Direktvermarktung und Gerätemeldungen.
Eine Meldung entwarnt also erst, wenn der Dienst den Befund auf einen Beleg geschlossen hat und die Lage aktuell ist.
Der Satz der Meldung „liefert nichts" nennt den Beginn immer mit Tag („seit dem 21.6., 10:30 Uhr", in einem anderen Jahr als dem des Lesens mit Jahr), auch am selben Tag: die Überwachung schreibt den Satz beim Auslösen fest, und Erinnerung und Tageszusammenfassung lesen ihn an späteren Tagen wieder vor.
Sein „Bisher fehlen etwa" ist der Verlust seit Beginn.
Die Meldung verlinkt die Geräteseite der Box der Anlage, denn die Messreihe einer Einheit ist keine Gerätekennung des Portals.
