# AP-13 IP-14: Bestandsaufnahmen

Bezugsstand: **84f8307ffbd668cf5dcd0cbb1f4ebfedf84062a3**, 15.09.2026, der Konzeptstand aus AP-13 §8.4
vor dem ersten AP-13-Paket (`7d072aaf`). Die Paketbasis `35e5c54e` enthält bereits IP-1–IP-13 und ist deshalb
kein Aufnahme-Stand. `package.json` und Lockdatei sind zwischen Bezugsstand und Paketbasis identisch.

Die elf HTML-Dateien wurden mit denselben Testfällen und Fixtures auf einem frischen `git archive` des
Bezugsstands erzeugt. Keine Wörter, Zahlen, CSS-Klassen oder Attribute werden aus dem HTML entfernt oder
normalisiert. Feste Uhr und feste Telemetrie-Zeitpunkte gehören zu den Testeingaben, nicht zur Ausgabe.
Die Fixtures stammen aus den vorhandenen Bestands-Komponententests; keine neue Beispiel-Fachrechnung.

| Aufnahme | Testdatei in `src/` |
|---|---|
| Cockpit | `pages/AnlagenPage.test.tsx` |
| Verlauf Messwerte | `pages/HistorieWelten.test.tsx` |
| Verlauf Erlöse | `pages/ErloeseSeite.test.tsx` (bis zum Nachzug main 8b8b6a03b: `pages/ErloeseKarten.test.tsx`) |
| Verlauf Ladevorgänge | `pages/LadevorgaengeSection.test.tsx` |
| Verlauf Lastspitzen | `pages/LastspitzenSection.test.tsx` |
| Verlauf Marktpreise | `pages/VerlaufChrome.test.tsx` |
| Verlauf Prognosequalität | `pages/PrognoseSchalter.test.tsx` |
| Portfolio Messwerte/Erlöse | `pages/PortfolioWelten.test.tsx` |
| Portfolio Übersicht | `components/PortfolioCockpit.test.tsx` |
| Geräteseite | `pages/GeraetSeiteSection.test.tsx` |

