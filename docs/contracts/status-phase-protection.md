# Herzschlag: Block `phase_protection`

Die Box meldet im status-Herzschlag, was der Phasenschutz am Hausanschluss tut, und je Tag den höchsten Bezugsstrom je Phase.
Der Schalter kommt als `main_fuse_a` im [Lade-Konfigurationsdokument](mqtt-charging-config.schema.json).
Beispiele für beide Seiten stehen in [status-phase-protection-vectors.json](status-phase-protection-vectors.json).

Der Block fehlt, solange die Box keinen Zähler mit Werten je Phase hat und der Schalter aus ist.
Eine ältere Box sendet ihn nie; ob eine Box den Phasenschutz kann, sagt das Wort `phasenschutz` in [`supports[]`](v2/edge-supports.md).
Er folgt in jedem Herzschlag, nicht nur bei Änderung.
Alle Listen sind L1, L2, L3 in Ampere.
**Ein fehlendes Feld ist unbekannt und nie 0.**

| Feld | Bedeutung |
|---|---|
| `state` | `aus`, `aktiv`, `wird_geprueft` (wird beim nächsten Laden geprüft), `nur_summe` (der Zähler misst nur die Summe), `wallbox_ohne_phasenwerte`, `klemme_verkehrt` |
| `fuse_a` | Hauptsicherung in Kraft; fehlt bei `aus` |
| `reversed_phases` | Phasen, deren Klemme verkehrt herum sitzt (1 bis 3) |
| `grid_a` | Netzstrom mit Vorzeichen, positiv ist Bezug; nur solange frisch |
| `house_a` | Netzstrom ohne die Ladepunkte; fehlt, solange die Hausphase eines ladenden Autos unbekannt ist |
| `car_a` | Ladestrom auf den Hausphasen; fehlt wie `house_a` |
| `free_a` | ganze Ampere, die dem Laden bleiben; nur bei `aktiv` |
| `stage` | Alter der Grundlage von `free_a`: `gemessen`, `haelt`, `zieht_zusammen`, `sicherheitswert` |
| `limiting_phase` | Phase (1 bis 3), die gerade einen Ladepunkt bremst |
| `assignments` | erkannte Hausphasen je Ladepunkt; `key` ist `<charge_point_id>#<connector_id>` oder `wallbox/<entity_id>` |
| `peak`, `previous_peak` | höchster Bezugsstrom je Phase eines Tages (`day` in Europe/Berlin), auch bei ausgeschaltetem Schutz; eine Phase ohne Wert ist `null` |

## Die Regel in Kürze

Hausstrom je Phase ist der Netzstrom ohne den Ladestrom, zeitgleich gepaart.
Ein Stecker, der ohne bestätigten Ladevorgang lädt, zählt als Hausstrom.
Der höchste je gemessene Hausstrom steigt nur, wenn jeder Ladepunkt bekannt ist.
Frei sind 90 % der Sicherung minus der höchste Hausstrom der letzten 60 s, in ganzen Ampere, unter 6 A Pause.
Die Grenze senkt nur: Anschlussgrenze, Schaltschrank-Grenzen, § 14a und Quellenwahl gelten daneben, die strengste gewinnt.
Aktiv ist sie erst, wenn jede genutzte Phase beim Ladestart um den Ladestrom stieg.
Verglichen wird mit einem Messwert, der mindestens 15 s vor der ersten Meldung des Ladepunkts liegt, weil der Zähler das Auto früher sieht als der Ladepunkt.
Solange die Hausphase eines ein- oder zweiphasig ladenden Autos unbekannt ist, zählt die vollste Phase.
Sinkt eine schon bewiesene Phase beim Ladestart, gilt zunächst der Wert ohne Zähler, mindestens aber 6 A, soweit die Messung sie hergibt; erst ein zweiter Ladestart mit demselben Bild meldet `klemme_verkehrt`.
Bleibt der Zähler aus, gelten die Stufen 30 s, 90 s und 5 min bis auf 90 % minus den höchsten je gemessenen Hausstrom der Phase.
Derselbe Wert deckelt das feste Profil jeder Ladesäule.
Als höchster Hausstrom zählt nur, was mindestens 30 s anliegt, weil der Zähler ein ladendes Auto vor dem Ladepunkt sieht.
Meldet ein Ladepunkt, dass er zu laden beginnt, zählen die Zählerwerte der letzten 15 s aus demselben Grund nicht als Hausstrom.
Lässt die Box eine go-e wieder starten, wertet sie höchstens 15 s lang keine Zählerwerte, solange die go-e noch 0 A meldet.
Bleibt der Messwert einer go-e aus, die die Box noch steuert, behält sie höchstens ihre letzte Vorgabe und schaltet nicht auf mehr Phasen; lud sie dabei, altert der freie Wert wie beim stummen Zähler.
Das endet erst, wenn eine Verteilung mit dem wieder frischen Messwert neue Grenzen gesetzt hat.

Den Netzstrom je Phase liefern Shelly Pro 3EM (Rolle Netz), SMA Energy Meter und Sunny Home Manager (Rolle Netz), ein Netzzähler mit Geräteprofil, Deye `hybrid_3p`, der Huawei Smart Power Sensor (dreiphasig), der KOSTAL Energiezähler am PLENTICORE, der Fronius-Zähler am Einspeisepunkt und SunSpec-Zählermodelle mit drei Phasen (203, 204, 213); den Ladestrom liefert OCPP `Current.Import` je Phase.
Beim KOSTAL zählen die Phasen erst, wenn in der Box eingestellt ist, dass der Zähler am Netzanschlusspunkt sitzt (`primary_meter_location`): in der Einbaulage „Hausverbrauch“ misst er ohne den Wechselrichter, und kein Register nennt die Lage.
Bei Huawei, KOSTAL, Fronius und SunSpec muss die Summe der Phasenleistungen zur Gesamtleistung desselben Zählers passen (höchstens 200 W oder 5 % daneben), sonst gelten die Werte je Phase als unbekannt.
Die Registerlagen und ihre Herstellerunterlagen stehen im [Messpunktkatalog](../../catalog/measurement-points/README.md) in den Familien `*_netzanschluss`; SunSpec steht in den SunSpec-Modellen.
Eine über ihre HTTP-API gesteuerte go-e liefert die Werte je Phase aus `nrg`.
Solange die Hauptsicherung eingetragen ist, gilt ihre eigene Messung, und der Phasenschutz bremst sie.
Die Docker-Box liest keine Phasenwerte, meldet bei eingeschaltetem Schalter `nur_summe` und nie das Wort `phasenschutz`; ihr `nur_summe` sagt deshalb nichts über den Zähler.
Auf Edge Light und Edge Industrie zählt ein Netzzähler mit Geräteprofil nur, wenn Strom und Leistung aller drei Phasen und die Gesamtleistung aus derselben Leserunde stammen und die Phasen zur Gesamtleistung passen (höchstens 200 W oder 5 % daneben).

## Was die Cloud damit macht

Die API speichert den letzten Block je Box; ein voller Herzschlag (mit `control_source`) ohne Block oder mit unbekanntem Zustand entfernt ihn.
Die Tageshöchstwerte aus `peak` und `previous_peak` bleiben je Tag und Phase gespeichert, ein niedrigerer Wert senkt nichts.
Gelesen wird beides über `GET /api/v1/sites/{siteId}/phase-protection`, geschrieben werden Schalter und Hauptsicherung über `PUT /api/v1/sites/{siteId}/charging-frame`.
