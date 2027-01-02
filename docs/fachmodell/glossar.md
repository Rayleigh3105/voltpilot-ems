<!-- ERZEUGT von docs/fachmodell/tools/build_fachmodell.py aus fachmodell.py — nicht von Hand ändern. -->

# Glossar des Unternehmens-Energiemanagements

Alle 23 Begriffs-Einträge aus AP-00 §4.1, dazu 76 NACHTRÄGE späterer Pakete (am Begriff als „Nachtrag <Paket>“ ausgewiesen — dasselbe Muster wie die `nachtrag`-Zeilen der Rechte-Matrix). Ein Nachtrag ergänzt einen FEHLENDEN Begriff; ein bestehender AP-00-Text wird nie umgeschrieben. **Definition · Erläuterung · Beispiel** sind die Kundensprache; **Heute im Code** ist die einzige Spalte, in der interne Namen (`tenant`, `site`, `measurement_point` …) vorkommen dürfen. **Abgrenzung** sagt, was der Begriff NICHT ist.

Belege sind `datei:zeile` am Stand `origin/main` 36f3e7e8 (10.09.2026); `MIG` = `services/api/src/main/resources/db/migration`, `PORTAL` = `frontend/portal/src`, `DATA` = die Konzept-Ablage des Programms (nicht in diesem Repo). `tools/check_belege.sh` prüft die Pfade.

Ein Kasten **Verfeinert durch** nennt, was ein späteres Konzeptpaket geschärft, ergänzt oder mit ⚠ ERSETZT hat — mit Paket und Entscheid. Der Text darüber ist der AP-00-Stand vom 10.09.2026 und bleibt unverändert stehen.

## Inhalt