**Nachgezogener main-Bestand an der Geräteseite:** `geraeteseite.html` enthält seit
dem Merge von [PV-Einstieg ohne PV-Aspekt](https://git.tecmaxx.de/mamotec/voltpilot-ems/pulls/810)
zusätzlich die Karte „PV-Produktion dieses Geräts“. Die Hybrid-Fixture meldet Solarstrom,
hat aber keinen PV-Aspekt. Der ausgelieferte main-Fix zeigt die Karte dann an der Speicher-Entität;
auf dem ursprünglichen UEMS-Bezugsstand fehlte dieser Fix noch. Diese eine Aufnahme wurde auf
`0881ef92` (UEMS) plus `e3f000a2` (main) neu erzeugt. Der Vergleich belegt ausschließlich
die eingefügte PV-Karte; der übrige HTML-Inhalt und die zehn anderen Aufnahmen sind bytegleich
zum ursprünglichen Bezugsstand. Dies ist ein Nachzug ausgelieferten Verhaltens, keine AP-13-Änderung.

**H-7 (E9/E10, entschieden 16.09.2026):** Die Geräteaufnahme ersetzt die bisherige
PV-Karte durch „Summenwerte dieses Geräts“. Der neue API-Leseweg ist in der Fixture
explizit leer; Anlegen und Protokoll sind nach den wirksamen Rechten sichtbar. Das
ist die beschlossene Änderung dieser Fläche, keine Neuaufnahme anderer Zahlen.

**Text-Runde Kunde (fm/vp-ux-text-kunde, 13.11.2026):** `verlauf-ladevorgaenge.html` trägt in der Karte „Weitere Säule anbinden“ die beiden gekürzten Sätze aus `ladepunkte.ts` (`ANBINDEN_EINSTIEG`, `ANBINDEN_ALLOWLIST`).
Der Wortvergleich der Aufnahme zeigt nur diese zwei Sätze; alle übrigen Bytes, Zahlen und Klassen sind unverändert.

**Sortierung der Anlagen (Großanlagen-Vergleich):** `portfolio-uebersicht.html` trägt im Block „Ihre Anlagen“ zusätzlich den Umschalter „Wie bisher / Schlechteste Erwartung zuerst“ (`vp-erwsort`).
Der Vergleich der Aufnahme zeigt nur diese eingefügte Umschaltergruppe; nichts wurde entfernt oder geändert.
Das ist eine beschlossene Kürzung sichtbaren Texts, keine Neuaufnahme anderer Zahlen.

**Abrechnung prüfen (fm/vp-pk-abrechnung, 14.11.2026, Bedienkonzept vp-privatkunde-bedienkonzept BK-8 = A):** `verlauf-messwerte.html`
trägt in der Zeitleiste einen fünften Abschnitt `<button role="tab" …>Zeitraum</button>` hinter „Jahr“. Der Wortvergleich
der Aufnahme zeigt nur diesen Knopf; alle übrigen Bytes, Zahlen und Klassen sind unverändert. Das ist die beschlossene
Erweiterung der Fläche, keine Neuaufnahme anderer Zahlen.

**Nachzug main 8b8b6a03b (26.09.2026, echter Merge `main` → `uems`, Paket `vp-uems-nachzug-main-0926`):**
main hat mehrere der aufgenommenen Flächen ausgeliefert neu gebaut. Die betroffenen Aufnahmen folgen der
ausgelieferten Fläche; jede ist **nicht** per `--update` am Merge-Baum entstanden, sondern auf einem frischen
`git archive origin/main` (8b8b6a03b) mit denselben Testfällen (`--root <Archiv>/frontend/portal --no-cache`,
Abhängigkeiten identisch). Der Merge-Baum rendert danach jede davon **bytegleich** zum ausgelieferten main-Stand —
ein Kunde ohne Messfunktion sieht dort genau das, was live ist; die UEMS-Teile (Rechte-Hebel, Vorschlagskarte nur
mit Recht) ändern daran kein Byte.

| Aufnahme | ausgelieferter main-Commit | Unterschied zum bisherigen Bezugsstand |
|---|---|---|
| `cockpit.html` | a29eaae96, feae7a90a, 1512e5e75 | genau drei Stellen: „Stand gerade eben“, `data-count` am Kachelraster, Netz-Zeile mit Worten |
| `geraeteseite.html` | d1b97ac39, 41ed67c26 | Geräteseite „ein Blick, eine Antwort“ (Kern statt Rahmen), Reiter „Aufbau“ |
| `portfolio-uebersicht.html` | d1d67b97e, 00ad1d281 | eine Übersicht in vier Blöcken für jede Betriebsart |
| `portfolio-messwerte.html`, `portfolio-erloese.html` | 3e95cc604 | Welten „Energie“ und „Erlöse“ im Rahmen der Anlagen-Seiten |
| `verlauf-messwerte.html` | 763b87f39 | Verlauf › Energie |
| `verlauf-erloese.html` | a32805fc8 | Erlöse als Abrechnung; der Fall steht jetzt in `pages/ErloeseSeite.test.tsx` (main hat `ErloeseKarten.test.tsx` gelöscht) |
| `verlauf-prognose.html` | 41ed67c26 (E6 = A) | Prognosen als Werkzeug für VoltPilot |

In `uemsBestandsschutz.test.tsx` gilt dasselbe: der Verlauf-Snapshot heißt jetzt „Verlauf-Reiter wie ausgeliefert
(main 8b8b6a03b)“ mit drei Reitern (Energie · Erlöse · Messwerte, 763b87f39; Preise und Wetter beim Fahrplan) und
stammt aus dem main-Archiv. Die drei Portfolio-Reiter-Snapshots tragen ausschließlich das neue Wort „Energie“ statt
„Messwerte“ (`PORTFOLIO_WELT_PAGES`, 3e95cc604) — von Hand fortgeschrieben, weil der UEMS-Reiter „Standorte“ auf
main nicht existiert; jede andere Abweichung bleibt rot. `diagramme.json` trägt für `ScheduleChart.tsx` den Hash der
main-Datei (39f074e04 ff., Tagesbild) und führt `components/Tagesbild.tsx` nicht mehr, weil main sie gelöscht hat
(a32805fc8). Die übrigen Aufnahmen (`verlauf-ladevorgaenge`, `verlauf-lastspitzen`, `verlauf-marktpreise`) und
die O18-/`startEbene`-Snapshots bleiben am Bezugsstand 84f8307f.

**Nachzug main 308a5cc91 (04.10.2026, Steuerung neu, Paket `vp-uems-nachzug-main-1a`):** `cockpit.html` folgt dem
Cockpit-Raster von main (1fec2bc1c, 2e655d20e, bf02b8c20) und dem Leitungsplan (ad5210427). Seit dem Nachzug a68f93d20
lud die Energie-Bühne als eigenes Stück nach, und der Fall fotografierte ihren Platzhalter `vp-eb-warten` — rot auf
`uems`. Der Fall wartet jetzt, bis die Bühne steht. Die Aufnahme ist auf einem frischen `git archive origin/main`
(308a5cc91) mit demselben Testfall entstanden (`--root <Archiv>/frontend/portal --no-cache`, Abhängigkeiten
identisch); der Merge-Baum rendert sie **bytegleich** (21 496 Bytes) — Geld-Regel und `CockpitMessstellenWeg` ändern
für eine Anlage ohne Messfunktion kein Byte.

**Alerting Scheibe 2 (15.10.2026, Konzept `vp-alerting-konzept-m1` §6.3/§6.8, „Überwachen" am Wert):**
`cockpit.html` bekommt an den vier Live-Kreisen von „Dieser Moment" (PV, Verbrauch, Speicher, Netz) je ein Menü ⋯
(`RowMenu`, Eintrag „Überwachen") - dieselbe Fläche, über die diese Scheibe den vollen Weg „Vom Wert zur fertigen
Regel: drei Taps" baut (`UeberwachenBlatt.tsx`, `EnergieBuehne.tsx`). Die Aufnahme ist mit `vitest -u` gegen den
aktuellen Produktstand neu geschrieben (keine Reko aus einem historischen Archiv, anders als die main-Nachzüge
oben) - das ist die bewusste, im Konzept beschriebene Änderung dieser Fläche, keine gefundene Abweichung: `git diff
--stat` zeigt nur `cockpit.html` mit genau den neuen Menü-Knöpfen (die Fixture ist eine Zeile; kein anderes Byte
änderte sich). Die Marke „überwacht" selbst erscheint in dieser Aufnahme nicht (die Fixture-Anlage hat noch keine
aktive Überwachung) - ein Folgefall dafür ist nicht Teil dieser Bestandsschutz-Aufnahme.

**Konzept b1, Teil 1 (20.10.2026, Kopf und Tagesleiste der Bühne):** `cockpit.html` folgt der beschlossenen
Änderung der Bühne: die Marke steht hinter dem Umschalter (Raster mit festen Plätzen, der Platzhalter
`vp-eb-sp` entfällt), „Tag abspielen“ und der Hinweissatz unter der Tagesleiste entfallen, an ihrer Stelle stehen
die Knöpfe ‹ › („Eine Viertelstunde früher/später“). Neu geschrieben mit `vitest -u` am Produktstand wie bei
Alerting Scheibe 2; der Token-Vergleich zeigt genau diese drei Stellen, kein anderes Byte.

**Konzept b1, Teil 2 (20.10.2026, „Überwachen“ nur unter Meldungen, Entscheide E1/E3):** `cockpit.html` verliert
den Werteblock „Dieser Moment“ in der rechten Spalte (`vp-hero-moment` mit den vier Werten und ihren Menüs ⋯
„Werkzeuge: …“, die Alerting Scheibe 2 oben hinzugefügt hatte). Die Leitkachel bleibt. Neu geschrieben mit
`vitest -u` am Produktstand; der Token-Vergleich zeigt genau diesen einen entfernten Block, kein anderes Byte.

**Ereignisse am Diagramm (20.10.2026, Konzept `vp-verlauf-ereignisse-k1`, „Spur + Chronik am Diagramm"):**
`verlauf-messwerte.html` bekommt genau zwei Hüllen und sonst kein Byte: `<div class="vp-vr-col">` um die
Diagramm-Karte (die Ereignis-Karte steht in derselben linken Spalte direkt darunter) und
`<div class="vp-vr-spurrahmen">` um das Diagramm (die Ereignis-Spur unter der Achse). Die Fixture dieses Falls trägt
keine Ereignisse, darum erscheinen weder Spur noch Karte. Die Aufnahme ist mit `vitest -u` gegen den aktuellen
Produktstand neu geschrieben - die beschlossene Änderung dieser Fläche; ein Zeichenvergleich alt/neu zeigt nur die
vier eingefügten Tag-Stücke. `HistoryChart.tsx` bleibt bytegleich (`diagramme.json`); sein Feld `info.farbe` trägt
seither den Bereich der Art.

**Preise und Wetter, Fassung 3 (20.10.2026, Konzept `vp-preise-wetter-konzept-f3`, Entscheide E1–E8 = A):**
`verlauf-marktpreise.html` zeigt die neu gebaute Preis-Seite: die Antwort zuerst (Börsenpreis jetzt mit einer
Nachkommastelle, Stufe im Vergleich der kommenden Stunden, „noch bis"), das Bild mit Jetzt-Linie (in jsdom ohne
Breite, also ohne SVG) und die Zeilen Rückblick, Fahrplan und Börsenpreis. Weg sind die Zeitleiste über der
Antwort (E3: Woche, Monat, Jahr wohnen im Rückblick-Blatt), das Statement „Günstig · gute Zeit zum Laden" nach
festen Schwellen, die fünf Kennzahl-Zeilen, das Profi-Detail auf der Fläche (jetzt im Erklär-Blatt) und der
Fuß-Aufklapper (sein Lead-Satz steht wörtlich im Erklär-Blatt). Die Aufnahme ist mit `vitest -u` gegen den
aktuellen Produktstand neu geschrieben - die bewusste, im Konzept beschlossene Änderung dieser Fläche, keine
gefundene Abweichung; `git diff --stat` zeigt unter den Aufnahmen nur `verlauf-marktpreise.html`.
`PriceHistoryChart.tsx` (in `diagramme.json`) ist unverändert: er zeichnet weiter die Kurve des Rückblicks.

`uemsBestandsschutz.test.tsx` ergänzt neun Snapshots: vier O18-Fälle, sechs Verlauf-Reiter in einem Snapshot,
drei Portfolio-Reiter und die `startEbene`-Matrix (64 Eingaben). Die fünf in den Bestands-Tests gestubbten
Canvas-/Diagrammkomponenten schützt zusätzlich `diagramme.json` mit SHA-256 des Bezugsstands.
Damit sind HTML und unveränderte Diagrammquellen geprüft; dies ist keine Pixelaufnahme eines Browsers.

**Ein Ort fürs Laden, Scheibe 3 (27.10.2026, Konzept `vp-wallbox-einbindung-konzept`, „Ladesäule anbinden“ führt in den Aufbau):**
`verlauf-ladevorgaenge.html` ändert genau eine Stelle: der Knopf „Ladesäule anbinden“ im Kasten „Weitere Säule
anbinden“ ist kein `<button>` mehr, der einen eigenen Drawer öffnet, sondern ein Link auf den Aufbau derselben
Anlage (`aufbauHash(site.id, 'geraet')`, `href="#/anlage/s-lade/modell?neu=geraet"`) - derselbe Ort, an dem auch
eine Anlage oder eine Box entsteht (Hausregel „Ein Ort zum Anlegen“). Die zugehörige `LadesaeuleAnbindenDrawer`-
Komponente ist entfallen; ihr Formular-Körper `LadesaeuleAnbinden` lebt unverändert im Aufbau-Fluss
(`AnlegenFlow.tsx`) weiter. Neu geschrieben mit `vitest -u` gegen den aktuellen Produktstand - die bewusste, von
firstmate beauftragte Änderung dieser Fläche; der Zeichenvergleich alt/neu zeigt nur das eine getauschte Element.

**Der Fluss geht auf (07.11.2026, Schramm „Zuhause“, `flussBilanz.ts`):** `cockpit.html` ändert genau den Satz der
Bühne. Die Fixture zeigt keinen PV-Knoten (Erzeugung 0), Einspeisung 2,1 kW, Laden 1,2 kW und 1,1 kW Verbrauch aus
dem Schnappschuss; die vier Werte gehen um 4,4 kW nicht auf. Statt „Netzbezug 0,0 kW. Der Speicher lädt mit
1,2 kW nach.“ sagt der Satz jetzt, dass die Werte nicht zusammenpassen, mit beiden Seiten. Das ist die von firstmate
beauftragte Änderung („sagt es, statt widersprüchliche Zahlen zu zeigen“), keine gefundene Abweichung. Neu
geschrieben mit `vitest -u` am Produktstand; der Token-Vergleich alt/neu zeigt nur diesen einen Satz
(19 295 → 19 400 Bytes), kein anderes Byte.

**Fahrplan per Tastatur (07.11.2026, Wartung Barrierefreiheit `vp-wartung-a11y-w1`, WCAG 2.1.1):**
`ScheduleChart.tsx` hat in `diagramme.json` einen neuen Hash.
Die Slot-Auswahl unter „Alle Werte" ging bisher nur über den Klick auf die Zeichenfläche; mit `onSlotClick` ist der Diagramm-Behälter jetzt fokussierbar (`tabIndex`, `role="slider"`, `aria-value*`) und wählt mit Pfeilen, Pos1/Ende und Eingabe/Leertaste denselben Slot wie der Klick.
Die ECharts-Option, also das gezeichnete Bild, ist unverändert; neu sind `nowSlotIndex` aus `schedule.ts`, der Tastatur-Handler und die Attribute am Behälter.
Ohne `onSlotClick` (jeder Aufruf außer „Alle Werte" im Fahrplan) bleibt der Behälter ohne neue Attribute.
Das ist die beauftragte Änderung dieser Fläche, keine gefundene Abweichung; keine HTML-Aufnahme ändert sich.

**Die Spalte steht neben dem Fluss (08.11.2026, Konzept `vp-cockpit-privat-konzept`, Captain-Entscheid E4 = A):**
`cockpit.html` (Fixture mit Lastspitzenkappung, die Lastspitze führt) verschiebt genau die rechte Spalte.
Sie ist kein zweites Kartenfeld mehr, das so hoch wurde wie Fluss, Tagesleiste und Geräteliste zusammen, sondern steht in der Bühne neben Kopf, Satz und Leitungsplan (`vp-eb is-zweispaltig` > `vp-eb-reihe` > `vp-eb-links` + `vp-hero-side`); die Karte trägt dafür `vp-stage-norail`.
Die Lastspitzen-Kachel samt Stern und alle Wörter und Zahlen sind unverändert.
Das ist die beschlossene Änderung dieser Fläche, keine gefundene Abweichung.
Neu geschrieben mit `vitest -u` am Produktstand; der Token-Vergleich alt/neu zeigt nur die zwei Hüllen und den Umzug der Spalte (19 400 → 19 493 Bytes).

**Toter Code entfernt (10.11.2026, Code-Gesundheit, PR fm/vp-codehealth-befunde):** `HistoryChart.tsx`
(`HistoryEnergieChart`) wurde als toter Code gelöscht — im Produktbundle nicht mehr importiert, zuletzt nur von
`historyChartZoom.test.tsx` gerendert (mit gelöscht). Sein Eintrag in `diagramme.json` entfällt dadurch; die
übrigen drei geschützten Dateien sind unverändert.

**Ladevorgänge hat jetzt eine h1 (10.11.2026, Wartung Barrierefreiheit `vp-wartung-a11y-w1` Welle 2, WCAG 1.3.1):**
`verlauf-ladevorgaenge.html` ändert genau ein Element: eine `vp-sr-only`-`<h1>Ladevorgänge</h1>` ganz am Anfang.
Die Unterseite hatte (anders als „Einstellungen"/„Aufbau") kein `vp-page-head` und darum keine eigene h1; die
sichtbare h2 „Ladevorgänge" weiter unten blieb die einzige Überschrift der Seite. Das ist die beauftragte
Änderung dieser Fläche, keine gefundene Abweichung. Neu geschrieben mit `vitest -u` am Produktstand; der
Zeichenvergleich alt/neu zeigt nur dieses eine Element (5 459 → 5 500 Bytes).

**Zwei Text-Kürzungen, PR #1847 zur Entscheidung vorgelegt (14.11.2026, Entscheid vom 2026-11-14):**
`verlauf-lastspitzen.html` ändert genau die Zeile „Vermiedene Spitze": sichtbar bleibt die kurze Sekundärzeile
„gegenüber derselben Anlage ohne Speicher", der bisher immer sichtbare lange Methoden-Satz
(„Verglichen wird die höchste Viertelstunden-Bezugsspitze …") bleibt wörtlich erhalten und steht jetzt hinter
einem ⓘ am Namen (`InfoTip`, dasselbe Muster wie `components/erloese/Statement.tsx`). `verlauf-ladevorgaenge.html`
ändert genau die Karte „Ausfall-Schutz": sichtbar bleiben nur die Ergebniszeile mit der Rechnung
(„6 Stecker × 15 kW + …") und „Immer aktiv", die zwei Wie-Absätze (Sicherheitsprofil, 2-Minuten-Ablauf) bleiben
wörtlich erhalten und klappen hinter „Wie funktioniert das?" auf (`Aufklapper`, dasselbe Muster wie an anderer
Stelle auf dieser Lastspitzen-Seite). Neu geschrieben mit `vitest -u` am Produktstand - die beschlossene
Kürzung sichtbaren Texts, keine gefundene Abweichung; `git diff --stat` zeigt unter den Aufnahmen nur diese
zwei Dateien mit je einer geänderten Zeile.

**Zwei S0-Befunde des Anlage-Konzepts n1, PR fm/vp-anlage-s0 (28.11.2026):** `geraeteseite.html` ändert genau
zwei Stellen. B7: der Speicher-Chip im Kopf (`vp-kern-abzeichen`) behauptete „VoltPilot steuert den Speicher",
bevor die Box je eine Rückmeldung gegeben hat (diese Fixture meldet keinen `ControlStatus`); er trägt jetzt
ehrlich „nur Messung" mit dem Titel „VoltPilot sendet an dieses Gerät keine Befehle. Es wird nur gelesen.",
dasselbe Abzeichen, das die Seite schon für jedes andere nur gelesene Gerät zeigt (`geraetSeite.ts`
`steuerAbzeichen`, jetzt über `freigabeSatz`/`ControlStatus.certified`). B23: der Link „Regeln dieser Anlage →"
öffnete den Reiter „Geräte" (`#/anlage/s-1/steuerung`) statt „Regeln" (`#/anlage/s-1/regeln`). Beide sind
belegte Befunde des Berichts (`vp-anlage-konzept-n1`), keine gefundene Abweichung. Neu geschrieben mit
`vitest -u` am Produktstand; `git diff --stat` zeigt unter den Aufnahmen nur diese eine Datei.

**Baustein „Speicher", PR fm/vp-anlage-s5 (vp-anlage-konzept-n1 E3, Scheibe S5, 01.12.2026):**
`geraeteseite.html` bekommt eine neue Karte `data-baustein="speicher"` zwischen „Heute" und „Steuerung":
„Größe" (öffnet unverändert `BatteryControlSection`/`BatteryEditForm`, jetzt in `components/BatterieBearbeiten.tsx`)
und „Aus dem Netz laden" (derselbe `netzladenErlaubt`-Schalter wie bisher in den Einstellungen). Die Fixture hat
noch keinen Speicher-Datensatz (`SiteAsset`), darum fehlt die dritte Zeile „So nutzt VoltPilot ihn" (sie erscheint
erst mit `battery != null`, siehe `GeraetSpeicherKarte.tsx`). Beide Zeilen und ihre Rechte ziehen unverändert von
der Einstellungen-Seite hierher (`AnlageTechnik.tsx` verliert dieselben zwei Zeilen). Neu geschrieben mit
`vitest -u` am Produktstand; der Zeichenvergleich zeigt genau den eingefügten Kartenblock, kein anderes Byte.
Ein zweiter `vitest -u` auf derselben Datei (noch in derselben PR) holt eine a11y-Nachbesserung in
`GeraetSpeicherKarte.tsx` nach: `aria-labelledby` der Umgang-Radiogroup zeigte auf eine `<span>`, die auch den
Unterzeilen-Text trug, und ist jetzt auf das `<b>` allein verengt (dieselbe Regel wie `Zeile` in
`AnlageTechnik.tsx`); dieselbe Entscheidung, derselbe Beleg: nur das eine Attribut ändert sich.
Ein dritter `vitest -u` (Review 2 auf PR #2069, nach dem Mergen von Scheibe S3 am 01.12.2026) holt die Firstmate-
Entscheidung aus Punkt 3 nach: die Fixture trägt `netzladenErlaubt: false`, also zeigt „Aus dem Netz laden" jetzt
denselben Satz „EEG: nur Solarladen", der zuvor am gleichnamigen Schalter in den Einstellungen stand
(`protectionItems`, Schlüssel `eeg`) - dort ohne Innenabstand am Kartenrand (ein Bug), hier mit demselben Abstand
wie die „Folge"-Zeile. `AnlageTechnik.tsx` verliert dieselbe Zeile ersatzlos. Der Zeichenvergleich zeigt genau den
eingefügten Satz (`<p class="vp-speicherkarte-note">…</p>`, 17 334 → 17 542 Bytes), kein anderes Byte.

Ein vierter `vitest -u` (zweite Review-Runde auf PR #2069, 01.12.2026) holt fünf weitere Firstmate-Befunde nach:
der Kopf trägt nur noch den EINEN Rückweg „‹ Anlage" (§6.4, kein „Anlage › Aufbau › …" mehr, seit Scheibe S3 ist
„Aufbau" keine eigene Seite); die Bühne verliert ihren Satz „Die Steuerung wird vorbereitet …" (er steht weiter,
EINMAL, in der Karte „Steuerung" darunter); der Baustein „Aktivität" ist kein eigener Kasten im ersten Blick mehr,
sondern steht als `<Block>` am Ende von „Details" (dasselbe ⓘ, derselbe Verlauf, derselbe Link „Alle" - nur der
Ort ist neu); „Regeln dieser Anlage" heißt jetzt „Regeln mit diesem Gerät" (§6.9, derselbe EINE Weg statt der vier
entfallenen Menüeinträge „Regel mit dieser Komponente erstellen"). Der Zeichenvergleich zeigt genau diese fünf
Stellen (17 542 → 17 185 Bytes), kein anderes Byte.

Ein fünfter `vitest -u` (dritte Review-Runde auf PR #2069, Zweig `fm/vp-anlage-s5b`): die Karte „Steuerung" am
Speicher-Wechselrichter, der nichts Eigenes zu zeigen hat (kein Schalter, kein Netzregler, kein Heizstab, kein
Not-Aus), ist jetzt EINE Zeile „VoltPilot steuert den Speicher noch nicht ›" statt des fetten Zustands-Absatzes
samt Nachsatz - §6.9, dieselbe Auskunft wie die Steuerungs-Seite selbst, nur an einem Ort. Der Zeichenvergleich
zeigt genau diese eine Stelle, kein anderes Byte.

**Technik-Einstieg zieht an den Kopf, PR fm/vp-anlage-bau-s7 (vp-anlage-konzept-n1 §6.8, Scheibe S7, 01.12.2026):**
`geraeteseite.html` verschiebt genau den Knopf „Technik & Diagnose" (`data-testid="geraet-technik-oeffnen"`) vom
Fuß der Seite (zuletzt neben „Details", unter „Gerät & Verbindung") direkt unter den Kopf - §6.8 verlangt, dass
die Diagnose mit eingeschaltetem Technik-Schalter oben auf der Geräteseite erscheint. Der Knopf selbst (Symbol,
Titel, Kurztext, Pfeil) ist byte-für-byte unverändert, nur seine neue Hülle `<div class="vp-kern-technik-oben">`
ist neu; er trägt weiterhin denselben Inhalt wie zuvor am Fuß. Neu geschrieben mit `vitest -u` am Produktstand;
der Zeichenvergleich alt/neu zeigt ausschließlich diesen einen Umzug, kein anderes Byte.

**Kennzahlen-Reihe ohne Spaltenzahl am Element (01.01.2027):**
Große Zahlen in der Kennzahlen-Reihe des Verlaufs brechen seit `1235dd41e` um, statt abgeschnitten zu werden: aus dem Raster wurde eine umbrechende Reihe.
Die Spaltenzahl `style="--vp-vr-kpi-n: …"` an `vp-vr-kpis` hatte damit keinen Leser mehr, `a86a14f61` hat sie entfernt und nur `verlauf-erloese.html` nachgezogen.
`verlauf-messwerte.html`, `portfolio-messwerte.html` und `portfolio-erloese.html` folgen hier.
Das ist die Folge einer beschlossenen Änderung, keine gefundene Abweichung.
Neu geschrieben mit `vitest -u` am Produktstand; der Zeichenvergleich alt/neu zeigt in jeder der drei Dateien nur dieses eine entfernte Attribut (je 26 Bytes weniger).

Aus `frontend/portal` gezielt ausführen (auch nach einem Rebase):

```bash
npx vitest run src/uemsBestandsschutz.test.tsx src/pages/AnlagenPage.test.tsx src/pages/HistorieWelten.test.tsx src/pages/ErloeseSeite.test.tsx src/pages/LadevorgaengeSection.test.tsx src/pages/LastspitzenSection.test.tsx src/pages/VerlaufChrome.test.tsx src/pages/PrognoseSchalter.test.tsx src/pages/PortfolioWelten.test.tsx src/pages/GeraetSeiteSection.test.tsx src/components/PortfolioCockpit.test.tsx -t 'AP-13 Bestandsschutz' --maxWorkers=1 --minWorkers=1 --no-cache
```

Zum historischen Vergleich einen **neuen** Archivbaum unter einem ignorierten lokalen Testverzeichnis anlegen,
`frontend/portal` und `docs/contracts/v2` aus dem Bezugsstand auspacken, nur die oben genannten Testdateien,
`uemsBestandsschutz.test.tsx`, den Snapshot-Helfer und diese Aufnahmen hineinkopieren und die unveränderten
Abhängigkeiten verwenden. Mit `--root <Archivbaum>/frontend/portal` denselben Befehl ausführen.
Keinen gemeinsamen Vite-Transform-Cache verwenden (`--no-cache`); keine alten Build-Ergebnisse kopieren.

**Kein `--update` am aktuellen Produktstand.** Eine echte Abweichung ist ein Befund, kein neuer Sollwert.
Der gefundene O18-Bruch (neue Standortnavigation ohne Messfunktion) wird in IP-14 aufgrund des ausdrücklichen
firstmate-Entscheids durch E2/Q2 behoben; die alten leeren Snapshots bleiben unverändert.

Für Änderungen am Wächter: `npx vitest run src/uemsKeineRechnung.test.ts`. Die Ausnahmen sind einzeln geprüft
und dürfen nicht automatisch nachgezogen werden. Neue fachliche Summen, Mittel, Anteile oder Δ gehören
zum Vertrags-Zwilling. Release-Note und fachliche Wegweiser: [Oberflächen-Abschluss](../../../../../docs/agents/root/uems-oberflaechen-ebenen.md).