- [Kundenbereich](#kundenbereich) — Sicht Ort
- [Unternehmen](#unternehmen) — Sicht Ort
- [Standort](#standort) — Sicht Ort
- [Gebäude](#gebäude) — Sicht Ort
- [Bereich](#bereich) — Sicht Ort
- [Anlage](#anlage) — Sicht Elektrisch
- [Elektrisches System](#elektrisches-system) — Sicht Elektrisch
- [Netzanschluss](#netzanschluss) — Sicht Elektrisch
- [Box (Edge)](#box-edge) — Sicht Erfassung
- [Datenquelle](#datenquelle) — Sicht Erfassung
- [Gerät (physisches Messgerät, Controller, Energiekarte)](#gerät-physisches-messgerät-controller-energiekarte) — Sicht Erfassung
- [Komponente](#komponente) — Sicht Erfassung
- [Messkanal](#messkanal) — Sicht Erfassung
- [Logische Messstelle](#logische-messstelle) — Sicht Zustand
- [Messgröße, Medium, Einheit, Richtung, Wertart](#messgröße-medium-einheit-richtung-wertart) — Sicht Zustand
- [Prozess](#prozess) — Sicht Organisation
- [Kostenstelle](#kostenstelle) — Sicht Organisation
- [Betriebsmodell (übernommen)](#betriebsmodell-übernommen) — Sicht Betrieb
- [Regel und Steuerart (übernommen)](#regel-und-steuerart-übernommen) — Sicht Betrieb
- [Bezugsgröße (nur Begriff, Ausbau AP-09)](#bezugsgröße-nur-begriff-ausbau-ap-09) — Sicht Organisation
- [Benutzer und Rolle (nur Begriff, Rechte-Matrix AP-03)](#benutzer-und-rolle-nur-begriff-rechte-matrix-ap-03) — Sicht Ort
- [Zuordnung (zeitgültig)](#zuordnung-zeitgültig) — Sicht Zustand
- [Zustände: aktiv · eingerichtet · liefert Daten · steuert](#zustände-aktiv--eingerichtet--liefert-daten--steuert) — Sicht Zustand
- [Ablesung](#ablesung) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Ablesezeitraum](#ablesezeitraum) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Fassung](#fassung) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Herkunft](#herkunft) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Import](#import) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Zuordnungs-Vorlage](#zuordnungs-vorlage) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Befund](#befund) — Sicht Erfassung · Nachtrag AP-09 §6.2 (W7)
- [Energiebilanz](#energiebilanz) — Sicht Elektrisch · Nachtrag AP-10 §4.1 (E9)
- [Bilanzdifferenz](#bilanzdifferenz) — Sicht Elektrisch · Nachtrag AP-10 §4.3 (E1, E3)
- [Feste Verteilung](#feste-verteilung) — Sicht Organisation · Nachtrag AP-10 §4.6 (E11, E12)
- [Berechnete Messstelle](#berechnete-messstelle) — Sicht Zustand · Nachtrag AP-10 §4.1 (E1, E5)
- [Kennzahl](#kennzahl) — Sicht Organisation · Nachtrag AP-11 §4.1 (E1, E2, E5)
- [Kennzahlvorlage](#kennzahlvorlage) — Sicht Organisation · Nachtrag AP-11 §4.12 (E9)
- [Bericht](#bericht) — Sicht Organisation · Nachtrag AP-12 §4.1 (E1, E8, E9)
- [Berichtsvorlage](#berichtsvorlage) — Sicht Organisation · Nachtrag AP-12 §4.5 (E9)
- [Berichtsstand](#berichtsstand) — Sicht Organisation · Nachtrag AP-12 §4.3 (E1, E2, E5)
- [Revision](#revision) — Sicht Organisation · Nachtrag AP-12 §4.9 (E6, E7)
- [Datenstand](#datenstand) — Sicht Organisation · Nachtrag AP-12 §4.6 (E4)
- [Quellenverzeichnis](#quellenverzeichnis) — Sicht Organisation · Nachtrag AP-12 §4.4 (E3, E6)
- [Werte](#werte) — Sicht Zustand · Nachtrag AP-13 §4.1 (E9, E15)
- [Verlauf](#verlauf) — Sicht Zustand · Nachtrag AP-13 §4.1 (E5, E15)
- [Vergleich](#vergleich) — Sicht Zustand · Nachtrag AP-13 §4.1 (E6, E15)
- [Datenlage](#datenlage) — Sicht Zustand · Nachtrag AP-13 §4.1 (E13, E15)
- [Grund (einer fehlenden Zahl)](#grund-einer-fehlenden-zahl) — Sicht Zustand · Nachtrag AP-13 §4.10 (E11)
- [Betrachtungsumfang](#betrachtungsumfang) — Sicht Organisation · Nachtrag AP-16 §3.2, §4.1
- [Energieeinsatz](#energieeinsatz) — Sicht Organisation · Nachtrag AP-16 §3.3, §4.1 (E1)
- [Einstufung](#einstufung) — Sicht Organisation · Nachtrag AP-16 §3.1, §4.1
- [Messbedarf](#messbedarf) — Sicht Organisation · Nachtrag AP-16 §3.6, §4.1 (E6)
- [Messmittel-Angabe](#messmittel-angabe) — Sicht Erfassung · Nachtrag AP-16 §3.7, §4.1 (E7)
- [Energieleistungskennzahl](#energieleistungskennzahl) — Sicht Organisation · Nachtrag AP-17 §4.1 (SP1, E1)
- [Bezugsbasis](#bezugsbasis) — Sicht Organisation · Nachtrag AP-17 §4.2–§4.5 (B1, B4, F1–F5)
- [Referenzperiode](#referenzperiode) — Sicht Organisation · Nachtrag AP-17 §4.3 (P1–P3, E2)
- [Einflussgröße (Variable)](#einflussgröße-variable) — Sicht Organisation · Nachtrag AP-17 §4.4 (V1, V2, E3)
- [Statischer Faktor](#statischer-faktor) — Sicht Organisation · Nachtrag AP-17 §4.4 (V3, E6)
- [Leistungsvergleich](#leistungsvergleich) — Sicht Organisation · Nachtrag AP-17 §4.7–§4.9 (U1–U6, S1–S5, E8)
- [Wetterbezug](#wetterbezug) — Sicht Erfassung · Nachtrag AP-17 §6.6 (E9 = C)
- [Energieziel](#energieziel) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.3 (Z1–Z5, E3)
- [Maßnahme](#maßnahme) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.4 (M1–M7, E1, E2)
- [Abweichung](#abweichung) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.5 (A2–A6, E1, E7)
- [Auffälligkeit](#auffälligkeit) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.5 (A1, E4)
- [Ursache-Aussage](#ursache-aussage) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.6 (U1–U3, E6)
- [Wirkung (beobachtet · belegt)](#wirkung-beobachtet--belegt) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.7 (WK1–WK6, E6)
- [Anstoß am Vorgang](#anstoß-am-vorgang) — Sicht Organisation · Nachtrag AP-18 §4.1, §4.4 (M5, Z5, E4)
- [Energiemanagement (Bereich)](#energiemanagement-bereich) — Sicht Organisation · Nachtrag AP-19 §4.1, §3.1 (G1–G5, E1)
- [Verzeichnis](#verzeichnis) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.9 (VZ1–VZ4, KS2)
- [Wiedervorlage](#wiedervorlage) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.9 (WV1–WV5, E10)
- [Dokument · Fassung](#dokument--fassung) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.4 (DK1–DK8, E2)
- [Energiepolitik · Anwendungsbereich](#energiepolitik--anwendungsbereich) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.4 (DK3, DK7, W5)
- [Person · Aufgabe im Energiemanagement · Leitung](#person--aufgabe-im-energiemanagement--leitung) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.5 (PA1–PA5, E7)
- [entschieden von · eingetragen von](#entschieden-von--eingetragen-von) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.3 (G2, E7, E8)
- [Einsicht](#einsicht) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.11 (RE3–RE5, E8)
- [internes Audit · Hinweis](#internes-audit--hinweis) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.6 (IA1–IA5, E5)
- [Feststellung · Wirksamkeit](#feststellung--wirksamkeit) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.7 (FS1–FS7, E4)
- [Managementbewertung](#managementbewertung) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.8 (MG1–MG7, E6)
- [Sitzung · Beschluss · Folge](#sitzung--beschluss--folge) — Sicht Organisation · Nachtrag AP-19 §4.1, §4.8 (MG4–MG7, E6)
- [Tätigkeit des Speichers](#tätigkeit-des-speichers) — Sicht Betrieb · Nachtrag Fahrplan „Tagesuhr und Bildfahrplan“ E8 (24.09.2026)
- [Szene](#szene) — Sicht Betrieb · Nachtrag Steuerung neu E6 (29.09.2026)
- [Wallbox](#wallbox) — Sicht Betrieb · Nachtrag Wallbox-Zustände im Portal (VOE-261, W-31)
- [Sonne + Speicher](#sonne--speicher) — Sicht Betrieb · Nachtrag Ladequelle (06.10.2026)
- [Nur Sonne](#nur-sonne) — Sicht Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)
- [Sonne + Minimum](#sonne--minimum) — Sicht Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)
- [Günstig (Ladequelle)](#günstig-ladequelle) — Sicht Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)
- [Überwachung](#überwachung) — Sicht Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Entscheid 6A/9A/10A (15.10.2026)
- [Meldung](#meldung) — Sicht Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Entscheid 6A (15.10.2026)
- [Zustellweg](#zustellweg) — Sicht Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Scheibe 3/6 (15.10.2026)
- [Ruhezeit](#ruhezeit) — Sicht Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Scheibe 3, Entscheid 8A (15.10.2026)
- [Solaranlage (Anlagen-Check) · liefert wie erwartet](#solaranlage-anlagen-check--liefert-wie-erwartet) — Sicht Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-4 = BK-5 = A (14.11.2026)
- [Erzeugung nach Einheiten](#erzeugung-nach-einheiten) — Sicht Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-4 = A (14.11.2026)
- [Speicher-Bilanz · Vollzyklen](#speicher-bilanz--vollzyklen) — Sicht Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-7 = A (14.11.2026)
- [Gesundheit (Speicher)](#gesundheit-speicher) — Sicht Betrieb · Nachtrag Konzept »Gesundheit des Speichers« (1.1.2027)
- [Grundlast (Privatkunde) · typische Nacht · Hauslast](#grundlast-privatkunde--typische-nacht--hauslast) — Sicht Betrieb · Nachtrag Bedienkonzept Privatkunde vp-privatkunde-bedienkonzept §5, Entscheide BK-1/BK-2/BK-3 = A (14.11.2026)
- [Abrechnung prüfen](#abrechnung-prüfen) — Sicht Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, Variante A, Entscheide BK-8/BK-9/BK-10 = A (14.11.2026)
- [Stellplatz](#stellplatz) — Sicht Betrieb · Nachtrag PFC200 Stufe 4 „Wünschen“, Vertrag Koppelbild v1 §15 (20.11.2026)
- [Quittung der Steuerung](#quittung-der-steuerung) — Sicht Betrieb · Nachtrag PFC200 Stufe 4 „Wünschen“, Vertrag Koppelbild v1 §5/§7 (20.11.2026)
- [Schalt-Test](#schalt-test) — Sicht Betrieb · Nachtrag Einheitsmodell Stufe 4 und PFC200 Stufe 4 (20.11.2026)
- [Ausstattung · Angabe · Befund](#ausstattung--angabe--befund) — Sicht Elektrisch · Nachtrag Konzept vp-portal-anlagenarten-konzept, AK-1/AK-2/AK-8 = A (08.12.2026)

## Kundenbereich

*Sicht: Ort*

**Der abgeschlossene Datenraum eines Vertragspartners: alles, was seine Benutzer sehen und bedienen dürfen.**

Der Kundenbereich ist die Grenze für Daten, Benutzer und Rechte. Nichts darin ist von außen sichtbar; die Plattform-Administration von VoltPilot kann hineinschauen, aber niemals ein Kunde in einen fremden Bereich (fremde Objekte sind „nicht gefunden“, nie „verboten“).

**Beispiel (Referenzunternehmen Ahrenberg).** Kundenbereich KB-AHRENBERG — angelegt 12.03.2024 mit der Bestandsanlage, seit 01.10.2026 mit Unternehmensstruktur.

**Heute im Code.** Tabelle `tenant` (MIG/V1__core_schema.sql:36-44: id, name, segment CI|B2C, plan; `betriebsart` endkunde|betreiber MIG/V20260720000000__tenant_betriebsart.sql:20); Trennung per Keycloak-Benutzerattribut `tenant_id` in EINEM Realm `voltpilot` (infra/local/keycloak/voltpilot-realm.json:2,187) und Postgres-RLS (MIG/V2__row_level_security.sql:31-36). Kundenwort heute: keines — „Mandant“ ist intern (frontend/portal/AGENTS.md:48) und heißt nur hinter dem Admin-Tor so (PORTAL/nav.ts:280-286).

**Abgrenzung.** Nicht das Unternehmen (das ist der fachliche Inhalt des Bereichs), nicht der Standort (ein Ort im Unternehmen).

## Unternehmen

*Sicht: Ort*

**Die Organisation des Kunden mit Namen, Rechtsform und Sitz — die Wurzel des Ortsbaums und des Prozessbaums.**

Das Unternehmen ist das, worüber der Kunde berichtet („Unternehmensweiter Bericht“, „unternehmensweite Kennzahl“). Im ersten Umfang gibt es genau EIN Unternehmen je Kundenbereich; es entsteht automatisch aus dem Kundenbereich und trägt dessen Namen (E2). Ein Konzern mit mehreren Gesellschaften ist vorbereitet, nicht ausgebaut.

**Beispiel (Referenzunternehmen Ahrenberg).** Kunststoffwerk Ahrenberg GmbH, Sitz Ahrenberg, 180 Mitarbeitende, Zeitzone Europe/Berlin, Geschäftsjahr = Kalenderjahr.

**Heute im Code.** Heute nicht vorhanden. Suche `grep -rni 'company|organisation|organization' MIG` → nur Prosa (MIG/V20260838000000__site_profil.sql:29-30). Der Name lebt als `tenant.name` (MIG/V1__core_schema.sql:38); eine Registrierung legt Mandant + Keycloak-Login an (docs/agents/root/portal-api-auth-tenancy-rls-services-api.md:35).

**Abgrenzung.** Kundenbereich = technischer Zaun; Unternehmen = fachliche Wurzel. Bei 1:1 sieht der Kunde nur das Unternehmen.

> **Verfeinert durch AP-02 E2:** Neben dem Kundenbereich entsteht ein eigenes Objekt „Unternehmen“ (Name, Kurzname, Zeitzone-Vorgabe, Sitz, Rechtsform); 1 : n für Konzerne bleibt vorbereitet.

> **Verfeinert durch AP-03 E10:** Die Unternehmensebene erscheint erst ab zwei zugänglichen Standorten und dann als Teilansicht („Teilansicht: n von m Standorten“); unternehmensweite Kennzahlen, Berichte und Exporte bleiben unsichtbar, solange nicht alle Standorte zugänglich sind.

## Standort

*Sicht: Ort*

**Ein räumlich abgegrenzter Ort des Unternehmens mit Adresse, an dem Gebäude, Boxen und Netzanschlüsse liegen.**

Der Standort ist die Rechte-Einheit (AP-03: „Zugriff auf ausgewählte Standorte“) und die Berichts-Einheit unter dem Unternehmen (AP-12). Er trägt Adresse, Zeitzone, Nutzung und Bezugsfläche (AP-02). Ein Standort kann mehrere Netzanschlüsse, mehrere Anlagen und mehrere Boxen haben; er versorgt selbst nichts — die Versorgung ist Sache der Anlage.

**Beispiel (Referenzunternehmen Ahrenberg).** ST-1 Werk Ahrenberg (Gewerbering 7; 3 Gebäude, 2 Netzanschlüsse, 2 Anlagen, 2 Boxen) und ST-2 Werk Lindach (2 Gebäude, 1 Anschluss, 1 Anlage, 1 Box).

**Heute im Code.** Heute nicht vorhanden als Objekt. Das Wort „Standort“ ist im Portal das Koordinaten-Feld der Anlage (PORTAL/pages/AnlageTechnik.tsx:508, :1207); Koordinaten `site.latitude/longitude` (MIG/V20260701010000__site_geo_and_data_feeds.sql:29-30). Keine Adress- und keine Zeitzonen-Spalte (`grep -rni 'address|adresse|plz|timezone' MIG` → nur Kommentare, MIG/V20260719020000__telemetry_v2_rollup_cascade.sql:14 „timezone is future work“).

**Abgrenzung.** Nicht die Anlage (die ist elektrisch, nicht räumlich); nicht das Gebäude (ein Teil des Standorts). Zwei Standorte sind nie ein elektrisches System. Das Feld „Standort“ in den Anlagen-Einstellungen (Koordinaten) behält seinen Namen (E9: B) — dort ist die Lage der Anlage gemeint, hier das Objekt.

> **Verfeinert durch AP-01 E6 = C:** Die Funktionen „Messen & Auswerten“ und „Steuern & Optimieren“ gelten JE STANDORT; jede Anlage des Standorts nimmt EINZELN teil. Freigabe, Grenze, Betriebsweise, Ruhe und Start bleiben an der Anlage, der Standort trägt den Lebenszyklus der Funktion (AP-01 W7).

> **Verfeinert durch AP-02 E9:** „gültig ab“ ist ein TAG, wirksam 00:00 Uhr in der Zeitzone des Standorts — die Zeitzone ist damit ein Pflicht-Stammdatum des Standorts.

> **Verfeinert durch AP-02 W4 (IP-8):** Stehen das Objekt und das Koordinaten-Feld auf EINER Karte (Anlage › Einstellungen › „Meine Anlage“), heißt die Objekt-Zeile „Standort“ (Name, Kurzzeichen, Adresse, seit) und die Koordinaten-Zeile in der Anzeige „Standort auf der Karte“ — das Label, das sie beim Bearbeiten schon trägt. Ohne Standort-Objekt bleibt die Karte, wie sie ist; E9 = B bleibt.

> **Verfeinert durch AP-02 E1/E12:** Archivieren ist der Normalweg, Löschen nur für Objekte OHNE jede Historie. Archiviert wird nur ohne aktive Messstellen und Anlagen; leere Kinder werden mitarchiviert.

> **Verfeinert durch AP-02 E8/E10:** Kurzzeichen (ST-1, G-1, B-1) werden automatisch vergeben, sind änderbar, je Kundenbereich eindeutig und werden nie wiederverwendet. Ein automatisch angelegter Standort bleibt Entwurf, bis die Adresse steht — sichtbar nur auf Standort-Flächen, er blockiert nichts.

> **Verfeinert durch AP-03 E3/E5:** Der Standort ist die Einheit des Bedienrechts (alle Anlagen des Standorts) und wird ausdrücklich zugewiesen — eine Schnellwahl füllt die Liste, neue Standorte müssen einzeln zugewiesen werden.

## Gebäude

*Sicht: Ort*

**Ein Bauwerk am Standort mit Nutzung, Fläche und Baujahr — die optionale zweite Ebene des Ortsbaums.**

Das Gebäude ist optional (Plan AP-02: „Optionale Gebäudeebene für Außenanlagen oder kleine Standorte“). Eine Messstelle darf direkt am Standort hängen; es wird kein Gebäude erfunden (E3). Gebäude sind Zuordnungsziele für Messstellen und Bezugsflächen, nie Versorgungsgrenzen: ein elektrisches System kann mehrere Gebäude versorgen, ein Gebäude kann aus zwei Systemen versorgt werden.

**Beispiel (Referenzunternehmen Ahrenberg).** G-1 Halle 1 (4 200 m²), G-2 Halle 2 (3 100 m²), G-3 Verwaltung (1 150 m²) am Werk Ahrenberg; G-4 Lagerhalle, G-5 Montagehalle am Werk Lindach. Der Zählerplatz NA-1 (MS-01) und der Ladepunkt auf der Außenfläche (MS-14) hängen direkt am Standort.

**Heute im Code.** Heute nicht vorhanden (`grep -rni 'building|gebaeude' MIG` → 0 Objekte; im Portal kommt „Gebäude“ als Kundenwort nicht vor).

**Abgrenzung.** Nicht der Bereich (ein Teil des Gebäudes), nicht die Anlage (elektrisch).

> **Verfeinert durch AP-02 E3:** Die Bezugsfläche ist zeitgültig: Intervalle mit „gültig ab“ je Standort, Gebäude und Bereich.

> **Verfeinert durch AP-02 E4:** Nutzung ist ein geschlossenes Vokabular mit Mehrfachauswahl; die erste Auswahl ist die Hauptnutzung, „Sonstiges“ trägt eine Notiz.

> **Verfeinert durch AP-02 E11:** Beim Verschieben ziehen Bereiche mit; Messstellen bleiben an ihrem Knoten; Anlagen und Netzanschlüsse ziehen nie automatisch mit.

## Bereich

*Sicht: Ort*

**Ein räumlicher Teil eines Gebäudes oder Standorts (Halle Nord, Etage, Technikraum, Außenfläche) — die dritte, optionale Ebene des Ortsbaums.**

Ein Bereich ist räumlich, nicht organisatorisch (E4): „Halle 1 Nord“ ist ein Bereich, „Abteilung Spritzguss“ ist ein Prozess. Bereiche werden nicht verschachtelt (erster Umfang). Ein Bereich kann direkt am Standort hängen, wenn es kein Gebäude gibt.

**Beispiel (Referenzunternehmen Ahrenberg).** B-1 Halle 1 Nord (Maschinenreihe SG01–SG06), B-2 Halle 1 Süd (Technikraum mit Druckluft, Kühlung und Box E-1).

**Heute im Code.** Heute nicht vorhanden (`grep -rni 'bereich\b' MIG` → 0). `measurement_point.folder` (MIG/V20260709000000__measurement_point.sql:33) ist ein reiner Anzeige-Ordner ohne Bedeutung; das Einheitsmodell hatte „Areas/Floors bewusst NICHT in V1“ (DATA/vp-komponenten-einheit-h2/report.md:268) — durch den Plan vom 10.09.2026 aufgehoben (W2).

**Abgrenzung.** Nicht Prozess, nicht Kostenstelle (beide organisatorisch, beide gebäudeübergreifend).

> **Verfeinert durch AP-02 E7:** Der Bereich ist optional — er wird nur dort angelegt, wo Messstellen feiner als das Gebäude verortet werden.

## Anlage

*Sicht: Elektrisch*

**Ein elektrisches System an genau einem Standort zusammen mit seinen Komponenten, Boxen, Messstellen und seinem Betrieb (Betriebsmodell, Tarif).**

Die Anlage bleibt das heutige Objekt (E1, Variante A): sie ist die Betriebseinheit, die VoltPilot beobachtet und steuert. Neu ist, dass sie unter einem Standort hängt und dass ihr Ort (Adresse) und ihr Anschluss (Netzanschluss) eigene Objekte werden. Ein reiner Messkunde hat ebenfalls eine Anlage je Netzanschluss — sie heißt dann z. B. „Werk Lindach“ und trägt nur „reine Messung“; das Portal rückt sie für ihn nicht in den Vordergrund (AP-01). Fachlich ist jede Anlage genau EIN elektrisches System (siehe dort).

**Beispiel (Referenzunternehmen Ahrenberg).** AN-1 Werk Ahrenberg – Halle 1 (Bestand seit 12.03.2024; PV 240 kWp + Speicher 200 kWh; Lastspitzenkappung läuft; versorgt Halle 1 UND Verwaltung), AN-2 Werk Ahrenberg – Halle 2 (reine Messung), AN-3 Werk Lindach (reine Messung).

**Heute im Code.** Tabelle `site` (MIG/V1__core_schema.sql:45-52: name, bidding_zone) plus 17 Zusatzspalten — u. a. `plant_kind` (MIG/V20260706010000__site_plant_kind.sql:17), `tarif_art`/`tarif_param_ct_kwh` (MIG/V20260708010000__site_tarif_model.sql:41-44), `max_feed_in_kw` (MIG/V20260716000000__site_max_feed_in_kw.sql:21), `component_authority` box|portal (MIG/V20260817000000__component_authority_and_definitions.sql:42-43), `profil` privat|gewerbe (MIG/V20260838000000__site_profil.sql:45) — und 19 Migrationen mit 24 Verweisen `REFERENCES site(id)` (device, asset, measurement_point, site_profile_state, site_charging_config …). Portal: `#/anlage/{siteId}/…` (PORTAL/nav.ts:504, :612-641), fünf Bereiche Cockpit · Fahrplan · Verlauf · Steuerung · Anlage (PORTAL/ebenenNav.ts:16-17, :245). Topic `ems/{tenant}/{site}/{device}/…` (docs/architecture.md:90-94).

**Abgrenzung.** Nicht der Standort (räumlich, kann mehrere Anlagen haben), nicht der Netzanschluss (der Übergabepunkt der Anlage), nicht die Box (die Hardware in der Anlage).

> **Verfeinert durch AP-01 E7/E8:** Eine Anlage ohne aktive Teilnahme liegt im Ruhe-Zustand OHNE Enddatum; alles bleibt gespeichert, nur Fahrplan, Regeln und Steuerarten wirken nicht. „Steuerung starten“ hebt die Ruhe auf.

> **Verfeinert durch AP-01 Geld-Regel:** Eine reine Messanlage zeigt auf KEINER Ebene Geld: Kontoauszug, Vorteil-Zählung und Marktpreis-Kacheln gehören zu „Steuern & Optimieren“ und zu Anlagen mit Erzeuger oder Speicher.

> **Verfeinert durch AP-02 E5:** Die Zuordnung Anlage → Standort ist zeitgültig und wohnt in einer eigenen Beziehung, nicht in einer Spalte an der Anlage. Ein Bestandskunde mit EINER Anlage bekommt den Standort automatisch, ab mehreren Anlagen als Vorschau-Zuordnung.

> **Verfeinert durch AP-06 E3:** Hat eine Anlage mehrere Boxen, ist EINE davon die „führende Box“ — ein gespeicherter, sichtbarer Fakt (Vorgabe: Box des primären Speichers, sonst die einzige; bei zwei Boxen ohne Speicher wählt der Kundenadministrator sie ausdrücklich). Sie bildet die Anlagen-Summe und empfängt den Fahrplan.

## Elektrisches System

*Sicht: Elektrisch*

**Alles, was hinter einem Netzanschluss elektrisch zusammenhängt: Hauptzähler, Unterzähler, Erzeuger, Speicher, Verbraucher — die Bilanzgrenze der Anlage.**

Das elektrische System ist die fachliche Definition dessen, was eine Anlage elektrisch umfasst. Im ersten Umfang gilt: eine Anlage = ein elektrisches System = ein Netzanschluss. Ein System kann mehrere Gebäude versorgen (Referenzfall 4). Zwei Anschlüsse am selben Standort sind zwei Systeme und damit zwei Anlagen (Referenzfall 3), solange sie nicht dauerhaft gekuppelt sind (vorbereitet: 1..n Anschlüsse je System, E6). Ein Steuerungsverbund (AP-15) lebt immer INNERHALB eines elektrischen Systems, nie darüber hinaus.

**Beispiel (Referenzunternehmen Ahrenberg).** System hinter NA-1: Hauptzähler MS-01/02, PV MS-03, Speicher MS-04, Unterzähler MS-05…MS-08, Rest MS-09 — es versorgt Halle 1 und die Verwaltung.

**Heute im Code.** Heute nicht als Objekt, sondern implizit die Anlage mit ihrem einen maßgeblichen Netzpunkt: Rolle `grid` ist „die maßgebliche Messung, nie eine Summe“ (docs/contracts/v2/topology-read-model.md:14-21), 0–1 Netz je Anlage, 409 beim zweiten (docs/agents/root/multi-source-anlage-phase-1-n-erzeuger-p.md:24-29); Energiefluss aus Rollen pv|storage|grid|consumer|charging (docs/contracts/v2/edge-entity.schema.json:348-353).

**Abgrenzung.** Nicht der Ortsbaum (AP-02: „Elektrische Versorgung wird nicht aus dem Ortsbaum abgeleitet“), nicht die Box (mehrere Boxen können in einem System lesen).

> **Verfeinert durch AP-10 E9:** Das elektrische System ist die BILANZGRENZE und im Code die Anlage: je System genau ein Netzanschluss und je Richtung höchstens ein Hauptzähler. Standort und Unternehmen bilanzieren als Summe über ihre Systeme mit „x von y“ und haben keinen eigenen Rest; ein Gebäude ist eine SICHT (Ort × Stellung), keine Bilanzgrenze. Regeln: `docs/contracts/v2/bilanz.md` §4.8.

## Netzanschluss

*Sicht: Elektrisch*

**Der Übergabepunkt zum öffentlichen Netz mit Marktlokation, Netzbetreiber, Anschlussleistung und Tarif.**

Der Netzanschluss ist ein eigenes Objekt am Standort (E6). Er trägt, was heute auf der Anlage liegt: vereinbarte Leistung, Einspeisegrenze, Leistungspreis, Arbeitspreis, Vergütung. Sein Hauptzähler ist eine Messstelle mit der elektrischen Stellung „Hauptzähler“. Im ersten Umfang gehört ein Netzanschluss zu genau einer Anlage.

**Beispiel (Referenzunternehmen Ahrenberg).** NA-1 Hauptanschluss Halle 1 (Marktlokation 47110000001, 630 kVA, vereinbart 550 kW, RLM, 22,4 ct/kWh, 96 €/kW·a), NA-2 Anschluss Halle 2 (250 kVA, 200 kW), NA-3 Anschluss Lindach (160 kVA, 120 kW).

**Heute im Code.** Heute nicht als Objekt; seine Eigenschaften liegen auf `site`: `max_feed_in_kw` (MIG/V20260716000000__site_max_feed_in_kw.sql:21), `leistungspreis_eur_kw`/`abrechnung_leistung` (MIG/V20260716020000__peak_shaving_master_data.sql:44-50), `tarif_art`/`tarif_param_ct_kwh` (MIG/V20260708010000__site_tarif_model.sql:41-44), `anzulegender_wert_ct_kwh` (MIG/V20260707020000__anzulegender_wert_and_monthly_market_value.sql:44), die vom Kunden angegebene Einspeisevergütung `einspeiseverguetung_ct_kwh` (MIG/V20261027101500__site_einspeiseverguetung.sql:47), `netzladen_erlaubt` (MIG/V20260707000000__site_netzladen_erlaubt.sql:21). Portal-Erklärtext „Name, Standort, Veräußerungsform und Netzanschluss“ (PORTAL/pages/AnlageTechnik.tsx:486) und Feld „Maximale Einspeiseleistung am Netzanschlusspunkt“ (PORTAL/pages/AnlageTechnik.tsx:547). Der Netzzähler ist die Komponente mit Rolle `grid`.

**Abgrenzung.** Nicht das elektrische System (das hängt dahinter), nicht der Hauptzähler (eine Messstelle AM Anschluss).

> **Verfeinert durch AP-01 E10:** Die vereinbarte Leistung des Anschlusses ist der Prüfstein: Grenzen werden gegen ihn plausibilisiert.

> **Verfeinert durch AP-10 E8 (W9):** Der Netzanschluss wird ein eigenes OBJEKT am Standort — Kennzeichen (`NA-`, Form wie beim Messstellen-Kennzeichen), Name, Marktlokation (elf Ziffern, nie aufgefüllt), Netzbetreiber, Anschlussleistung in kVA, vereinbarte Leistung in kW und Messung RLM · SLP — und eine Anlage verweist ZEITGÜLTIG auf ihn (Tage; je Tag höchstens einer je Anlage und eine Anlage je Anschluss). Preis-, Vergütungs- und Grenzspalten ziehen dabei NICHT mit: sie bleiben an der Anlage (`site_supply_price`, `tarif_art`, `max_feed_in_kw` …), bis das Folgepaket „Netzanschluss-Preisblatt“ sie zeitgültig übernimmt. Die vereinbarte Leistung wird gezeigt, nicht geprüft — die Grenzprüfung ist AP-15. Regeln: `docs/contracts/v2/netzanschluss.md`.

> **Verfeinert durch vp-tarif-ab-tag (Voraussetzung Standort-Konzept E1 = B):** Tarif, Preisblatt und angegebene Einspeisevergütung gelten AB EINEM TAG, noch an der Anlage: die Tabelle `anlage_preisfassung` hält ihre Fassungen in der Zeitform des Grenzblatts (Tag in Europe/Berlin, Ende am Vortag der nächsten, `aufgehoben_am` statt Überschreiben); jede bewertete Viertelstunde liest die Fassung ihres Zeitpunkts (Sicht `anlage_preiszeitraum`). `site` und `site_supply_price` bleiben die HEUTIGE Fassung; die Fassungen schreibt nur die Datenbank (Trigger), der Tag kommt als „Ab wann?“ aus dem Schreibweg (nie in der Zukunft). Der Netzanschluss trägt sie (noch) nicht, weil eine Anlage ohne Netzanschluss-Objekt — jede Privatanlage — sonst keinen Tarif hätte; das Paket „Netzanschluss-Preisblatt“ legt sich später wie das Grenzblatt darüber. Einstieg: `docs/agents/root/preise-ab-einem-tag.md`.

**Der Netzbetreiber im Verlauf (Konzept VOE-314, Captain-Freigabe 23.12.2026: Variante A, Spur beschriftet, Verb „begrenzt“).**
Der Verlauf sagt, WER die Anlage begrenzt hat: „Netzbetreiber hat begrenzt“. In Woche, Monat und Jahr steht die Zeile als „Netzbetreiber hat begrenzt“ mit „2× · zusammen 11 Min“ und „≈ 13,9 kWh“ darunter „nicht erzeugt“; im Tag als „Netzbetreiber: auf 30 % begrenzt“ (bzw. „Netzbetreiber: abgeschaltet“) mit „9 Min · Anlage folgte“. „Anlage folgte“ heißt: seine Vorgabe war die wirksame Grenze; „andere Grenze war strenger“ heißt, eine strengere Grenze galt schon (Server: nicht bindend). Die Energie ist geschätzt. Am Telefon steht in der Tageszeile nur die Stufe („auf 30 %“, „abgeschaltet“), die Zeitspalte trägt das Fenster.
Unter dem Diagramm trägt die Spur des Netzbetreibers eine Titelzeile „Netzbetreiber hat begrenzt“ mit dem Masten-Symbol; die Marke nennt ihren Text („2× · 11 Min“ in Woche und Monat, „30 %“ bzw. „aus“ im Tag), wenn er hineinpasst, sonst steht er rechts daneben.
„begrenzt“ gewählt, weil es das Cockpit schon sagt („begrenzt auf 60 %“); „abgeregelt“ gehört der Fahrplan-Abregelung, „gedrosselt“ ist im Portal neu.
Kundenwörter: `NETZBETREIBER_VERB`, `NETZBETREIBER_HAT`, `NETZBETREIBER_NICHT_ERZEUGT`, `NETZBETREIBER_ANLAGE_FOLGTE`, `NETZBETREIBER_ANDERE_GRENZE` (PORTAL/glossar.ts); Ableitung `PORTAL/historieEreignisse.ts`, Spur `PORTAL/components/energie/EreignisSpurRahmen.tsx`.

**Direktvermarktung als Anschluss an einen Partner (Konzept vp-direktvermarktung-konzept, Firstmate-Entscheide 26.11.2026).**
Die Veräußerungsform „Direktvermarktung“ kann seit diesem Paket einen WIRKLICHEN, laufenden Anschluss an einen Partner tragen (Katalog `catalog/direktvermarkter`, bisher „luox“) — über einen eigenen VPN/Modbus-Tunnel, den die Cloud einrichtet und der Fernlauf-Dienst der Box zustellt. Das ist eine ANDERE Aussage als die bloße Einstellung „Veräußerungsform = Direktvermarktung“ (EEG-Angabe nach § 21b, auch ohne Anschluss möglich): das Cockpit zeigt „über {Partner}“ an der Erlöszeile nur, wenn ein solcher Anschluss WIRKLICH läuft, nie aus der bloßen Einstellung.
Drei ruhige Stellen im Cockpit zeigen das ohne Fehlerton, solange der Anschluss nur eine Grenze setzt (Vertrag, kein Fehler): ein Chip im Anlagenkopf „Direktvermarktung · {Partner}“ (grün verbunden, gelb bei echter Störung), ein Chip am Netz-Knoten „begrenzt · {Partner} {Prozent} %“ nur unter 100 %, und die Unterzeile der Erlöskarte „{Zeitraum} · über {Partner}“.
⚠ Nicht zu verwechseln mit dem älteren Feld der Anlagensteuerung (Erzeugerkette EZ-8): dessen Signal „Direktvermarkter stoppt“/„Direktvermarkter ruft ab“ ist ein HARDWARE-Signal (WAGO-Modbus) einer angeschlossenen Anlagensteuerung, unabhängig von diesem Partner-Anschluss. Beide Wörter stehen in derselben Kopf-Badge-Zeile; der Wortlaut bleibt bewusst verschieden („Direktvermarktung · {Partner}“ vs. „Direktvermarkter stoppt/ruft ab“), eine Zusammenführung ist nicht entschieden.
Kundenwörter: `DIREKTVERMARKTUNG` (PORTAL/glossar.ts); Ableitung `PORTAL/direktvermarktung.ts`, Chips `PORTAL/pages/AnlagenPage.tsx`, Erlöszeile `PORTAL/cockpitWidgets.ts`.

**Lagen des Anschlusses und Einrichtungsweg (Konzept vp-direktvermarktung-konzept §5.4/§7.5/§7.6).**
Die Statuszeile des Anschlusses ist EIN Vokabular, gleich ob sie auf der eigenen Seite, am Anlagenkopf oder in der Geräteakte steht: „Nicht verbunden“ · „Einrichtung mit {Partner}“ · „Verbindung wird aufgebaut“ · „Verbunden · {Partner} fragt noch nicht ab“ · „Getrennt seit {Zeit} · Box online“ · „Verbunden mit {Partner} · frei“ · „Verbunden · {Partner} begrenzt auf {Prozent} %“ · „Verbunden mit {Partner}“ · „Endet am {Datum}“. Eine echte Störung (Tunnel unten) ist die einzige Lage mit Warnfarbe; das ruhige Begrenzen einer Vorgabe ist Vertrag, kein Fehler, und bleibt grün bzw. bernstein ohne Warnzeichen.
Der Einrichtungsweg zeigt fünf Stationen als Fortschritt: „Gewählt“ · „Zugestimmt“ · „Zugang“ · „Verbunden“ · „luox prüft“; das Zustimmen nennt drei Zeilen, was der Partner darf: „Sehen, was Ihre Anlage einspeist“, „Die Einspeisung begrenzen“, „Nichts sonst, nie ins Heimnetz“.
Kundenwörter: `FORTSCHRITT_STATIONEN`, `ZUSTIMMUNG_ZEILEN`, `ZUSTIMMUNG_TEXTFASSUNG_1` (PORTAL/direktvermarktung.ts, Funktion `anzeige` für die Statuszeilen); Wächter `PORTAL/direktvermarktung.test.ts`.

## Box (Edge)

*Sicht: Erfassung*

**Die VoltPilot-Hardware beim Kunden, die Datenquellen liest, Werte puffert und Pläne unter eigenen Wächtern ausführt.**

Eine Box hat genau eine Heimat-Anlage (E7, unverändert: sie ist die Topic-Adresse) und liest die Datenquellen, für die sie zuständig ist (AP-06, zeitgültig). Mehrere Boxen an einem Standort sind normal; mehrere Boxen in EINER Anlage sind der Fall für AP-06/AP-15. Zwei Boxen sind noch kein Steuerungsverbund.

**Beispiel (Referenzunternehmen Ahrenberg).** E-1 Box Halle 1 (Bestand, liest Wechselrichter, Netzzähler, vier Unterzähler; steuert den Wechselrichter), E-2 Box Halle 2 (liest WAGO C-1 und den Ladepunkt), E-3 Box Lindach.

**Heute im Code.** Tabelle `device` (MIG/V1__core_schema.sql:54-62: external_ref, kind, status unclaimed|claimed ohne CHECK — einzige Schreibstelle services/api/src/main/java/com/voltpilot/api/repo/DeviceRepository.java:72), `device_enrollment` (MIG/V20260702040000__device_enrollment.sql:27-37), `device_edge_version` (MIG/V20260803000000__device_edge_version.sql:24-30), `lan_host`/`lan_seen_at` (MIG/V20260832000000__device_lan_address.sql:30-32). „Online“ = MAX(telemetry.received_at) im 5-Minuten-Fenster (services/api/src/main/java/com/voltpilot/api/repo/OverviewRepository.java:29-31). Umzug: `device_site_assignment.effective_at` (MIG/V20260843000000__component_edit_contract.sql:54-67). Kundenwort „VoltPilot-Box“ (PORTAL/komponenten.ts:268, :311-313), Box-Seite `#/anlage/{siteId}/box` (PORTAL/nav.ts:881).

**Abgrenzung.** Nicht das Gerät (das hängt hinter der Box), nicht die Datenquelle (der Weg zum Gerät).

> **Verfeinert durch AP-06 E2:** Die Zuständigkeit hängt an der DATENQUELLE, nicht am Gerät und nicht an der Komponente: alle Geräte hinter einem Erfassungsweg liest dieselbe Box, ein Wechsel nimmt alle mit.

> **Verfeinert durch AP-06 E4:** Registry-Push und Mess-Plan werden je Box aus ihren Zuständigkeiten zum Zeitpunkt zusammengesetzt — je Box eine DISJUNKTE Menge; ein Wechsel sind zwei Pushes (erst die alte Box ohne die Quelle, dann die neue mit ihr).

> **Verfeinert durch AP-06 E5/E12:** Der Herzschlag trägt additive Blöcke `data_sources[]` (Zustand je Quelle) und `supports[]` (Fähigkeiten); bis eine Box das meldet, gilt eine Cloud-Tabelle „Version → Fähigkeiten“.

> **Verfeinert durch AP-06 E6:** Das Lese-Budget bleibt je BOX (physischer Deckel); jede Datenquelle zeigt ihren Anteil, Anlage und Standort die Summe.

> **Verfeinert durch AP-06 E7/E11:** „Box tauschen“ überträgt ab dem Zeitpunkt Heimat-Anlage, Rolle, alle Zuständigkeiten, Mess-Selektionen, Freigaben und OTA-Zuordnung auf die Nachfolgerin. Eine Box = ein Netz: eine Quelle in einem anderen Netz braucht eine Box in diesem Netz.

> **Verfeinert durch AP-04 E11:** Ein Wechsel der zuständigen Box ist eine reine Zuständigkeitssache — Messstelle und Quellenbindung bleiben unberührt; ab dem Zeitpunkt nennt die Herkunft je Wert die neue Box.

**Box verbinden nach dem Scan des Gehäuse-QR (Konzept vp-qr-einstieg, entschieden 04.11.2026: QE-1 A, QE-2 A, QE-3 B, QE-4 A, QE-5 A).**
Die Kennung steht unten auf der Box, groß gedruckt wie „EDGE-K7M2XQ3“ („EDGE-“ und sieben Zeichen); der QR-Code darüber führt ins Portal. Das Portal zeigt sie überall so, wo der Kunde sie mit dem Aufdruck vergleicht, und sendet die kanonische Form („edge-k7m2xq3“).
Ohne Sitzung steht die Empfangsseite „Ihre VoltPilot-Box ist da“: nur, was im Code steht, keine Serverabfrage, nie ob die Box existiert, wem sie gehört oder ob sie online ist. Ein falsches Prüfzeichen heißt „Dieser Code ist nicht vollständig lesbar“.
Die Handlung heißt „Box verbinden“ (im Aufbau „VoltPilot-Box hinzufügen“), nie „koppeln“ oder „claim“. Danach sagt das Portal „wartet auf das erste Lebenszeichen“ mit Prüfliste und erst mit echtem Lebenszeichen „Ihre Box ist online“; „meldet sich“ steht nie für eine stumme Box.
Ist die Kennung unbekannt oder gehört die Box einem anderen Konto, sagt das Portal nicht, was davon gilt, und nennt kein fremdes Konto („Diese Kennung können wir nicht verbinden“); gehört sie schon zum eigenen, sagt es „Diese Box gehört schon zu Ihnen“.
Wortlaut: PORTAL/koppelTexte.ts; Weiche: PORTAL/koppelLink.ts.

## Datenquelle

*Sicht: Erfassung*

**Ein von einer Box erreichbarer Erfassungsweg — Adresse plus Protokoll — hinter dem ein oder mehrere Geräte antworten.**

Die Datenquelle ist der technische Zugang (Modbus TCP Host/Port/Geräte-ID, MQTT-Themen, HTTP-Auskunft, OCPP-Station). Sie gehört zeitgültig zu genau einer zuständigen Box (AP-06). Ein Controller mit mehreren Karten oder ein Gateway mit mehreren Zählern ist EINE Datenquelle mit mehreren Geräten. „Datenquelle“ ist ein Fachwort für Einrichtende, kein Wort der Auswertungsflächen.

**Beispiel (Referenzunternehmen Ahrenberg).** DQ-3: Modbus TCP 192.168.10.31, Geräte-IDs 1–4 — vier Unterzähler hinter einer Adresse, zuständig Box E-1. DQ-5: OCPP-Station AHR-LP-01, die sich selbst zur Box E-2 verbindet.

**Heute im Code.** Eigenes Objekt seit AP-06: `data_source` mit Kennzeichen DQ-n, Protokoll, Adresse, Geräte-IDs, Netzlage und Lesetakt (MIG/V20260911150000__uems_datenquelle_zustaendigkeit.sql:82), die zeitgültige Zuständigkeit `data_source_assignment` (MIG/V20260911150000__uems_datenquelle_zustaendigkeit.sql:210) und die Rückmeldung je Box und Quelle `device_data_source_status` (MIG/V20260916220000__uems_datenquellen_status.sql:5). Verweise auf den Weg tragen das Gerät (`geraet.data_source_id` mit `geraete_id`, MIG/V20260911200000__uems_geraet.sql:141) und die Komponente (`measurement_point.data_source_id`, MIG/V20260911150000__uems_datenquelle_zustaendigkeit.sql:322); `GET …/data-sources` nennt je Weg seine Geräte (`geraete[]`, docs/contracts/openapi.yaml:35483). Im Portal heißt der Weg am Gerät „Anbindung“ und im Anlege-Assistenten „Anschluss“ (PORTAL/glossar.ts:880); „Datenquelle“ steht nur noch beim Anbinden eines Gateways oder Loggers (PORTAL/glossar.ts:882).

**Abgrenzung.** Nicht das Gerät (was antwortet), nicht der Messkanal (was gelesen wird), nicht die Box (wer liest).

> **Verfeinert durch AP-06 E1:** ⚠ Die Datenquelle wird ein EIGENES Objekt (Kennzeichen DQ-x, Anlage, Protokoll, Adresse, Netzlage, Lesetakt, Verlauf); Komponenten verweisen additiv darauf. Der Bestand wird als Vorschlagsliste (Box + Protokoll + Adresse) gruppiert und vom Kunden bestätigt.

> **Verfeinert durch AP-06 E10:** Zwei Boxen dürfen dasselbe Gerät nur als gekennzeichnete Vergleichsquelle lesen, nach ausdrücklicher Bestätigung — und nie bei Protokollen oder Vorlagen, die nur einen Leser vertragen.

> **Verfeinert durch AP-06 E1/E2/E5/E12:** Identität, Zuständigkeitszeiträume (halboffen auf die Minute, nie überlappend, nie rückwirkend, beendet statt überschrieben), Doppel-Lesen, Fehlerklassen je Quelle und die Tabelle „Software-Stand → Fähigkeiten“ sind Vertrag: `docs/contracts/v2/data-source-assignment.md` mit `data-source-vectors.json` und `edge-capabilities.json` (AP-06 IP-1, Zwillinge `uems/DatenquelleRegeln` ⟷ `uemsDatenquelle.ts`).

> **Verfeinert durch AP-04 E4 · AP-05 E5:** Wandlerfaktor und Einstellungen hängen an der QUELLE (Gerät bzw. Gerät + Kanal), zeitgültig als Fassung; die Messstelle bleibt hardwarefrei.

**Anbindung statt Datenquelle (Konzept „Ein Gerät, ein Eintrag“, Captain 23.10.2026, GD-5 A).**
Der Aufbau zeigt, was man anfassen kann — je Kasten ein Eintrag; der Weg zu einem Gerät ist Teil seiner Seite und heißt dort „Anbindung“ (Adresse, lesende Box, Empfang, Last, Verlauf).
Die Kennung DQ-n bleibt die stabile Kennung im Box-Verkehr, im Protokoll und im Support; der Kunde sieht sie klein neben der Anbindung („Kennung DQ-1“).
In den Anlege-Assistenten („Steuerung verbinden“, WAGO-Steuerung) heißt der Schritt „Anschluss“; der Zwischenstand sagt „Anschluss gespeichert (Kennung DQ-1). Das Gerät entsteht erst mit „Anlegen“.“, und der Anschluss heißt wie das Gerät.
„Datenquelle“ steht nur noch, wo ein Weg ohne ein einzelnes Gerät entsteht: „Gateway oder Logger anbinden“ (Box-Seite, Messen-Assistent), hinter dem mehrere Geräte antworten; ein Weg ohne Gerät ist ein „Anschluss ohne Gerät“.
Welches Gerät hinter einem Weg steht, sagt allein der gespeicherte Verweis `geraet.data_source_id` — nie eine gleiche Adresse; die Meldung „Datenquelle liefert Daten“ nennt deshalb das Gerät („Anlagensteuerung liefert keine Daten — nicht erreichbar (Kennung DQ-1).“), ihr Bezug bleibt die Anlage.
Kundenwörter: `UEMS_ANBINDUNG`, `UEMS_ANSCHLUSS`, `UEMS_GATEWAY_ANBINDEN` (PORTAL/glossar.ts).

## Gerät (physisches Messgerät, Controller, Energiekarte)

*Sicht: Erfassung*

**Das physische Kästchen hinter der Box — Wechselrichter, Zähler, Ladestation oder ein Controller mit Energiekarten — mit Hersteller, Typ und Seriennummer.**

„Gerät“ folgt dem entschiedenen Naming Set A (Komponente · Gerät · VoltPilot-Box). Ein Gerät kann mehrere Komponenten speisen. Ein physisches Messgerät ist ein Gerät in seiner messenden Rolle; ein Zählerwechsel ist ein neues Gerät an derselben Komponente und derselben Messstelle (AP-04). Ein Controller (z. B. WAGO) ist ein Gerät, das Energiekarten trägt; jede Energiekarte speist eine Komponente (E12; Hardware-Details AP-05).

**Beispiel (Referenzunternehmen Ahrenberg).** GR-1 Hybrid-Wechselrichter (speist K-1 Wechselrichter und K-2 Speicher), GR-4 Unterzähler Spritzguss (Z-5a, ab 18.11.2026 Z-5b), GR-7 WAGO-Controller C-1 mit EK-1…EK-4.

**Heute im Code.** Naming Set A entschieden (DATA/vp-komponenten-einheit-h2/report.md:923-924, :758-762; „EIN Gerät speist MEHRERE Komponenten“ :766-767); Portal „Gerät = a physical box the edge reports BEHIND the VoltPilot-Box“ (PORTAL/komponenten.ts:234-249); Vertrag `driver` brand/model/family/communication/connection (docs/contracts/v2/edge-entity.schema.json:296, :365-367); `edge_source_id` (MIG/V20260720010000__u2_geraete_adoption.sql:27). Controller/Energiekarte heute nicht vorhanden — nächstes: `modbus-generic` (services/api/src/main/resources/entitytypes/catalog.json:352) und Selbstbau-Tür (services/api/src/main/java/com/voltpilot/api/components/SelfBuildDefinition.java:54).

**Abgrenzung.** Nicht die Komponente (das EMS-Objekt), nicht die Datenquelle (der Weg).

> **Verfeinert durch AP-05 E4:** Die Identität einer Energiekarte ist (Gerät, Steckplatz); eine Karten-Seriennummer ist optionaler Freitext, ein Steckplatzwechsel eine ausdrückliche Zuordnung.

> **Verfeinert durch AP-05 E6:** Kartenwechsel und Zählerrücksetzung sind Gerätegrenzen OHNE Gerätewechsel — ein Ereignis an der Komponente mit Zeitpunkt und optionalem Endstand.

> **Verfeinert durch AP-04 E10:** Ein Controller-Wechsel ist EIN Vorgang am Gerät: Karten gelten als übernommen, je Karte abwählbar; alle Komponenten wechseln auf das neue Gerät, alle Messstellen binden automatisch an die neuen Kanäle.

**Gerätesuche (Konzept „Geräte suchen“, Captain 30.10.2026, DP-1 C, DP-2 bis DP-7 A).**
„Geräte suchen“ startet auf der VoltPilot-Box einen lesenden Suchlauf in ihrem Heimnetz (höchstens 3 Minuten, je Netz höchstens /24); die Sache heißt „Gerätesuche“, auch im Satz „Update nötig für: Gerätesuche“. Das Filterfeld im Aufbau heißt darum „Liste durchsuchen“, die Kachel im Katalog „Im Heimnetz suchen“.
Die Funde stehen in sechs Gruppen in fester Reihenfolge: „Braucht Ihre Hilfe“, „Bereit zum Übernehmen“, „Erkannt, mit dieser Box noch nicht anbindbar“, „Vielleicht ein Energie-Gerät“, „Schon eingerichtet“ und „Weitere Geräte im Heimnetz“ (Telefone und Rechner nur als Anzahl, nie mit Namen oder MAC-Adresse).
Die Erkennung steht als Wort: „sicher erkannt“ (das Gerät hat Hersteller, Typ oder Seriennummer selbst gesagt), „wahrscheinlich“ (Merkmale passen, Übernehmen nur mit Bestätigung), „nur erreichbar“; „Woran erkannt?“ nennt die Merkmale.
„Übernehmen“ öffnet den bestehenden Anlege-Fluss mit dem Anschluss aus der Suche; der Verbindungstest startet von selbst und liest nur. Gleich ist ein Fund nur über seine Seriennummer, nie über dieselbe Adresse; eine neue Adresse desselben Geräts ist ein Vorschlag, den ein Tipp übernimmt (dieselbe Komponente, eine neue Fassung).
Kundenwörter: `UEMS_GERAETE_SUCHEN`, `UEMS_GERAETESUCHE`, `UEMS_IM_HEIMNETZ_SUCHEN`, `UEMS_LISTE_DURCHSUCHEN` (PORTAL/glossar.ts).

**Gerätegruppen im Aufbau (Konzept „Geräte gruppiert“, Captain 07.11.2026, GR-1 A, GR-2 A, GR-3 A).**
Der Aufbau ordnet die Geräte einer Box in fünf feste Gruppen, in der Reihenfolge des Anlagenkopfs: „Erzeugung“, „Speicher“, „Netz“, „Verbrauch“ und „Laden“ — dieselben Wörter wie Energiefluss und Cockpit. Leere Gruppen entfallen; Köpfe stehen erst ab zwei Gruppen in einer Box, an einer Anlage mit mehreren Boxen je Box. Gruppen klappen nicht.
Jedes Gerät steht einmal, in der ersten Gruppe, zu der es gehört: ein Hybrid-Wechselrichter unter „Erzeugung“ (seine Zeile zeigt dort die PV-Leistung, den Ladestand zeigen Anlagenkopf und Aufklappen), eine Anlagensteuerung ebenso, eine Ladesäule unter „Laden“, Heizstab, Wärmepumpe, Schalter und Unterzähler unter „Verbrauch“. Darin nach Namen, natürlich („Kaco 2“ vor „Kaco 10“), im Verbrauch die Unterzähler zuerst; nie nach Leistung.
Der Kopf nennt die Anzahl und die Summe der Zeilen — nur bei mindestens zwei Zeilen, die alle einen aktuellen Wert haben; sonst „1 Gerät ohne aktuellen Wert“, nie eine Teilsumme und nie eine 0. Unter „Laden“ steht der Wortlaut des Cockpits („2 von 4 laden · 18,2 kW“). Unter Suche und Filter steht keine Summe.
Nichts zählt doppelt: mischt „Verbrauch“ Unterzähler und einzelne Verbraucher, entfällt die Summe (ein Heizstab kann hinter einer Unterverteilung hängen); „Netz“ summiert nie (zwei Zähler messen oft denselben Anschluss), ein Ladestand in % auch nicht.
Kundenwörter: `AUFBAU_ERZEUGUNG`, `AUFBAU_SPEICHER`, `AUFBAU_NETZ`, `AUFBAU_VERBRAUCH`, `AUFBAU_LADEN` (PORTAL/glossar.ts); Regeln: PORTAL/aufbauGruppen.ts.

## Komponente

*Sicht: Erfassung*

**Das EMS-Objekt in einer Anlage, das misst und/oder gesteuert wird — mit Rolle im Energiefluss, Messkanälen und Freigabe-Zustand.**

Unverändert aus dem Einheitsmodell: die Komponente ist die Zeile, die der Kunde als „Wechselrichter“, „Speicher“, „Zähler Halle 2“ oder „Ladepunkt“ sieht. Sie gehört zu genau einer Anlage (elektrisches System) und wird von genau einem Gerät gespeist. Ihre Messkanäle sind die Quellen der logischen Messstellen. Steuern ist eine getrennte Freigabe je Komponente („Steuern freigeben“).

**Beispiel (Referenzunternehmen Ahrenberg).** K-1 Wechselrichter, K-2 Speicher, K-3 Netzzähler Halle 1, K-8.1…K-8.4 Zähler je Energiekarte, K-9 Ladepunkt (bis 30.11.2026 „Nur messen“).

**Heute im Code.** `measurement_point` mit `entity_type` = v2-Entität (MIG/V20260718000000__v2_entity_registry.sql:4-5, :22-24), Basis MIG/V20260709000000__measurement_point.sql:27-60 (role, label, brand, model, communication, connection_json, unit, device_id, control, capacity_kwp); `source_kind` builtin|certified|custom|composed (MIG/V20260815000000__component_template.sql:208-221). Kundenwort „Komponente“ statt „Entität“/„Anlagenteil“ (PORTAL/copy.test.ts:77,80). Freigabe-Stufen „Nur messen / Von VoltPilot freigegeben / Noch nicht am Prüfstand / Geprüfte Vorlage / Von Ihnen freigegeben“ (PORTAL/schaltFreigabe.ts:401-444); „Noch nicht am Prüfstand“ trägt ein schaltbarer Typ, den der Katalog nur im Simulator geprüft hat (`certificationStatus` am Entitäts-DTO). Kein Status-/Aktiv-/Archiv-Feld (17× `ALTER TABLE measurement_point`, keines fügt eines hinzu).

**Abgrenzung.** Nicht das Gerät (physisch), nicht die Messstelle (fachlich, überlebt die Komponente).

> **Verfeinert durch AP-07 E2:** ⚠ Die Messreihe ist an der KOMPONENTE geschlüsselt (Mandant + Komponente + Messkanal) — das ERSETZT AP-00 §6.4 „die Reihe bleibt am Gerät geschlüsselt“. Gerät samt Einbau, lesende Box, Einstellungs-Fassung und Katalogstand reisen als Herkunft je WERT mit.

> **Verfeinert durch AP-07 E8:** Kein Unclaim, Box-Tausch oder Komponenten-Löschen vernichtet Messreihen oder Ereignisse: die Box wird „ausgebaut“, die Reihen bleiben mit ihrer Herkunft. Löschen ist nur der ausdrückliche Purge.

## Messkanal

*Sicht: Erfassung*

**Eine einzelne gelesene Größe einer Komponente — benannt nach dem Messpunkt-Katalog, mit Einheit, Wertart und Qualität je Wert.**

Der Messkanal ist die technische Reihe: „Zähler EK-2, Wirkenergie Bezug“. Er entsteht mit der Komponente und stirbt mit ihr; ein neues Gerät hat neue Kanäle. Er ist NIE das, worüber der Kunde berichtet — das ist die Messstelle, der er als führende Quelle dient.

**Beispiel (Referenzunternehmen Ahrenberg).** K-3 · Wirkenergie Bezug (Zählerstand, kWh), K-1 · PV-Leistung (Momentanwert, kW), K-9 · Energie je Ladevorgang.

**Heute im Code.** Kein Objekt, ein String: `channel` in `telemetry_v2(time, tenant_id, site_id, device_id, entity_id, channel, value)` (MIG/V20260718010000__telemetry_v2.sql:27-36) bzw. `point_key` in `device_measurement_sample` mit `quality` good|uncertain|invalid|stale|device_error und `aggregation_kind` gauge|counter|state|event|bitfield|text|none (MIG/V20260848000000__additional_measurement_pipeline.sql:27-55). Katalog mit 2 341 Punkten, Felder point_key/unit/aggregation_kind/… (catalog/measurement-points/README.md:17-28). Einheit nur `measurement_point.unit` Default kW (MIG/V20260709000000:45); Richtung nur als Vorzeichen-Konvention (docs/contracts/v2/mqtt-telemetry-2.0.schema.json:8). Kundenwort „Messwert“, nie „Messpunkt“ (PORTAL/copy.test.ts:78); Auswahl heißt „Beobachtete Register/Messwerte“ (PORTAL/beobachteteRegister.ts:45-60).

**Abgrenzung.** Nicht die Messstelle (fachliche Identität), nicht die Messgröße (das Attribut).

> **Verfeinert durch AP-07 E1:** Die Strecke der Zusätzlichen Messwerte wird die EINE Messwert-Strecke, additiv erweitert um Komponente, Herkunft und Fassung; die Kern-Telemetrie bleibt der Betriebs-Pfad (Cockpit, Fahrplan, Regelung) und trägt keine Messstellen-Reihe.

> **Verfeinert durch AP-07 E6/E7:** Jeder Messkanal jeder Komponente bekommt Viertelstunden- und Tageswerte für zehn Jahre (Retention 3 653 Tage) — eine Regel, kein Sonderfall.

> **Verfeinert durch AP-07 E9:** Die Kadenz ist ein Feld der Quellenbindung, zeitgültig; sie reist als Soll zur Box und wird je Viertelstundenwert als „erwartet“ gespeichert. Eine Lücke beginnt ab 2 × Kadenz ohne guten Wert.

> **Verfeinert durch AP-07 E3/E13:** Derselbe Wert ist Reihe + Messzeit — die Sequenz ist nur noch Kennzeichen: dasselbe Paket zweimal ist EIN Wert, ein abweichender Wert zur selben Messzeit wird abgewiesen und als `duplicate_conflict` festgehalten, der erste bleibt. Eine Messzeit mehr als 5 Minuten in der Zukunft oder älter als 90 Tage wird abgewiesen; ein Uhrsprung wird gemeldet, der Wert bleibt. Die 15 Angaben je Wert und diese Ableitung stehen als Vertrag mit Vektoren in `docs/contracts/v2/messwert-herkunft.md` (AP-07 IP-1).

> **Verfeinert durch AP-05 E9:** Standardsatz für eine Energiekarte: 13 Kanäle bei 60 s; die Wirkleistung gesamt bildet die Box als Summe, die Hauptzuleitung darf 10 s.

## Logische Messstelle

*Sicht: Zustand*

**Die fachliche Identität einer Messung mit eigenem Kennzeichen, die Gerät, Kanal, Box und Erfassungsweg überlebt — und in allen drei Sichten (Ort, Organisation, elektrisch) zugeordnet ist.**

Die Messstelle ist das zentrale Objekt des Unternehmens-Energiemanagements. Sie hat Kennzeichen (E10), Namen, Messgröße mit Medium (E11), Richtung und Wertart. Sie ist gemessen (führende Quelle = ein Messkanal, zeitgültig; Vergleichsquellen AP-04) oder berechnet (Summe, Differenz, fester Anteil — AP-10). Ihre Zuordnungen zu Ort, Anlage/elektrischer Stellung, Prozess und Kostenstellen sind zeitgültig und bleiben nachvollziehbar. Bis 100 je Kundenbereich im ersten Umfang.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-06 „Spritzguss SG01–SG06“: Ort B-1, elektrisch AN-1 Unterzähler von MS-01, Prozess Spritzguss, Kostenstelle 4100, führende Quelle K-5 (Z-5a bis 18.11.2026, danach Z-5b); Oktober 2026: 55 100 kWh.

**Heute im Code.** Heute nicht vorhanden. Die Identität einer Reihe ist heute (tenant, site, device, entity_id, channel) bzw. (tenant, site, device, point_key) — ein Zählerwechsel ist heute eine neue Reihe. Nächstes: `device_measurement_selection.entity_id` bindet einen Punkt an eine Komponente (MIG/V20260855000000__measurement_selection_per_component.sql:16,44-45), Geräteumzug lässt Historie am alten Ort (MIG/V20260850000000__measurement_history_device_move.sql).

**Abgrenzung.** Nicht der Messkanal (technisch), nicht die Komponente (Gerätesicht). Ein Zählerwechsel ändert die Quelle, nie die Messstelle.

> **Verfeinert durch AP-04 E1:** ⚠ Eine Messstelle hat genau EINE Hauptgröße (identitätsstiftend, nie änderbar) und 0..n Nebengrößen desselben Messortes, jede mit eigener führender Quelle — das ERSETZT AP-00 §4.2 „Messstelle 1 : 1 Messgröße“ (AP-04 W1). Nebengrößen tragen nie Bilanz oder Bericht.

> **Verfeinert durch AP-04 E3:** Vergleichsquellen werden mit Zweck gekennzeichnet (Plausibilität · Ersatz bei Ausfall · Abrechnungszähler) und beide Werte nebeneinander gezeigt — ohne Bewertung, ohne Ersatz.

> **Verfeinert durch AP-16 E10 (IP-17/IP-18):** Eine Vergleichsquelle trägt eine **Toleranz** als Fassung (Startwert 2 % je Monat, änderbar mit Begründung ab dem laufenden Monat). Liegt die Monatsabweichung darüber, steht unter der Quelle-Karte ein Befund „Abweichung x % (Toleranz y %) — bitte prüfen“ — ohne Ursache; die Werte stehen weiter nebeneinander, keiner ersetzt den anderen. Messmittel-Angaben ohne Erhebung heißen „nicht erhoben“; ein wesentlicher Einsatz mit solchen Messmitteln wird zur **Prüfaufgabe**.

> **Verfeinert durch AP-04 E7:** Das Kennzeichen ist vierstellig fortlaufend („MS-0001“) je Kundenbereich, änderbar auf 2–16 Zeichen (Großbuchstaben, Ziffern, „-“, „.“, „/“); archivierte Kennzeichen bleiben belegt.

> **Verfeinert durch AP-04 E8:** Eine Messstelle OHNE Quelle ist erlaubt und eingerichtet (Kennzeichen + Name + Hauptgröße + Ort); ihre Beobachtung ist „keine Datenquelle“, und in Bilanz und Bericht steht sie als „ohne Werte“ — nie als 0.

> **Verfeinert durch AP-04 E12:** Die elektrische Stellung „Unterzähler von …“ bezieht sich auf die übergeordnete MESSSTELLE derselben Anlage (zeitgültig, Tag), nicht auf eine Komponente.

> **Verfeinert durch AP-04 E2:** Ein Quellenwechsel trägt einen Zeitpunkt auf die Minute (Zeitzone des Standorts, Vorgabe „jetzt“); Vergangenheit ist erlaubt und als „rückwirkend“ markiert, Zukunft heißt „angekündigt“. Lücke und Überlappung werden angezeigt, nie aufgefüllt.

> **Verfeinert durch AP-04 E6:** Bestandskomponenten werden als Vorschlagsliste je Standort übernommen („Alle übernehmen“ erst nach Sichtung); Bestandskunden ohne „Messen & Auswerten“ bekommen keine Messstellen.

> **Verfeinert durch AP-05 E3:** Bei einer Energiekarte ist der Zählerstand der Karte die Hauptgröße und die Wirkleistung eine Nebengröße; eine auf der Box integrierte Energie darf nur als gekennzeichnete Vergleichsgröße auftreten.

> **Verfeinert durch AP-04 IP-1:** Die Regeln der Messstelle sind ein Vertrag mit geteilten Vektoren: `docs/contracts/v2/messstelle.md` (Schema `messstelle.schema.json`, Vektoren `messstelle-vectors.json`). Ein Kennzeichen geht nie an eine ANDERE Messstelle — auch das frühere einer umbenannten bleibt belegt; „genau ein Hauptzähler je Anlage“ heißt: je Anlage und Richtung einer, alle am selben Zähler (MS-01 Bezug und MS-02 Abgabe an K-3); eine neue Quelle beendet die laufende genau zu ihrem Beginn, eine Lücke bleibt als Abschnitt ohne Quelle sichtbar; eine berechnete Messstelle braucht keinen Ort. Zwillinge: `services/api .../uems/MessstelleRegeln` und `frontend/portal/src/uemsMessstelle.ts` — noch ruft niemand an.

**Woher die Werte kommen (Konzept Messen m1, Captain-Freigabe 05.10.2026).**
Auf den Flächen unter Messen heißt die führende Quelle einer Messstelle „Woher die Werte kommen“; „Quelle“ bleibt das Fachwort im Aufklapper und in den Dialogen.
Eine gemessene Messstelle hat einen von zwei gleichwertigen Wegen: „Automatisch von einem Gerät“ (ein Messwert einer Komponente, laufend, meist jede Viertelstunde) oder „Von Hand ablesen“ (Zählerstände, die jemand einträgt).
In der Liste heißen sie „automatisch vom Gerät“ und „von Hand abgelesen, monatlich“; eine berechnete Messstelle ist „berechnet aus anderen Messstellen“, und ohne Weg steht „noch keine Quelle“, nie „Keine Datenquelle“.
Der Ableserhythmus ist fest monatlich (AP-09 Z7): nach zwei Monaten ohne Ablesung erinnert die Wiedervorlage; mit der ersten Ablesung entsteht die Ablesungsquelle, und nur eine Messstelle mit einem Zählerstand als Hauptgröße lässt sich ablesen.
„Aus anderen Messstellen berechnet“ ist kein dritter Weg im Messstellen-Dialog: ein Summenwert entsteht an der Anlage, an der seine Messwerte liegen, und „Summenwert anlegen“ steht unter Messen nicht mehr (Konzept §6.10).
Die Liste erklärt das Wort mit einem Satz unter dem Titel und dem Aufklapper „Was ist eine Messstelle?“ (Klartext, ein Beispiel aus der eigenen Firma, die Abgrenzung zum Gerät).
Kundenwörter: `UEMS_WOHER_DIE_WERTE`, `UEMS_WEG_GERAET`, `UEMS_WEG_ABLESEN`, `UEMS_NOCH_KEINE_QUELLE`, `UEMS_ABLESERHYTHMUS` (PORTAL/glossar.ts).

**Seite einer Messstelle (Konzept Messen m1 §6.4/§6.5, Messen-Bau m2).**
Der Kopf nennt Name und Kennzeichen, darunter Medium, Ort und Standort; der Lebenszyklus steht nur, wenn er nicht „aktiv“ ist.
Die Zustandszeile sagt mit dem Satz des Servers, ob Werte kommen („Abgelesen am 01.10.2026“); bei einem Ablesezähler steht oben genau ein Schritt: „Ablesung eintragen“.
Die Leitkachel nennt die Menge des letzten vollständigen Monats in der Rolle der Messstelle („Verbrauch September 2026“, „Erzeugung …“, „Einspeisung …“) mit dem Vergleich zum Vorjahresmonat; daneben stehen „Zählerstand“ und bei einem Ablesezähler „Nächste Ablesung“ mit „im Plan“ oder „überfällig“.
Die Werte heißen nach der Rolle: „Verbrauch je Monat“ (zwölf Monate als Balken), „Verbrauch am Tag“, „Verbrauch in der Woche“; ein Ablesezähler kennt nur Monat und Jahr.
„Zuordnung“ ist eine Karte mit vier Zeilen: Ort, „Im Stromnetz“ (Fachwort: elektrische Stellung, also Hauptzähler, Unterzähler oder Abzweig), Prozess und Kostenstellen, je mit „Ändern“; der Dialog der zweiten Zeile heißt „Stellung im Stromnetz ändern“.
Ohne Änderung steht im Dialog grau „Heute gilt: …“, und der Knopf wartet, bis etwas anders ist; das ist kein Fehler.
Ohne Quelle sagt auch die Zustandszeile „Noch keine Quelle“, nie „Keine Datenquelle“; ein unvollständiger Monat trägt in der Leitkachel die Marke „unvollständig“ und keinen Vergleich zum Vorjahr.
Eine berechnete Messstelle zeigt „Zusammengesetzt aus“ mit ihren Termen; „Formel ändern“ öffnet den Formel-Dialog des Summenwerts.
Aus „Stand an einem Tag ansehen“ geöffnet zeigt die Seite diesen Tag mit der Marke „Stand … · Nur lesen“ und „Zurück zu heute“ und bietet keinen Schreibweg.
Eine Ablesung „zählt zum“ Monat ihres Zeitraums: „Zählt zum Oktober 2026 – dem Zeitraum seit der letzten Ablesung am 01.10.“; die Wahl des Monats steht nur, wenn der Zeitraum mehr als einen Monat berührt.
Die Zeitzone steht einmal am Fuß („Zeiten: Europe/Berlin (Zeitzone des Standorts Werk Ahrenberg) · Stand 06.10.2026, 17:42“), am Uhrzeitfeld nur ihr Kürzel („MESZ“, „MEZ“).
Kundenwörter: `UEMS_ZUORDNUNG`, `UEMS_IM_STROMNETZ`, `UEMS_NAECHSTE_ABLESUNG`, `UEMS_ABLESUNG_EINTRAGEN` (PORTAL/glossar.ts).

**Ablese-Runde je Gebäude (Konzept Messen m1 §6.5, Variante 3A, Messen-Bau m2).**
„Halle 1 ablesen“ trägt alle Zähler eines Orts ein, die von Hand abgelesen werden - dieselben, die die Wiedervorlage als „8 Zähler in Halle 1 ablesen“ bündelt.
Ein Zeitpunkt („Abgelesen am“) gilt für alle; je Zähler steht der letzte Stand („zuletzt 647.760 kWh“) neben einem Feld.
„Weiter“ speichert die Reihe und springt zum nächsten Zähler; die Antwort bestätigt grün („gespeichert · 216.300 kWh seit 01.10.“), „3 von 8 eingetragen“ zeigt den Fortschritt.
Eine Ablesung der Runde ist dieselbe wie an der Messstelle (gleiche Route, gleiche Rechte, gleiche Prüfung); der Monat ist die Vorgabe mit dem größten Anteil, und ein Zeitraum über drei oder mehr Monate wird an der Messstelle eingetragen.
Der Satz einer Prüfung steht am Zähler, die Runde läuft weiter; „Fertig“ führt zurück in die Liste.
Einstieg: „Ablesen ›“ im Kopf der Ortskarte in der Liste und der Schritt „Ablesungen eintragen“ der Wiedervorlage; „Öffnen“ im Jahresplan zeigt die Liste des Orts.
Kundenwort: `UEMS_ABLESEN` (PORTAL/glossar.ts).

## Summenwert

Das Kundenwort für eine berechnete Messstelle vom Typ **gewichtete Summe**:
aus Registern und anderen berechneten Messstellen derselben Anlage, mit
Vorzeichen und Faktor. Kein eigenes drittes Objekt. Die Messstellen-Welt
nennt sie weiterhin „berechnet (Summe)“ mit Kennzeichen; „Gesamt-PV“ bleibt
Cockpit-Wort. „Gesamtwert“, „PV gesamt“ und „Helfer“ sind keine neuen
Produkttexte (freie Kundennamen bleiben erhalten). Konstante `SUMMENWERT`
in `frontend/portal/src/glossar.ts`; Umstellung der Bestandsflächen H-5/H-7.

Die Rolle ist eine gesonderte Zuordnung am Gerät: PV-Produktion, Verbrauch,
Netz oder keine Rolle (Vorgabe). Sie wirkt ab jetzt auf die Anlagen-Anzeige,
mit Änderungsprotokoll. Ein Wert zählt je Anlage und Rolle einmal, Netz hat
höchstens einen maßgeblichen Wert. Vertrag und Zwillinge:
[`rollen-zuordnung.md`](../contracts/v2/rollen-zuordnung.md).

## Messgröße, Medium, Einheit, Richtung, Wertart

*Sicht: Zustand*

**Die Attribute, die sagen, WAS eine Messstelle misst: Medium (Strom, Gas, Wärme, Wasser, Druckluft), Größe (Wirkenergie, Leistung, Volumen), Einheit, Richtung (Bezug, Abgabe, Erzeugung, Laden/Entladen) und Wertart (Zählerstand, Intervallmenge, Momentanwert).**

Das Medium ist ein geschlossenes Vokabular an der Messstelle; im ersten Umfang ist nur „Strom“ wählbar, die anderen sind vorbereitet, nicht ausgebaut (E11). Hier hängt der Haken: Verbrauchsbildung (AP-08) und Katalog kennen nur Strom; ein Gas-Wert bekommt einen Platz, aber keine Auswertung. „Einheit“ ist die physikalische Einheit (kWh, kW, m³) — nicht zu verwechseln mit dem „Einheitsmodell“, dem Namen des vereinheitlichten Komponenten-Modells.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-01: Strom · Wirkenergie · kWh · Bezug · Zählerstand + 15-min-Menge. MS-21: Gas · Volumen · m³ · Bezug · Zählerstand monatlich (vorbereitet).

**Heute im Code.** Medium heute nicht vorhanden (`grep -rniE 'medium|\bgas\b|waerme|wasser' MIG` → nur Prosa; Katalog 0 Treffer gas/wasser/wärme, catalog/measurement-points/README.md). Wertart ≈ `aggregation_kind` (catalog/measurement-points/schema/catalog.schema.json:138); Einheit `unit` (MIG/V20260709000000:45); Richtung per Vorzeichen (docs/contracts/v2/mqtt-telemetry-2.0.schema.json:8) und in der Topologie als `direction in|out` (docs/contracts/v2/topology-read-model.md:23-26).

**Abgrenzung.** Attribute der Messstelle, keine eigenen Objekte.

> **Verfeinert durch AP-04 E1:** Medium, Größe, Einheit, Richtung und Wertart sind Attribute der HAUPTGRÖSSE; jede Nebengröße trägt denselben Satz für sich.

> **Verfeinert durch AP-07 E12:** Die Wertart bestimmt die Cloud beim Schreiben aus Katalog bzw. Vorlage zur Messzeit und speichert sie je Rohwert und je Viertelstundenwert. Ein Punkt OHNE Wertart ist nicht an eine Messstelle bindbar.

## Prozess

*Sicht: Organisation*

**Eine betriebliche Tätigkeit, die Energie einsetzt (Spritzguss, Druckluft, Logistik) — organisatorisch, gebäude- und standortübergreifend.**

Prozesse bilden die zweite Sicht auf dieselben Messstellen. Ein Prozess kann Messstellen in mehreren Gebäuden, Anlagen und Standorten haben. Prozesse dürfen einen übergeordneten Prozess haben (Prozessbaum, eine Ebene). Sie sind der Anker für „wesentliche Energieeinsätze“ (AP-16) und Prozesskennzahlen (AP-11) — über den Energieeinsatz (AP-16 E1 = A: genau ein Prozess × ein Träger, mit Verantwortlichem, Einflussgrößen, Messbedarf und Einstufungs-Fassungen; der Prozess selbst bleibt unverändert).

**Beispiel (Referenzunternehmen Ahrenberg).** P-1 Spritzguss läuft in Halle 1 (MS-06, AN-1) und Halle 2 (MS-11, AN-2); P-2 Montage in Halle 2 und Werk Lindach; P-3 Druckluft ist Querschnitt (70 % Spritzguss, 30 % Montage — über die Kostenstellen-Verteilung, AP-16 W2: die Zuordnung Messstelle → Prozess bleibt ohne Anteil, die Bewertung zählt MS-07 einmal in P-3).

**Heute im Code.** Heute nicht vorhanden (`grep -rniE '\bprocess\b|prozess' MIG` → nur MIG/V20260842000000__flow_claim.sql:8 Prosa).

**Abgrenzung.** Nicht der Bereich (räumlich), nicht die Kostenstelle (buchhalterisch, mit Prozentaufteilung).

**Reiter „Prozesse“ (Konzept Messen m1 §6.7, Entscheid 4).**
Unter dem Titel steht: „Arbeitsschritte, die Energie brauchen – und was sie verbraucht haben.“; „Was ist ein Prozess?“ klappt Klartext, Beispiel und Abgrenzung zur Kostenstelle auf.
Je Prozess steht, wovon er gemessen wird, mit dem Wert der Messstelle im Zeitraum: „gemessen von AZ-3 Zähler Druckluft“; eine Prozess-Summe (eine berechnete Messstelle des Prozesses) hat Vorrang („zusammengerechnet in MS-20 …“).
Mehrere gemessene Messstellen ohne Summe stehen einzeln („2 Messstellen, einzeln“), nie addiert; zählt eine Messstelle schon bei einem anderen Prozess, steht „auch bei {Prozess} gezählt“.
Ohne Messstelle: „noch keine Messstelle zugeordnet“ mit dem Weg „Messstelle zuordnen“ (zugeordnet wird an der Messstelle).
Kundenwörter: `GEMESSEN_VON`, `ZUSAMMENGERECHNET_IN`, `AUCH_BEI`, `NOCH_KEINE_MESSSTELLE_KLEIN` (PORTAL/kostenstellenUebersicht.ts), Erklärung `prozess` (PORTAL/begriffe.ts).

## Kostenstelle

*Sicht: Organisation*

**Eine Verrechnungseinheit des Kunden (Nummer + Name), der Energiemengen ganz oder zu festen Anteilen zugeordnet werden.**

Kostenstellen sind flach und kommen aus der Buchhaltung des Kunden. Eine Messstelle kann auf mehrere Kostenstellen mit festen Prozentanteilen verteilt werden (Summe 100 %, Rechnung in AP-10). Die Zuordnung ist zeitgültig: ein neuer Kostenstellenplan verändert keinen alten Bericht.

**Beispiel (Referenzunternehmen Ahrenberg).** 4100 Spritzguss, 4200 Montage, 4300 Logistik, 9000 Infrastruktur (ab 01.01.2027 aufgeteilt in 9010/9020), 9100 Verwaltung. MS-07 Druckluft: 70 % → 4100, 30 % → 4200.

**Heute im Code.** Heute nicht vorhanden (`grep -rni 'kostenstelle|cost_center' MIG` → 0).

**Abgrenzung.** Nicht der Prozess (Tätigkeit), nicht der Bereich (Raum). Prozess und Kostenstelle sind zwei getrennte Achsen (E5).

> **Verfeinert durch AP-10 E11/E12:** Die „festen Prozentanteile“ aus AP-00 werden eine eigene zeitgültige Beziehung Messstelle → Kostenstelle (Tage): an jedem Tag mit Zeilen genau 100 %, sonst „nicht verteilt“. Sie wirkt je Tag auf die Tagesmenge (kein Stichtag), endet mit der Kostenstelle und kennt keine dynamischen Schlüssel. Regeln: `docs/contracts/v2/verteilung.md`.

**Reiter „Kostenstellen“ (Konzept Messen m1 §6.6, Captain-Freigabe 05.10.2026).**
Unter dem Titel steht die Erklärung: „Wem Ihr Verbrauch in der Kostenrechnung zugerechnet wird.“; „Was ist eine Kostenstelle?“ klappt Klartext, ein Beispiel aus den eigenen Kostenstellen und die Abgrenzung zum Prozess auf.
Je Kostenstelle steht die Summe der Kostenstellen-Sicht mit ihren Posten; ein Posten nennt seine Herkunft in Alltagswörtern: „ganz“ (die Messstelle gehört ganz zu ihr), „30 % von 88.200 kWh“ (Anteil und die Menge der Messstelle aus der Werte-Route), „berechnet · ganz“.
Messstellen ohne Verteilungszeile im Zeitraum heißen auf dieser Fläche „Ohne Kostenstelle“ statt „nicht verteilt“ - ein Zustand, kein Fehler („Ihr Verbrauch ist keiner Kostenstelle zugerechnet. Ordnen Sie sie an der Messstelle zu, wenn sie in die Kostenrechnung gehören.“).
Eine Gesamtsumme über Kostenstellen gibt es nicht, und kein Satz erklärt ihr Fehlen auf der Fläche; der Grund steht im Aufklapper.
Solange die Sicht Ablesezeiträume nicht verteilt, sagt die Fläche bei Ablesezählern einmal: „Für {Zeitraum} noch keine Werte. Ihre Zähler werden monatlich abgelesen, diese Ansicht verteilt heute je Tag. Die Monatsmengen stehen an jeder Messstelle. Sie müssen nichts tun.“
Kundenwörter: `OHNE_KOSTENSTELLE`, `GANZ`, `ANTEIL_VON`, `ABLESUNG_OHNE_TAGESWERT` (PORTAL/kostenstellenUebersicht.ts), Erklärung `kostenstelle` (PORTAL/begriffe.ts).

## Betriebsmodell (übernommen)

*Sicht: Betrieb*

**Die vom Kunden gewählte Betriebsweise einer Anlage (Lastspitzenkappung, Marktoptimierung, Atypische Netznutzung); es läuft immer nur eines je Anlage.**

Unverändert übernommen aus Steuerung Stufe 5 und dem Anwendungs-Zielbild: das Betriebsmodell hängt an der Anlage, nie am Standort. „Anwendung“ bleibt das interne Katalogwort; `site.profil` (privat|gewerbe) ist nur Voreinstellung und Tonalität. Für einen reinen Messkunden ist kein Betriebsmodell gewählt — das ist ein vollwertiger Zustand („reine Messung“).

**Beispiel (Referenzunternehmen Ahrenberg).** AN-1: Lastspitzenkappung, läuft seit 02.05.2024. AN-2, AN-3: keines (reine Messung). Der Ladepark-Rahmen an NA-2 ab 01.12.2026 ist Schutz, kein Betriebsmodell.

**Heute im Code.** `site_profile_state(site_id, profile, state an|aus)` (MIG/V20260723000000__site_profile_state.sql:26-36); Katalog services/api/src/main/java/com/voltpilot/api/profile/AnwendungKatalog.java:55-64; Portal „Betriebsmodell“ als Wahl mit Folgen im Blatt des Speichers (PORTAL/steuerung/Blaetter.tsx:796), „läuft seit …“ (PORTAL/betriebsmodelle.ts:110-137), Grundzustand „Eigenverbrauchs-Fahrplan“ (:274-278); Kundenwort-Regel (PORTAL/copy.test.ts:103-113). Entscheidungen DATA/vp-steuerung-konzept-b3/report.md:146, DATA/vp-portal-zielbild-anwendungen/report.md:324.

**Abgrenzung.** Nicht die Regel (Ausnahme obendrauf), nicht die Steuerart (Grundverhalten je Verbraucher), nicht der Zustand „steuert“ (Beobachtung).

> **Verfeinert durch AP-01 E11:** „Marktoptimierung“ bleibt das Kundenwort und eine Option der Radiogruppe Betriebsmodell — nicht „Arbitrage“.

> **Verfeinert durch AP-03 E15:** Wird ein Bedienrecht entzogen, bleiben gesetzte Handeingriffe bis zum Ablauf oder bis ein Berechtigter sie beendet; die Zone „Jetzt“ nennt Urheber und „Bedienrecht beendet am …“.

## Regel und Steuerart (übernommen)

*Sicht: Betrieb*

**Regel = Wenn/Dann-Ausnahme, die immer gewinnt; Steuerart = Grundverhalten je Verbraucher (Quelle + optionales Ziel).**

Beide bleiben, wie in Verbrauchsmanagement v1 entschieden. Für AP-00 relevant ist nur ihre Stellung: sie hängen an Komponenten einer Anlage, nie an Messstellen, Gebäuden oder Prozessen. Ein Messkunde hat keine — und braucht keine, um Messstellen zu pflegen.

**Beispiel (Referenzunternehmen Ahrenberg).** Ab 01.12.2026: Ladepunkt K-9 mit Steuerart „Netzschonend laden“ unter dem Ladepark-Rahmen an NA-2 (Referenzfall 5).

**Heute im Code.** `flow_definition.lifecycle` draft|simulated|active|retired (MIG/V20260719000000__flow_definition.sql:31), `consumer_policy.lifecycle` draft|active|retired (MIG/V20260810000000__consumer_profile_and_policy.sql:94); Kundenwort „Regel“ (PORTAL/copy.test.ts:97); Steuerart = Quelle + Ziel (DATA/vp-verbrauchsmgmt-konzept-v1/captain-scoping.md:24).

**Abgrenzung.** Nicht das Betriebsmodell (Betriebsweise der Anlage).

## Bezugsgröße (nur Begriff, Ausbau AP-09)

*Sicht: Organisation*

**Eine nicht-energetische Größe mit Geltungsbereich (Unternehmen, Standort, Gebäude, Prozess), auf die Energie bezogen wird: Produktionsmenge, Betriebszeit, Fläche.**

AP-00 legt nur fest, dass Bezugsgrößen an Objekte des Fachmodells gebunden sind (Geltungsbereich) und zeitabhängig (Menge je Monat) oder Stammdatum (Fläche, zeitgültig) sein können. Eingabe, CSV und Kanalbindung sind AP-09.

**Beispiel (Referenzunternehmen Ahrenberg).** BZ-1 Produktionsmenge Spritzguss 312 400 kg im Oktober 2026 (Prozess P-1); BZ-4 Bezugsfläche Halle 1 4 200 m² (Gebäude G-1).

**Heute im Code.** Heute nicht vorhanden; nächstes: `asset.pv_capacity_kwp` u. a. als Stammdaten (MIG/V20260702010000__asset_registry_link.sql:27-38).

**Abgrenzung.** Nicht die Messstelle (misst Energie), nicht die Kennzahl (AP-11: Verhältnis aus beidem).

> **Verfeinert durch AP-09 E1/E2/E4/E17:** Der Geltungsbereich ist genau EINES von sieben Fachobjekten — Unternehmen · Standort · Gebäude · Bereich · Prozess · Kostenstelle · Messstelle (AP-00 nannte vier; aufgelöst in AP-09 W7) —, und die Wertart ist genau EINE von drei: Periodenwert (Menge je Tag, Woche, Monat oder Jahr), Stand (Ablesung zu einem Zeitpunkt) oder Stammdatum mit Gültigkeit. Die Einheit kommt aus einem geschlossenen Vokabular JE GRÖSSE (Masse kg · t, Stückzahl Stück, Zeit h · min, Fläche m², Volumen m³ · l, Personen, Schichten, Gradtage Kd); umgerechnet wird nur innerhalb derselben Größe mit festem Faktor, alles andere wird abgelehnt statt geraten. Die Betriebszeit ist eine Periodenreihe, kein Wochenmodell (E2). Die Bezugsfläche wird NICHT in AP-09 erfasst, sondern am Gebäude gelesen — zum Stichtag der Periode, ihrem letzten Tag (E17): ein neuer Wert ab Tag X ändert keine Periode vor X. Die Regeln stehen als Vertrag in `docs/contracts/v2/bezugsdaten.md` samt Vektoren (`bezugsdaten-vectors.json`).

> **Verfeinert durch AP-17 W9:** Heute im Code (Stand 23.09.2026, gebaut mit AP-09): Tabellen `bezugsgroesse` mit genau einem Geltungsbereich, `bezugsgroesse_wert` (Werte als Fassungen, nur anhängend), `bezugsgroesse_kennzeichen_verlauf` und `bezugsgroesse_aenderung` (MIG/V20260913104500__uems_bezugsgroesse.sql:162, :291); Art als eigenes Datum (MIG/V20260918110000__uems_bezugsgroesse_art.sql); Kanalbindung an Zähler-, Zustands- und Temperaturkanäle mit Gradtagen G20/15 (`bezugsgroesse_kanalbindung`, MIG/V20260917100000__uems_bezugsgroesse_kanalbindung.sql:2; services/api/src/main/java/com/voltpilot/api/uems/GradtagRegeln.java:14). Routen `/api/v1/bezugsgroessen` (services/api/src/main/java/com/voltpilot/api/web/BezugsgroesseController.java:64) und `/api/v1/bezugsdaten/importe`; Regeln `uems/BezugsdatenRegeln` ⟷ `bezugsdaten.ts` gegen `docs/contracts/v2/bezugsdaten-vectors.json`; Portal „Unternehmen › Bezugsgrößen“ (PORTAL/nav.ts:250). Die Herkunft `bezogen` einer Gradtagzahl (von VoltPilot aus einem Wetter-Archiv, AP-17 E9 = C) ist seit AP-17 IP-12 gebaut (siehe „Wetterbezug“). Einstieg: `docs/agents/root/uems-bezugsgroessen-abschluss.md`.

> **Verfeinert durch AP-17 W2 (E10 = A):** Erledigt: AP-09 §6.5 wies Betriebskalender, Arbeitszeitmodell und Wetterbereinigung AP-17 zu. Es gibt keinen Kalender und kein Arbeitszeitmodell als Stammdatum — die Betriebszeit ist eine Bezugsgröße mit Periodenwerten und als Einflussgröße eine Variable wie jede; ein Schichtmodell ist höchstens ein Wortlaut-Faktor an der Fassung. Die Wetterbereinigung ist mit Gradtagen eingelöst, die Temperatur dafür bezieht VoltPilot aus dem Wetter-Archiv (E9 = C). AP-09 E2 („die Zahl wäre geplant, nicht gemessen“) bleibt. Einstieg: `docs/agents/root/uems-bezugsbasis.md`.

**Liste und Seite einer Bezugsgröße (Konzept Messen m1 §6.8, Entscheid 9).**
Unter dem Titel steht: „Womit Sie Ihren Verbrauch vergleichen: Menge, Schichten, Wetter oder Fläche.“; die Liste ordnet je Periode („Werte je Monat“) und zeigt je Bezugsgröße, was sie zählt („Halle 2 · kg je Monat“), den Zustand („eingetragen bis Sep 2026“, „für Sep 2026 fehlt der Wert“, „noch kein Wert“), woher der letzte Wert kommt („von Hand eingetragen“, „importiert“, „aus einem Messkanal“, „aus dem Wetter-Archiv“) und den letzten Wert.
Die Statuszeile sagt „Werte bis {Monat} eingetragen“ oder, was fehlt, mit dem Schritt „Eintragen“.
Die Flächen aus den Gebäuden stehen als Kacheln unter „Flächen · aus dem Gebäudeplan, heute“ mit dem Weg „Am Gebäude ändern“; eine Bezugsfläche aus dem Gebäude ist nicht schreibbar und heißt „aus dem Gebäudeplan“, eine eigene Angabe „eigene Angabe“.
Jede Bezugsgröße hat eine eigene Seite (`#/portfolio/bezugsgroessen/{id}`): „Wert eintragen“ oben, der letzte Wert und derselbe Zeitraum im Vorjahr, zwölf Perioden als Balken, die Werte neueste zuerst; Berichtigen, Fassungen und Archivieren stehen im Menü ⋯.
Kundenwörter: `KOPF_SATZ`, `WERTE_JE`, `WOHER`, `ZUSTAND`, `STATUS`, `FLAECHEN`, `WERT_EINTRAGEN` (PORTAL/bezugsgroessenUebersicht.ts), Erklärung `bezugsgroesse` (PORTAL/begriffe.ts).

## Benutzer und Rolle (nur Begriff, Rechte-Matrix AP-03)

*Sicht: Ort*

**Ein Benutzer gehört zu genau einem Kundenbereich und hat Rollen entweder unternehmensweit oder je Standort.**

AP-00 legt nur den Geltungsbereich fest: Rollen wirken auf das Unternehmen oder auf ausgewählte Standorte (entschieden); der Standort ist deshalb ein Objekt des Fachmodells, nicht nur eine Anzeigegruppe. Feinere Rechte je Gebäude oder Messstelle gibt es im ersten Umfang nicht (AP-03).

**Beispiel (Referenzunternehmen Ahrenberg).** Ines Kaltenbach: Energiemanagerin unternehmensweit. Peter Hollerbach: Bearbeiter nur für ST-2. Elektro Brunner: Installateur mit zeitlich begrenztem Zugriff (AP-03).

**Heute im Code.** Benutzer nur in Keycloak (keine DB-Tabelle: `grep -rn 'CREATE TABLE.*user' MIG` → 0); Realm-Rollen operator, admin (legacy), site-admin (Realm-Rolle OHNE Anlagenbezug), platform-admin, edge-release-publisher (infra/local/keycloak/voltpilot-realm.json:29-45); keine Benutzer↔Anlagen-Zuordnung (`grep -rn 'user_site|site_member|site_access' MIG` → 0); keine Installateur-Rolle (PORTAL/rollen.ts:33); Benutzerverwaltung nur durch Plattform-Admin (services/api/src/main/java/com/voltpilot/api/web/AdminController.java:238-323).

**Abgrenzung.** Nicht der Kundenbereich (der Zaun), nicht das Unternehmen (die Wurzel).

> **Verfeinert durch AP-03 E1:** Die Rollen sind entschieden: Kundenadministrator und Energiemanager (unternehmensweit) · Bearbeiter, Bedienberechtigt und Leser (je Standort) · Unterstützer (Installateur | VoltPilot, befristet).

> **Verfeinert durch AP-03 E2/E4:** Benutzer, Rollen und Unterstützung sind allein Sache des Kundenadministrators. Bedienberechtigt umfasst den Betrieb IM RAHMEN (Betriebsmodell, Regeln, Steuerarten, Rangliste, Ladekarten); Freigeben, Grenze und Starten/Beenden bleiben beim Kundenadministrator.

> **Verfeinert durch AP-03 E6/E7/E8/E9:** Eine Unterstützung hat ein Pflicht-Enddatum (Vorgabe 30 Tage, höchstens 12 Monate). Der Installateur hat ein Partner-Konto ohne Heimat-Kundenbereich. VoltPilot kommt nur mit Gewährung hinein — plus 24-h-Notfall-Zugriff mit Pflicht-Grund, Banner, E-Mail und Protokoll. Der Umfang je Gewährung: Ansehen · Einrichten · Einrichten und Bedienen.

> **Verfeinert durch AP-03 E11/E12:** Die Wahrheit über Rechte ist eine Zuweisungstabelle im API (Benutzer × Rolle × Standort × Gültigkeit, unter RLS) plus `/me`; Keycloak bleibt Identität. Jeder heutige Kundenbenutzer wird Kundenadministrator.

> **Verfeinert durch AP-03 W3/E13:** Die Realm-Rolle `site-admin` wird abgeschafft: OCPP-Stufen hängen künftig an der Zuweisung; bestehende Träger werden Kundenadministrator.

> **Verfeinert durch AP-03 IP-1:** Die Rechte-Matrix ist Daten: 48 Kundenaktionen × 7 Rollen mit stabiler Kennung je Zeile (`docs/contracts/v2/rechte-matrix.json`, die Tabelle `rechte-matrix.md` wird daraus erzeugt), dazu als Nachträge die Rechte-Abschnitte der später konzipierten Pakete AP-04, AP-06 und AP-07 (Zeilen mit `nachtrag`, z. B. `datenquelle.zustaendigkeit`). Ob ein Benutzer eine Aktion an einem Standort darf, welche Standorte er sieht, die Teilansicht, die OCPP-Stufe aus der Zuweisung, Unterstützung und Entzug sind Vertrag: `docs/contracts/v2/rechte-vectors.json` (Zwillinge `uems/RechteAbleitung` ⟷ `rechte.ts`) — erst der Geltungsbereich (404), dann die Aktion (403 mit der nötigen Rolle).

## Zuordnung (zeitgültig)

*Sicht: Zustand*

**Jede Beziehung, die sich im Leben eines Objekts ändern kann, hat ein „gültig ab“ und ein „gültig bis“ — und wird nie überschrieben, sondern beendet und neu begonnen.**

Zeitgültig sind: Messstelle → Ort, Messstelle → Anlage/elektrische Stellung, Messstelle → Prozess, Messstelle → Kostenstelle (mit Anteil), Messstelle → führende Quelle, Box → Datenquelle (Zuständigkeit), Anlage → Standort, Netzanschluss → Anlage, Komponente → Steuer-Freigabe, Anlage → laufendes Betriebsmodell, Benutzer → Standortrecht. Nicht zeitgültig (Änderung = neues Objekt): Komponente → Gerät, Datenquelle → Gerät, Messstelle → Messgröße. Gebäude/Bereich dürfen selten umgeordnet werden (zeitgültig, AP-02). Ein Bericht liest immer die Zuordnungen seines Zeitraums.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-08 Kühlung: Ort B-2 bis 28.02.2027, ab 01.03.2027 B-3; elektrisch AN-1 bis 28.02.2027, ab 01.03.2027 AN-2; Quelle K-7 bis 28.02.2027, ab 01.03.2027 K-8.7.

**Heute im Code.** Keine `valid_from`/`valid_to` im Modell (`grep -rn 'valid_from|valid_to|effective_from' MIG` → 0). Vorhanden sind Journale: `component_change_event.effective_at` (MIG/V20260843000000__component_edit_contract.sql:8-21), `device_site_assignment.effective_at` (:54-67), Fassungs-Historie `component_definition` (MIG/V20260817000000__component_authority_and_definitions.sql:74-109).

**Abgrenzung.** Ein Journal sagt, WANN sich etwas geändert hat; eine zeitgültige Zuordnung sagt, WAS in einem Zeitraum galt. Berichte brauchen das Zweite.

> **Verfeinert durch AP-02 E9:** Die zeitliche Auflösung einer Gültigkeit ist der TAG: „gültig ab“ wirkt 00:00 Uhr in der Zeitzone des Standorts. Ausnahme: die Quellenbindung einer Messstelle trägt einen Zeitpunkt auf die Minute (AP-04 E2).

> **Verfeinert durch AP-02 E2:** Rückwirkende Verschiebungen und Zuordnungen sind erlaubt — aber immer sichtbar: Kennzeichen „rückwirkend“, Folgen-Karte, Revision in AP-12.

> **Verfeinert durch AP-02 IP-1:** Die Mechanik der Gültigkeit ist ein Vertrag mit geteilten Vektoren: `docs/contracts/v2/ortsbaum-vectors.json` (Schema `ortsbaum.schema.json`). „gültig bis“ ist der LETZTE gültige Tag — ein Wechsel ab 01.03.2027 beendet das Alte am 28.02.2027; rückwirkend ist ein Eintrag, dessen „gültig ab“ vor dem Eintragstag am Standort liegt; der Standort einer Messstelle ist die Wurzel ihres Ortes an diesem Tag. Zwillinge: `services/api .../uems/OrtsbaumAbleitung` und `frontend/portal/src/uemsOrtsbaum.ts` — noch ruft niemand an.

> **Verfeinert durch AP-07 E4:** Der Writer prüft je Wert die lesende Box gegen die zeitgültige Zuständigkeit der Datenquelle ZUR MESSZEIT: zuständig → führend, bestätigte Vergleichsquelle → `vergleich`, sonst → gespeichert als `spiegel`, nie in Rollups.

## Zustände: aktiv · eingerichtet · liefert Daten · steuert

*Sicht: Zustand*

**Zwei Zustandsfamilien: der Lebenszyklus, den der Kunde setzt (Entwurf → eingerichtet → aktiv → archiviert, dazu angehalten), und die Beobachtung, die nie jemand setzt (liefert Daten, steuert).**

„eingerichtet“ = alle Pflichtangaben vorhanden und die technische Prüfung bestanden. „aktiv“ = nimmt am Betrieb teil (Auswertung, Bericht, Steuerung). „liefert Daten“ = innerhalb der erwarteten Kadenz kam ein Wert an; sonst „liefert keine Daten seit …“ oder „wartet auf erste Daten“. „steuert“ = Freigabe erteilt UND ein Betriebsmodell oder eine Regel läuft UND die Box bestätigt die Ausführung; sonst „steuert nicht“ mit Grund. Die vier Wörter bedeuten bei jedem Objekt dasselbe; welche davon ein Objekt haben kann, sagt die Zustandstabelle (E8).

**Beispiel (Referenzunternehmen Ahrenberg).** AN-1: aktiv · eingerichtet · liefert Daten · steuert. AN-2 am 20.10.2026: aktiv · eingerichtet · liefert Daten · steuert nicht (nichts freigegeben). MS-21 Gas: eingerichtet · aktiv · liefert keine Daten (keine Quelle).

**Heute im Code.** Kein gemeinsames Vokabular; heute je Tabelle eigene Wörter: `device.status` unclaimed|claimed (MIG/V1__core_schema.sql:60), `site_profile_state.state` an|aus (MIG/V20260723000000:26-36), `device_measurement_selection.apply_status` pending_edge|applied|rejected|first_sample (MIG/V20260841000000__device_measurement_selection.sql:38-39), `component_activation_outbox.status` pending|applied|refused (MIG/V20260843000000:92), Steuer-Scharfschaltung = Existenz einer Zeile `device_control_activation` (MIG/V20260814000000__inverter_control_certification.sql:99-111). „liefert Daten“ ist überall eine Ableitung mit hartem 5-Minuten-Fenster (services/api/src/main/java/com/voltpilot/api/repo/OverviewRepository.java:31; services/api/src/main/java/com/voltpilot/api/repo/AdminFleetRepository.java:50). Kein Aktiv-Status für Anlage und Komponente. Kundenwörter heute: „Liefert Daten / Meldet sich gerade nicht / Wartet auf die ersten Daten“ (PORTAL/komponenten.ts:754-766), „Verbunden“ (PORTAL/komponenten.ts:865-877), „Wird von VoltPilot gesteuert“ (PORTAL/komponenten.ts:307), „läuft seit“ (PORTAL/betriebsmodelle.ts:110-137).

**Abgrenzung.** „eingerichtet“ ist kein Betrieb; „aktiv“ ist keine Beobachtung; „liefert Daten“ sagt nichts über Steuerung; „steuert“ setzt „liefert Daten“ voraus.

> **Verfeinert durch AP-01 E8:** Die drei Wörter des Plans werden auf dieses Vokabular abgebildet: sichtbar = kein Objekt (Angebot auf der Karte), begonnen = Entwurf (bei „Steuern“ auch eingerichtet, noch nicht gestartet), aktiv = aktiv.

> **Verfeinert durch AP-01 E7/E8:** „angehalten“ heißt bei einer Anlage: Ruhe OHNE Enddatum; alles bleibt gespeichert, nur Fahrplan, Regeln und Steuerarten wirken nicht.

> **Verfeinert durch AP-01 E9:** Beim Fortsetzen läuft die Prüfliste erneut, dann zeigt eine Folgen-Karte, was passiert — und dann genügt ein Klick.

> **Verfeinert durch AP-01 E6 = C/W7:** Der Funktions-Zustand gilt je STANDORT und ist der HÖCHSTE Zustand seiner Teilnahmen (Rang: kein Objekt < archiviert < Entwurf < eingerichtet < angehalten < aktiv — angehalten, solange keine Anlage aktiv teilnimmt). Je Anlage entscheidet vor dem Start und beim Fortsetzen DIESELBE Prüfliste (Box, Freigabe, Verbindungstest, Grenze, Hauptzähler, Betriebsweise), und „Entwurf“ nennt, was fehlt. Die Ableitung ist Vertrag: `docs/contracts/v2/funktion-zustand-vectors.json` (AP-01 IP-1, Zwillinge `uems/FunktionZustandAbleitung` ⟷ `uemsFunktion.ts`).

> **Verfeinert durch AP-07 E9:** „liefert Daten“ ist geschärft: letzter guter Wert jünger als 3 × Kadenz nach Eingangszeit, mindestens 5 Minuten und höchstens 1 Tag; eine Lücke der Reihe beginnt schon ab 2 × Kadenz. Die Kadenz ist ein zeitgültiges Feld der Quellenbindung, kein fester 5-Minuten-Deckel.

> **Verfeinert durch AP-04 E8:** Eine Messstelle ohne Quelle hat die Beobachtung „keine Datenquelle“ — sie ist eingerichtet und aktiv, zeigt aber nie eine 0.

> **Verfeinert durch AP-07 E11:** Ereignisse (Lücke, Nachlieferung, Gerätegrenze, Zeitfehler, Konflikt) reisen über einen additiven Vertrag `…/v2/events` in eine Ereignis-Tabelle je Mandant, append-only und NIE gelöscht — sie sind der Beweis hinter jeder Zustandsaussage. Das geschlossene Vokabular (23 Arten mit Urheber, Bezug, Zeitregel und Kundensatz; ein offenes Ereignis wird fortgeschrieben, nie geändert), der Umschlag Box → Cloud (2.1) und das Redpanda-Ereignis `events.raw` stehen als Vertrag mit Vektoren in `docs/contracts/v2/events-vocabulary.md` (AP-07 IP-3).

## Ablesung

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Ein von Hand erfasster Zählerstand zu einem Zeitpunkt — der Messwert einer Messstelle, die keine Datenquelle hat.**

Eine Ablesung ist ein STAND, keine Menge: sie sagt, was der Zähler zu dieser Minute anzeigte. Sie trägt ihren Zeitpunkt auf die Minute mit Zone, ihren Urheber und ihre Fassung. Zwei Ablesungen derselben Reihe schließen einen Ablesezeitraum — erst daraus entsteht eine Menge. Dieselbe Ablesung noch einmal ist eine Wiederholung; derselbe Zeitpunkt mit einem anderen Stand ist ein Konflikt und braucht eine Berichtigung, nie ein stilles Überschreiben.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-21 Gas Heizung Verwaltung: 48 211 m³ am 01.10.2026 07:15 und 49 451 m³ am 02.11.2026 07:40, abgelesen von Jonas Wendlinger.

**Heute im Code.** Heute nicht vorhanden (`grep -rni 'ablesung|meter_reading' MIG` → 0). Die Regeln stehen als Vertrag in `docs/contracts/v2/bezugsdaten.md` (AP-09 IP-1); der Speicherweg kommt mit AP-09 IP-8.

**Abgrenzung.** Nicht der Messwert einer Datenquelle (der kommt von einer VoltPilot-Box), nicht die Menge (die entsteht erst aus zwei Ablesungen).

## Ablesezeitraum

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Die Strecke zwischen zwei Ablesungen derselben Reihe — der Zeitraum, für den ihre Differenz gilt.**

Der Ablesezeitraum ist die einzige Periode, für die eine abgelesene Menge gilt. Er wird NIE auf Tage oder Viertelstunden verteilt: ein Tag darin hat „keine Werte“, nicht 0. Berührt er zwei Kalendermonate, trägt die schließende Ablesung ein Kennzeichen „gilt für <Monat>“ — vorbelegt ist der Monat mit dem größten zeitlichen Anteil, änderbar durch den Kunden. Ab drei berührten Monaten gibt es keine Vorbelegung.

**Beispiel (Referenzunternehmen Ahrenberg).** 01.10.2026 07:15 bis 02.11.2026 07:40 = 32 Tage 1 h 25 min, 1 240 m³; Anteil Oktober 95,9 % → „gilt für Oktober 2026“.

**Heute im Code.** Heute nicht vorhanden. Die Zuordnungsregel steht als Vektor in `docs/contracts/v2/bezugsdaten-vectors.json` (Fall B8).

**Abgrenzung.** Nicht die Periode einer Bezugsgröße (die ist ein Kalendertag, eine Woche, ein Monat oder ein Jahr), nicht das Zeitraster einer Verdichtung.

## Fassung

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Ein Stand eines erfassten Werts mit Urheber, Zeitpunkt und Begründung — jede Änderung ist eine neue Fassung, keine überschreibt eine alte.**

Ein gespeicherter Wert wird nie geändert und nie gelöscht. Der Erstwert ist Fassung 1 und braucht keine Begründung; jede Änderung ist eine Berichtigung = Fassung n + 1 mit Begründung, und Fassung n bleibt lesbar. Hat das Unternehmen das Vier-Augen-Prinzip eingeschaltet, ist die neue Fassung ein Vorschlag, bis eine ZWEITE Person freigibt — der Urheber kann sich nie selbst freigeben. Eine Rücknahme ist ebenfalls nur die nächste Fassung: ohne Betrag, wenn sie einen Erstwert trifft, und mit dem Betrag der Vorfassung, wenn sie eine Berichtigung trifft.

**Beispiel (Referenzunternehmen Ahrenberg).** BZ-2 Gutteile Montage, Oktober 2026: Fassung 1 = 4 820 Stück (Tippfehler), Fassung 2 = 48 200 Stück mit der Begründung „Tippfehler — eine Null fehlte“.

**Heute im Code.** Das Muster gibt es schon bei den zeitgültigen Einstellungen je Quelle (Tabelle `quelle_einstellung`, AP-04); für erfasste WERTE ist es neu. Die Regeln stehen in `docs/contracts/v2/bezugsdaten.md` (AP-09 IP-1).

**Abgrenzung.** Nicht die Version einer Kennzahl (AP-11 bildet sie neu, wenn eine Fassung sich ändert), nicht die Zeitgültigkeit eines Stammdatums: „gültig ab“ sagt, WANN ein Wert gilt — die Fassung sagt, WER ihn wann erfasst hat.

## Herkunft

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Woher ein Wert kommt: eingegeben, importiert, aus einem Messkanal abgeleitet oder aus einem Stammdatum gelesen — je Wert, nicht je Tabelle.**

Jeder Wert nennt seine Art, seinen Urheber, seinen Erfassungszeitpunkt, seine Fassung und seinen Status. Ein importierter Wert nennt zusätzlich Datei, Zeile und den gelieferten Text samt Einheit; ein abgeleiteter nennt Komponente, Messkanal und die Regel. Die Herkunft reist unverändert in Kennzahlen und Berichte — eine Zahl ohne Herkunft ist im Unternehmens-Energiemanagement keine Zahl.

**Beispiel (Referenzunternehmen Ahrenberg).** BZ-1 Produktionsmenge Spritzguss, Oktober 2026 = 312 400 kg · Import I-2026-0001, Zeile 2 · Ines Kaltenbach, 03.11.2026 09:12.

**Heute im Code.** Für Messwerte entschieden und als Vertrag gebaut (`docs/contracts/v2/messwert-herkunft.md`, AP-07 IP-1). Für Bezugsdaten gilt ein EIGENER Vertrag (`docs/contracts/v2/bezugsdaten.md`, AP-09 E3) — der Messwert-Vertrag wird dafür nicht erweitert.

**Abgrenzung.** Nicht das Änderungsprotokoll (das sagt, was jemand an einem OBJEKT geändert hat), nicht die Datenquelle (die ist der technische Weg einer VoltPilot-Box).

## Import

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Ein bestätigter Vorgang, der aus einer hochgeladenen Datei Werte macht — in vier Schritten: Datei, Zuordnung, Vorschau, Übernahme.**

Die Vorschau schreibt nichts: sie sagt je Zeile ihr Urteil und ihre Befunde und je Datei die Zähler, und sie darf beliebig oft laufen. Erst die Übernahme schreibt, in einem Stück; bricht sie ab, ist nichts geschrieben. Dieselbe Datei ein zweites Mal verdoppelt keine Menge. Ein Import kann zurückgenommen werden — dann bekommt jeder Wert, den er geschrieben hat, eine Folge-Fassung; gelöscht wird nichts.

**Beispiel (Referenzunternehmen Ahrenberg).** I-2026-0001 übernimmt eine Zeile (BZ-1 Oktober 2026 = 312 400 kg); I-2026-0002 ist dieselbe Datei und schreibt 0 Änderungen.

**Heute im Code.** Heute nicht vorhanden. Die Urteile je Zeile, die Zähler je Datei und die Rücknahme stehen als Vektoren in `docs/contracts/v2/bezugsdaten-vectors.json` (AP-09 IP-1); der Weg selbst kommt mit AP-09 IP-11 … IP-13.

**Abgrenzung.** Nicht die Datenannahme (die nimmt Messwerte einer VoltPilot-Box entgegen), nicht die Bestandsübernahme (die legt Objekte an, keine Werte).

## Zuordnungs-Vorlage

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Die gespeicherte Deutung einer Datei-Art: welche Spalte was bedeutet, in welchem Zahlen- und Datumsformat, und welcher Text auf welche Bezugsgröße zeigt.**

Eine Vorlage gehört dem Kundenbereich, nicht einem Benutzer: jeder, der importieren darf, sieht und nutzt sie. Sie hält Trennzeichen, Kodierung, Zahlen- und Datumsformat, die Perioden-Deutung, die Zeitzone, die Einheiten-Synonyme und die Tabelle „Spaltenwert → Bezugsgröße“. Sie wird versioniert: eine Änderung ist eine neue Fassung, und ein früherer Import nennt weiter die Fassung, mit der er gelesen wurde.

**Beispiel (Referenzunternehmen Ahrenberg).** „ERP-Export Spritzguss“: Spalte 1 Periode (Monat, JJJJ-MM), Spalte 2 Bezug („Spritzguss gesamt“ → BZ-1), Spalte 3 Wert (Dezimalkomma, Tausenderpunkt), Spalte 4 Einheit.

**Heute im Code.** Heute nicht vorhanden. Das Muster gibt es schon bei den Geräte-Vorlagen der Komponenten (Tabelle `component_template`, Einheitsmodell Stufe 0a).

**Abgrenzung.** Nicht die Geräte-Vorlage (die beschreibt ein Gerät und seine Register), nicht der Bericht (der beschreibt eine Ausgabe).

## Befund

*Sicht: Erfassung · Nachtrag AP-09 §6.2 (W7)*

**Ein benannter Grund, warum eine Zeile nicht übernommen wird — oder ein Hinweis, der sie begleitet.**

Befunde sind ein geschlossenes Vokabular mit einem Kundensatz je Eintrag. Drei von ihnen sind Hinweise und verhindern nichts (die Datei ist bekannt, die Einheit wurde umgerechnet, der Wert ist auffällig); alle anderen halten die Zeile oder die Datei an. Ein Befund wird GENANNT, nicht aufgelöst: eine unbekannte Einheit wird nie geraten, ein mehrdeutiger Zeitpunkt nie gewählt, ein Zeitraum nie geteilt.

**Beispiel (Referenzunternehmen Ahrenberg).** „Unbekannte Einheit »lbs« — erlaubt sind kg, t.“ · „25.10.2026 02:30 gibt es an diesem Tag zweimal (Zeitumstellung). Geben Sie die Zone an.“

**Heute im Code.** Das Muster gibt es schon bei den Ablehnungsgründen der Schreibwege (`MessstelleAbgelehnt`, `DatenquelleAbgelehnt`); das Vokabular der Bezugsdaten steht in `docs/contracts/v2/bezugsdaten.schema.json`.

**Abgrenzung.** Nicht das Ereignis (das beschreibt, was an einer Messreihe geschehen ist), nicht die Fehlermeldung einer Route (die sagt, warum eine ANFRAGE abgelehnt wurde).

## Energiebilanz

*Sicht: Elektrisch · Nachtrag AP-10 §4.1 (E9)*

**Was in ein elektrisches System hineinfließt, was es verlässt und was an Unterzählern gemessen ist — für einen Zeitraum.**

Die Bilanzgrenze ist die Anlage, nie ein Gebäude und nie ein Standort: nur hinter einem Netzanschluss hängt alles elektrisch zusammen. Zufluss ist, was hereinkommt (Netzbezug, Erzeugung, Speicher-Entladen); Abfluss ist, was das System verlässt, ohne verbraucht zu werden (Netzabgabe, Speicher-Laden); zugeordnet ist, was an Unterzählern gemessen wurde. Was eine Messstelle in der Bilanz tut, wird aus ihrer STELLUNG abgeleitet und nie gewählt. Standort und Unternehmen summieren ihre Systeme mit „x von y“ und haben keinen eigenen Rest.

**Beispiel (Referenzunternehmen Ahrenberg).** Werk Lindach am 18.10.2026: Hauptzähler 100 kWh, Unterzähler 60 und 30 kWh — Gesamtverbrauch 100 kWh, zugeordnet 90 kWh.

**Heute im Code.** Heute nicht vorhanden. Die Regeln stehen als Vertrag in `docs/contracts/v2/bilanz.md` samt Vektoren (`bilanz-vectors.json`, AP-10 IP-1); Lesemodell und Fläche kommen mit AP-10 IP-9/IP-14.

**Abgrenzung.** Nicht die Erlösbilanz (die rechnet Geld, nicht Energie), nicht der Fahrplan (der plant, statt zu bilanzieren), nicht die Verdichtung (die bildet Mengen, nicht Rollen).

> **Verfeinert durch AP-13 E15:** Auf den Messdaten- und Analyseoberflächen heißt der Rest eines Systems an der Anlage „nicht zugeordnet“, in der Gebäude-Sicht „nicht verortet“ und bei den Kostenstellen „nicht verteilt“ — drei Wörter für drei Sichten, nie vertauscht. „Bilanz“ steht nie ohne Präfix, „Energiefluss“ bleibt das Bestandsbild der Bühne. Die Wörter: `frontend/portal/src/glossar.ts` (`UEMS_ENERGIEBILANZ`, `UEMS_NICHT_VERORTET`).

## Bilanzdifferenz

*Sicht: Elektrisch · Nachtrag AP-10 §4.3 (E1, E3)*

**Zufluss minus Abfluss minus zugeordnet — der Teil des Verbrauchs, der keiner Messstelle zugeordnet ist.**

Die Bilanzdifferenz ist eine DIFFERENZ und sonst nichts. Sie heißt dem Kunden gegenüber „nicht zugeordnet“ und wird nie einem Gerät, einem Gebäude, einem Prozess oder einer Ursache zugeschrieben — kein Verlust, kein Schwund. Ihre Richtung ist fest Wirkenergie · Bezug: 100 minus 60 minus 30 ergibt 10 kWh Bezug, nicht „richtungslos“. Sie darf negativ sein; dann heißt der Satz „Messwerte passen nicht zusammen (−x kWh)“, und es wird nichts geklemmt und nichts gedeutet. Fehlt EIN Eingang, gibt es keine Differenz („keine Werte“) — eine verkleinerte Differenz wäre zu hoch.

**Beispiel (Referenzunternehmen Ahrenberg).** Werk Lindach am 18.10.2026: 100 − 60 − 30 = 10 kWh sind keiner Messstelle zugeordnet.

**Heute im Code.** Heute nicht vorhanden; die Box rechnet mit `house = pv + grid − battery` ein namenloses Äquivalent ohne Unterzähler. Der benannte Fall steht in `docs/contracts/v2/bilanz-vectors.json` (F1–F7).

**Abgrenzung.** Nicht ein Messfehler (den behauptet niemand), nicht der Hausverbrauch des Cockpits (der ist die Box-Rechnung ohne Unterzähler), nicht ein Ersatzwert.

## Feste Verteilung

*Sicht: Organisation · Nachtrag AP-10 §4.6 (E11, E12)*

**Eine zeitgültige Beziehung Messstelle → Kostenstelle mit Anteil; alle Zeilen eines Tages ergeben genau 100 %.**

Eine Verteilung teilt MENGEN, nie Stammdaten, und sie wirkt je Tag auf die Tagesmenge — kein Stichtag, kein Mittel, keine Interpolation. Sie wird als Satz geschrieben (alle Ziele eines Tages in einer Anfrage), sonst wären die 100 % nicht prüfbar. Ohne Zeile an einem Tag ist die Messstelle „nicht verteilt“; das ist ein Zustand, kein Fehler. Sie endet mit ihrem Ziel und wandert nie still auf einen Nachfolger. Es gibt keine dynamischen Schlüssel: kein Anteil aus Messwerten, Flächen, Stückzahlen oder Betriebsstunden.

**Beispiel (Referenzunternehmen Ahrenberg).** Druckluft MS-07 im Oktober 2026: 70 % an 4100 Spritzguss (11 130 kWh), 30 % an 4200 Montage (4 770 kWh).

**Heute im Code.** Heute nicht vorhanden (`kostenstellen_anteile` steht bisher nur im Referenzunternehmen). Die Regeln stehen als Vertrag in `docs/contracts/v2/verteilung.md` samt Vektoren; Tabelle und Dialog kommen mit AP-10 IP-8/IP-15.

**Abgrenzung.** Nicht die Prozess-Zuordnung (die hat keinen Anteil), nicht die Formel einer berechneten Messstelle (die summiert, statt zu teilen), nicht eine Umlage nach Schlüssel.

## Berechnete Messstelle

*Sicht: Zustand · Nachtrag AP-10 §4.1 (E1, E5)*

**Eine Messstelle, deren Wert aus anderen Werten entsteht — mit genau einem Formel-Typ und einer tagesgenau gültigen Fassung.**

Drei Typen: die gewichtete Summe (Terme mit Vorzeichen und Faktor), der Rest (die Bilanzdifferenz eines Hauptzählers, je Tag aus der Stellung abgeleitet) und der Saldo (Bezug minus Abgabe derselben Grenze). Der Typ entscheidet die Richtung des Ergebnisses; sie wird nie aus Vorzeichen abgeleitet. Ein berechneter Wert trägt dieselben vier Angaben wie ein gemessener — Zustand, Abdeckung, Kennzeichen, Version — und zusätzlich seine Herkunft mit jedem Eingang. Die Formel ist zeitgültig in Tagesfassungen; Fassung n + 1 beendet Fassung n am Vortag, nichts wird überschrieben.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-19 „Netzbezug gesamt Unternehmen“ = MS-01 + MS-10 + MS-16 = 174 400 kWh im Oktober 2026 (3 von 3 Systemen).

**Heute im Code.** Gebaut ist die gewichtete Summe (`messstelle_formel_term`, `docs/contracts/v2/messstelle-formel.md`). Die Typen `rest` und `saldo` und die Fassungen stehen als Vertrag in `bilanz.md` und in `messstelle-formel.md` §0/§6; den Code ziehen AP-10 IP-3/IP-4 nach.

**Abgrenzung.** Nicht die Kennzahl (die teilt durch eine Bezugsgröße, AP-11), nicht der Messkanal (der wird gelesen, nicht gerechnet), nicht der Ersatzwert (der steht für einen fehlenden Messwert).

## Kennzahl

*Sicht: Organisation · Nachtrag AP-11 §4.1 (E1, E2, E5)*

**Ein eigenes Objekt, das Mengen teilt: Menge je Bezugsgröße, Teil am Ganzen oder Summe durch Summe über Kennzahlen — mit Zustand, Richtung, Fassung und Version.**

Eine Kennzahl hat ein Kennzeichen (KZ-0001), genau einen Geltungsbereich, einen Verantwortlichen und einen Zweck. Ihre Berechnung lebt in tagesgültigen Fassungen, ihr Wert je Periode in Versionen. Sie summiert nie selbst (Summen sind Gesamtwerte) und mittelt nie Quotienten: eine Unternehmenszahl aus Gebäuden ist Summe durch Summe. Eine Zahl gibt es nur mit Menge UND Bezugsgröße und einer Bezugsgröße ungleich 0; ist ein Eingang unvollständig, steht die Richtung dabei (mindestens, höchstens).

**Beispiel (Referenzunternehmen Ahrenberg).** KZ-0001 Halle 2 im Oktober 2026: 6 100 kWh ÷ 41 000 Stück = 0,15 kWh je Stück; KZ-0003 Unternehmen: (6 100 + 3 600) ÷ (41 000 + 7 200) = 0,20 kWh je Stück.

**Heute im Code.** Gebaut mit AP-11 IP-1 bis IP-16 (Stand 23.09.2026, Nachtrag AP-17 W9). Vertrag `docs/contracts/v2/kennzahl.md` samt Vektoren (`kennzahl-vectors.json` K1–K23, Zwillinge `uems/KennzahlRegeln` ⟷ `uemsKennzahl.ts`); Tabellen `kennzahl`, `kennzahl_fassung` (Berechnung als tagesgültige Fassungen), `kennzahl_eingang` und `kennzahl_wert` (Werte als Versionen, nur anhängend) (MIG/V20260915003000__uems_kennzahl.sql:190, :307, :409, :478); Routen `/api/v1/kennzahlen` für Anlegen, Fassungen, Vorschau, Werte und Versionen (services/api/src/main/java/com/voltpilot/api/web/KennzahlController.java:57); Rechenlauf `uems/KennzahlLauf` im Stundentakt und Kaskade `uems/KennzahlKaskade` hinter `voltpilot.uems.kennzahlen.enabled`; Portal „Unternehmen › Kennzahlen“ (PORTAL/nav.ts:251) und am Standort. Einstieg: `docs/agents/root/uems-kennzahlen-abschluss.md`. Der Aggregat-Schritt der Eigenen Auswertung ist nicht dieses Objekt (AP-11 W7).

**Abgrenzung.** Nicht die Messstelle (die misst oder summiert, sie teilt nicht), nicht der Gesamtwert (eine berechnete Messstelle), nicht die Bezugsgröße (der Nenner), nicht ein Mittelwert.

## Kennzahlvorlage

*Sicht: Organisation · Nachtrag AP-11 §4.12 (E9)*

**Ein Katalog-Eintrag, der das Anlegen einer Kennzahl vorbelegt: Rechenform, Name, Zweck und die Erwartung an Menge und Bezugsgröße.**

Eine Vorlage ist nie selbst eine Kennzahl und hat keine Fassungen. Aus ihr entsteht eine Kennzahl mit neuem Kennzeichen und Fassung 1; Eingänge und Geltungsbereich werden immer neu gebunden. Wer eine bestehende Kennzahl kopiert, übernimmt Form, Name und Zweck ebenso — und bindet ebenso neu.

**Beispiel (Referenzunternehmen Ahrenberg).** Aus „Stromeinsatz je Stück — {Geltungsbereich}“ legt Peter Hollerbach KZ-0002 für die Montagehalle Lindach an.

**Heute im Code.** Gebaut mit AP-11 IP-10 (Stand 23.09.2026, Nachtrag AP-17 W9/W11): zehn VoltPilot-Vorlagen in `services/api/src/main/resources/kennzahlen/kennzahl-vorlagen.json` (byte-gleiche Kopie PORTAL/kennzahlen/kennzahl-vorlagen.json), Form `docs/contracts/v2/kennzahl-vorlagen.schema.json`, Route `GET /api/v1/kennzahl-vorlagen` (services/api/src/main/java/com/voltpilot/api/web/KennzahlVorlagenController.java:20); die acht aus AP-11 §4.12 und seit AP-17 W11 „Stromeinsatz je Gradtag“ und „Stromeinsatz je Betriebsstunde aus Leistung“. Die Regel für Vorlage und Kopie steht in `docs/contracts/v2/kennzahl-vectors.json` (K20).

**Abgrenzung.** Nicht die Zuordnungs-Vorlage eines Imports (die deutet eine Datei), nicht eine Kundenvorlage mit eigenen Fassungen (E9, nicht gewählt).

## Bericht

*Sicht: Organisation · Nachtrag AP-12 §4.1 (E1, E8, E9)*

**Ein eigenes Objekt aus Berichtsvorlage, Geltung (Standort oder Unternehmen) und Zeitraum (Monat oder Jahr) — mit genau einem Entwurf und null bis n freigegebenen Berichtsständen.**

Ein Bericht zitiert nur die Welt der Messstellen: Messstellen, Kostenstellen-Energie, Bezugsgrößen und Kennzahlen, jede Zahl mit Zustand, Version und Herkunft. Sein Entwurf bildet sich neu, wenn sich eine Quelle ändert; ein Berichtsstand bleibt, wie er freigegeben wurde. Je Vorlage, Geltung und Zeitraum gibt es genau einen Bericht.

**Beispiel (Referenzunternehmen Ahrenberg).** BR-2026-0001, Monatsbericht Werk Ahrenberg Oktober 2026: Berichtsstand Nr. 1 am 10.11.2026, Nr. 2 (Revision) am 16.11.2026.

**Heute im Code.** Gebaut mit AP-12 IP-1 ff. (Stand 24.09.2026, Nachtrag AP-18 W13). Vertrag `docs/contracts/v2/bericht.md` samt Vektoren (`bericht-vectors.json`, Zwillinge `uems/BerichtRegeln` ⟷ `uemsBericht.ts`); Tabellen `bericht` und `bericht_entwurf` (MIG/V20260915050000__uems_bericht.sql:162, :223); Routen `/api/v1/berichte` für Anlegen, Entwurf, Freigabe, Stände, PDF/CSV und Archivieren (services/api/src/main/java/com/voltpilot/api/web/BerichtController.java:83); Fläche PORTAL/pages/BerichtePage.tsx:1 und PORTAL/pages/BerichtSeite.tsx:1. Der Geräte-Export ohne Stand bleibt daneben.

**Abgrenzung.** Nicht der Export (der zitiert nichts und hat keinen Stand), nicht die Erlöse-Karte (keine Berichtsquelle, E3), nicht der freie Zeitraum des Lese-Modells.

## Berichtsvorlage

*Sicht: Organisation · Nachtrag AP-12 §4.5 (E9)*

**Ein Katalog-Eintrag von VoltPilot mit Fassungsnummer, der Geltung, Zeitraum, Vergleichszeiträume und die festen Abschnitte eines Berichts festlegt.**

Es gibt vier Vorlagen: Monats- und Jahresbericht je Standort und je Unternehmen. Der Kunde wählt Vorlage, Geltung, Zeitraum und abgewählte Kennzahlen — sonst nichts. Eine neue Fassung einer Vorlage ändert keinen Berichtsstand; der nächste Entwurf nennt die neue Fassung.

**Beispiel (Referenzunternehmen Ahrenberg).** Monatsbericht Standort, Fassung 1: Kopf · Zusammenfassung · Verbrauch je Messstelle · Tagesverlauf · Kennzahlen · Qualität · Quellenverzeichnis.

**Heute im Code.** Gebaut mit AP-12 IP-1/IP-5 (Stand 24.09.2026, Nachtrag AP-18 W13). Der Katalog steht in `docs/contracts/v2/bericht-vorlagen.json` (heute sechs Vorlagen: die vier aus AP-12, dazu die energetische Bewertung aus AP-16 und seit AP-17 IP-21a der Leistungsvergleich) und wird byte-gleich als API-Ressource `berichte/bericht-vorlagen.json` über `GET /api/v1/bericht-vorlagen` ausgeliefert (services/api/src/main/java/com/voltpilot/api/web/BerichtVorlagenController.java:44).

**Abgrenzung.** Nicht die Kennzahlvorlage (die legt eine Kennzahl an), nicht ein freier Berichtsdesigner (E9, nicht gewählt).

## Berichtsstand

*Sicht: Organisation · Nachtrag AP-12 §4.3 (E1, E2, E5)*

**Der freigegebene, unveränderliche Inhalt eines Berichts zu einem Datenstand: eine Kopie mit Prüfsumme, Nummer, Person und Freigabe-Zeitpunkt.**

Er entsteht nur, wenn eine Person mit Recht den Entwurf freigibt — der Zeitraum ist zu Ende, jeder Wert endgültig und der Entwurf aktuell. Er wird nie geändert und nie gelöscht und hält jede Zahl mit ihrem Nachweis selbst fest, auch wenn die Messdaten ihre Aufbewahrung überschritten haben. Ändert sich eine Quelle später, bekommt er einen Anstoß; der nächste Stand ersetzt ihn, er bleibt lesbar.

**Beispiel (Referenzunternehmen Ahrenberg).** BR-2026-0001 Nr. 1 nennt MS-12 mit 6 100 kWh in Version 1 — auch 2036, wenn die Zeilen der Speicherklasse gelöscht sind.

**Heute im Code.** Gebaut mit AP-12 IP-4 (Stand 24.09.2026, Nachtrag AP-18 W13). Die Form steht in `docs/contracts/v2/bericht.schema.json` (Abzug, Stand); Tabelle `bericht_stand` mit Prüfsumme, Nummer und Datenstand ≤ Freigabe (MIG/V20260915050000__uems_bericht.sql:252); Freigabe und Abruf über `POST …/freigeben` und `GET …/staende/{nr}` (services/api/src/main/java/com/voltpilot/api/web/BerichtController.java:195, :214).

**Abgrenzung.** Nicht die Version eines Werts (die gehört der Zahl), nicht der Entwurf (der bildet sich neu), nicht eine Datei (PDF und CSV werden aus ihm erzeugt).

## Revision

*Sicht: Organisation · Nachtrag AP-12 §4.9 (E6, E7)*

**Ein neuer Berichtsstand, der den gültigen ersetzt — immer die Freigabe einer Person nach einem Anstoß, nie automatisch.**

Eine Korrektur, ein Ersatzwert oder eine rückwirkende Änderung der Struktur trifft einen freigegebenen Berichtsstand, wenn sie eine seiner Quellen in seinem Zeitraum ändert. Der Stand bleibt unverändert und zeigt „Revision nötig“; der Entwurf nennt jede Abweichung. Ein Anstoß kann mit Begründung verworfen werden.

**Beispiel (Referenzunternehmen Ahrenberg).** Die Korrektur K-2026-0007 stößt Nr. 1 an („Revision nötig — Korrektur K-2026-0007“); Ines Kaltenbach gibt am 16.11.2026 Nr. 2 frei, drei Abweichungen.

**Heute im Code.** Gebaut mit AP-12 IP-4/IP-8 (Stand 24.09.2026, Nachtrag AP-18 W13). Die Regeln stehen in `docs/contracts/v2/bericht.md` (Betroffenheit, Anstoß, Abweichung); Anstoß-Tabelle `bericht_revision_anstoss` (MIG/V20260915050000__uems_bericht.sql:341), Kaskaden-Naht `uems/BerichtKaskade` (services/api/src/main/java/com/voltpilot/api/uems/BerichtKaskade.java:61), Verwerfen mit Begründung über `POST …/anstoesse/{id}/verwerfen` (services/api/src/main/java/com/voltpilot/api/web/BerichtController.java:260).

**Abgrenzung.** Nicht die Korrektur eines Werts (die macht eine neue Version einer Zahl), nicht das Zurücknehmen einer Freigabe (gibt es nicht).

## Datenstand

*Sicht: Organisation · Nachtrag AP-12 §4.6 (E4)*

**Der Zeitpunkt, zu dem ein Berichtsentwurf oder Berichtsstand aus den Daten gebildet wurde — alle einbezogenen Werte sind älter.**

Der Datenstand ist eine Aussage über die Daten, die Freigabe eine über eine Person; beide stehen im Kopf eines Berichts. Ändert sich eine Quelle nach dem Datenstand, ist der Entwurf veraltet und bildet sich neu; eine Freigabe mit einem veralteten Datenstand wird abgelehnt. An einer Anlage sagt dasselbe Wort, wie aktuell ihre Daten sind — dieselbe Bedeutung an einem anderen Gegenstand.

**Beispiel (Referenzunternehmen Ahrenberg).** Berichtsstand Nr. 2: Datenstand 12.11.2026 10:05 (MEZ), freigegeben 16.11.2026 14:20 von Ines Kaltenbach.

**Heute im Code.** Für Berichte gebaut mit AP-12 IP-4 (Stand 24.09.2026, Nachtrag AP-18 W13). Die Regeln stehen in `docs/contracts/v2/bericht.md` (Datenstand, D1–D5); Spalte `datenstand` an Entwurf und Stand (MIG/V20260915050000__uems_bericht.sql:229, :259).

**Abgrenzung.** Nicht der Freigabe-Zeitpunkt, nicht „endgültig ab“ eines Werts, nicht die Berechnungszeit einer einzelnen Zahl.

## Quellenverzeichnis

*Sicht: Organisation · Nachtrag AP-12 §4.4 (E3, E6)*

**Die Liste aller Objekte, aus denen ein Bericht seine Zahlen hat — unmittelbar, mittelbar oder als Vergleich, je mit ihrem Zeitraum.**

Das Quellenverzeichnis entscheidet, welche Änderung einen Bericht trifft: Zeitraum mal Quellen, nie der Standort oder ein Name. Mittelbare Quellen (die Eingänge berechneter Messstellen, Kostenstellen und Kennzahlen) stehen mit darin, damit eine Korrektur auch den Unternehmensbericht erreicht.

**Beispiel (Referenzunternehmen Ahrenberg).** BR-2026-0001: 19 Einträge von BZ-4 bis MS-15, darunter KZ-0001 und KZ-0005.

**Heute im Code.** Gebaut mit AP-12 IP-4 (Stand 24.09.2026, Nachtrag AP-18 W13). Die Form einer Zeile steht in `docs/contracts/v2/bericht.schema.json` (Quelle); Tabelle `bericht_quelle` mit dem Namen zum Datenstand (MIG/V20260915050000__uems_bericht.sql:299).

**Abgrenzung.** Nicht die Quellenbindung einer Messstelle (die verbindet Messstelle und Messkanal), nicht die Herkunft eines Werts (die erklärt eine einzelne Zahl).

## Werte

*Sicht: Zustand · Nachtrag AP-13 §4.1 (E9, E15)*

**Der Abschnitt einer Messstelle, in dem ihre Zahlen für einen Zeitraum stehen: Karte, Liste, Verlauf und Vergleich.**

Jede Zahl steht mit Zustand, Verlauf, Fassung, Kennzeichen und Version so, wie sie gebildet wurde; fehlt eine Zahl, steht ein Strich mit dem Satz ihres Grundes, nie eine 0. Die Zeiten stehen in der Zeitzone des Standorts, und der Kopf nennt sie. Jeder Weg zur Zahl einer Messstelle — aus dem Register, einer Übersicht, einer Kennzahl oder einem Bericht — endet hier, mit Zeitraum und Version.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-10 Netzbezug Halle 2 am 03.11.2026: 2.304 kWh · vollständig (Menge aus Zählerständen) · Verlauf 85 % · vorläufig — Zeiten in Europe/Berlin (Zeitzone des Standorts Werk Ahrenberg).

**Heute im Code.** Die Tages- und Monatskarte öffnet als Dialog an der Messstelle (`frontend/portal/src/uemsWerteKarte.ts`); als Abschnitt der Messstellen-Seite kommt sie mit AP-13 IP-3. Das Wort: `frontend/portal/src/glossar.ts` (`UEMS_WERTE`).

**Abgrenzung.** Nicht der Reiter „Messwerte“ einer Anlage (Bestand, Verdichtung in Berlin-Zeit), nicht der Register-Verlauf eines Geräts.

## Verlauf

*Sicht: Zustand · Nachtrag AP-13 §4.1 (E5, E15)*

**Die Zeichnung der Werte über einen Zeitraum — Tag in Viertelstunden, Woche in Stunden, Monat in Tagen, Jahr in Monaten.**

Jeder Schritt zeigt Farbe und Wort seines Zustands; ein Schritt ohne Werte ist eine Lücke ohne Linie und ohne Null, eine Folge davon eine Fläche mit Satz. „Verlauf n %“ an einer Zahl sagt, welcher Anteil der erwarteten Werte angekommen ist — das ist nicht die Vollständigkeit der Menge: ein Tag kann vollständig gemessen sein und trotzdem „Verlauf 85 %“ tragen. Dasselbe Wort wie der Bereich „Verlauf“ einer Anlage, dieselbe Bedeutung.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-10 am 03.11.2026: 96 Viertelstunden, 14:00–17:31 als Lücke mit dem Satz „Lücke von 14:00 bis 17:31 — nie als 0 gerechnet“; die Karte sagt „vollständig (Menge aus Zählerständen) · Verlauf 85 %“.

**Heute im Code.** Das Wort und die Form des Abzeichens: `frontend/portal/src/glossar.ts` (`UEMS_VERLAUF`, `UEMS_VERLAUF_PROZENT` = `satz.abdeckung` in `docs/contracts/v2/ergebnis-zustand-vectors.json`); das Raster je Zeitraum: `frontend/portal/src/uemsOberflaechen.ts` (`verlaufRaster`). Die Zeichnung kommt mit AP-13 IP-4.

**Abgrenzung.** Nicht die „Abdeckung“ der Bestandsflächen (Viertelstunden einer Anlage), nicht eine Hochrechnung, nicht ein freier Von–Bis-Zeitraum.

## Vergleich

*Sicht: Zustand · Nachtrag AP-13 §4.1 (E6, E15)*

**Die Werte einer Messstelle neben ihrer Vorperiode oder ihrem Vorjahr — oder neben bis zu zwei weiteren passenden Messstellen.**

Gegen die eigene Vorperiode steht die Differenz in kWh und Prozent, gemessen an der neuesten Version des Vergleichswerts; fehlt der Vergleichswert, steht sein Grund, nie eine 0. Zwischen zwei Messstellen gibt es keine Differenz — ein Unterschied zweier Zähler sagt nichts über einen von beiden. Passend sind Messstellen mit gleicher Größe, Richtung, Einheit und Wertart; bei den anderen nennt die Auswahl, warum nicht.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-12 im November 2026 gegen Oktober 2026 (Version 2): +260 kWh (+4,3 %). MS-06 und MS-11 (Spritzguss) nebeneinander; MS-21 ist nicht passend (Volumen in m³).

**Heute im Code.** Die Regel „passend“: `frontend/portal/src/uemsOberflaechen.ts` (`passend`); die Differenz rechnet der Bericht-Zwilling `frontend/portal/src/uemsBericht.ts` (AP-12). Das Wort: `frontend/portal/src/glossar.ts` (`UEMS_VERGLEICH`, dasselbe Wort wie die Vergleichsquelle). Die Fläche kommt mit AP-13 IP-5.

**Abgrenzung.** Nicht die Vergleichsquelle (eine zweite Quelle derselben Größe an EINER Messstelle, AP-04), nicht ein Benchmark gegen andere Unternehmen.

## Datenlage

*Sicht: Zustand · Nachtrag AP-13 §4.1 (E13, E15)*

**Wie viele Messstellen einer Ebene Daten liefern — „15 von 16 Messstellen liefern Daten“, EINE Zählung je Ebene.**

Gezählt wird aus dem Messstellen-Register: berechnete Messstellen zählen mit, eine Messstelle ohne Datenquelle steht im Nenner, manuell abgelesene werden als Zusatz genannt („· 1 manuell abgelesen“). Schweigen ist nie rot: eine Messstelle, die nicht liefert, sagt seit wann.

**Beispiel (Referenzunternehmen Ahrenberg).** Unternehmen Ahrenberg, Oktober 2026: Werk Ahrenberg „15 von 16“, Werk Lindach „4 von 4“.

**Heute im Code.** Die Zählung je Zeile: `services/api/src/main/java/com/voltpilot/api/uems/MessstelleRegisterService.java` (`aggregatZustand`) über `aggregatLiefertDaten` (`frontend/portal/src/uemsZustand.ts`); seit AP-13 IP-7 spricht die Karte „Funktionen“ dieselbe Zählung (`services/api/src/main/java/com/voltpilot/api/uems/FunktionZustandAbleitung.java`, `datenlage` über `register_zeilen`) und der Baustein „Messstellen“ der Übersicht liest sie aus dem Register (`frontend/portal/src/uebersichtBausteine.ts`); die Wörter: `frontend/portal/src/glossar.ts` (`UEMS_DATENLAGE`, `UEMS_MANUELL_ABGELESEN`).

**Abgrenzung.** Nicht der Online-Status einer Anlage oder Box, nicht die Vollständigkeit einer Zahl, nicht „Verlauf n %“.

## Grund (einer fehlenden Zahl)

*Sicht: Zustand · Nachtrag AP-13 §4.10 (E11)*

**Der Satz, warum an einer Stelle keine Zahl steht — je Grund genau einer.**

Die Karte zeigt den Strich UND den Satz. Der Satz nennt nur, was das System weiß: keine Quelle, eine Quelle, die den Zeitraum nur zum Teil deckt, ein Zeitraum, der noch nicht gerechnet ist, eine Version, die es nicht gibt — nie eine Ursache, die niemand festgestellt hat, und nie eine Störung.

**Beispiel (Referenzunternehmen Ahrenberg).** MS-21 Gas Heizung Verwaltung, Oktober 2026: „— · keine Werte“ und „Keine Quelle: MS-21 Gas Heizung Verwaltung hatte in diesem Zeitraum keine führende Quelle — es gibt keine Zahl, auch keine 0.“

**Heute im Code.** Acht Sätze als Vertrag: `docs/contracts/v2/ergebnis-zustand.md` §9 (Block `grund`, 1.11), gesprochen von `frontend/portal/src/uemsErgebnis.ts` und `services/api/src/main/java/com/voltpilot/api/uems/ErgebnisZustand.java` (`grundSatz`). An der Karte sprechen sie mit AP-13 IP-6.

**Abgrenzung.** Nicht ein Fehler oder eine Störung, nicht der Zustand „keine Werte“ (der sagt, DASS keine Zahl da ist), nicht die Gründe einer Kennzahl (eigener Vertrag).

### Ersatzwert, Korrektur und Widerruf

Ein **Ersatzwert** füllt oder verteilt fehlende Messwerte mit einer benannten Methode
und einer Begründung. Bei gemessenem Zuwachs wird dessen Menge verteilt; ohne
Zuwachs kann eine belegte Menge, eine Vorperiode oder eine Vergleichsquelle helfen.
Ein nachgetragener Ablesestand bleibt als solcher erkennbar.

Eine **Korrektur** bewahrt den bisherigen Wert und erzeugt nach der Freigabe eine neue
Version. Ein Vorschlag verändert noch keinen Wert. Bei eingeschalteter Prüfung durch
eine zweite Person kann der Ersteller nicht selbst freigeben.

Ein **Widerruf** nimmt einen freigegebenen Vorgang begründet zurück. Auch dabei entsteht
eine weitere Version; die bisherigen Werte und Begründungen bleiben erhalten.
Wege und Umsetzung: [Korrektur-Prüfseite und Ersatzwerte](../agents/root/uems-korrektur-portal-routen.md).

## Betrachtungsumfang

*Sicht: Organisation · Nachtrag AP-16 §3.2, §4.1*

**Fassung am Unternehmen: Standorte, Träger, Ausschlüsse mit Begründung; die Anlagen folgen aus den Standorten am Stichtag.**

Der Betrachtungsumfang ist eine Fassung am Unternehmen: welche Standorte, welche Energieträger — und was ausdrücklich außerhalb bleibt, mit Begründung. Die Anlagen im Umfang sind die Anlagen dieser Standorte am Stichtag (zeitgültig, AP-02/AP-10); die Bilanzgrenze bleibt die Anlage (AP-10 E9) — der Umfang ist die Menge der Bilanzgrenzen, kein neues Grenzobjekt.

**Beispiel (Referenzunternehmen Ahrenberg).** Ines Kaltenbach (Energiemanager) legt am 04.11.2026 den Betrachtungsumfang fest — beide Werke, Träger Strom: ST-1 Werk Ahrenberg mit AN-1, AN-2; ST-2 Werk Lindach mit AN-3; Träger Strom mit Anteil, Gas ohne Anteil.

**Heute im Code.** Tabellen `bewertung_umfang`, `bewertung_umfang_standort`, `bewertung_umfang_ausschluss`; `services/api/src/main/java/com/voltpilot/api/uems/BewertungUmfangService.java` (AP-16 IP-5). Wegweiser: `docs/agents/root/uems-bewertung-umfang.md`.

**Abgrenzung.** Nicht ein neues Grenzobjekt; nicht ein Geltungsbereich-Wort.

## Energieeinsatz

*Sicht: Organisation · Nachtrag AP-16 §3.3, §4.1 (E1)*

**Genau ein Prozess × genau ein Träger, mit Verantwortlichem, Einflussgrößen, Messbedarf, Einstufungs-Fassungen (Kennzeichen EE-…).**

Ein Energieeinsatz ist genau ein Prozess und genau ein Träger (E1). Er trägt: Kennzeichen (EE-1 …), Name, Verbraucher als Wortlaut (welche Maschinen, Anlagenteile), optional Verweise auf Komponenten (die Technik), einen Verantwortlichen, Einflussgrößen, Messbedarf und Einstufungs-Fassungen.

**Beispiel (Referenzunternehmen Ahrenberg).** Sieben Energieeinsätze, je Prozess einen (Spritzguss, Montage, Druckluft, Kühlung, Logistik, Verwaltung; dazu die Gasheizung der Verwaltung als Einsatz ohne Anteil), mit Verantwortlichen aus dem Personen-Satz.

**Heute im Code.** Tabellen `energieeinsatz`, `energieeinsatz_einflussgroesse`, `energieeinsatz_aenderung`; `services/api/src/main/java/com/voltpilot/api/uems/EnergieeinsatzService.java`, `services/api/src/main/java/com/voltpilot/api/web/EnergieeinsatzController.java` (AP-16 IP-3/IP-4). Regeln als Vertrag: `docs/contracts/v2/bewertung.md` mit `bewertung-vectors.json`. Wegweiser: `docs/agents/root/uems-energieeinsatz.md`.

**Abgrenzung.** Nicht der Prozess selbst; nicht eine Messstelle; nicht eine Komponente.

**Verbrauch (Konzept Auswerten a1, 06.10.2026).**
„Auswerten“ beantwortet zuerst „Wo geht die Energie hin?“: der Reiter „Verbrauch“ (`#/portfolio/verbrauch`) zeigt den Strom eines Monats oder der zwölf Monate bis zu ihm je Energieeinsatz, sortiert als Balken; im Portal heißt der Energieeinsatz dort kurz „Bereich“.
Was kein Bereich misst, steht als eigene Reihe „Keinem Bereich zugeordnet“ am Ende, mit der Anlage „ohne eigenen Zähler“ und dem Weg „Zähler planen“; der Anteil der Bereiche heißt „einem Bereich zugeordnet“.
Dieselben drei Wörter gelten auf Verbrauch, Bewertung und Energiebilanz, damit zwei Flächen nie zwei Antworten auf „Wohin?“ geben.
Der Vergleich mit dem Vorjahr ist roh (Produktion und Wetter sind nicht herausgerechnet) und bekommt keine Urteilsfarbe; ob es besser wird, sagt nur der Vergleich mit der Bezugsbasis.
Die Seite eines Energieeinsatzes wohnt unter „Verbrauch“ (`#/portfolio/verbrauch/{id}`); die frühere Adresse unter „Bewertung“ leitet weiter.
Kundenwörter: `UEMS_EINEM_BEREICH_ZUGEORDNET`, `UEMS_KEINEM_BEREICH_ZUGEORDNET`, `UEMS_OHNE_EIGENEN_ZAEHLER` (PORTAL/glossar.ts).

## Einstufung

*Sicht: Organisation · Nachtrag AP-16 §3.1, §4.1*

**Fassung am Einsatz: `wesentlich` · `nicht_wesentlich` · `offen`; Person, Tag, Begründung, Herkunfts-Satz.**

Eine Bewertung ist eine Behauptung gegenüber Dritten. Deshalb hat jede Einstufung vier Dinge, oder sie ist keine: eine Person (Konto, Name, Rolle), einen Tag (gilt ab, als Fassung), eine Begründung (Pflichtfeld, im Wortlaut) und einen Herkunfts-Satz (welche Zahl in welcher Version, welcher Nenner aus welchen Bilanzwerten, welche Kriterien-Fassung, welches Urteil). Das System liefert die ersten drei nicht und den vierten immer.

**Beispiel (Referenzunternehmen Ahrenberg).** Ines Kaltenbach stuft ein — Spritzguss wesentlich nach Zahl, Druckluft wesentlich nach ihrer begründeten Einschätzung (Querschnitt, Leckagen vermutet).

**Heute im Code.** Tabelle `energieeinsatz_einstufung`; `services/api/src/main/java/com/voltpilot/api/uems/EnergieeinsatzEinstufungService.java` (AP-16 IP-11); Anzeigewörter in `frontend/portal/src/glossar.ts`. Wegweiser: `docs/agents/root/uems-bewertung-einstufung.md`.

**Abgrenzung.** Nicht ein Vorschlag; nicht etwas, das ein Läufer setzt.

**Die Bewertung als Ergebnis (Konzept Auswerten a1 §6.7, Captain-Freigabe 06.10.2026).**
Die Seite „Energetische Bewertung“ zeigt ihr Ergebnis statt ihrer Rohdaten: „4 von 8 Bereichen sind wesentlich - zusammen 68 % des Stroms.“, darunter die Datengrundlage der gültigen Bewertung.
„Bereich“ ist das kurze Kundenwort für den Energieeinsatz; die Bereiche stehen in drei Karten nach der Einstufung einer Person: „Wesentliche Bereiche“, „Nicht wesentlich“ und „Noch ohne Werte“ (ein Bereich, dessen Zähler noch nichts liefert), dazu „Noch nicht eingestuft“.
Weicht eine Einstufung von einem Vorschlag ab, der auf Messwerten beruht, trägt die Reihe die leise Marke „weicht vom Vorschlag ab“ mit dem Zitat der Begründung - ohne Warnton, weil eine begründete Entscheidung kein Fehler ist; ohne Messwerte gibt es keinen Vorschlag und damit keine Abweichung.
Die Kriterien stehen als Sätze unter „Wie VoltPilot vorschlägt“ („Er braucht mindestens 10 % des Stroms.“); die Kürzel K1 bis K8 bleiben in Bericht, Prüfsumme und im Dialog „Kriterien ändern“ (Wort und Kürzel).
Die Messabdeckung steht als Kachel „Keinem Bereich zugeordnet“ mit „ausreichend“ oder „zu wenig“ gegen die Schwelle, ab der die Rangfolge belastbar ist.
Mit Vier-Augen wartet eine neue Kriterien-Fassung auf eine zweite Person, die sie auf der Seite freigibt oder begründet ablehnt; die Meldung nach dem Speichern sagt, ob die Fassung gilt oder wartet.
Kundenwörter: `UEMS_ENERGETISCHE_BEWERTUNG`, `UEMS_WESENTLICHE_BEREICHE`, `UEMS_NICHT_WESENTLICHE_BEREICHE`, `UEMS_NOCH_NICHT_EINGESTUFT`, `UEMS_NOCH_OHNE_WERTE`, `UEMS_WEICHT_VOM_VORSCHLAG_AB`, `UEMS_WIE_VOLTPILOT_VORSCHLAEGT`, `UEMS_KEINEM_BEREICH_ZUGEORDNET` (PORTAL/glossar.ts).

## Messbedarf

*Sicht: Organisation · Nachtrag AP-16 §3.6, §4.1 (E6)*

**Eintrag am Einsatz (was, wo, Größe optional, Frist), Zustand offen · eingelöst · verworfen; eingelöst durch eine eingerichtete Messstelle.**

Messbedarf ist ein Eintrag am Einsatz (was, wo, welche Größe — optional —, Frist), Zustand offen · eingelöst · verworfen; eingelöst wird er durch eine eingerichtete Messstelle (AP-04 E8), die bis zum Zähler „keine Datenquelle seit …“ sagt und nie 0 ist (R5).

**Beispiel (Referenzunternehmen Ahrenberg).** Aus der Rest-Zeile wird Messbedarf: „Halle 1 Lüftung, Beleuchtung, Allgemein“ → eine geplante Messstelle ohne Datenquelle → am 01.03.2027 hängt der Zähler (R5).

**Heute im Code.** Tabellen `messbedarf`, `messbedarf_aenderung`; `services/api/src/main/java/com/voltpilot/api/uems/MessbedarfService.java` (AP-16 IP-19). Wegweiser: `docs/agents/root/uems-messbedarf.md`.

**Abgrenzung.** Nicht eine Messstelle; nicht eine Maßnahme (AP-18).

**Geplante Messstellen unter Messen (Konzept Auswerten a1, Entscheid 9; Messen-Bau m2).**
Ein offener Messbedarf ist eine geplante Messstelle: eine Messstelle, die noch fehlt.
Die Liste „Messstellen“ zeigt sie an ihrem Ort nach dessen Messstellen, mit dem Energieeinsatz, für den sie erfasst wurde („Geplant für EE-8 Gebäudetechnik Halle 1“), und der Frist; ohne Ort steht sie unter „Kein Ort zugeordnet“.
„Einrichten“ öffnet den Messstellen-Dialog mit Ort und Größe des Bedarfs; sobald die Messstelle eingerichtet ist, ist der Bedarf eingelöst, und an ihrer Stelle steht die Messstelle selbst (bis zum Zähler mit „noch keine Quelle“, nie 0).
Die Marke „1 geplant“ zeigt nur die geplanten Messstellen; ist eine Frist überschritten, nennt eine Hinweiskarte sie wie eine überfällige Ablesung.
Der Schritt „Messstelle anlegen“ der Wiedervorlage öffnet die Liste bei genau diesem Bedarf.
Zitieren freigegebene Berichtsstände einen Bedarf, bleibt er, wie er ist: statt „Einrichten“ nennt ein Satz die Stände („2 freigegebene Berichtsstände zitieren diesen Messbedarf (…) - er bleibt, wie er ist.“).
Scheitert das Einlösen nach dem Anlegen, bietet die Reihe „MS-23 zuordnen“ mit der schon angelegten Messstelle an, nie ein zweites Anlegen.
Erfasst, bearbeitet und verworfen wird ein Messbedarf weiter am Energieeinsatz; unter Messen steht dazu „Messbedarf erfassen“ im Menü der Liste.
Kundenwort: `UEMS_GEPLANTE_MESSSTELLE` (PORTAL/glossar.ts).

## Messmittel-Angabe

*Sicht: Erfassung · Nachtrag AP-16 §3.7, §4.1 (E7)*

**Am Einbau: Klasse, Prüfungsart, Datum, gültig bis, Beleg; Vorgabe `nicht_erhoben`.**

Messmittel-Angaben stehen am Einbau: Genauigkeitsklasse, Prüfungsart (Eichung · MID-Konformität · Kalibrierung · Werksbescheinigung · keine · nicht erhoben), Prüfdatum, gültig bis, Beleg. Ein Beleg ist ein Verweis mit Prüfsumme: Bezeichnung, Ablageort beim Kunden, SHA-256 der Datei (beim Eintragen im Portal gebildet), Person, Zeitpunkt — die Datei selbst wird nicht gespeichert (E7). Die Vorgabe ist `nicht_erhoben`, nie ein erfundener Wert; ein wesentlicher Einsatz mit Messmitteln ohne Angabe wird zur Prüfaufgabe (R8).

**Beispiel (Referenzunternehmen Ahrenberg).** Am Netzzähler trägt Ines Kaltenbach Eichung und Beleg ein; am Druckluft-Zähler steht „Klasse und Prüfung nicht erhoben“ — als Prüfaufgabe, nicht als Schätzung (R8).

**Heute im Code.** `services/api/src/main/java/com/voltpilot/api/uems/MessmittelService.java` (AP-16 IP-15), Anzeigewörter in `frontend/portal/src/glossar.ts`. Wegweiser: `docs/agents/root/uems-messmittel.md`.

**Abgrenzung.** Nicht eine Katalog-Eigenschaft (die steht daneben: „laut Hersteller“).

## Energieleistungskennzahl

*Sicht: Organisation · Nachtrag AP-17 §4.1 (SP1, E1)*

**Eine Kennzahl mit freigegebener Bezugsbasis — ein Wort an der Kennzahl, kein eigenes Objekt.**

Eine Energieleistungskennzahl ist eine Kennzahl (AP-11), für die eine Bezugsbasis freigegeben ist. Sie ist kein neues Objekt und keine neue Rechenform: Wert, Versionen, Kaskade und Herkunft der Kennzahl bleiben, wie sie sind (Invariante 1). Das Wort leitet der Leser aus der freigegebenen Fassung ab; ohne Basis bleibt die Kennzahl eine allgemeine Kennzahl (R10).

**Beispiel (Referenzunternehmen Ahrenberg).** KZ-0004 „Strom je Kilogramm Spritzguss“ wird mit der Freigabe von BB-0001 zur Energieleistungskennzahl; KZ-0003 bleibt ohne Basis eine Kennzahl wie bisher.

**Heute im Code.** Kein Feld, sondern abgeleitet: `bezugsbasis` am Register-Eintrag der Kennzahl (`services/api/src/main/java/com/voltpilot/api/web/dto/KennzahlDto.java`, AP-17 IP-8; für eine Kennzahl ohne Basis `null`); Anzeigewort `UEMS_ENERGIELEISTUNGSKENNZAHL` (PORTAL/glossar.ts:542). Wegweiser: `docs/agents/root/uems-bezugsbasis.md`.

**Abgrenzung.** Nicht eine neue Kennzahl-Art; nicht eine gespeicherte bereinigte Kennzahl (Rechenform `modell` bleibt Folgestufe, E7).

**Leitkennzahl (Portfolio-Übersicht, Konzept `data/vp-portfolio-konzept2-p2` §4.2).**
Die „Leitkennzahl“ ist die führende Kennzahl der Unternehmens-Übersicht: die Energieleistungskennzahl mit offenem Energieziel, die das Kachelraster als erste, breite Kachel anführt.
Sie ist kein neues Objekt und keine neue Rechenform, sondern die Präsentations-Rolle dieser einen Kennzahl im Kopf der Übersicht — Wert, Ziel, Urteil und Trend bleiben die der Kennzahl.
Gibt es keine Kennzahl mit offenem Ziel, führt stattdessen die Datenlage, und an ihrer Stelle steht „Noch keine Leitkennzahl gegen ein Ziel hinterlegt.“.
Kundenwort: `UEMS_LEITKENNZAHL` (PORTAL/glossar.ts).

## Bezugsbasis

*Sicht: Organisation · Nachtrag AP-17 §4.2–§4.5 (B1, B4, F1–F5)*

**Fassung an einer Kennzahl: Referenzperiode, Methode, eingefrorene Grundlage, Basiswert; Freigabe durch eine Person (BB-…).**

Eine Bezugsbasis hängt an genau einer Kennzahl (eine laufende je Kennzahl) und trägt Fassungen. Jede Fassung nennt Referenzperiode, Methode (Verhältnis, eine oder zwei Einflussgrößen, Gradtage), die eingefrorene Grundlage mit Prüfsumme, Basiswert und Koeffizienten samt Modellgüte, statische Faktoren und Begründung. Eine Person gibt frei (Vier-Augen nach Unternehmenseinstellung); danach bleibt die Fassung byte-gleich — eine Änderung darunter ist ein Anstoß, den eine Person beantwortet (Fassung n + 1 oder bestätigt). Kein Läufer legt an, gibt frei, fasst neu oder beendet (Invariante 4).

**Beispiel (Referenzunternehmen Ahrenberg).** BB-0001 an KZ-0004: Fassung 1 vorläufig (Referenzperiode Oktober 2026, Verhältnis), Fassung 2 mit Einflussgröße Produktionsmenge BZ-6, freigegeben von Ines Kaltenbach.

**Heute im Code.** Tabellen `bezugsbasis`, `bezugsbasis_fassung`, `bezugsbasis_anstoss`, `bezugsbasis_aenderung` (MIG/V20260924071500__uems_bezugsbasis.sql:151, :228, :481, :511; RLS + FORCE); Routen `/api/v1/kennzahlen/{id}/bezugsbasen` (services/api/src/main/java/com/voltpilot/api/web/BezugsbasisController.java:39); Dienst `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisService.java`, Grundlage `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisGrundlage.java`, Anstoß `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisAnstoss.java`; Vertrag `docs/contracts/v2/bezugsbasis.md` mit `bezugsbasis-vectors.json`, Zwillinge `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisRegeln.java` · Portal · Python. Wegweiser: `docs/agents/root/uems-bezugsbasis.md`.

**Abgrenzung.** Nicht ein Ziel und keine Maßnahme (AP-18); nicht eine Vorperiode (der Vergleich rechnet „erwartet“ statt „Vormonat“).

## Referenzperiode

*Sicht: Organisation · Nachtrag AP-17 §4.3 (P1–P3, E2)*

**Die Monate einer Fassung, aus denen Basiswert und Modell gerechnet werden; unter zwölf Monaten „vorläufig (n von 12)“.**

Die Referenzperiode ist ein Monatsbereich an der Fassung (`JJJJ-MM/JJJJ-MM`). Sie gilt erst als vollständig, wenn ihre Monate endgültig sind (Endgültigkeits-Läufer, AP-07); die Werte der Kennzahl, der Messstellen und der Einflussgrößen werden mit Version in die Grundlage eingefroren. Kürzer als zwölf Monate wird die Zahl trotzdem gebildet und trägt „vorläufig (n von 12)“ (E2 = A).

**Beispiel (Referenzunternehmen Ahrenberg).** Fassung 1 von BB-0001: Referenzperiode 2026-10/2026-10 — „vorläufig (1 von 12)“.

**Heute im Code.** Spalte `referenzperiode` an `bezugsbasis_fassung` (MIG/V20260924071500__uems_bezugsbasis.sql:228); Leser `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisGrundlage.java` (AP-17 IP-7); Anzeigewort `UEMS_REFERENZPERIODE` (PORTAL/glossar.ts:544).

**Abgrenzung.** Nicht der Vergleichszeitraum; nicht ein Kalender (W2, E10 = A).

## Einflussgröße (Variable)

*Sicht: Organisation · Nachtrag AP-17 §4.4 (V1, V2, E3)*

**Eine Bezugsgröße mit Periodenwerten, die das Modell einer Fassung als Variable liest (höchstens zwei).**

Eine Einflussgröße der Bezugsbasis ist eine Bezugsgröße (AP-09) mit Werten je Periode, zitiert mit ihrer Fassung. Das Modell der Fassung nimmt eine oder zwei (E4 = A: keine nichtlinearen Modelle, keine dritte Variable). Der Vorschlag kommt aus den Einflussgrößen des Energieeinsatzes (AP-16) — dort sind sie Dokumentation, hier eine gerechnete Variable. Die Betriebszeit ist eine Variable wie jede (W2).

**Beispiel (Referenzunternehmen Ahrenberg).** Produktionsmenge BZ-6 (kg je Monat) als Einflussgröße von BB-0001; die Gradtagzahl BZ-8 als Einflussgröße der Heizung.

**Heute im Code.** Tabelle `bezugsbasis_variable` (MIG/V20260924071500__uems_bezugsbasis.sql:384); Vorschlag `GET /api/v1/kennzahlen/{id}/variablen-vorschlag` (services/api/src/main/java/com/voltpilot/api/web/KennzahlVariablenVorschlagController.java:42, `services/api/src/main/java/com/voltpilot/api/uems/VariablenVorschlag.java`, AP-17 IP-11a); Anzeigewort `UEMS_EINFLUSSGROESSE` (PORTAL/glossar.ts:545).

**Abgrenzung.** Nicht die Einflussgröße des Energieeinsatzes selbst (die bleibt Wortlaut, AP-16 W1); nicht ein statischer Faktor.

## Statischer Faktor

*Sicht: Organisation · Nachtrag AP-17 §4.4 (V3, E6)*

**Was in der Referenzperiode als gleichbleibend angenommen wird, als Liste an der Fassung — ändert es sich, entsteht ein Anstoß.**

Ein statischer Faktor ist eine Annahme an der Fassung: Fläche, Standort, Anlage, Prozess-Zuordnung oder ein Wortlaut. Die strukturellen Faktoren werden zum Stichtag aus der Struktur kopiert und beim Freigeben neu gelesen; ändert sich einer danach, stößt der Struktur-Läufer die Fassung an (Pfad 2). Ein Wortlaut-Faktor löst nie etwas aus (E6 = A).

**Beispiel (Referenzunternehmen Ahrenberg).** An BB-0001: Fläche Halle 1 = 4 200 m² zum 01.10.2026; „Ein-Schicht-Betrieb“ als Wortlaut.

**Heute im Code.** Tabelle `bezugsbasis_faktor` (MIG/V20260924071500__uems_bezugsbasis.sql:415); Vorschlag `GET /api/v1/kennzahlen/{id}/faktoren-vorschlag` (services/api/src/main/java/com/voltpilot/api/web/FaktorenVorschlagController.java:42, `services/api/src/main/java/com/voltpilot/api/uems/FaktorenVorschlag.java`), Kopie zum Stichtag `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisFaktoren.java` (AP-17 IP-16a/b); Anzeigewort `UEMS_STATISCHER_FAKTOR` (PORTAL/glossar.ts:546).

**Abgrenzung.** Nicht ein Betriebskalender und kein Schichtmodell als Stammdatum (E10 = A); nicht eine Variable.

## Leistungsvergleich

*Sicht: Organisation · Nachtrag AP-17 §4.7–§4.9 (U1–U6, S1–S5, E8)*

**Wert gegen „erwartet“ aus der freigegebenen Basis: roh ohne Urteil, bereinigt mit Band und Bedingung; als Bericht ein Stand mit Prüfsumme.**

Der Leistungsvergleich stellt je Monat den Wert der Kennzahl dem erwarteten Wert der freigegebenen Fassung gegenüber. Roh gibt es kein Urteil; bereinigt urteilt er „besser · im Rahmen · schlechter“ nur mit Band = max(Toleranz, Streuung), Variable, Basis-Fassung und Vorbehalten, sonst steht ein Grund statt einer Zahl (außerhalb der Spannweite `nicht_anwendbar`). Der Zeitraum rechnet Σ ÷ Σ. Als Bericht ist er die Vorlage `leistungsvergleich` je Kennzahl; ein freigegebener Stand belegt die Basis-Fassung (409 `berichts_belege`).

**Beispiel (Referenzunternehmen Ahrenberg).** Dezember 2027 für Spritzguss: KZ-0004 gegen BB-0001 Fassung 2, bereinigt um die Produktionsmenge — Stand Nr. 1 mit Prüfsumme (R8).

**Heute im Code.** Leser `GET /api/v1/kennzahlen/{id}/vergleich` (services/api/src/main/java/com/voltpilot/api/web/BezugsbasisVergleichController.java:44, `services/api/src/main/java/com/voltpilot/api/uems/BezugsbasisVergleich.java`, AP-17 IP-19/IP-13); Vorlage `leistungsvergleich` in `bericht_vorlage()` (MIG/V20260924071945__uems_leistungsvergleich_vorlage.sql:68), Spalte `bericht.kennzahl_id` (MIG/V20260924211800__uems_leistungsvergleich_kennzahl.sql:7), Abzug `services/api/src/main/java/com/voltpilot/api/uems/BerichtLeistungsvergleich.java` (AP-17 IP-21a/b, IP-22); Anzeigewort `UEMS_LEISTUNGSVERGLEICH` (PORTAL/glossar.ts:551).

**Abgrenzung.** Nicht der Vergleich der Messdaten-Oberflächen (AP-13, Vorperiode); nicht eine Ursache und keine Maßnahmenwirkung (AP-18, U6).

## Wetterbezug

*Sicht: Erfassung · Nachtrag AP-17 §6.6 (E9 = C)*

**Eine Gradtagzahl am Standort, deren Tagesmittel VoltPilot aus einem Wetter-Archiv bezieht — Herkunft `bezogen`.**

Der Wetterbezug bindet eine Gradtagzahl eines Standorts an das Wetter-Archiv (Open-Meteo-Archiv; Quelle, Adresse und Schlüssel sind Werte des Betreibers). Ein täglicher Abruf holt die Tagesmittel über die Koordinaten des Standorts und schreibt Gradtage mit Herkunft `bezogen`, Quelle und Abrufzeit. Ein fehlender Tag fehlt — nie eine Null; der Monat ist dann „unvollständig, x von y Tagen“, der nächste Abruf holt nach. Ein gebundener Wetterbezug sperrt Eingabe und Import derselben Zahl.

**Beispiel (Referenzunternehmen Ahrenberg).** BZ-8 „Gradtagzahl Werk Ahrenberg“ (G20/15) ist an das Wetter-Archiv gebunden; der Oktober 2026 hat 31 von 31 Tagen.

**Heute im Code.** Tabelle `bezugsgroesse_wetterbezug` und Spalten `bezugsgroesse_wert.bezug_quelle`, `abgerufen_am`, `bezug_herkunft` (MIG/V20260924192700__uems_wetter_archiv_bezug.sql:310, :344); Takt `services/api/src/main/java/com/voltpilot/api/uems/WetterArchivLaeufer.java` (06:10 Europe/Berlin, Not-Aus `VOLTPILOT_UEMS_WETTER_ARCHIV_ENABLED`), Abruf `services/api/src/main/java/com/voltpilot/api/uems/WetterArchivAbruf.java`, Quelle `services/api/src/main/java/com/voltpilot/api/uems/OpenMeteoWetterArchiv.java` (AP-17 IP-12b); Binden/Lösen `PUT/DELETE /api/v1/bezugsgroessen/{id}/wetterbezug` (services/api/src/main/java/com/voltpilot/api/web/WetterbezugController.java:33, AP-17 IP-12c).

**Abgrenzung.** Nicht eine Vorhersage (AP-09 E13); nicht eine Temperatur-Datei des Kunden (benannte Folgestufe, Auslegung LA1).

## Energieziel

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.3 (Z1–Z5, E3)*

**Ein Ziel an genau einer Energieleistungskennzahl: Prozent weniger, als die Bezugsbasis erwarten lässt, für eine feste Zielperiode (EZ-…).**

Ein Energieziel zitiert eine Energieleistungskennzahl mit ihrer freigegebenen Bezugsbasis-Fassung und setzt einen Zielwert in Prozent gegenüber dem Erwarteten für ganze Monate (Zielperiode, vorher gesetzt, nie rückwirkend), dazu Verantwortlichen und Begründung. Den Ziel-Stand liest das Portal beim Abruf (Σ gemessen ÷ Σ erwartet über die endgültigen Monate, „x von y“); „erreicht“ oder „verfehlt“ ist der Vorschlag nur bei vollständiger Periode, die Bewertung ist ein Stand einer Person mit Prüfsumme (E3 = A). Zustand offen · bewertet · beendet.

**Beispiel (Referenzunternehmen Ahrenberg).** EZ-2028-0001 „Spritzguss: 5,0 % weniger Strom als die Bezugsbasis erwarten lässt“ an KZ-0004 mit BB-0001 Fassung 2, Zielperiode 2028-01/2028-12, angelegt von Ines Kaltenbach am 20.12.2027.

**Heute im Code.** Tabellen `energieziel`, `energieziel_aenderung`, Zähler `verbesserung_kennung_seq` (MIG/V20260924223000__uems_verbesserung.sql:228, :469, :142; RLS + FORCE); Routen `/api/v1/energieziele` (services/api/src/main/java/com/voltpilot/api/web/EnergiezielController.java:47, services/api/src/main/java/com/voltpilot/api/uems/EnergiezielService.java, AP-18 IP-6/IP-7); Anzeigewort `UEMS_ENERGIEZIEL` (PORTAL/glossar.ts:578). Wegweiser: `docs/agents/root/uems-energieziel-routen.md`.

**Abgrenzung.** Nicht ein Steuerungs-Ziel („Ziel: 2,2 kW“ gehört der Steuerung, W6); nicht ein absoluter kWh-Wert; nicht die Toleranz der Bezugsbasis.

**Wörter auf den Flächen (Konzept Verbessern v1, Captain-Freigabe 06.10.2026).**
Die Gruppe „Verbessern“ fragt „Was tun wir, um Energie zu sparen?“.
Ihre Reiter heißen wie ihre Seite („Energieziele“, „Maßnahmen“, „Abweichungen“); „Ziele und Maßnahmen“ bleibt der Name des Bereichs in Verzeichnis und Rechten.
Unter jedem Titel erklärt ein Satz das Wort; „Was ist ein Energieziel?“ klappt Klartext, ein Beispiel aus der eigenen Firma und die Abgrenzung zur Bezugsbasis auf.
„Auf Kurs“ ist der Zwischenstand eines laufenden Energieziels: bisher mindestens so viel weniger, wie vorgenommen; „knapp dahinter“ heißt weniger, aber noch nicht genug; ohne bewertbaren Monat gibt es noch keine Aussage.
Das ist keine Prognose: Es zählt, was schon gemessen ist, und ob das Energieziel erreicht ist, entscheidet am Ende eine Person.
Ein offener Monat nennt den Grund der Route („läuft noch“, „kein gemessener Wert“); „noch nicht endgültig“ steht nur, wenn die Route keinen Grund nennt.
Kundenwörter: `UEMS_AUF_KURS`, `UEMS_KNAPP_DAHINTER`, `UEMS_NICHT_AUF_KURS` (PORTAL/glossar.ts); die Erklärtexte stehen in `begriffe.ts`.

## Maßnahme

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.4 (M1–M7, E1, E2)*

**Ein geplantes Vorhaben mit Verantwortlichem, Termin und erwarteter Wirkung (M-…); geplant · umgesetzt · bewertet · verworfen.**

Eine Maßnahme trägt Titel, Verantwortlichen (aktives Konto, Fremdschlüssel plus Schnappschuss), Termin, Herkunft (Auffälligkeit, Energieziel, Energieeinsatz oder von Hand) und die erwartete Wirkung als Wortlaut. Die Messgrundlage — Energieleistungskennzahl × Bezugsbasis-Fassung × Ausgangslage als Kopie mit Prüfsumme — ist beim Anlegen wahlfrei und erst für die Bewertung der Wirkung Pflicht (E2 = A); ohne sie gibt es keine Zahl, nur „nicht messbar“. „Überfällig seit n Tagen“ leitet der Abruf ab — kein Läufer, keine Nachricht (E5 = A).

**Beispiel (Referenzunternehmen Ahrenberg).** M-2028-0001 „Werkzeugheizungen in Betriebspausen abschalten“, verantwortlich Murat Demirci, mit Messgrundlage KZ-0004 × BB-0001 Fassung 2; M-2028-0002 „Druckluft-Leckagen orten und beseitigen“ am Einsatz EE-3 ohne Messgrundlage.

**Heute im Code.** Tabellen `massnahme`, `massnahme_aenderung`, `massnahme_bewertung` (MIG/V20260924233000__uems_massnahme.sql:170, :428, :466; RLS + FORCE); Routen `/api/v1/massnahmen` (services/api/src/main/java/com/voltpilot/api/web/MassnahmeController.java:49, services/api/src/main/java/com/voltpilot/api/uems/MassnahmeService.java, AP-18 IP-10/IP-12); Anzeigewort `UEMS_MASSNAHME` (PORTAL/glossar.ts:582). Wegweiser: `docs/agents/root/uems-massnahme-routen.md`.

**Abgrenzung.** Nicht ein Messbedarf (AP-16); nicht eine Korrektur (AP-08); nicht ein Anstoß; kein „Aktionsplan“ und keine „Korrekturmaßnahme“ auf einer Fläche (SP1), beide nur als Fachwort im Aufklapper „Was ist eine Maßnahme?“ (Konzept Verbessern v1, Entscheid 14).

## Abweichung

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.5 (A2–A6, E1, E7)*

**Ein Vorgang, den eine Person zu einer Auffälligkeit eröffnet, untersucht und mit Ergebnis abschließt (AW-…).**

Eine Abweichung zitiert Kennzahl, Bezugsbasis-Fassung und Monate; ihr Anlass ist die Kopie des Vergleichsergebnisses mit Prüfsumme. Sie hat Verantwortlichen und Frist, ein Protokoll aus Kommentaren und Ursache-Aussagen (append-only) und endet mit einem Abschluss einer Person: Maßnahme (nur mit Verweis), erklärt, keine Abweichung oder nicht bewertbar — immer mit Begründung. Nichts wird gelöscht.

**Beispiel (Referenzunternehmen Ahrenberg).** AW-2028-0001 zur Auffälligkeit Dezember 2027 an KZ-0004: Frist, zwei Kommentare, eine Ursache-Aussage von Murat Demirci; am 15.01.2028 von Ines Kaltenbach mit Ergebnis „Maßnahme“ (M-2028-0001) abgeschlossen.

**Heute im Code.** Tabellen `abweichung`, `abweichung_aenderung` (MIG/V20260924235130__uems_abweichung.sql:214, :376; RLS + FORCE); Routen `/api/v1/abweichungen` (services/api/src/main/java/com/voltpilot/api/web/AbweichungController.java:45, services/api/src/main/java/com/voltpilot/api/uems/AbweichungService.java, AP-18 IP-16); Anzeigewort `UEMS_ABWEICHUNG` (PORTAL/glossar.ts:586). Wegweiser: `docs/agents/root/uems-abweichung-routen.md`.

**Abgrenzung.** Nicht der Toleranz-Befund einer Vergleichsquelle (AP-16 E10, W10); nicht eine Nichtkonformität des Managementsystems (AP-19, E7; das Wort steht nur als Fachwort im Aufklapper „Was ist eine Abweichung?“, Entscheid 14); „wesentlich“ bleibt das Wort der Einstufung (W2).

## Auffälligkeit

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.5 (A1, E4)*

**Ein Vermerk an der Energieleistungskennzahl: ein endgültiger Monat mit Urteil „schlechter“ — eine Person antwortet.**

Wird ein Monatswert einer Kennzahl mit freigegebener Bezugsbasis endgültig und urteilt der bereinigte Vergleich „schlechter“ (außerhalb des Bands der Basis — keine zweite Schwelle), vermerkt die Naht in derselben Transaktion genau eine Auffälligkeit mit Kopie des Vergleichsergebnisses und Prüfsumme (E4 = A). Sie ist kein Vorgang: eine Person antwortet einmal mit „Abweichung eröffnen“ oder „zur Kenntnis genommen“ (mit Begründung). Das System urteilt nicht und legt nichts an.

**Beispiel (Referenzunternehmen Ahrenberg).** Dezember 2027 wird am 07.01.2028 endgültig; der Vergleich von KZ-0004 sagt 12,9 % mehr als erwartet — schlechter; Ines Kaltenbach eröffnet AW-2028-0001.

**Heute im Code.** Tabelle `auffaelligkeit` (MIG/V20260924235130__uems_abweichung.sql:430; RLS + FORCE, Admin-`INSERT` aus MIG/V20260925002000__uems_auffaelligkeit_admin.sql); Naht services/api/src/main/java/com/voltpilot/api/uems/VerbesserungNaht.java (AP-18 IP-15, Schalter `voltpilot.uems.verbesserung.enabled`); Routen `/api/v1/kennzahlen/{id}/auffaelligkeiten` (services/api/src/main/java/com/voltpilot/api/web/AuffaelligkeitController.java:44); Anzeigewort `UEMS_AUFFAELLIGKEIT` (PORTAL/glossar.ts:588). Wegweiser: `docs/agents/root/uems-verbesserung-naht.md`.

**Abgrenzung.** Nicht ein Alarm und keine Nachricht (E5 = A); nicht ein Urteil des Läufers; nicht „wesentlich“ (W2).

## Ursache-Aussage

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.6 (U1–U3, E6)*

**Der Wortlaut einer Person zur Ursache einer Abweichung — immer „Aussage von <Name>, <Datum>“.**

Eine Ursache nennt in VoltPilot nie das System: sie ist ein Eintrag im Protokoll einer Abweichung mit Namen, Datum und Wortlaut der Person, wahlfrei mit Beleg-Kennung (etwa ein Messmittel-Befund oder ein Zählerwechsel). Überall, wo sie erscheint, steht „Aussage von …“; ein Satz des Systems mit „Ursache“ ist verboten (Sprach-Wächter, SP1).

**Beispiel (Referenzunternehmen Ahrenberg).** „Ursache — Aussage von Murat Demirci, 14.01.2028 (keine Messung): ‚Die Werkzeugheizungen der Maschinen 3 bis 6 liefen vom 23.12. bis 02.01. durch.‘“

**Heute im Code.** Eintrag der Art `ursache` in `abweichung_aenderung` (MIG/V20260924235130__uems_abweichung.sql:376), Route `POST /api/v1/abweichungen/{id}/eintraege` (services/api/src/main/java/com/voltpilot/api/web/AbweichungController.java:45); Anzeigewort `UEMS_URSACHE_AUSSAGE_VON` (PORTAL/glossar.ts:599); Wächter `frontend/portal/src/copy.test.ts` (Block AP-18 IP-4).

**Abgrenzung.** Nicht ein Satz des Systems; nicht ein Vokabular von Ursachen; nicht eine „Ursachenanalyse“ (SP1).

## Wirkung (beobachtet · belegt)

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.7 (WK1–WK6, E6)*

**Beobachtet: was der Leser nach der Umsetzung misst, mit Bedingung. Belegt: das Wort einer Person, als Stand mit Prüfsumme.**

Die beobachtete Wirkung liest das Portal beim Abruf: Nachher-Monate ab dem Monat nach der Umsetzung (Startwert zwölf, verlängerbar bis 36), Σ gemessen ÷ Σ erwartet über die bewertbaren Monate, „x von 12“, Ausschlüsse mit Grund, Urteil nur mit Band. Ohne Stand steht „beobachtet — nicht belegt“. „Belegt“, „nicht belegt“ oder „nicht messbar“ sagt eine Person in einer Bewertung (Stand Nr. n: Kopie der Wirkung mit Prüfsumme, Begründung, Vier-Augen nach Einstellung) — das System sagt nie, eine Maßnahme habe gewirkt (E6 = A).

**Beispiel (Referenzunternehmen Ahrenberg).** M-2028-0001 am 15.11.2028: 2,4 % weniger, als die Bezugsbasis erwarten lässt, über 8 von 12 Monaten (März nicht bewertbar, Juli schlechter) — erwartet waren 3,0 % weniger; der Januar 2028 vor der Umsetzung zählt nicht.

**Heute im Code.** Leser `GET /api/v1/massnahmen/{id}/wirkung` (services/api/src/main/java/com/voltpilot/api/web/MassnahmeController.java:105, services/api/src/main/java/com/voltpilot/api/uems/MassnahmeWirkung.java, AP-18 IP-11), Stand `massnahme_bewertung` (MIG/V20260924233000__uems_massnahme.sql:466, services/api/src/main/java/com/voltpilot/api/uems/MassnahmeBewertung.java, IP-12); Operation `wirkung` in `docs/contracts/v2/verbesserung-vectors.json`; Anzeigewörter `UEMS_WIRKUNG`, `UEMS_BEOBACHTET_NICHT_BELEGT`, `UEMS_MASSNAHME_ERGEBNISSE` (PORTAL/glossar.ts:593).

**Abgrenzung.** Nicht „hat gewirkt“ und keine „Einsparung durch“ (SP1); nicht ein Mittel und kein gespeicherter Wert; nicht der Ziel-Stand eines Energieziels.

**Drei Wörter für drei Dinge (Konzept Verbessern v1, Captain-Freigabe 06.10.2026).**
„Erwartet“ ist bei einer Maßnahme die Schätzung einer Person, „beobachtet“ die Messung gegen die Bezugsbasis, „belegt“ das Urteil einer Person.
Die Schätzung steht immer neben der Beobachtung, nie an ihrer Stelle, und wird nie mit ihr summiert.
Auf den Flächen heißt die Ausgangslage „Vorher“ (wie der Monat aussah, als die Maßnahme geplant wurde) und die Messgrundlage „gemessen an“ (Kennzahl und Bezugsbasis); die Fachwörter stehen im Aufklapper.
„Einsparung“ ist der Unterschied zwischen erwartetem und gemessenem Verbrauch in kWh, nie „Einsparung durch“ eine Maßnahme; ob eine Maßnahme ihn bewirkt hat, sagt eine Person.
„Zweite Person“ ist das Vier-Augen-Prinzip: Wer beantragt hat oder verantwortlich ist, bestätigt nicht selbst.
Die Normwörter Aktionsplan, Korrekturmaßnahme, Nichtkonformität und Energieleistungsverbesserung stehen nur in der letzten Zeile von „Was ist …?“ (Feld `fachwort` in `begriffe.ts`, Entscheid 14).
Auf jeder anderen Fläche bleiben sie verboten, ebenso „hat gewirkt“, „Einsparung durch“, „Ursache“ ohne „Aussage von“ und „Ziel“ allein.
Kundenwörter: `UEMS_VORHER`, `UEMS_GEMESSEN_AN`, `UEMS_ZWEITE_PERSON`, `UEMS_EINSPARUNG` (PORTAL/glossar.ts); Wächter `frontend/portal/src/copy.test.ts` (Block „Konzept Verbessern v1 · Wörter“).

## Anstoß am Vorgang

*Sicht: Organisation · Nachtrag AP-18 §4.1, §4.4 (M5, Z5, E4)*

**Ein Vermerk an Maßnahme oder Energieziel, wenn eine zitierte Zahl eine neue Version bekommt oder die Bezugsbasis endet bzw. neu gefasst wird.**

Die Kopien einer Maßnahme (Ausgangslage, Bewertung) und eines Energieziels (Bewertung) bleiben byte-gleich. Bekommt ein zitierter Monat in der Kaskade Version n + 1 (Pfad 1) oder endet die zitierte Bezugsbasis bzw. wird nach der Umsetzung neu gefasst (Pfad 2, Struktur-Läufer), vermerkt die Naht einen Anstoß. Eine Person antwortet: bleibt, neu kopiert oder neu bewertet — immer mit Begründung. Muster wie beim Bericht (AP-12 E7) und bei der Bezugsbasis (AP-17), eine Stufe höher.

**Beispiel (Referenzunternehmen Ahrenberg).** K-2028-0001 berichtigt MS-06 um −600 kWh; der Dezember 2027 von KZ-0004 wird Version 2; die Ausgangslage von M-2028-0001 bleibt Version 1 und bekommt „Ausgangslage korrigiert“ — Ines Kaltenbach antwortet „bleibt“ mit Begründung (R12).

**Heute im Code.** Tabelle `vorgang_anstoss` (MIG/V20260924233000__uems_massnahme.sql:596; RLS + FORCE); services/api/src/main/java/com/voltpilot/api/uems/VorgangAnstoss.java über services/api/src/main/java/com/voltpilot/api/uems/VerbesserungNaht.java (AP-18 IP-17), Antwort `POST /api/v1/massnahmen|energieziele/{id}/anstoesse/{aid}/antwort` (services/api/src/main/java/com/voltpilot/api/uems/VorgangAntwort.java). Wegweiser: `docs/agents/root/uems-vorgang-anstoss.md`.

**Abgrenzung.** Nicht ein Umbau der Kopie; nicht ein Läufer, der antwortet; nicht der Anstoß am Bericht (AP-12) oder an der Bezugsbasis (AP-17).

## Energiemanagement (Bereich)

*Sicht: Organisation · Nachtrag AP-19 §4.1, §3.1 (G1–G5, E1)*

**Die neunte Seite am Unternehmen: Verzeichnis, Wiedervorlage, Dokumente, Aufgaben, Audits, Feststellungen, Managementbewertung.**

VoltPilot hält fest, der Kunde entscheidet, und jede Zeile sagt, wo das Original liegt (E1 = A). Der Bereich führt, was an VoltPilot hängt (Anwendungsbereich, Aufgaben, Bekanntmachungen, Audits, Feststellungen, Managementbewertung, die Energiepolitik als Wortlaut) und verweist auf alles andere. Jede Fläche trägt den Grenz-Satz und den Verantwortungs-Satz; kein Erfüllungsgrad, keine Ampel, keine Zahl über das Ganze (G4). Ohne Eintrag zeigt der Bereich die Nachweise der Vorgänger und je leerer Gruppe „Hier ist noch nichts festgehalten.“ (R15).

**Beispiel (Referenzunternehmen Ahrenberg).** Werk Ahrenberg am 12.02.2029: 62 Nachweise in 11 Gruppen im Verzeichnis, 8 fällige Zeilen in der Wiedervorlage (R3, R12).

**Heute im Code.** Seite `#/portfolio/energiemanagement` (PORTAL/pages/EnergiemanagementBereich.tsx:1, AP-19 IP-9/IP-13/IP-20); Kundenwort `UEMS_ENERGIEMANAGEMENT`, Verantwortungs-Satz `UEMS_VERANTWORTUNG` (PORTAL/glossar.ts:675, :719); Wörter `energiemanagement_vokabular()` (MIG/V20260925013500__uems_energiemanagement.sql:50); kein Schalter, kein Läufer (`UemsEnergiemanagementBestandsschutzTest`). Wegweiser: `docs/agents/root/uems-energiemanagement-abschluss.md`.

**Abgrenzung.** Nicht ein „Managementsystem“ im Sinn einer Zertifizierung und kein allgemeines Dokumentenmanagement (SP2, G5); nicht die Funktion „Messen“.

## Verzeichnis

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.9 (VZ1–VZ4, KS2)*

**Der Leser über alle Nachweise und Entscheidungen: je Zeile Träger, Fassung oder Nr., Prüfsumme und Ort des Originals.**

Das Verzeichnis sammelt beim Abruf die Nachweise aller Pakete — Dokumente, Aufgaben, Audits, Feststellungen, Berichtsstände, Bewertungen, Bezugsbasen, Maßnahmen — in elf festen Gruppen; jede Zeile nennt, wer entschieden hat, wann, mit welcher Fassung oder Nr., mit Prüfsumme und dem Ort (in VoltPilot oder „Geführt in Ihrem System“). Es zählt nichts zusammen und urteilt nicht; der CSV-Abzug trägt Stichtag und Verantwortungs-Satz.

**Beispiel (Referenzunternehmen Ahrenberg).** Am 12.02.2029 zeigt der Filter „in meinem Namen festgehalten“ für Robert Falk 11 Zeilen; die Gruppe „Risiken und Chancen“ sagt „Hier ist noch nichts festgehalten.“ (R3).

**Heute im Code.** `GET /api/v1/energiemanagement/verzeichnis` (services/api/src/main/java/com/voltpilot/api/web/EnergiemanagementVerzeichnisController.java:30, services/api/src/main/java/com/voltpilot/api/uems/EnergiemanagementVerzeichnisService.java, Quellen `VerzeichnisQuelle`, AP-19 IP-8); Operation `verzeichnis_zeile` in `docs/contracts/v2/energiemanagement-vectors.json`; Kundenwort `UEMS_VERZEICHNIS` (PORTAL/glossar.ts:676). Wegweiser: `docs/agents/root/uems-energiemanagement-dokumente.md`.

**Abgrenzung.** Nicht eine Ablage und keine Datei; nicht eine Checkliste; nicht ein Erfüllungsgrad (G4).

## Wiedervorlage

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.9 (WV1–WV5, E10)*

**Der Leser über alle Fristen aller Objekte, am längsten fällig zuerst, mit 30 Tagen Vorschau.**

Die Wiedervorlage rechnet keine Frist selbst: jede Quelle gibt ihr „fällig am“ aus der Regel ihres Objekts (Überprüfung eines Dokuments, nächstes internes Audit, Frist einer Feststellung, Bewertung, Bezugsbasis, Revisions-Anstoß eines Berichts, Maßnahmen und Energieziele). Nichts wird verschickt; der Kalender-Abzug ist ein Abruf mit Stand-Vermerk (E10 = A). Der Baustein „Energiemanagement“ erscheint nur mit Inhalt.

**Beispiel (Referenzunternehmen Ahrenberg).** 12.02.2029: 8 fällige Zeilen (vier Bezugsbasen seit 457, 450, 344 und 80 Tagen …) und M-2029-0001 in 16 Tagen als Vorschau (R12).

**Heute im Code.** `GET /api/v1/energiemanagement/wiedervorlage?format=json|ics` (services/api/src/main/java/com/voltpilot/api/web/EnergiemanagementWiedervorlageController.java:27, services/api/src/main/java/com/voltpilot/api/uems/EnergiemanagementWiedervorlageService.java, AP-19 IP-21); Kundenwort `UEMS_WIEDERVORLAGE` (PORTAL/glossar.ts:677). Wegweiser: `docs/agents/root/uems-energiemanagement-wiedervorlage.md`.

**Abgrenzung.** Nicht ein Postfach, kein Läufer und keine Erinnerung per E-Mail (E10 = A).

**Arbeitsliste (Konzept Wiedervorlage w1, 05.10.2026).**
Der Name bleibt; darunter sagt ein Satz, was er meint: „Alle Fristen Ihres Energiemanagements, das am längsten Überfällige zuerst.“
Die Liste ordnet nach Dringlichkeit: „Überfällig“ (die Frist ist abgelaufen; „fällig“ allein hieße umgangssprachlich „jetzt dran“), „In den nächsten 30 Tagen“, „Jahresplan“, „Zuletzt erledigt“.
Ein Gegenstand ist ein Eintrag (zehn Korrekturen an einem Bericht sind eine Aufgabe), und die Zahlen zählen Einträge.
Jeder Eintrag nennt Aufgabe mit Verb, Grund, Bereich, Person und genau einen Schritt; der Schritt öffnet das Objekt dort, wo die Entscheidung fällt, abgehakt wird nichts.
Die Frist steht als Datum („seit 13.11.2027“, „bis 28.02.2029“), nie als Tageszähler.
Ist nichts überfällig, heißt es „Keine Frist überfällig“, und auf der Übersicht stehen die „Nächsten Fristen“; „Woher kommen diese Fristen?“ erklärt die Herleitung.
Der „Jahresplan“ zeigt die Fristen nach den nächsten 30 Tagen bis zwölf Monate nach dem Abruf, nach Monaten; er nennt Fristen, die noch nichts verlangen.
„Zuständig“ ist die Person am Objekt; nennt das Objekt keine, die Person der passenden Aufgabe im Energiemanagement („laut Aufgabe“); hat auch die Aufgabe keine, steht „Niemand zuständig“ mit dem Weg, die Aufgabe festzulegen.
Wer die Aufgaben nicht lesen darf, liest keine Person laut Aufgabe und auch kein „Niemand zuständig“.
„Zuletzt erledigt“ nennt die Entscheidungen der letzten 90 Tage, die eine Frist beendet oder neu begonnen haben, auch „geprüft, bleibt“.
Seit Vertrag 1.2 steht die „Zählerablesung“ in der Liste (Bereich Messen): eine Ablese-Runde je Gebäude (ohne Gebäude der Standort) und Fälligkeitstag, „8 Zähler in Halle 1 ablesen“, fällig zwei Monate nach der letzten Ablesung wie „Ablesung überfällig seit …“ im Register.
Der Schritt heißt „Ablesungen eintragen“ und öffnet die Messstellen des Orts; bei einem Zähler heißt er wie der Knopf an der Messstelle, „Ablesung eintragen“.
Kundenwörter: `UEMS_WIEDERVORLAGE_SATZ`, `UEMS_UEBERFAELLIG`, `UEMS_KEINE_FRIST_UEBERFAELLIG`, `UEMS_NAECHSTE_FRISTEN`, `UEMS_ZULETZT_ERLEDIGT`, `UEMS_WOHER_FRISTEN`, `UEMS_JAHRESPLAN`, `UEMS_LAUT_AUFGABE`, `UEMS_GEPRUEFT_BLEIBT_KNOPF` (PORTAL/glossar.ts).

## Dokument · Fassung

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.4 (DK1–DK8, E2)*

**Ein Dokument D-nnnn mit Art, Bezug und Fassungen Nr. n — Wortlaut oder Verweis —, Freigabe mit „entschieden von“, Überprüfung und Bekanntmachung.**

Ein Dokument hat eine von zwölf Arten (keine „Sonstiges“, G5) und genau seinen Bezug. Jede Fassung ist entweder Wortlaut in VoltPilot (bis 20 000 Zeichen) oder Verweis auf das Original beim Kunden (Bezeichnung, Ablage, Kennung, Adresse, Fassungsangabe, Prüfsumme aus dem Browser) — nie eine Datei (E2 = A). Die Freigabe trägt „entschieden von“ (eine Person, auch ohne Konto) und „eingetragen von“ (ein Konto), bei Energiepolitik und Anwendungsbereich die Leitung; eine freigegebene Fassung ist unveränderlich, die nächste löst sie ab.

**Beispiel (Referenzunternehmen Ahrenberg).** D-0001 Energiepolitik Fassung 1 am 15.12.2026 — entschieden von Robert Falk (ohne Konto), eingetragen von Ines Kaltenbach; D-0004 ist ein Verweis auf den Arbeitsplan IH-SG-01 Rev. 4 im Instandhaltungssystem (R1, R7).

**Heute im Code.** Tabellen `energiemanagement_dokument`, `energiemanagement_dokument_fassung`, `energiemanagement_dokument_eintrag` (MIG/V20260925013500__uems_energiemanagement.sql:532, :675, :960; RLS + FORCE); Routen `/api/v1/energiemanagement/dokumente` (services/api/src/main/java/com/voltpilot/api/web/EnergiemanagementDokumentController.java:44, AP-19 IP-7); Kundenwörter `UEMS_DOKUMENT`, `UEMS_WORTLAUT`, `UEMS_VERWEIS`, `UEMS_GEFUEHRT_IN_IHREM_SYSTEM` (PORTAL/glossar.ts:678). Wegweiser: `docs/agents/root/uems-energiemanagement-dokumente.md`.

**Abgrenzung.** Nicht eine Datei, kein Ordner und kein Anhang (E2 = A); nicht die „Revision“ eines Berichts (SP3).

## Energiepolitik · Anwendungsbereich

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.4 (DK3, DK7, W5)*

**Zwei Dokument-Arten mit Leitungs-Pflicht: der Wortlaut der Energiepolitik und die Grenze des Energiemanagements.**

Die Energiepolitik steht als Wortlaut in VoltPilot, das unterschriebene Original bleibt beim Kunden. Der Anwendungsbereich nennt Standorte, Energieträger und Ausschlüsse mit Begründung. Beide gibt die Leitung frei. Neben dem Betrachtungsumfang der energetischen Bewertung sagt die Seite in einem Satz ohne Urteil, ob beide deckungsgleich sind (DK7).

**Beispiel (Referenzunternehmen Ahrenberg).** D-0002 Anwendungsbereich Fassung 1 (Werk Ahrenberg und Werk Lindach, Strom und Gas, keine Ausschlüsse) ist deckungsgleich mit dem Betrachtungsumfang Fassung 1 ab 04.11.2026 (R2).

**Heute im Code.** Arten `energiepolitik`, `anwendungsbereich` in `energiemanagement_vokabular()` (MIG/V20260925013500__uems_energiemanagement.sql:176); Tabelle `energiemanagement_anwendungsbereich` (MIG/V20260925013500__uems_energiemanagement.sql:898); Vergleich `GET /api/v1/energiemanagement/dokumente/{id}/vergleich` (Operation `anwendungsbereich_vergleich`); Kundenwörter `UEMS_ENERGIEPOLITIK`, `UEMS_ANWENDUNGSBEREICH` (PORTAL/glossar.ts:683).

**Abgrenzung.** Nicht der „Geltungsbereich“ einer Kennzahl und nicht der Betrachtungsumfang der Bewertung (SP3, AP-16 U1); nicht die Energiepolitik eines Staates.

## Person · Aufgabe im Energiemanagement · Leitung

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.5 (PA1–PA5, E7)*

**Wer entscheidet, prüft oder teilnimmt — auch ohne Konto — und welche Aufgabe er ab wann bis wann hat, entschieden von wem.**

Eine Person im Energiemanagement hat Namen, Funktion und Organisation und kann mit einem Konto verknüpft sein, muss es aber nicht (E7 = A). Eine Aufgabe ist Aufgabe × Person × gilt ab/bis mit „entschieden von“; sie wird beendet, nie gelöscht. Die Leitung ist die Person mit der laufenden Aufgabe „Leitung des Unternehmens“. „Wer ist wofür verantwortlich“ nennt je Aufgabe die Person oder „keine Person festgelegt“.

**Beispiel (Referenzunternehmen Ahrenberg).** Am 22.01.2029 zehn laufende Zuordnungen, entschieden von Robert Falk; „Bezugsbasen pflegen und freigeben — keine Person festgelegt“; ab 01.03.2029 Ines Kaltenbach, Vertretung Jonas Wendlinger (R5).

**Heute im Code.** Tabellen `energiemanagement_person`, `energiemanagement_aufgabe` (MIG/V20260925013500__uems_energiemanagement.sql:374, :443; RLS + FORCE); Routen `/api/v1/energiemanagement/personen`, `…/aufgaben` (services/api/src/main/java/com/voltpilot/api/web/EnergiemanagementPersonenController.java:49, AP-19 IP-6/IP-10); Kundenwörter `UEMS_PERSON_IM_ENERGIEMANAGEMENT`, `UEMS_AUFGABEN_IM_ENERGIEMANAGEMENT`, `UEMS_LEITUNG` (PORTAL/glossar.ts:685). Wegweiser: `docs/agents/root/uems-energiemanagement-personen.md`.

**Abgrenzung.** Nicht ein Konto und keine Zugriffsrolle; nicht die „Zuständigkeit“ einer Box (SP3).

## entschieden von · eingetragen von

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.3 (G2, E7, E8)*

**Die zwei Träger jeder Entscheidung im Energiemanagement: die Person, die entschieden hat, und das Konto, das es eingetragen hat.**

Die Leitung, die kein Konto will, entscheidet trotzdem: eingetragen wird ihre Entscheidung von einer Person mit Recht, sichtbar als zwei Namen. Eine Bestätigung durch die Leitung selbst ist eine benannte spätere Stufe (E8 = A). Beide Namen stehen an jeder Freigabe, jeder Aufgabe und jedem Beschluss.

**Beispiel (Referenzunternehmen Ahrenberg).** „entschieden von Robert Falk (Geschäftsführer) · eingetragen von Ines Kaltenbach“ an D-0001 Fassung 1 (R1).

**Heute im Code.** Spalten `entschieden_von` (Fremdschlüssel auf `energiemanagement_person`) und `freigabe_*`/`actor_*` an Fassung und Aufgabe (MIG/V20260925013500__uems_energiemanagement.sql:675, :443); Kundenwörter `UEMS_ENTSCHIEDEN_VON`, `UEMS_EINGETRAGEN_VON` (PORTAL/glossar.ts:708).

**Abgrenzung.** Nicht ein Vier-Augen-Paar (das sind zwei Konten).

## Einsicht

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.11 (RE3–RE5, E8)*

**Eine Zugriffsrolle: unternehmensweit nur ansehen, befristbar — für die Leitung und für Prüfende.**

„Einsicht“ ist die achte Rolle der Rechte-Matrix und das erste Unternehmensrecht ohne Schreibrecht: sie sieht unternehmensweit Nachweise, Berichte und die Bewertung, lädt PDFs und ändert nichts (jede Schreibroute 403). Der Kundenadministrator weist sie zu, wahlweise mit Enddatum; danach gilt wieder die vorige Sicht. Die Lese-Kennungen `bericht.unternehmen_abrufen` und `bewertung.ansehen` sind dafür vom Freigeben getrennt (W10) — KA und EM behalten jede Zelle.

**Beispiel (Referenzunternehmen Ahrenberg).** Claudia Berger (Leser an ST-1/ST-2) hat vom 20. bis 31.01.2029 „Einsicht“ für das interne Audit; Robert Falk ab 01.02.2029 ein Konto mit „Einsicht“ (R6).

**Heute im Code.** `zugriff_rolle()` Zeile 8 und CHECK-Tausch `bericht_abruf_actor_rolle_chk` (MIG/V20260925030000__uems_rolle_einsicht.sql:38, :52, AP-19 IP-12); Spalte `einsicht` in `docs/contracts/v2/rechte-matrix.json`; Kundenwort `UEMS_EINSICHT` (PORTAL/glossar.ts:693). Wegweiser: `docs/agents/root/uems-benutzerverwaltung.md`.

**Abgrenzung.** Nicht ein Unterstützer (VoltPilot) und nicht ein Leser am Standort; kein Bestätigen und kein Festhalten (E8 = A).

## internes Audit · Hinweis

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.6 (IA1–IA5, E5)*

**Ein internes Audit AU-JJJJ-nnnn mit Auditorin, Unabhängigkeit als Wortlaut, Umfang und Ergebnissen; ein Hinweis ist ein Ergebnis ohne Nichterfüllung.**

Ein internes Audit wird geplant, durchgeführt und abgeschlossen (mit Kopie und Prüfsumme) oder abgesagt. Ergebnisse sind Hinweise (Nr. n, daraus kann eine Maßnahme werden) und Feststellungen. Das nächste Audit leitet der Abruf aus dem letzten Durchführungstag und dem Rhythmus ab (Auditprogramm).

**Beispiel (Referenzunternehmen Ahrenberg).** AU-2029-0001 am 22.01.2029, Auditorin Claudia Berger (Controlling, nicht im Energieteam): ein Hinweis → M-2029-0002, eine Feststellung F-2029-0001; abgeschlossen am 31.01.2029 mit dem Bericht als Verweis; nächstes Audit fällig am 22.01.2030 (R9).

**Heute im Code.** Tabellen `internes_audit`, `internes_audit_eintrag` (MIG/V20260925031500__uems_audit_feststellung.sql:254, :445; RLS + FORCE); Routen `/api/v1/energiemanagement/audits` (services/api/src/main/java/com/voltpilot/api/web/InternesAuditController.java:46, AP-19 IP-18); Kundenwörter `UEMS_INTERNES_AUDIT`, `UEMS_HINWEIS` (PORTAL/glossar.ts:694). Wegweiser: `docs/agents/root/uems-audit-routen.md`.

**Abgrenzung.** Nicht das Zertifizierungsaudit und nicht das Pilot-Audit von AP-20; nicht ein technisches Audit-Protokoll.

## Feststellung · Wirksamkeit

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.7 (FS1–FS7, E4)*

**Eine festgestellte Nichterfüllung einer Vorgabe des Energiemanagements (F-JJJJ-nnnn); ihre Wirksamkeit sagt eine Person als Stand Nr. n.**

Eine Feststellung hat Wortlaut, festgestellt von, Verantwortlichen und Frist, Einträge (sofortige Behebung, Ursache als Aussage einer Person, ähnliche Fälle — je mit Person und Tag) und ihre Maßnahmen: AP-18-Maßnahmen mit der Herkunft `nichtkonformitaet` (Kundenwort „Feststellung F-…“, SP5). Die Wirksamkeit ist kein Rechenergebnis: eine Person hält „wirksam“ oder „nicht wirksam“ mit Begründung, Kopie und Prüfsumme fest (E4 = A); danach ist die Feststellung abgeschlossen.

**Beispiel (Referenzunternehmen Ahrenberg).** F-2029-0001 „Wer die Bezugsbasen pflegt und freigibt …, ist nicht festgelegt“ — Maßnahme M-2029-0001; am 15.04.2029 hält Ines Kaltenbach Stand Nr. 1 „wirksam“ fest (R10, R11).

**Heute im Code.** Tabellen `feststellung`, `feststellung_eintrag`, `feststellung_wirksamkeit` (MIG/V20260925031500__uems_audit_feststellung.sql:519, :667, :724; RLS + FORCE); Routen `/api/v1/energiemanagement/feststellungen` (services/api/src/main/java/com/voltpilot/api/web/FeststellungController.java:48, AP-19 IP-19); Herkunft der Maßnahme per CHECK-Tausch (MIG/V20260925040000__uems_massnahme_herkunft_weiten.sql:140, IP-17); Kundenwörter `UEMS_FESTSTELLUNG`, `UEMS_SOFORTIGE_BEHEBUNG`, `UEMS_WIRKSAMKEIT` (PORTAL/glossar.ts:697). Wegweiser: `docs/agents/root/uems-feststellung-routen.md`.

**Abgrenzung.** Nicht eine Abweichung der Energieleistung (AP-18) und nicht ein Befund (AP-16); nie „Nichtkonformität“ oder „Korrekturmaßnahme“ auf einer Fläche (SP2); die Wirksamkeit ist nicht die Wirkung einer Maßnahme (AP-18).

## Managementbewertung

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.8 (MG1–MG7, E6)*

**Ein Bericht der VoltPilot-Vorlage Nr. 7 „Managementbewertung“ (Unternehmen × Jahr) mit Eingaben, Sitzung, Beschlüssen der Leitung und Stand.**

Die Managementbewertung liest ihre Eingaben aus den Vorgängern — Energieziele, Maßnahmen und ihre Bewertungen, Abweichungen, Leistungsvergleich, Bewertung, Bezugsbasen, Audits und Feststellungen — als Stände und Zustände, nie als neue Rechnung. Der Stand ist eine Kopie seines Tages mit Prüfsumme (MG3); spätere Änderungen erreichen ihn nicht.

**Beispiel (Referenzunternehmen Ahrenberg).** BR-2029-0001 für 2028 am 12.02.2029: Energieziel EZ-2028-0001 verfehlt, M-2028-0001 belegt, M-2028-0002 nicht messbar, ein Audit mit offener Feststellung; Stand Nr. 1 mit Prüfsumme (R13).

**Heute im Code.** Vorlage `managementbewertung` Nr. 7 (services/api/src/main/resources/berichte/bericht-vorlagen.json:327, `bericht_vokabular()`/`bericht_vorlage()` als Vereinigung in MIG/V20260925061500__uems_managementbewertung_vorlage.sql:11), Abschnitt-Leser services/api/src/main/java/com/voltpilot/api/uems/BerichtManagementbewertung.java (AP-19 IP-22); Kundenwort `UEMS_MANAGEMENTBEWERTUNG` (PORTAL/glossar.ts:703).

**Abgrenzung.** Nicht die energetische Bewertung (AP-16) und nie „Bewertung“ allein (SP3); nicht ein Protokoll-Upload.

## Sitzung · Beschluss · Folge

*Sicht: Organisation · Nachtrag AP-19 §4.1, §4.8 (MG4–MG7, E6)*

**Die Sitzung der Managementbewertung mit der Leitung, ihre Beschlüsse Nr. n und je Beschluss die Verknüpfung mit dem Objekt, das daraus wurde.**

Eine Managementbewertung wird nur mit Sitzung (Tag, Leitung, Teilnehmende), Leitung und mindestens einem Beschluss freigegeben. Ein Beschluss hat Art, Wortlaut und „entschieden von“ (die Leitung), wahlfrei zuständig und Termin; mit der Freigabe steht er im Stand. Eine Folge verknüpft von Hand einen Beschluss mit dem, was daraus wurde — Energieziel, Dokument-Fassung, Aufgabe, internes Audit; Maßnahmen verknüpfen sich über ihre Herkunft `managementbewertung`. Eine Folge ändert den Stand nicht (ein Stand seines Tages).

**Beispiel (Referenzunternehmen Ahrenberg).** BR-2029-0001: Sitzung am 12.02.2029 mit Robert Falk als Leitung, sechs Beschlüsse — B1 → EZ-2029-0001, B2 → M-2029-0003, B3 → Energiepolitik Fassung 2, B4 → Aufgabe Bezugsbasen, B5 ohne Folge in VoltPilot, B6 „geprüft, bleibt“ (R13, R14).

**Heute im Code.** Tabellen `managementbewertung_sitzung`, `managementbewertung_beschluss`, `managementbewertung_folge` (MIG/V20260925093000__uems_managementbewertung_beschluesse.sql:30, :57, :89; RLS + FORCE); Routen `/api/v1/energiemanagement/managementbewertungen/{kennung}` (services/api/src/main/java/com/voltpilot/api/web/ManagementbewertungController.java:43, AP-19 IP-23); Kundenwörter `UEMS_SITZUNG`, `UEMS_BESCHLUSS`, `UEMS_FOLGE` (PORTAL/glossar.ts:704). Wegweiser: `docs/agents/root/uems-managementbewertung-beschluesse.md`.

**Abgrenzung.** Nicht eine Aufgabe des Systems und nicht selbst eine Maßnahme; kein Protokoll-Upload.

## Tätigkeit des Speichers

*Sicht: Betrieb · Nachtrag Fahrplan „Tagesuhr und Bildfahrplan“ E8 (24.09.2026)*

**Was der Speicher in einer Phase des Fahrplans tun soll — in fünf Wörtern: Sonne speichern · Günstig aus dem Netz laden · Verbrauch decken · Warten · Einspeisung pausieren.**

Die Tätigkeit ist eine Aussage des PLANS über eine Phase, nie eine Messung: was der Speicher wirklich getan hat, sagen Geräteantwort und Messwerte. Dieselben Wörter stehen auf der Tagesuhr, im Bildfahrplan, in den Stationen, in den Antworten, im Erklär-Panel und in der Hilfe; eine Phase trägt nie zwei Namen. Seltene Tätigkeiten behalten ihren Namen aus dem Erklär-Panel (Verkaufen bzw. Einspeisen, Lastspitze kappen, Reserve halten). „Warten“ meint eine Phase ohne Laden und Abgeben — nicht den Ruhe-Zustand einer Anlage (AP-01 E7/E8).

**Beispiel (Referenzunternehmen Ahrenberg).** AN-1 am 24.09.2026: 00:00 Warten · 05:45 Verbrauch decken · 13:30 Günstig aus dem Netz laden · 14:30 Sonne speichern · 17:30 Verbrauch decken.

**Heute im Code.** Die Wörter stehen als Konstanten `FAHRPLAN_TAETIGKEIT` in PORTAL/glossar.ts:187; die Zuordnung Rolle → Wort macht `filmLabel` (PORTAL/fahrplanFilm.ts:120), für die übrigen Rollen `roleLabel` (PORTAL/fahrplanWhy.ts:718). Die Rolle je Viertelstunde (`slot_role`) schreibt der Optimierer; das Tagesbild legt die Phasen auf die Uhrzeit (PORTAL/fahrplanTag.ts:165).

**Abgrenzung.** Nicht das Betriebsmodell (die Betriebsweise der Anlage), nicht die Regel (eine Ausnahme obendrauf), nicht der Zustand „steuert“ (eine Beobachtung).

## Szene

*Sicht: Betrieb · Nachtrag Steuerung neu E6 (29.09.2026)*

**Ein Tipp, mehrere Geräte: eine Szene (Urlaub · Unterwegs · Sparen) pausiert die gewählten Geräte einer Anlage, bis der Kunde sie beendet.**

Eine Szene schaltet nichts Eigenes: sie nutzt den Pausenweg der Verbraucher (Regel zurückgezogen, der sichere Zustand des Geräts gilt) und merkt sich, WELCHE Geräte sie selbst pausiert hat. Beim Beenden setzt sie genau diese fort — ein vorher schon pausiertes Gerät bleibt pausiert, eines, das der Kunde zwischendurch selbst fortgesetzt hat, bleibt unberührt. Höchstens eine Szene je Anlage; eine neue beendet die laufende. Eine Szene stellt keine Temperatur und keine Ladeart um, und sie endet heute nur von Hand, nicht zu einem Datum.

**Beispiel (Referenzunternehmen Ahrenberg).** Szene „Urlaub“ an AN-1: Poolpumpe, Klimagerät und Waschmaschine pausiert; der Heizstab bleibt Smart. Nach dem Urlaub ein Tipp auf „Beenden“ — die drei laufen wieder nach ihrem Auftrag.

**Heute im Code.** Tabelle `site_scene` mit RLS (MIG/V20260929120000__steuerung_szene_und_nur_messen.sql:49), Dienst `SzenenService` (services/api/src/main/java/com/voltpilot/api/szenen/SzenenService.java:65), Wörter als `STEUERUNG_SZENE` (PORTAL/glossar.ts:156), Vorschläge je Szene in PORTAL/steuerung/szenen.ts:40.

**Abgrenzung.** Nicht die Regel (die reagiert auf eine Bedingung), nicht der Eingriff (der gilt für ein Gerät und endet nach Minuten), nicht die Pause der Automatik (die hält die ganze Anlage an).

## Wallbox

*Sicht: Betrieb · Nachtrag Wallbox-Zustände im Portal (VOE-261, W-31)*

**Das Ladegerät im Haushalt. Es hat Stecker und ist „Nicht verbunden“, „Verbunden · noch nicht gesteuert“ oder „Verbunden und gesteuert“ - dieselben Wörter auf Laden, Cockpit und Geräteseite.**

Auf Haushaltsflächen heißt das Gerät „Wallbox“ und sein Anschluss für das Auto „Stecker“; „Säule“, „Ladesäule“ und „Anschluss“ stehen dort nicht mehr. „Ladepunkt“ bleibt dem Ladepark vorbehalten (Anschlussgrenze, Vorrang, Verteilung). „Nicht verbunden“ nennt die Ursache in dieser Reihenfolge: die Box schweigt, eine andere Kennung klopft an („Ja, übernehmen“), die Box wurde nach dem letzten Kontakt getauscht, die Wallbox hat sich nie gemeldet, sie war schon da. Eine verbundene Wallbox ohne Verdrahtung ist „noch nicht gesteuert“, bis die eine Frage nach dem Anschluss beantwortet ist; „Verbunden und gesteuert“ gilt nur, wenn die Wallbox die Ladegrenzen angenommen hat. Unter „Nur Sonne“ steht „Wartet auf Sonne“ ab dem Einstecken, mit „Sonne übrig“ und „Start ab“. Was eine nicht verbundene Wallbox gerade tut, weiß VoltPilot nicht: das Portal zeigt ihren zuletzt bekannten Zustand und nennt ihn so.

**Beispiel (Referenzunternehmen Ahrenberg).** Wallbox Werkstatt nach einem Box-Tausch: „Nicht verbunden · seit 27.09. 18:40“, die Wallbox kennt nur die Adresse der alten Box. Auf ihrer Geräteseite stehen die neue Adresse mit „Kopieren“ und die Kennung.

**Heute im Code.** Zustände `wallboxAnbindung`, `technikWort`, `wartetAufSonne`, `anschlussVorschlag` in PORTAL/ladepunkte.ts, Wörter als `WALLBOX_ZUSTAND` in PORTAL/glossar.ts, Anzeige in PORTAL/steuerung/LadenReiter.tsx und PORTAL/components/WallboxAnbindung.tsx; Daten aus `GET /sites/{id}/chargers` (noteCode, rejected, lastContactAt, formerIds).

**Abgrenzung.** Nicht der Ladepunkt (die Ladepark-Sicht mit Anschlussgrenze und Vorrang), nicht der Stecker (der Anschluss für das Auto an der Wallbox), nicht die Komponente (die Zeile, die der Kunde im Aufbau sieht).

## Sonne + Speicher

*Sicht: Betrieb · Nachtrag Ladequelle (06.10.2026)*

**Eine Ladequelle unter „Womit laden?“: das Auto bekommt den Sonnenstrom und dazu die Speicherenergie, die das Haus laut vorsichtiger Prognose bis zur nächsten Erzeugung nicht braucht.**

Wie tief der Speicher dafür entladen werden darf (seine Untergrenze), rechnet der Fahrplan je Viertelstunde neu: eher viel Verbrauch, eher wenig Sonne, dazu die einstellbare Reserve der Anlage. Die Box gibt nur frei, solange der gemessene Ladestand darüber liegt. VoltPilot muss den Speicher dafür nicht steuern: Steuert es ihn nicht, beobachtet die Box Ladestand und Speicherleistung, der Wechselrichter deckt die Wallbox selbst, und gemessener Netzbezug nimmt die Freigabe zurück. Einen Speicher, den VoltPilot nicht steuert, plant der Fahrplan als Eigenverbrauch statt als Handel. Fehlt die Prognose, ist der Ladestand unbekannt oder nutzt der Fahrplan den Speicher gerade selbst, lädt das Auto wie bei „Nur Sonne“. Netzstrom gibt es in dieser Quelle nicht. Die Moduswahl „Aus · Smart · Schnell“ bleibt; „Sonne + Speicher“ steht neben „Nur Sonne“, „Sonne + Minimum“ und „Günstig“.

**Beispiel (Referenzunternehmen Ahrenberg).** Ladepunkt K-9 an AN-1, 12:00 an einem sonnigen Tag: der Speicher darf weit herunter, weil der Nachmittag ihn für die Nacht wieder füllt. Um 20:00 bleibt alles, was die Nacht bis zum Morgen braucht, plus 1 kWh Reserve.

**Heute im Code.** Steuerart `ueberschussModus=speicher` mit der Karte `ueberschuss_speicher` (services/api/src/main/java/com/voltpilot/api/verbraucher/SteuerartSatz.java:132), Untergrenze im Optimierer (services/optimization/voltpilot_optimization/storage_release.py:390), Steuerstand der Box im Herzschlag (`docs/contracts/speicher-steuerstand.md`, MIG/V20261007120000__device_battery_control.sql:33), Freigabe auf der Box (`edge-app/core/internal/lastmgmt/release.go`), Reserve je Anlage (MIG/V20261006120000__sonne_speicher.sql:40), Wort als `LADEQUELLE` (PORTAL/glossar.ts:157).

**Abgrenzung.** Nicht „Smart“ (die Moduswahl), nicht der Vorrang „Speicher vor Auto“ (der ordnet den Überschuss), nicht die Notstrom- und Schutzreserve des Speichers (die bleibt immer unberührt).

## Nur Sonne

*Sicht: Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)*

**Eine Ladequelle unter „Womit laden?“ mit dem Versprechen „Nur Überschuss, sonst Pause“: das Auto lädt nur mit dem Sonnenstrom, den Haus und (bei „Speicher zuerst“) der Speicher übrig lassen.**

Reicht der Überschuss nicht für die Startleistung des Autos, pausiert das Laden; ohne frische Messung am Netzanschluss ebenfalls. Netzstrom gibt es in dieser Quelle nie - es sei denn, ein Ladeziel braucht ihn: dann kommt der Rest in den günstigsten Stunden aus dem Netz. Die Box fährt dafür die Bahn `nur_sonne`. Gut, wenn das Auto tagsüber steht.

**Beispiel (Referenzunternehmen Ahrenberg).** Wallbox Werkstatt an einem sonnigen Septembertag: von 13:00 bis 17:30 lädt das Auto mit dem Überschuss, danach Pause bis zur nächsten Sonne.

**Heute im Code.** Steuerart `quelle=ueberschuss`, `ueberschussModus=pausieren` (services/api/src/main/java/com/voltpilot/api/verbraucher/SteuerartProjektion.java), Bahn `nur_sonne` (`edge-app/core/internal/lastmgmt/surplus.go`), Name und Versprechen als `LADEQUELLE`/`LADEQUELLE_VERSPRECHEN` (PORTAL/glossar.ts), Vorschau in PORTAL/steuerung/ladeVorschau.ts.

**Abgrenzung.** Nicht „Smart“ (die Moduswahl), nicht „Sonne + Speicher“ (gibt zusätzlich Speicherenergie frei).

## Sonne + Minimum

*Sicht: Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)*

**Eine Ladequelle unter „Womit laden?“ mit dem Versprechen „Immer etwas, Sonne obendrauf“: das Auto lädt immer mit mindestens der Mindestleistung, Fehlendes kommt aus dem Netz, Überschuss obendrauf.**

Die Mindestleistung ist die der Steuerart oder die des Ladepark-Rahmens (Vorgabe 1,4 kW); ein Auto, das erst bei mehr Leistung startet, lädt entsprechend höher. Ohne frische Messung kappt die Box nicht und lädt voll. Die Box fährt dafür die Bahn `sonne_zuerst`. Beim ersten Besuch ist „Sonne + Minimum“ im Blatt vorausgewählt; gesetzt wird es erst mit „So laden“. Gut, wenn es sicher vorangehen soll.

**Beispiel (Referenzunternehmen Ahrenberg).** Wallbox Werkstatt, 13:10 bis morgen 7:00: tagsüber Sonne, nachts 1,4 kW aus dem Netz - zusammen etwa 43 kWh, davon 19 kWh Netzstrom (Schätzung).

**Heute im Code.** Steuerart `ueberschussModus=mindestleistung` mit `mindestleistungKw` (services/api/src/main/java/com/voltpilot/api/verbraucher/SteuerartProjektion.java), Bahn `sonne_zuerst` mit `min_kw` (`docs/contracts/mqtt-charging-config.schema.json`), Wort als `LADEQUELLE.min` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht „Schnell“ (volle Leistung zu jedem Preis), nicht die Startschwelle eines Autos (die kennt nur die Box).

## Günstig (Ladequelle)

*Sicht: Betrieb · Nachtrag Ladequelle, Konzept k1 „Jede Wahl zeigt ihren Tag“ (23.10.2026)*

**Eine Ladequelle unter „Womit laden?“ mit dem Versprechen „Netzstrom, wenn er billig ist“: das Auto lädt mit voller Leistung, solange der Bezugspreis unter der Preisgrenze liegt.**

Verglichen wird der BEZUGSPREIS der Anlage (was eine kWh aus dem Netz kostet), nie der Börsenpreis. Die Preisgrenze steht sichtbar im Blatt und lässt sich mit − / + ändern; ihre Vorgabe ist das billigste Viertel des Bezugspreises der letzten 7 Tage. Das Preisfenster führt der Fahrplan aus; ohne frischen Plan fährt die Box die Bahn `nur_sonne`, und die Karte sagt „Wartet auf günstigen Preis“. Gut, wenn der Tarif stündlich wechselt. Beim festen Preis mit Netzentgelt nach Uhrzeit (§ 14a Modul 3) zählt die Grenze nicht: der Fahrplan lädt in der billigsten Stufe des Quartals, ohne günstige Stufe auch zum normalen Preis.

**Beispiel (Referenzunternehmen Ahrenberg).** Wallbox Werkstatt mit Grenze 30 ct/kWh: von 13:00 bis 16:00 voll, danach Pause, weil der Abendpreis darüber liegt - 33 kWh bis 7:00, davon 14 kWh Netzstrom, Ø 14 ct/kWh (Schätzung).

**Heute im Code.** Steuerart `quelle=guenstig` mit `preisgrenzeCtKwh`, Vorgabe aus `SteuerartPreisVorgabe` (services/api/src/main/java/com/voltpilot/api/verbraucher/SteuerartPreisVorgabe.java), Bahn `nur_sonne` seit #1569 (`SteuerartProjektion.bahnAus`), Wort als `LADEQUELLE.guenstig` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht „Günstige Stunden“ eines anderen Verbrauchers (gleiche Regel, anderes Gerät), nicht der Börsenpreis.

## Überwachung

*Sicht: Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Entscheid 6A/9A/10A (15.10.2026)*

**Eine vom Kunden angelegte Wenn-Dann-Beobachtung eines Werts (Schwelle, Richtung, optionale Dauer), die bei Erreichen eine Meldung erzeugt — ab dem Start, auf Wunsch erst nach einem Probelauf.**

Eine Überwachung entsteht nur unter Meldungen › Einstellen: „Eigene Überwachung“ fragt den Ort (Anlage, Messstelle, Kennzahl, Energieziel) und den Wert, dann folgt das Blatt „Überwachen“ (Konzept b1, 20.10.2026, Entscheid E3: kein Menü und keine Marke „überwacht“ mehr am Wert einer anderen Fläche). Sie trägt eine Schwere (Hinweis · Warnung · Dringend, Entscheid 6A — bewusst nicht „Severity“ oder „Priorität“), eine Rückkehrschwelle und eine Erholdauer gegen Flattern um die Schwelle (VoltPilot rechnet beide aus der Schwelle, änderbar unter „Feineinstellung“). Sie meldet sofort; wer will, schaltet „Erst 30 Tage mitzählen, nichts senden“ ein, „Jetzt melden“ beendet das vorzeitig (Kunden-Alarmierung KA-3 A). Unter „Das melden wir“ lässt sich jede Überwachung an- und ausschalten, eine eigene auch ändern. Jede Meldung einer der Scheibe-5-Wertarten trägt strukturell die Marke „eigene Überwachung“ (Entscheid 9A: kein Läufer legt eine ab Werk an). Eine ältere Steuerungs-Regel mit dem Baustein „Benachrichtigung“ bleibt ein separater, nie zustellender Hinweis; ihre Karte bietet stattdessen „In Überwachung umwandeln“ an (Entscheid 10A), sofern ihre einzige Bedingung einen gemessenen Kanal referenziert.

**Beispiel (Referenzunternehmen Ahrenberg).** Eigene Überwachung an AN-1: Netzbezug über 300 kW, Rückkehrschwelle 5 %, Erholdauer 5 Minuten — seit 20.10.2026 scharf, nach einem Probelauf bis 19.10.2026.

**Heute im Code.** Kundenwörter `WORT_UEBERWACHUNG`/`WORT_UEBERWACHEN`/`WORT_EIGENE_UEBERWACHUNG` (PORTAL/meldungen.ts:31,35,80); Satz- und Vorgaben-Ableitung inkl. Rückkehrschwelle/Erholdauer und der Perioden-Wörter Tag/Woche/Monat/Abrechnungszeitraum (PORTAL/ueberwachungSatz.ts:1-20,97-101); „+ Überwachung“ (PORTAL/pages/MeldungenPage.tsx:235), Ort und Wert (PORTAL/components/NeueUeberwachung.tsx:29, PORTAL/ueberwachungAuswahl.ts:107,130), Wächter der Entscheidung (PORTAL/ueberwachenNurMeldungen.test.ts); API `UeberwachenBlatt.tsx`/`ueberwachungApi.ts`; „… im Probelauf bis …“ und „Jetzt scharf schalten“ (PORTAL/pages/MeldungenPage.tsx:395,406); Umwandlung einer alten Regel: `notifyUmwandlung` und „Benachrichtigung (kommt noch nicht an).“ (PORTAL/steuerung/regeln.ts:210,215,228), Knopf „In Überwachung umwandeln“ (PORTAL/steuerung/RegelnReiter.tsx:222). Fachmodell-Eintrag nachgezogen, nachdem alle Scheiben 0–6 gemergt waren (vorher bewusst zurückgestellt, PORTAL/meldungen.ts:4-15).

**Abgrenzung.** Nicht die Regel der Steuerung (die schaltet ein Gerät; ihr Baustein „Benachrichtigung“ ist ein reiner Diagnose-Hinweis ohne Zustellweg); nicht die Meldung selbst (das Ergebnis, siehe „Meldung“).

## Meldung

*Sicht: Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Entscheid 6A (15.10.2026)*

**Das Ergebnis einer ausgelösten Überwachung: ein Eintrag im Meldungs-Center mit Schwere, Zeitpunkt und Bezug zum beobachteten Wert — bis sie quittiert ist („Gesehen“) oder die Bedingung endet.**

Der Jetzt-Reiter sortiert Dringend vor Warnung vor Hinweis, darin das älteste zuerst; der Verlauf-Reiter zeigt die jüngste zuerst (dieselbe Wortwahl „Verlauf“ wie bei der Messstelle, AP-13, bewusst wiederverwendet). Eine Meldung verweist je nach Wertart auf die Kennzahl, das Energieziel oder die Messstelle — nie auf eine Auffälligkeit (AP-18): die Scheibe-5-Wertarten haben heute kein eigenes Auffälligkeiten-Ziel, der Verweis bleibt ehrlich beim nächsten vorhandenen Objekt. Eine tägliche Tages-Zusammenfassung ist eine persönliche Zustellungs-Einstellung, keine eigene Meldungsart. Jede Meldung nennt ihren Zustellstand für die Person, die sie ansieht („Gemeldet: E-Mail 12:34 · Push 12:34“ oder „Nicht gesendet: Ruhezeit / kein Weg eingeschaltet / beruhigt“), gelesen aus dem Versand-Protokoll. „Beruhigt“ (Kunden-Alarmierung P4, 13.11.2026): dieselbe Meldungsart an derselben Anlage geht je Person und Weg höchstens einmal in sechs Stunden hinaus; gilt sie danach noch, kommt sie, ist sie vorbei, steht sie nur in der Liste und in der Tages-Zusammenfassung.

**Beispiel (Referenzunternehmen Ahrenberg).** Jetzt-Reiter von AN-1: „Netzbezug über 300 kW seit 14:12 · Dringend“ — noch nicht gesehen; im Verlauf steht sie ab dem Moment, in dem der Wert wieder unter die Rückkehrschwelle fällt.

**Heute im Code.** Kundenwörter `WORT_MELDUNG`/`WORT_MELDUNGEN`/`WORT_GESEHEN` und `SCHWERE_WORT` (Hinweis · Warnung · Dringend) (PORTAL/meldungen.ts:28-31,43-47); Sortierung `sortiereJetzt`/`sortiereVerlauf` (PORTAL/meldungen.ts:63-74); Verweis-Ziele „Zur Kennzahl“/„Zum Energieziel“/„Zur Messstelle“ (PORTAL/meldungen.ts:115-121); Seite `#/meldungen` mit Reitern Jetzt/Verlauf/Einstellen (PORTAL/pages/MeldungenPage.tsx); Tages-Zusammenfassung-Schalter (PORTAL/pages/EinstellungenPage.tsx:956).

**Abgrenzung.** Nicht die Überwachung (die Regel, die sie erzeugt); nicht die Auffälligkeit des Verbessern-Bereichs (AP-18) — beide Fundstellen bleiben unabhängig.

## Zustellweg

*Sicht: Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Scheibe 3/6 (15.10.2026)*

**Der Weg, auf dem eine Person von einer Meldung erfährt — eine persönliche Einstellung am Kundenkonto, nicht Teil der Überwachungs-Regel selbst.**

Vier Wege, jeder mit eigener Schwere-Schwelle und einzeln abschaltbar: E-Mail (mit optionaler Tages-Zusammenfassung zu fester Uhrzeit), Push auf diesem Gerät (Web-Push; die Browser-Erlaubnis fragt erst nach einem Tipp, nie beim Laden; auf iOS nur aus der installierten Web-App), Webhook (eine URL für einen Teams- oder Slack-Incoming-Webhook) und Telegram (verbunden über „Telegram verbinden“). Ruhezeit und Stummschaltung wirken auf die Zustellung, nie auf die Überwachung selbst — eine stummgeschaltete Regel überwacht unverändert weiter, nur ihre Meldungen bleiben zu.

**Beispiel (Referenzunternehmen Ahrenberg).** Ines Kaltenbach: E-Mail ab Warnung mit Tages-Zusammenfassung um 07:00 Uhr, Push auf ihrem Telefon ab Dringend, kein Webhook, kein Telegram verbunden.

**Heute im Code.** `EmailZustellweg`/`PushAbo`/`WebhookZiel` (PORTAL/benachrichtigungenApi.ts:5-7,10-18,20-27,29); `pushUnterstuetzt` (PORTAL/push.ts:4-16); Zeilen „Push auf diesem Gerät“/„Team-Kanal“/„Telegram“/„Weiteren Weg verbinden“ und Knopf „Telegram verbinden“ der Einstellungs-Seite (Scheibe 1, PORTAL/pages/EinstellungenPage.tsx:559,587,597,871,1064).

**Abgrenzung.** Nicht die Schwere (die Bedingung, AB der überhaupt zugestellt wird); nicht die Ruhezeit (WANN trotz Schwere nicht sofort zugestellt wird).

## Ruhezeit

*Sicht: Betrieb · Nachtrag Alerting-Konzept vp-alerting-konzept-m1, Scheibe 3, Entscheid 8A (15.10.2026)*

**Ein wiederkehrendes Zeitfenster je Person, in dem Meldungen nicht sofort zugestellt werden — außer die Person erlaubt „Dringendes trotzdem melden“.**

Werktags und Wochenende getrennt einstellbar, das Wochenende auch als „ganz“; ein Fenster darf über Mitternacht reichen (von > bis). Die Portal-Vorschau im Blatt ist nur ein Zwilling der Rechnung — die tatsächliche Zustellung entscheidet ausschließlich der Server. „Dringendes trotzdem melden“ ist ein eigener Schalter: ohne ihn bleibt auch eine dringende Meldung bis zum Ende der Ruhezeit zurückgehalten.

**Beispiel (Referenzunternehmen Ahrenberg).** Ruhezeit werktags 22:00–07:00 Uhr, Wochenende ganz, mit „Dringendes trotzdem melden“ aktiv — eine Dringend-Meldung kommt trotzdem sofort an, eine Warnung erst nach Ende der Ruhezeit.

**Heute im Code.** `RuhezeitTeilfenster`/`RuhezeitRegeln` (PORTAL/ruhezeit.ts:1-24); Zeile „Ruhezeit“ und Option „keine Ruhezeit“ der Einstellungs-Seite (Scheibe 1, PORTAL/pages/EinstellungenPage.tsx:609,1175); Schalter „Dringendes trotzdem melden“ (:616).

**Abgrenzung.** Nicht die Stummschaltung (unterdrückt eine einzelne Regel/Anlage befristet, unabhängig von der Uhrzeit — heute nur als API, noch ohne eigene Kundenformulierung im Markup).

## Solaranlage (Anlagen-Check) · liefert wie erwartet

*Sicht: Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-4 = BK-5 = A (14.11.2026)*

**Die Kachel „Solaranlage“ im Cockpit beantwortet „Liefert meine Anlage, was sie soll?“: je Einheit die gemessene Erzeugung der letzten 7 Tage gegen die am Vortag erwartete — oben eine Aussage („Alle 4 liefern wie erwartet“ oder „Kaco 3 liefert weniger“), darunter je Einheit Prozent und Balken.**

Verglichen wird je Einheit, sobald mindestens zwei bestätigte PV-Einheiten ein gemessenes Gerät zugeordnet haben; sonst die ganze Anlage („Ganze Anlage“, über 14 Tage, Kachel klein). Gewertet werden nur Sonnentage (Erwartung ab 0,5 kWh je kWp), ohne abgeregelte Tage und ohne Tage mit Lücken; unter 3 Sonnentagen in 7 Tagen gilt das Fenster von 14 Tagen, dann „Zu wenig Sonne für einen Vergleich“. Eine Einheit „liefert weniger“ unter 80 % und mindestens 15 Punkte hinter dem Median der anderen, die ganze Anlage erst unter 70 %. Fehlen einer Einheit Messwerte, heißt es „Von … fehlen Messwerte“ (nie „liefert weniger“). Die Zahlen sind Startwerte, nicht vom Captain entschieden. „liefert wie erwartet“ steht ausdrücklich da — Schweigen wäre keine Auskunft.

**Beispiel (Referenzunternehmen Ahrenberg).** Haus am Mühlbach: Kaco 1 101 %, Kaco 2 98 %, Kaco 3 76 %, PIKO 100 % — „Kaco 3 liefert weniger“; letzte 7 Tage · gemessen gegen erwartet.

**Heute im Code.** Regel `AnlagenCheckRegel` mit Vektoren `anlagencheck/regel-vektoren.json` (API), Route `GET /api/v1/sites/{id}/anlagen-check`; Erwartung je Einheit `solar_erwartung_einheit` (Prognose-Dienst `einheit_erwartung.py`); Wörter PORTAL/anlagenCheck.ts, Konstanten `ANLAGEN_CHECK_SOLARANLAGE`, `ANLAGEN_CHECK_GANZE_ANLAGE`, `ANLAGEN_CHECK_WIE_ERWARTET` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht der Rückblick der Prognose (der misst die Prognose, nicht die Anlage); keine Meldung hinter der Glocke (eigenes Folgepaket A6).

## Erzeugung nach Einheiten

*Sicht: Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-4 = A (14.11.2026)*

**Die Karte in Verlauf › Energie, Spiegel von „Verbrauch nach Bereichen“: je Einheit gemessen und erwartet im gewählten Zeitraum, Säulen je Tag nach Einheiten, ein Satz.**

Sie folgt dem Zeitraum der Seite (Woche, Monat, Jahr; ein Tag zeigt nur die Mengen). Die kWh zählen alle abgeschlossenen Tage, das Prozent nur die gewerteten. Der Satz sagt seit wann („Carport liefert seit Mittwoch weniger als erwartet.“) oder „Alle 3 liefern wie erwartet.“.

**Beispiel (Referenzunternehmen Ahrenberg).** 249,7 kWh · erwartet 262 kWh; Dach Scheune 152,3 kWh · 98 %, Carport 22,8 kWh · 74 %.

**Heute im Code.** PORTAL/components/energie/EinheitenKarte.tsx; Wörter PORTAL/anlagenCheck.ts, Konstante `ANLAGEN_CHECK_KARTE` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht „Verbrauch nach Bereichen“ (Unterzähler); nicht die Einheiten-Verwaltung unter Anlage › Einstellungen.

## Speicher-Bilanz · Vollzyklen

*Sicht: Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, BK-7 = A (14.11.2026)*

**Die Karte „Speicher-Bilanz · 30 Tage“ auf der Geräteseite des Speichers: Wirkungsgrad, Vollzyklen und Verlust der letzten 30 Tage, ein Satz gegen die eigenen letzten 12 Monate.**

Wirkungsgrad = (heraus + Ladestand-Unterschied × Kapazität) ÷ hinein — ohne diesen Ausgleich zeigte das Labor 84 % statt 90 %. Vollzyklen = heraus ÷ nutzbare Kapazität („seit Beginn“ über alle Messwerte). Verlust = hinein − heraus − was noch im Speicher steckt („Wärme und Eigenbedarf“). Ohne bekannte Kapazität: 90 Tage, keine Vollzyklen. Unter etwa 5 Vollzyklen „Noch zu wenig geladen für eine Bilanz“. Der Satz bewertet nicht: „Unauffällig – wie in den letzten 12 Monaten (90–92 %).“ oder „Niedriger als in den letzten 12 Monaten (…).“. „12 Monate ›“ zeigt dieselben Zahlen je Monat.

**Beispiel (Referenzunternehmen Ahrenberg).** 91 % · 212 kWh hinein, 193 kWh heraus · 19 Vollzyklen, seit Beginn 412 · Verlust 19 kWh.

**Heute im Code.** Regel `SpeicherBilanzRegel`, Route `GET /api/v1/sites/{id}/speicher-bilanz`; Karte PORTAL/components/SpeicherBilanzKarte.tsx, Konstanten `ANLAGEN_CHECK_SPEICHER_BILANZ`, `ANLAGEN_CHECK_VOLLZYKLEN` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht der Speicher-Wirkungsgrad des Optimierers (eine Annahme in den Stammdaten, `roundtrip_efficiency_pct`).

## Gesundheit (Speicher)

*Sicht: Betrieb · Nachtrag Konzept »Gesundheit des Speichers« (1.1.2027)*

**Die Karte „Gesundheit“ auf der Geräteseite des Speichers: wie viel der eingetragenen Größe noch nutzbar ist und wie sicher der Wert ist.**

VoltPilot rechnet aus der geladenen und entladenen Energie je Ladestandspunkt, Laden und Entladen getrennt, über 30 bis 90 Tage; die eingetragene Größe ist 100 %, der erste Datentag jeder Box zählt nicht. „Ziemlich sicher“ bis ±3 %, sonst „Noch unsicher“. Unter 10 Vollzyklen steht nur der Stand der Sammlung. Über 100 % stehen nur die gemessenen kWh und „Größe prüfen“. Fällt der Wert deutlich, rät die Karte zur Prüfung durch den Installateur. Keine Karte bei mehreren Speichern, ohne eingetragene Größe, bei aus der Spannung geschätztem Ladestand oder wenn die Speicherleistung nicht am Gerät gelesen wird. Keine Aussage zu Garantie, nichts wird gesteuert.

**Beispiel (Referenzunternehmen Ahrenberg).** 92 % · 59,6 kWh von 65 kWh · Ziemlich sicher: ±1 %, aus 24 Vollzyklen.

**Heute im Code.** Regel `SpeicherGesundheitRegel` (Vertrag `docs/contracts/speicher-gesundheit.md`), Feld `gesundheit` der Route `GET /api/v1/sites/{id}/speicher-bilanz`; Karte PORTAL/components/SpeicherGesundheitInhalt.tsx, Konstante `ANLAGEN_CHECK_GESUNDHEIT` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht der Gesundheitswert, den der Speicher selbst meldet (steht in „12 Monate“ nur daneben), nicht die „Speicher-Bilanz“ (Wirkungsgrad) und nicht der Gesundheitszustand der Anlage („Alles in Ordnung“).

## Grundlast (Privatkunde) · typische Nacht · Hauslast

*Sicht: Betrieb · Nachtrag Bedienkonzept Privatkunde vp-privatkunde-bedienkonzept §5, Entscheide BK-1/BK-2/BK-3 = A (14.11.2026)*

**Was in einer Anlage immer läuft, auch nachts — die niedrigste Viertelstunde der Nacht in Watt; die „typische Nacht“ ist ihr mittlerer Wert über einen Zeitraum.**

Je Nacht (0–5 Uhr Ortszeit) zählt die niedrigste gemessene Viertelstunde; eine Nacht wird nur gewertet, wenn höchstens zwei ihrer Viertelstunden fehlen (bei der Zeitumstellung 16 oder 24 statt 20). Die typische Nacht ist der Median der gewerteten Nächte, ab drei; im Jahr steht ein Wert je Monat (ab sieben Nächten). Daneben stehen kWh am Tag (Watt × 24 h) und der Anteil am Verbrauch als Wort (ein Zehntel … mehr als die Hälfte) — nie eine Hochrechnung aufs Jahr, kein Geld. Eine Nacht ohne genug Messwerte ist „nicht gewertet“, nie 0 W. Mit Unterzählern teilt sie sich auf: je Unterzähler seine Leistung in genau den Viertelstunden der Nachtwerte, der Rest heißt wie in „Verbrauch nach Bereichen“ („übriger Haushalt“). Die Schwellen (drei Nächte, 18 von 20, die Stufe ab 50 W und 20 %, die Wort-Stufen) sind Startwerte des Baus, nicht entschieden.

**Beispiel (Referenzunternehmen Ahrenberg).** Haus mit UV Halle und UV Keller, Woche 31.08.–06.09.: typische Nacht der Woche 640 W, UV Halle 560 W, UV Keller 30 W, übriger Haushalt 50 W — „Rund 15 kWh am Tag – etwa die Hälfte Ihres Verbrauchs. Vorwoche: 590 W.“

**Heute im Code.** Route `GET /api/v1/sites/{id}/grundlast` mit der Regel `GrundlastRegel` (services/api/.../grundlast); Karte „Grundlast“ in Verlauf › Energie (PORTAL/components/energie/GrundlastKarte.tsx), Kachel „Grundlast“ im Cockpit; Wörter PORTAL/glossarGrundlast.ts (`GRUNDLAST`, `GRUNDLAST_TYPISCHE_NACHT`, `GRUNDLAST_LAEUFT_IMMER`, `HAUSLAST`; eigenes Modul außerhalb des Einstiegs-Bündels), Sätze PORTAL/grundlast.ts.

**Abgrenzung.** Nicht die „Grundlast“ der Bezugsbasis (der feste Teil eines Modells in kWh je Periode, `UEMS_GRUNDLAST`). Nicht die Hauslast des Laden-Rahmens: die höchste Hauslast der letzten 7 Tage, mit der die Ladegrenze geprüft wird, hieß dort bis 14.11.2026 ebenfalls „Grundlast“ und heißt seitdem „Hauslast“.

## Abrechnung prüfen

*Sicht: Betrieb · Nachtrag Bedienkonzept vp-privatkunde-bedienkonzept, Variante A, Entscheide BK-8/BK-9/BK-10 = A (14.11.2026)*

**Der Vergleich der am Netzanschluss gemessenen Mengen (Netzbezug, Einspeisung) eines frei gewählten Zeitraums mit den Mengen, die der Kunde von seiner Rechnung abschreibt — nur der Unterschied, kein Urteil über den Zähler.**

Wörter der Fläche: „Zeitraum“ ist der fünfte Abschnitt der Zeitleiste im Verlauf › Energie (neben Tag · Woche · Monat · Jahr) mit zwei Datumsfeldern „von“ und „bis“, ganze Tage, beide eingeschlossen, höchstens bis gestern; die ganze Seite folgt ihm, der Vergleich mit der Vorperiode ist dort aus. „Gemessen“ ist die Menge am Netzanschluss: mit Zähler der Zählerstand am Ende des letzten Tages minus der am Ende des Vortags (auch über Lücken hinweg), als graue Zeile „Zählerstand 12.455 → 17.609“; ohne Zähler „aus Messwerten summiert“, fehlende Tage genannt. „Laut Rechnung“ ist das Eingabefeld (gespeichert beim Verlassen, leeres Feld löscht). „Unterschied“ ist gemessen minus Rechnung in kWh und Prozent der Rechnung; ab 5 % steht er im Warn-Ton mit der Frage nach Zeitraum und Zählernummer (Startwert, nicht entschieden). „Frühere Prüfungen“ sind die gemerkten Zeiträume, je einer antippbar. Kein Euro, kein Wort über Steuern.

**Beispiel (Referenzunternehmen Ahrenberg).** Haus am Mühlbach, 01.11.2025 – 31.10.2026: Netzbezug gemessen 5.154 kWh (Zählerstand 12.455 → 17.609), laut Rechnung 5.131 kWh, Unterschied +23 kWh · 0,4 %.

**Heute im Code.** Route `GET /api/v1/sites/{id}/abrechnung` und Prüfungen `…/abrechnung/pruefung(en)` (services/api/src/main/java/com/voltpilot/api/web/AbrechnungController.java), freier Zeitraum `/history?from=&to=` (`history/Zeitraum.java`), Tabelle `abrechnung_pruefung` (MIG/V20261114150000__abrechnung_pruefung.sql); Wörter `ABRECHNUNG_PRUEFEN` (PORTAL/glossar.ts), Regeln PORTAL/abrechnungPruefen.ts, Karte PORTAL/components/energie/AbrechnungKarte.tsx.

**Abgrenzung.** Nicht die Ablesung einer Messstelle (UEMS, an Messstelle und Recht `ablesung.erfassen` gebunden); nicht die Erlöse (bewertet, mit Geld); nicht der Abrechnungszeitraum einer Überwachung.

## Stellplatz

*Sicht: Betrieb · Nachtrag PFC200 Stufe 4 „Wünschen“, Vertrag Koppelbild v1 §15 (20.11.2026)*

**Eine von acht festen Stellen im Koppelbild einer Anlagensteuerung, an der die Steuerung anbietet, was die Box ihr wünschen darf: Art, Ziel und Band.**

Das Anlagenprogramm der Steuerung erklärt jeden Stellplatz selbst (Angebot): eine Art (Obergrenze der Leistung, Obergrenze in Prozent, Sollwert der Leistung, Ein und Aus, Betriebsart, Sollwert der Temperatur), ein Ziel (ganze Erzeugung, Einheit n, Speicher n, Verbraucher n, Netzbezug, Einspeisung, Lampe am Gerät) und ein Band, dazu ob er gerade bereit ist und warum nicht. „Stellplatz“ ist ein Wort des Vertrags und steht nie in der Oberfläche: dort heißt der Abschnitt „Was VoltPilot hier steuern darf“ und jeder Eintrag nach seiner Art (Leistungsgrenze, Leistungsgrenze in Prozent, Leistungsvorgabe, Ein und Aus, Betriebsart, Solltemperatur), bei zwei gleichen mit dem Ziel in Klammern. Je Eintrag stehen drei Zeilen getrennt: „Von VoltPilot“ (mit Grund: Fahrplan, Netz, Regel, Handeingriff, Schalt-Test), „Antwort der Steuerung“ und „Gilt gerade“; ohne Wunsch und ohne wirksamen Wert heißt es bei einer Grenze „keine Grenze“, nie 0. Wünsche schickt die Box einem Stellplatz erst nach einem bestandenen Schalt-Test und der Freigabe; je Art ist höchstens ein Stellplatz einer Steuerung freigegeben. Ändert das Anlagenprogramm Art, Ziel oder Band, fällt die Freigabe.

**Beispiel (Referenzunternehmen Ahrenberg).** Am Biogas-BHKW zeigt das Portal „Leistungsgrenze · ganze Erzeugung · 0,0 bis 265,0 kW · bereit“ (im Vertrag Stellplatz 1); von VoltPilot 159,0 kW · Fahrplan; Antwort der Steuerung angenommen; gilt gerade 159,0 kW.

**Heute im Code.** Vertrag `docs/contracts/v2/koppelbild.md` §15; Route `GET /api/v1/sites/{siteId}/anlagensteuerungen/{geraetId}/koppelbild`; Abschnitt „Was VoltPilot hier steuern darf“ an der Karte unter Steuerung › Geräte und auf der Geräteseite (PORTAL/components/KoppelStellplaetze.tsx), Wörter PORTAL/koppelStellplaetze.ts, Konstanten `KOPPEL_STEUERN_DARF`, `KOPPEL_WUNSCH`, `KOPPEL_WIRKSAM` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht der Steckplatz (eine Energiekarte im Controller); nicht die Viertelstunde eines Fahrplans; nicht der Schreibwert eines Modbus-Geräts (den schreibt die Box selbst, einen Stellplatz bedient die Steuerung).

## Quittung der Steuerung

*Sicht: Betrieb · Nachtrag PFC200 Stufe 4 „Wünschen“, Vertrag Koppelbild v1 §5/§7 (20.11.2026)*

**Was die Steuerung zu einem Wunsch der Box sagt: angenommen, begrenzt, überstimmt, Art passt nicht, Wert ungültig, nicht bereit (mit Grund), abgelaufen oder kein Wunsch.**

In der Oberfläche heißt sie „Antwort der Steuerung“. Ein Wunsch ist nie ein Befehl: die Steuerung entscheidet und quittiert jeden Wunsch zu seiner Folge. „Begrenzt“ heißt, sie hat ihn auf ihr Band gesetzt; „überstimmt“, eine Stelle mit Vorrang (Netzbetreiber, Direktvermarkter, Schutz) bestimmt; „abgelaufen“, die Frist des Wunschs ist vorbei und die Anlage fährt mit eigenen Werten. Gehört die Quittung zu einem früheren Wunsch, sagt die Zeile das. Die Quittung ist nicht die Wirkung: was die Anlage anwendet, steht getrennt als „Gilt gerade“, und ob die Anlage folgt, sieht nur ein Mensch vor Ort oder die Messung.

**Beispiel (Referenzunternehmen Ahrenberg).** Von VoltPilot 300,0 kW · Fahrplan; Antwort der Steuerung „auf das Band begrenzt“; gilt gerade 265,0 kW.

**Heute im Code.** Vokabular `q_urteil` im Vertrag `docs/contracts/v2/koppelbild.md` §7; Wörter PORTAL/koppelStellplaetze.ts (`urteilText`), Konstante `KOPPEL_QUITTUNG` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht die gemessene Wirkung (Lese-Bild der Anlage); nicht die Antwort eines Registers beim Schreiben; nicht der angenommene Auftrag der Box.

## Schalt-Test

*Sicht: Betrieb · Nachtrag Einheitsmodell Stufe 4 und PFC200 Stufe 4 (20.11.2026)*

**Der begrenzte Test vor einer Freigabe: VoltPilot stellt ein Gerät oder ein Angebot der Steuerung einmal kurz, ein Mensch sieht vor Ort nach, ob das Richtige geschieht.**

An einer Anlagensteuerung schreibt die Box 60 Sekunden lang einen Testwert aus dem Band (Grund „Schalt-Test“); danach gilt wieder, was der Fahrplan wünscht. Das Portal zeigt die Quittung der Steuerung und den wirksamen Wert und trennt „Steuerung hat angenommen“ ausdrücklich von der Wirkung an der Anlage. Erst mit dem Haken „Ich habe die Wirkung an der Anlage gesehen“ gibt es die Freigabe; ein späterer Schalt-Test lässt sie bestehen. Am selbstgebauten Modbus-Gerät schaltet der Schalt-Test das Gerät einmal begrenzt, mit automatischem Aus der Box.

**Beispiel (Referenzunternehmen Ahrenberg).** Leistungsgrenze, Testwert 200,0 kW: die Steuerung hat angenommen, wirksam 200,0 kW; der Installateur sieht die Leistung der Anlage sinken und gibt frei.

**Heute im Code.** Probe-Art `koppel_test` (`docs/contracts/mqtt-probe.schema.json`), Route `POST /api/v1/geraete/{geraetId}/koppelbild/stellplaetze/{platz}/test`, Dialog PORTAL/components/KoppelStellplatzDialog.tsx; am Modbus-Gerät PORTAL/components/SchaltFreigabeDrawer.tsx. Konstante `KOPPEL_SCHALT_TEST` (PORTAL/glossar.ts).

**Abgrenzung.** Nicht die Freigabe selbst (der zweite, bewusste Schritt danach); nicht der Verbindungstest (der liest nur).

## Ausstattung · Angabe · Befund

*Sicht: Elektrisch · Nachtrag Konzept vp-portal-anlagenarten-konzept, AK-1/AK-2/AK-8 = A (08.12.2026)*

**Was zu einer Anlage gehört, als Menge von Arten aus einer festen Liste: Solar, BHKW / Biogas, Wind, Wasserkraft, Batteriespeicher, Wallbox, Wärmepumpe, Heizstab oder „Nur Verbrauch“.**

Jede Art trägt ihre Eigenschaften (Rolle: erzeugt, speichert, verbraucht steuerbar; Größe; Prognose heute; erster Weg im Gerätekatalog); Assistent, Katalog, Cockpit-Bereiche, Zustand, Prognose und Wörter leiten sich daraus ab. Die **Angabe** macht der Kunde („Was gehört zu Ihrer Anlage?“, Assistent Schritt 3, AK-1); der **Befund** ist, was die Box misst, die Anlagensteuerung meldet und an Geräten verbunden ist. Der Befund ergänzt die Angabe und hat Vorrang. Ohne Angabe wird die Ausstattung beim Lesen aus vorhandenen Daten abgeleitet („aus Ihren Geräten übernommen“, AK-8); ohne jeden Beleg ist sie unbekannt — unbekannt ist nicht „nichts“, und „Nur Verbrauch“ ist eine ausdrückliche Angabe, die allein steht. Wind und Wasserkraft stehen ab dem ersten Bau in der Liste, ehrlich ohne Prognose (AK-2).

**Beispiel (Referenzunternehmen Ahrenberg).** Biogas Engelhardt: Angabe „BHKW / Biogas“; das Registerbild der Anlagensteuerung meldet die Anlagenart BHKW — wirksam ist „BHKW / Biogas“, ohne Sonnenprognose. Ein PV-Haushalt ohne Angabe: Solar und Batteriespeicher aus Stammdaten und Messung, die Wallbox als Ladepunkt.

**Heute im Code.** Vertrag `docs/contracts/anlage-ausstattung-v1.md` mit Vektoren `docs/contracts/anlage-ausstattung-vectors.json`; Spalten `site.ausstattung`, `site.ausstattung_angegeben_am` (MIG/V20261208140000__site_ausstattung.sql); Route `GET/PUT /api/v1/sites/{siteId}/ausstattung` (services/api/src/main/java/com/voltpilot/api/ausstattung/SiteAusstattungController.java, Regel `AusstattungRegel`); Zwilling PORTAL/ausstattung.ts, Konstante `AUSSTATTUNG` (PORTAL/glossar.ts). Die Hilfe benutzt das Wort schon so (PORTAL/help/content/start.ts:10). Die Flächen folgen mit den Paketen P3–P7.

**Abgrenzung.** Nicht die Veräußerungsform (`plant_kind`: Eigenverbrauch oder Direktvermarktung) und nicht das Profil (privat/gewerbe) — beide bleiben eigene Angaben. Nicht die Komponenten der Anlage (die einzelnen Geräte) und nicht die Grundausstattung eines Cockpits. Messstellen, Kennzahlen und Berichte der Unternehmens-Welt bleiben, wie sie sind; die Ausstattung gehört zur Anlage.
