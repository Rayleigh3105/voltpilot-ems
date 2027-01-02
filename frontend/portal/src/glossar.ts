/**
 * Die Kundenwörter des Portals — rein, ohne React.
 *
 * **Die Umbenennungen** (Captain-Entscheid D6, Wortquelle: Begriffs-Audit
 * `data/vp-energiemarkt-x9/report.md` Teil 3, Zeilen 2/5/6) stehen hier als
 * Konstanten, damit die Flächen, die dasselbe Feld aufnehmen
 * (Einstellungs-Seite, Anlege-Assistent, Admin-Anlegen-Drawer), nie
 * auseinanderlaufen. Das ist das **Zwei-Register-Modell** des Audits: Register A
 * ist der marktkorrekte Begriff, Register B die Kundenformulierung — und jede
 * Kundenformulierung ist die Übersetzung genau EINES Begriffs aus A.
 *
 * Die frühere Suche der Einstellungs-Seite (E6) ist mit „Anlage – neu gedacht"
 * (E5 = A) entfallen: bei gut einem Dutzend Zeilen steht alles auf einen Blick
 * da. Ihre Suchwörter (`GLOSSAR`) speisen weiter die Hilfe-Suche, und
 * `normalizeTerm` bleibt - andere Suchen im Portal vergleichen damit.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * **Eine bewusste Abweichung von D6, damit die Fläche nicht falsch wird.**
 * Der Audit (Teil 3, Zeile 5) nennt „Aufschlag auf den Börsenpreis" und
 * „Vertriebsaufschlag" „dieselbe Größe". Das stimmt im Code NICHT, und E2 hat
 * es beim Bauen belegt: der Aufschlag der Tarifart „Dynamisch" ist der
 * SAMMEL-Aufschlag (Netzentgelte + Abgaben + Marge zusammen — er ERSETZT
 * serverseitig das ganze Preisblatt, `pricing.py import_prices`), der
 * `vertriebsaufschlagCt` des Preisblatts ist nur die MARGE (typisch 1–3 ct).
 * Beide tragen denselben Namen zu geben, hieße zwei verschiedene Größen in
 * derselben Maske gleich zu benennen. Umgesetzt ist deshalb die ABSICHT: der
 * Sammelaufschlag heißt ausdrücklich „gesamt", das Preisblatt behält
 * „Vertriebsaufschlag". Ein anderslautender Entscheid ist eine Zeile in
 * `tariffInput.TARIF_PARAM_FIELDS`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { UEMS_KENNZAHLEN } from './glossarEinstieg';
import type { SettingsGroupId } from './settingsNav';

// ---------------------------------------------------------------------------
// 1 · D6 — die Umbenennungen dieser Fläche
// ---------------------------------------------------------------------------

/**
 * „Anlagentyp" → **„Veräußerungsform"** (Audit Zeile 2, DRINGEND). Das Feld ist
 * kein Technik-Fakt, sondern der Vertragsfakt nach § 21b EEG — und genau der
 * Hebel, an dem die alte Sackgasse zum Missbrauch einlud („erklär dich zur
 * Direktvermarktungs-Anlage, um an ein Preisfeld zu kommen").
 */
export const VERAEUSSERUNGSFORM_LABEL = 'Veräußerungsform';

/** Die Kundenformulierung (Register B) — sie steht als Unterzeile am Feld. */
export const VERAEUSSERUNGSFORM_FRAGE = 'Wie wird Ihr Strom vergütet?';

/** Der InfoTip, der den kanonischen Begriff einmal erreichbar macht. */
export const VERAEUSSERUNGSFORM_TIP =
  'Die Veräußerungsform nach § 21b EEG: Bekommen Sie für Ihren eingespeisten Strom die feste ' +
  'Einspeisevergütung, oder vermarkten Sie ihn direkt am Markt? Danach richtet sich, wie ' +
  'VoltPilot Ihre Einspeisung bewertet.';

/**
 * Der WIRKLICHE, laufende Anschluss an einen Partner (Fachmodell-Glossar `netzanschluss`,
 * Abschnitt „Direktvermarktung als Anschluss an einen Partner") - NICHT dieselbe Aussage wie die
 * bloße Einstellung der Veräußerungsform (die geht auch ohne Anschluss). Dasselbe Wort an allen
 * drei ruhigen Cockpit-Stellen (Kopf-Chip, Netz-Chip, Erlöszeile) und der eigenen Seite. In
 * `glossarEinstieg.ts`, weil `health.ts` (Zustand der Anlage, erstes Bild) es schon dort braucht.
 */
export { DIREKTVERMARKTUNG } from './glossarEinstieg';

// ---------------------------------------------------------------------------
// 2 · UEMS — die Kundenwörter des Unternehmens-Energiemanagements (AP-00 IP-4)
// ---------------------------------------------------------------------------

/**
 * Die WORTQUELLE ist `docs/fachmodell/glossar.md` (PR 649) — dort steht je
 * Begriff die Definition, das Beispiel des Referenzunternehmens und der Stand
 * im Code. Hier stehen die Wörter nur als Konstanten, damit die Flächen, die
 * das UEMS Stück für Stück baut (Ortsbaum, Messstellen, Rechte, Boxen), NIE
 * auseinanderlaufen — dasselbe Motiv wie bei den D6-Umbenennungen darüber.
 *
 * ⚠ Der Wächter dazu ist `copy.test.ts`: er verbietet die INTERNEN Wörter
 * (Tenant, Site, Entity, Device, Channel, Slot …) in Kundentexten. Diese Datei
 * ist die andere Hälfte — sie sagt, was stattdessen dasteht.
 *
 * Neue Wörter kommen zuerst ins Fachmodell-Glossar, dann hierher; nie
 * umgekehrt (Pflegeregel: `docs/fachmodell/README.md`).
 */

/** Die Wurzel des Ortsbaums — das, worüber der Kunde berichtet. */
export { UEMS_UNTERNEHMEN } from './glossarEinstieg';

/** Ein räumlich abgegrenzter Ort des Unternehmens mit Adresse. */
export { UEMS_STANDORT } from './glossarEinstieg';

/** Die Koordinaten-Zeile der Anlage, wenn neben ihr das Objekt „Standort“ steht (AP-02 W4). */
export const UEMS_STANDORT_AUF_DER_KARTE = 'Standort auf der Karte';

/** Die optionale zweite Ebene des Ortsbaums. */
export const UEMS_GEBAEUDE = 'Gebäude';

/** Die dritte, optionale Ebene (Halle Nord, Etage, Technikraum). */
export const UEMS_BEREICH = 'Bereich';

/** Der Übergabepunkt zum öffentlichen Netz. */
export const UEMS_NETZANSCHLUSS = 'Netzanschluss';

/** Alles, was hinter einem Netzanschluss elektrisch zusammenhängt. */
export const UEMS_ELEKTRISCHES_SYSTEM = 'elektrisches System';

/** Die fachliche Identität einer Messung — sie überlebt Gerät, Kanal und Box. */
export { UEMS_MESSSTELLE } from './glossarEinstieg';

/**
 * WOHER eine Messstelle ihre Werte hat: Gerät und Messwert, zeitgültig (AP-04
 * §4.3). Im Register „Quelle (führend)“, nie „Primärquelle“ oder
 * „Quellenbindung“ (das Vertragswort der Werkstatt) — `copy.test.ts` wacht.
 */
export const UEMS_QUELLE = 'Quelle';

/** Je Größe genau EINE Quelle ist führend: sie trägt Auswertung und Bericht (AP-04 E3). */
export const UEMS_FUEHREND = 'führend';

/**
 * Jede weitere Quelle derselben Größe ist ein Vergleich — gekennzeichnet mit
 * Zweck, beide Werte nebeneinander, ohne Bewertung und ohne Ersatz (AP-04 E3).
 * Im Satz als „Vergleichsquelle“, nie „Referenz-“ oder „Sekundärquelle“.
 * Seit AP-13 (E6, E15) heißt so auch der Abschnitt der Werte: Überlagerung mit
 * Vorperiode oder Vorjahr und bis drei passende Messstellen nebeneinander —
 * dasselbe Wort, nie „Benchmark“.
 */
export const UEMS_VERGLEICH = 'Vergleich';

/** WAS gemessen wird (Wirkenergie, Leistung, Volumen …). */
export const UEMS_MESSGROESSE = 'Messgröße';

/** WORIN gemessen wird (Strom, Gas, Wärme, Wasser, Druckluft). */
export const UEMS_MEDIUM = 'Medium';

/** Eine betriebliche Tätigkeit, die Energie einsetzt (Spritzguss, Logistik). */
export const UEMS_PROZESS = 'Prozess';

/** Die Verrechnungseinheit des Kunden (Nummer + Name). */
export const UEMS_KOSTENSTELLE = 'Kostenstelle';

/**
 * Die Energie eines Prozesses als EINE Zahl: eine berechnete Messstelle, die dem Prozess zugeordnet ist
 * (AP-10 §5.7, Ahrenberg MS-20 „Prozess Spritzguss gesamt“). Das Portal addiert keine Messstellen eines Prozesses.
 */
export const UEMS_PROZESS_SUMME = 'Prozess-Summe';

/** Die nicht-energetische Größe, auf die Energie bezogen wird (AP-09). */
export const UEMS_BEZUGSGROESSE = 'Bezugsgröße';

/**
 * ⚠ Der Erfassungsweg — Adresse plus Protokoll. Das Glossar bindet dieses Wort
 * ausdrücklich an die EINRICHTUNGSFLÄCHEN: „‚Datenquelle‘ ist ein Fachwort für
 * Einrichtende, kein Wort der Auswertungsflächen." Eine Auswertung nennt
 * stattdessen die Messstelle oder die Komponente.
 */
export const UEMS_DATENQUELLE = 'Datenquelle';

/** Das physische Kästchen hinter der Box (Wechselrichter, Zähler, Säule). */
export const UEMS_GERAET = 'Gerät';

/** Das EMS-Objekt in einer Anlage, das misst und/oder gesteuert wird. */
export const UEMS_KOMPONENTE = 'Komponente';

/** Die Hardware beim Kunden — nie „Edge", nie „Device" (bestehendes Wort). */
export const UEMS_BOX = 'VoltPilot-Box';

/**
 * Eine Box beim Namen: „VoltPilot-Box Halle 2“. Beginnt der Name schon mit „Box“ oder „VoltPilot Box“ (der
 * Standardname), bleibt er wörtlich, sonst stünde das Wort doppelt da („VoltPilot-Box Box Gore“). Nach „Box“
 * darf kein Buchstabe folgen: „Boxberg“ ist ein Ortsname. `\p{L}` statt `\b`, weil `\b` „Boxärmel“ trennen würde.
 */
export function boxMitName(name: string): string {
  const n = name.trim();
  return /^(?:voltpilot[\s-]*)?box(?![\p{L}\p{N}])/iu.test(n) ? n : `${UEMS_BOX} ${n}`;
}

/**
 * Summen-Wächter des geteilten Punkts (AP-07 IP-18b): zwei Messstellen (oder Eingänge) einer Summe lesen denselben
 * Wert an derselben Box über zwei Komponenten. Lesen beide dasselbe Gerät, zählt die Summe ihn zweimal; hängen zwei
 * Geräte hinter demselben Anschluss, stimmt sie. Darum eine Warnung neben den Zahlen, nie eine Sperre (Muster
 * Kostenstelle „Doppelt gezählt“). Energiebilanz, Formel und Kennzahl sprechen dieselben Sätze.
 */
export const UEMS_GETEILT_TITEL = 'Möglicherweise doppelt gezählt';
export const UEMS_GETEILT_HINWEIS =
  'Lesen beide dasselbe Gerät, enthält die Summe diesen Wert zweimal. Die Zahlen bleiben, wie sie gemessen sind.';

/** „MS-12 und MS-13 hängen am selben Register der VoltPilot-Box.“ */
export function uemsGeteiltSatz(namen: readonly string[]): string {
  const liste = namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen.slice(-1).join('')}`;
  return `${liste} hängen am selben Register der ${UEMS_BOX}.`;
}

/**
 * Hat eine Anlage mehrere Boxen, ist EINE davon die führende (AP-06 E3): sie
 * bildet die Anlagen-Summe und empfängt den Fahrplan. Ein gespeicherter,
 * sichtbarer Fakt — nie geraten.
 */
export const UEMS_FUEHRENDE_BOX = 'führende Box';

/**
 * Die TÄTIGKEITEN des Speichers im Fahrplan — der EINE Wortschatz auf Uhr,
 * Bildfahrplan, Stationen, Antworten, Erklär-Panel und in der Hilfe
 * (Konzept „Tagesuhr und Bildfahrplan", Entscheid E8 vom 24.09.2026;
 * Glossar-Nachtrag „Tätigkeit des Speichers"). Vorher hieß dieselbe Phase in
 * Band, Film und Panel je anders. Die Rollen ohne eigenes Listenwort
 * (Verkaufen, Lastspitze kappen, Reserve halten) sagt `fahrplanWhy.roleLabel`.
 */
export { FAHRPLAN_TAETIGKEIT } from './glossarEinstieg';

/**
 * Die LADEQUELLEN unter „Womit laden?“ (Steuerung, Reiter Laden). „Sonne +
 * Speicher“ (06.10.2026, Glossar-Nachtrag „Sonne + Speicher“) gibt dem Auto zum
 * Überschuss die Speicherenergie über der Untergrenze, die das Haus laut
 * Prognose bis zur nächsten Sonne braucht. Die Moduswahl „Aus · Smart ·
 * Schnell“ darüber bleibt unverändert.
 */
export const LADEQUELLE = {
  sonne: 'Nur Sonne',
  min: 'Sonne + Minimum',
  speicher: 'Sonne + Speicher',
  guenstig: 'Günstig',
} as const;

/**
 * Das VERSPRECHEN je Ladequelle (Konzept k1, Captain-Entscheid E2=A vom
 * 23.10.2026): die Namen bleiben, darunter steht ÜBERALL dasselbe Versprechen
 * in höchstens fünf Wörtern - auf der Karte, im Blatt „Womit laden?“, in der
 * Fahrzeugliste, im Gerätblatt und in der Hilfe. `copy.test.ts` hält die Länge.
 */
export const LADEQUELLE_VERSPRECHEN: Record<keyof typeof LADEQUELLE, string> = {
  sonne: 'Nur Überschuss, sonst Pause',
  min: 'Immer etwas, Sonne obendrauf',
  speicher: 'Sonne, dazu der Speicher-Rest',
  guenstig: 'Netzstrom, wenn er billig ist',
};

/** Wann eine Ladequelle passt (Konzept k1, Abschnitt 4) - die Vergleichszeile am Rechner. */
export const LADEQUELLE_GUT_WENN: Record<keyof typeof LADEQUELLE, string> = {
  sonne: 'das Auto tagsüber steht',
  min: 'es sicher vorangehen soll',
  speicher: 'Sie abends heimkommen',
  guenstig: 'der Tarif stündlich wechselt',
};

/** Dasselbe für „Günstig“, wo es den günstigen Netzzeiten folgt: der Tarif selbst wechselt dort nicht. */
export const GUENSTIG_GUT_WENN_NETZ = 'das Auto nachts oder mittags steht';

/**
 * Der Anlagen-Standard eines Ladepunkts, dessen Kunde nie gewählt hat
 * (Steuerart `sofort`, Konzept k1 E5=A): ehrlich gesagt, was er tut.
 */
export const LADEPUNKT_UNGESTEUERT = {
  satz: 'Lädt immer sofort voll',
  folge: 'VoltPilot steuert diesen Ladepunkt noch nicht. Netzstrom zu jedem Preis.',
  knopf: 'Womit laden einstellen',
} as const;

/**
 * Die Wörter der Wallbox-Zustände (VOE-261, Glossar „Wallbox", W-31): auf Haushaltsflächen „Wallbox" und
 * „Stecker", nie „Säule" oder „Anschluss"; „Ladepunkt" nur im Ladepark. Dieselben Wörter auf Laden, Cockpit
 * und Geräteseite.
 */
export const WALLBOX_ZUSTAND = {
  nichtVerbunden: 'Nicht verbunden',
  nochNichtGesteuert: 'Verbunden · noch nicht gesteuert',
  gesteuert: 'Verbunden und gesteuert',
  wartetAufSonne: 'Wartet auf Sonne',
  ungesteuert: 'Lädt ungesteuert',
  zuletztBekannt: 'zuletzt bekannt',
} as const;

/**
 * Die drei Worte des Lademodus (Aus · Smart · Schnell) - EIN Satz Wörter für
 * jede Stelle, die ihn nennt (Konzept „Ein Ort fürs Laden" e1, Abschnitt 4:
 * geschaltet wird nur noch auf „Laden"; andere Stellen zeigen den Zustand und
 * nennen ihn mit denselben Wörtern, nie mit eigenen).
 */
export const LADEPUNKT_MODUS = {
  aus: 'Aus',
  smart: 'Smart',
  schnell: 'Schnell',
} as const;

/**
 * Die SZENEN der Steuerung (Konzept „Steuerung neu", E6; Glossar-Nachtrag
 * „Szene"): ein Tipp pausiert mehrere Geräte, bis der Kunde die Szene beendet.
 * Das Vokabular ist geschlossen - dieselben Schlüssel hält der Server
 * (`Szenen.java`, DB-CHECK von `site_scene`).
 */
export const STEUERUNG_SZENE = {
  urlaub: 'Urlaub',
  unterwegs: 'Unterwegs',
  sparen: 'Sparen',
} as const;

/**
 * Die zwei Zustandsfamilien (AP-01 E8, `docs/fachmodell/zustaende.md`): der
 * LEBENSZYKLUS, den der Kunde setzt, und die BEOBACHTUNG, die nie jemand von
 * Hand setzt. Die Wörter bedeuten bei JEDEM Objekt dasselbe.
 */
export const UEMS_LEBENSZYKLUS = [
  'Entwurf',
  'eingerichtet',
  'aktiv',
  'angehalten',
  'archiviert',
] as const;

/** Die beobachteten Zustände — abgeleitet, nie gesetzt (AP-01 E8). */
export const UEMS_BEOBACHTUNG = ['liefert Daten', 'steuert'] as const;

/**
 * Die Rollen (AP-03 E1): zwei unternehmensweite, drei je Standort und die
 * befristete Unterstützung.
 */
export const UEMS_ROLLEN_UNTERNEHMEN = ['Kundenadministrator', 'Energiemanager'] as const;

/** Die drei Rollen, die je Standort vergeben werden (AP-03 E1). */
export const UEMS_ROLLEN_STANDORT = ['Bearbeiter', 'Bedienberechtigt', 'Leser'] as const;

/** Die befristete Rolle (Installateur | VoltPilot) mit Pflicht-Enddatum. */
export const UEMS_ROLLE_UNTERSTUETZER = 'Unterstützer';

/** Die zwei Funktionen, die JE STANDORT gelten (AP-01 E6). */
export const UEMS_FUNKTION_MESSEN = 'Messen & Auswerten';

/** Die zweite Funktion — sie trägt Geld, Betriebsmodell und Steuerung. */
export const UEMS_FUNKTION_STEUERN = 'Steuern & Optimieren';

/** Das Kundenwort der Radiogruppe Betriebsmodell — nicht „Arbitrage" (AP-01 E11). */
export const UEMS_MARKTOPTIMIERUNG = 'Marktoptimierung';

/**
 * Eine Messstelle hat genau EINE Hauptgröße (identitätsstiftend, nie änderbar)
 * und 0..n Nebengrößen desselben Messortes (AP-04 E1). Nebengrößen tragen nie
 * Bilanz oder Bericht.
 */
export const UEMS_HAUPTGROESSE = 'Hauptgröße';

/** Die Geschwister der Hauptgröße — nie in Bilanz oder Bericht (AP-04 E1). */
export const UEMS_NEBENGROESSE = 'Nebengröße';

/**
 * **Abrechnung prüfen** (Bedienkonzept `vp-privatkunde-bedienkonzept` §7, Fachmodell-Glossar „Abrechnung prüfen“):
 * die Wörter der Karte und des fünften Abschnitts der Zeitleiste. Kein Urteil — „Unterschied“, nie „stimmt“.
 */
export const ABRECHNUNG_PRUEFEN = {
  titel: 'Abrechnung prüfen',
  zeitraum: 'Zeitraum',
  gemessen: 'Gemessen',
  lautRechnung: 'Laut Rechnung',
  unterschied: 'Unterschied',
  eintragen: 'eintragen',
  fruehere: 'Frühere Prüfungen',
  netzbezug: 'Netzbezug',
  einspeisung: 'Einspeisung',
  summiert: 'aus Messwerten summiert',
  standard: 'Gemessen am Netzanschluss. Für die Rechnung zählt der Zähler Ihres Messstellenbetreibers.',
} as const;

/** Die elektrische Stellung am Netzanschluss (AP-04 E12). */
export const UEMS_HAUPTZAEHLER = 'Hauptzähler';

/**
 * Die elektrische Stellung darunter — sie bezieht sich auf die übergeordnete
 * MESSSTELLE derselben Anlage, nicht auf eine Komponente (AP-04 E12). Der Satz
 * steht mit dem Namen der übergeordneten Messstelle: „Unterzähler von MS-01".
 */
export const UEMS_UNTERZAEHLER_VON = 'Unterzähler von';

/** Das eine Kundenwort nach E10 (16.09.2026), rollen-zuordnung.md. */
export const SUMMENWERT = 'Summenwert';
/** Produkttexte, nicht freie Kundennamen; copy.test.ts hält den Übergangsbestand fest. */
export const SUMMENWERT_VERBOTENE_WOERTER = ['Gesamtwert', 'PV gesamt', 'Helfer'] as const;
/** @deprecated Nur Übergangsbestand bis H-5/H-7; keine neuen Importe. Keine Flächenänderung in H-1. */
export const GESAMTWERT = SUMMENWERT;

/**
 * UEMS AP-11 (E12 = A) — die Wörter der Kennzahl (`docs/fachmodell/glossar.md`
 * › Kennzahl, AP-11 §4.13). „Kennzahl" gehört NUR dem neuen Objekt;
 * „Berechnung" = Form und Eingänge, „Fassung" = ein datierter Stand der
 * Berechnung, „Version" = ein Stand des Werts einer Periode — nie vertauscht.
 * In der Kundensicht nie KPI, Metrik, Kenngröße, Template, Widget; auf einer
 * Kennzahl-Fläche nie Durchschnitt oder Mittel (`copy.test.ts`).
 */
export const UEMS_KENNZAHL = 'Kennzahl';
export { UEMS_KENNZAHLEN } from './glossarEinstieg';
export const UEMS_BERECHNUNG = 'Berechnung';
export const UEMS_FASSUNG = 'Fassung';
export const UEMS_VERSION = 'Version';
/**
 * Die zwei Wörter, die auf der Kennzahl nebeneinander stehen, je in einem Satz (Konzept „Energiemanagement ohne
 * Fachsprache“ K5; Fachmodell-Glossar „Fassung“). Sie stehen im Aufklapper „Wie wird gerechnet?“.
 */
export const UEMS_FASSUNG_SATZ =
  'Fassung: ein festgehaltener Stand einer Eintragung — einer Berechnung ab einem Tag oder eines eingegebenen Werts. Eine Änderung ergibt eine neue Fassung, die alte bleibt lesbar.';
export const UEMS_VERSION_SATZ =
  'Version: ein Rechenstand des Werts einer Periode. Er wird neu gebildet, wenn sich ein Eingang ändert, etwa nach einer Korrektur.';
export const UEMS_VORLAGE = 'Vorlage';

/** Die Rollen der Eingänge in der Kundensicht (Vertrag `zaehler`/`nenner`/`paar`) — nie Zähler und Nenner: ein Zähler ist ein Messgerät. */
export const UEMS_MENGE = 'Menge';
export const UEMS_TEIL = 'Teil';
export const UEMS_GANZES = 'Ganzes';

/** Die Rechenform in der Kundensicht (Vertrag `quotient`/`anteil`/`zusammenfassung`). */
export const UEMS_RECHENFORM: Record<'quotient' | 'anteil' | 'zusammenfassung', string> = {
  quotient: `${UEMS_MENGE} je ${UEMS_BEZUGSGROESSE}`,
  // Dativ von „Ganzes“ — das Wort der Rolle bleibt `UEMS_GANZES`.
  anteil: `${UEMS_TEIL} an Ganzem`,
  zusammenfassung: `${UEMS_KENNZAHLEN} zusammenfassen`,
};

/** Die drei Stammdaten einer Kennzahl — nie Scope, nie Owner. */
export const UEMS_GELTUNGSBEREICH = 'Geltungsbereich';
export const UEMS_VERANTWORTLICH = 'Verantwortlich';
export const UEMS_ZWECK = 'Zweck';

/**
 * UEMS AP-12 (E14 = A) — die Wörter des Berichts (`docs/fachmodell/glossar.md`
 * › Bericht, Berichtsvorlage, Berichtsstand, Revision, Datenstand,
 * Quellenverzeichnis; AP-12 §4.15). „Entwurf" steht nur auf der Berichtsseite
 * unqualifiziert (sonst „Berichtsentwurf"); ein freigegebener Stand heißt
 * „Berichtsstand Nr. n", nie „Version", „Ausgabe", „Snapshot" oder „Report"
 * (`copy.test.ts`). „Version" gehört weiter dem Wert einer Periode.
 */
export const UEMS_BERICHT = 'Bericht';
export const UEMS_BERICHTE = 'Berichte';
export const UEMS_BERICHTSVORLAGE = 'Berichtsvorlage';
export const UEMS_ENTWURF = 'Entwurf';
export const UEMS_BERICHTSSTAND = 'Berichtsstand';
export const UEMS_REVISION = 'Revision';
export const UEMS_DATENSTAND = 'Datenstand';
export const UEMS_QUELLENVERZEICHNIS = 'Quellenverzeichnis';
export const UEMS_PRUEFSUMME = 'Prüfsumme';

/**
 * UEMS AP-08 IP-11, Verfeinerung der Tages- und Monatskarte (Captain 15.09.2026: beide Punkte JA).
 *
 * „Noch nicht gerechnet“ ist eine andere Lage als „keine Werte“ — und nur sie löst sich von selbst.
 * Ein Schritt, dessen Periode noch nicht gebildet ist (Grund der Route), zeigt darum nie den Strich
 * allein und nie „keine Werte“: die Zeile trägt das Wort, die Karte den Satz. Beide stehen NUR hier,
 * damit sie nicht an zwei Stellen verschieden dastehen.
 */
export const UEMS_NOCH_NICHT_GERECHNET = 'noch nicht gerechnet';
export const UEMS_NOCH_NICHT_GERECHNET_SATZ = 'Noch nicht gerechnet — der Wert erscheint von selbst, Sie müssen nichts tun.';

/**
 * Die ANZAHL der Lücken an der Karte („1 Lücke“ · „3 Lücken“): Datenlücken bleiben sichtbar, nichts
 * wird aufgefüllt. „Lücke“ ist der Name der Ereignis-Art im Vokabular (`uemsEreignis.ts`).
 */
export const UEMS_LUECKE = { singular: 'Lücke', plural: 'Lücken' } as const;

/**
 * UEMS AP-13 (E15 = A) — die Wörter der Messdaten- und Analyseoberflächen (`docs/fachmodell/glossar.md` › Werte,
 * Verlauf, Datenlage; AP-13 §4.14). Keines ist neu erfunden, jedes kommt aus einem Vorgänger oder dem Bestand:
 * „Werte“ ist der Abschnitt der Messstellen-Seite (nie „Messwerte“ — das bleibt der Reiter der Anlage), „Verlauf“ die
 * Zeichnung über einen Zeitraum (dieselbe Bedeutung wie der Bereich „Verlauf“ der Anlage), „Verlauf n %“ die
 * Abdeckung der Reihe — „Abdeckung“ selbst bleibt ein Wort der Bestandsflächen. „Vergleich“ steht oben
 * (`UEMS_VERGLEICH`). Verboten auf diesen Flächen: Dashboard, Widget, KPI, Drilldown, Timeline, Sankey, Chart,
 * Zeitreihe, Rollup, Bucket, Raster, Provenienz, Aggregat, Snapshot (`copy.test.ts`, Block „Welt Oberflächen“).
 */
export const UEMS_WERTE = 'Werte';
export const UEMS_VERLAUF = 'Verlauf';

/** Die Form des Abzeichens an der Karte („Verlauf 85 %“) — dieselbe wie `satz.abdeckung` im Ergebnis-Vertrag. */
export const UEMS_VERLAUF_PROZENT = 'Verlauf {prozent}';

/**
 * UEMS AP-13 IP-4 (= AP-08 IP-10) — der Verlauf einer Messstelle (`uemsVerlauf.ts`). Die vier Zeiträume der Zeit-Leiste
 * (E5 = A, kein freies Von–Bis); der Satz einer Lücke, auf die kein Ereignis verweist (V4: aus den Schritten, ohne
 * Ursache); der Name einer Ereignis-Art mit ihrer Zeit, wenn ihr Satz Felder bräuchte, die die Werte-Route nicht
 * liefert (V5 — nie ein geratenes Feld); „erhalten von erwartet“ an der Schritt-Karte (V3); und warum die Woche keine
 * eigene Zahl hat (die Route kennt kein Wochen-Raster, summiert wird nie).
 */
export const UEMS_ZEITRAEUME = { tag: 'Tag', woche: 'Woche', monat: 'Monat', jahr: 'Jahr' } as const;
export const UEMS_KEINE_WERTE_VON_BIS = 'keine Werte von {von} bis {bis}';
export const UEMS_KEINE_WERTE_AM = 'keine Werte am {von}';
export const UEMS_KEINE_WERTE_IM = 'keine Werte im {von}';
export const UEMS_EREIGNIS_VON_BIS = '{name} von {von} bis {bis}';
export const UEMS_EREIGNIS_SEIT = '{name} seit {von}';
export const UEMS_EREIGNIS_AM = '{name} am {von}';
export const UEMS_ERHALTEN = { singular: '{erhalten} von {erwartet} Wert', plural: '{erhalten} von {erwartet} Werten' } as const;
export const UEMS_WOCHE_OHNE_ZAHL = 'Für eine Woche wird keine eigene Zahl gebildet — die Tage stehen einzeln in der Liste.';

/** Die Schritt-Wahl im Verlauf, je Raster mit dem richtigen Artikel (Tipp statt Hover, M2). */
export const UEMS_VERLAUF_WAHL = {
  viertelstunde: {
    tipp: 'Wählen Sie eine Viertelstunde im Verlauf, um ihre Werte zu sehen.',
    vorher: 'Vorherige Viertelstunde',
    weiter: 'Nächste Viertelstunde',
  },
  stunde: { tipp: 'Wählen Sie eine Stunde im Verlauf, um ihre Werte zu sehen.', vorher: 'Vorherige Stunde', weiter: 'Nächste Stunde' },
  tag: { tipp: 'Wählen Sie einen Tag im Verlauf, um seine Werte zu sehen.', vorher: 'Vorheriger Tag', weiter: 'Nächster Tag' },
  monat: { tipp: 'Wählen Sie einen Monat im Verlauf, um seine Werte zu sehen.', vorher: 'Vorheriger Monat', weiter: 'Nächster Monat' },
} as const;
export const UEMS_VERLAUF_EREIGNISSE = 'Ereignisse im Verlauf';

/**
 * UEMS AP-13 IP-5 (E6 = A, VG1–VG5) — der VERGLEICH einer Messstelle (`uemsVergleich.ts`). Der Umschalter
 * `aus · Vorperiode · Vorjahr` (im Jahr fallen beide zusammen, dort steht nur `aus · Vorjahr`); die Δ-Zeile nennt die
 * Vergleichsperiode und, wo sie eine trägt, ihre Fassung — gerechnet wird sie im Zwilling `uemsBericht` (AP-12 IP-3),
 * nie hier. Fehlt der Vergleichswert, steht der GRUND aus dem AP-12-Vokabular `grund_ohne_vergleich` (VG2), nie eine 0
 * und nie ein Strich ohne Erklärung. Zwischen zwei Messstellen gibt es keinen Unterschied (VG4) — der Umschalter
 * vergleicht eine Reihe mit ihrer eigenen Vergangenheit.
 */
export const UEMS_VERGLEICH_WAHL = { aus: 'aus', vorperiode: 'Vorperiode', vorjahr: 'Vorjahr' } as const;
export const UEMS_VERGLEICH_GEGENUEBER = 'gegenüber {periode}';
export const UEMS_VERGLEICH_OHNE_ZAHL = '{periode}: {zustand}';
export const UEMS_VERGLEICH_GRUND = {
  vor_bestehen: 'vor Beginn',
  quelle_beendet: 'Quelle beendet',
  keine_werte: 'keine Werte in diesem Zeitraum',
} as const;
export const UEMS_VERGLEICH_LAEUFT = '{periode} läuft — der Vergleich gilt für den bisherigen Zeitraum.';
export const UEMS_VERGLEICH_WOCHE = 'Für eine Woche wird keine eigene Zahl gebildet — deshalb steht hier kein Unterschied.';
export const UEMS_VERGLEICH_KEIN_DELTA = 'Zwischen zwei Messstellen wird kein Unterschied gebildet — jede Reihe vergleicht sich mit ihrer eigenen Vergangenheit.';
export const UEMS_VERGLEICH_NUR_EINE_REIHE = 'Die Vergleichsperiode wird nur bei einer Messstelle gezeichnet — die Zeilen unten gelten weiter.';
export const UEMS_VERGLEICH_WEITERE = 'Weitere Messstelle';
export const UEMS_VERGLEICH_WEITERE_VOLL = 'Mehr als {n} Reihen liegen nicht in einem Bild.';
export const UEMS_VERGLEICH_ENTFERNEN = '{messstelle} aus dem Bild nehmen';
export const UEMS_VERGLEICH_NICHT_ABRUFBAR = 'Der Vergleich ist gerade nicht abrufbar.';

/** Nur mit Präfix: „Bilanz“ allein ist auf Kundenflächen verboten, „Erlösbilanz“ ist etwas anderes (AP-10 E14). */
export { UEMS_ENERGIEBILANZ } from './glossarEinstieg';

/** „15 von 16 Messstellen liefern Daten“ — EINE Zählung je Ebene aus dem Register (AP-13 E13), nie der Online-Status der Box. */
export const UEMS_DATENLAGE = 'Datenlage';

/** Der Rest eines Systems in der Gebäude-Sicht (AP-10 F17) — an der Anlage heißt er „nicht zugeordnet“. */
export const UEMS_NICHT_VERORTET = 'nicht verortet';

/** Eine Messstelle mit Ablesung statt Datenquelle — in der Datenlage ein Zusatz („· 1 manuell abgelesen“, E13). */
export const UEMS_MANUELL_ABGELESEN = 'manuell abgelesen';

/**
 * UEMS AP-16 IP-7 (SP1–SP3) — Kundenwörter der energetischen Bewertung.
 * Vertragskennungen bleiben in `uemsBewertung.ts`; diese Konstanten sind ihre
 * Anzeigewörter. Ein Urteil ist nur ein Vorschlag. Die Einstufung trifft eine
 * Person und hält sie als Fassung fest.
 */
export const UEMS_ENERGIEEINSATZ = 'Energieeinsatz';
export const UEMS_ENERGIEEINSAETZE = 'Energieeinsätze';
export const UEMS_BEWERTUNG = 'Bewertung';
export const UEMS_RANGLISTE = 'Rangliste';
export const UEMS_EINSTUFUNG = 'Einstufung';
export const UEMS_EINSTUFUNGEN = {
  wesentlich: 'wesentlich',
  nicht_wesentlich: 'nicht wesentlich',
  offen: 'offen',
} as const;
export const UEMS_MESSPLANUNG = 'Messplanung';
export const UEMS_MESSBEDARF = 'Messbedarf';
export const UEMS_MESSABDECKUNG = 'Messabdeckung';
export const UEMS_MESSMITTEL = 'Messmittel';
export const UEMS_BELEG = 'Beleg';
export const UEMS_UEBERPRUEFUNG_FAELLIG = 'Überprüfung fällig';

export const UEMS_BEWERTUNG_URTEILE = {
  ueber_schwelle: 'über Schwelle',
  unter_schwelle: 'unter Schwelle',
  nicht_anwendbar: 'nicht anwendbar',
  nicht_belastbar: 'nicht belastbar',
  erfuellt: 'erfüllt',
  vorbehalt_datenlage: 'Vorbehalt: Datenlage',
  vorbehalt_ersatzwerte: 'Vorbehalt: Ersatzwerte',
  unter_zwoelf: 'unter zwölf Monaten',
  vorlaeufig: 'vorläufig',
} as const;

export const UEMS_BEWERTUNG_ABDECKUNG = {
  gemessen: 'gemessen',
  geplant: 'geplant',
  ersatz: 'Ersatz',
  ungemessen: 'ungemessen',
} as const;

/**
 * Konzept Auswerten a1 §6.1 (9): dieselben Wörter auf Verbrauch, Bewertung und Energiebilanz — der Anteil, den die
 * Bereiche (Energieeinsätze) messen, die Rest-Reihe und der Ort ohne eigenen Zähler.
 * Glossar: `docs/fachmodell/glossar.md` › Energieeinsatz (Abschnitt „Verbrauch“).
 */
export const UEMS_EINEM_BEREICH_ZUGEORDNET = 'einem Bereich zugeordnet';
export const UEMS_KEINEM_BEREICH_ZUGEORDNET = 'Keinem Bereich zugeordnet';
export const UEMS_OHNE_EIGENEN_ZAEHLER = 'ohne eigenen Zähler';

/**
 * AP-16 IP-18 (G5, AP-04 E3): der Satz der Quelle-Karte über der Befund-Zeile. Die Karte stellt weiter nebeneinander
 * und ersetzt nichts; seit IP-17 steht darunter die Monatsabweichung gegen die Toleranz, die der Kunde selbst setzt —
 * nie eine Ursache. Nebengrößen ohne Monatsmenge bekommen keine Zeile, darum „liefern beide eine Monatsmenge“.
 */
export const UEMS_VERGLEICH_NEBENEINANDER =
  'Beide Werte stehen nebeneinander; keiner ersetzt den anderen. Liefern beide eine Monatsmenge, steht darunter die Abweichung gegen Ihre Toleranz — ohne Ursache.';

/** AP-16 IP-18 (G1–G4): die Anzeigewörter der Messmittel-Angaben; `nicht erhoben` steht wörtlich, nie ein Wert. */
export const UEMS_NICHT_ERHOBEN = 'nicht erhoben';
export const UEMS_PRUEFUNGSARTEN = {
  eichung: 'Eichung',
  mid_konformitaet: 'MID-Konformität',
  kalibrierung: 'Kalibrierung',
  werksbescheinigung: 'Werksbescheinigung',
  keine: 'keine Prüfung',
  nicht_erhoben: UEMS_NICHT_ERHOBEN,
} as const;
export const UEMS_TOLERANZ = 'Toleranz';
export const UEMS_PRUEFAUFGABE = 'Prüfaufgabe';

/**
 * AP-14-Grenz-Satz: eine Quelle für jede Bewertungs-Fläche und jeden Stand.
 * Entschieden in AP-20: unverändert (E8 = A, W8; 25.09.2026) — Wort für Wort, er steht in Berichts-Prüfsummen;
 * der Verantwortungs-Satz `UEMS_VERANTWORTUNG` steht daneben.
 */
export const UEMS_NORMGRENZE =
  'VoltPilot unterstützt Ihr Energiemanagement mit Messung, Kennzahlen und Berichten. Eine Aussage zur Konformität mit einer Norm ist damit nicht verbunden.';

const bewertungZahl = (wert: number, stellen = 0) =>
  wert
    .toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen })
    .replace(/\./g, ' ');

/** Die Satzmuster aus AP-16 §5.7 und R16; Zahlen werden immer im deutschen Format eingesetzt. */
export const UEMS_BEWERTUNG_SAETZE = {
  ranglisteKopf: (monat: string, jahr: number, mengeKwh: number, vorhanden: number, gesamt: number, anteil: number) =>
    `Stromeinsatz ${monat} ${jahr}: ${bewertungZahl(mengeKwh)} kWh aus ${vorhanden} von ${gesamt} Anlagen · ${bewertungZahl(anteil, 1)} % Energieeinsätzen zugeordnet.`,
  restZeile: (mengeKwh: number, anteil: number, anlage: string, anlagenAnteil: number) =>
    `${bewertungZahl(mengeKwh)} kWh (${bewertungZahl(anteil, 1)} %) sind keinem Energieeinsatz zugeordnet — größter Block: ${anlage} (${bewertungZahl(anlagenAnteil, 1)} % der Anlage).`,
  nichtBelastbar: (schwelle: number, anteil: number) =>
    `Der ${bewertungZahl(schwelle)}-%-Block ist nicht belastbar: nur ${bewertungZahl(anteil, 1)} % des Stromeinsatzes sind Energieeinsätzen zugeordnet.`,
  vorlaeufig: (monate: number, benoetigt: number) =>
    `Datengrundlage ${monate} von ${benoetigt} Monaten — vorläufig.`,
  einstufung: (einstufung: string, seit: string, fassung: number, person: string, begruendung: string) =>
    `${einstufung} · seit ${seit} (Fassung ${fassung}) · ${person}: ‚${begruendung}‘`,
  abweichungVorschlag: (einstufung: string, vorschlag: string, anteil: number, begruendung: string) =>
    `${einstufung} — Vorschlag: ${vorschlag} (${bewertungZahl(anteil, 1)} %). Begründung: ‚${begruendung}‘`,
  querschnitt: (prozess: string, medium: string, anteil: number, messstelle: string, mengeKwh: number) =>
    `${prozess} bezieht ${medium}: ${bewertungZahl(anteil)} % von ${messstelle} = ${bewertungZahl(mengeKwh)} kWh — in ${medium} gezählt.`,
  prozessSummeHinweis: (summe: string, summeKennzeichen: string, quelle: string, quelleKennzeichen: string,
    prozess: string, prozessKennzeichen: string, anteil: string | null, verteilung: string | null) =>
    `Hinweis: Die Summe „${summe}“ (${summeKennzeichen}) enthält ${anteil === null ? '' : `${anteil.replace('.', ',')} % von `}${quelle} (${quelleKennzeichen})${verteilung ? ` über Verteilung ${verteilung}` : ''}. ${quelleKennzeichen} gehört zu ${prozess} (${prozessKennzeichen}). Die Bewertung zählt ${prozess} dort.`,
  messbedarf: (kennung: string, wortlaut: string, messstelle: string, hinweis: string) =>
    `Messbedarf ${kennung}: ${wortlaut} — eingelöst durch ${messstelle} (${hinweis}).`,
  messmittel: (name: string, klasse: string, art: string, geprueftAm: string, gueltigBis: string, beleg: string, pruefsumme: string) =>
    `${name}: Klasse ${klasse} (${art}) · geeicht ${geprueftAm}, gültig bis ${gueltigBis} · Beleg: ${beleg} (Prüfsumme ${pruefsumme}).`,
  messmittelOffen: (name: string) => `${name}: Klasse und Prüfung nicht erhoben.`,
  vergleichsquelle: (monat: string, jahr: number, abweichung: number, quelle: string, toleranz: number) =>
    `Vergleich ${monat} ${jahr}: ${bewertungZahl(abweichung, 1)} % Abweichung zur ${quelle} (Toleranz ${bewertungZahl(toleranz)} %) — passt.`,
  befund: (abweichung: number, toleranz: number) =>
    `Abweichung zur Vergleichsquelle ${bewertungZahl(abweichung, 1)} % (Toleranz ${bewertungZahl(toleranz)} %) — bitte prüfen.`,
  stand: (jahr: number, nummer: number, datum: string, ersetzt: number, ersetztAm: string, anlass: string) =>
    `Bewertung ${jahr} · Stand Nr. ${nummer} vom ${datum} (ersetzt Nr. ${ersetzt} vom ${ersetztAm} — Anlass: ${anlass}).`,
  /** IP-25: der erste Stand, ohne Vorgänger. */
  standErster: (jahr: number, nummer: number, datum: string) => `Bewertung ${jahr} · Stand Nr. ${nummer} vom ${datum}.`,
  /** IP-25 (R15): nach einer Kriterien-Änderung, wenn ein Bewertungsstand freigegeben ist. */
  kriterienAnstoss: (nummer: number) =>
    `Bewertungsstand Nr. ${nummer} bekommt einen Anstoß — dort steht bald „Revision nötig — Kriterien-Fassung geändert“.`,
  frist: (nummer: number, datum: string, tage: number) =>
    `Energetische Bewertung: Stand Nr. ${nummer} vom ${datum} · Überprüfung fällig seit ${tage} Tag${tage === 1 ? '' : 'en'}.`,
  /** IP-24: dieselbe Kopfzeile vor und am Frist-Tag (§5.5 Schritt 4). */
  fristAm: (nummer: number, datum: string, faelligAm: string) =>
    `Energetische Bewertung: Stand Nr. ${nummer} vom ${datum} · Überprüfung fällig am ${faelligAm}.`,
  fristHeute: (nummer: number, datum: string) =>
    `Energetische Bewertung: Stand Nr. ${nummer} vom ${datum} · Überprüfung heute fällig.`,
  /** IP-24: die Zahlen des Übersichts-Bausteins am Unternehmen. */
  fristZahlen: (wesentliche: number, offen: number) =>
    `${wesentliche} ${wesentliche === 1 ? 'wesentlicher Energieeinsatz' : 'wesentliche Energieeinsätze'} · ${offen} ${offen === 1 ? 'offener Messbedarf' : 'offene Messbedarfe'}`,
  /** S6: der Hinweis ist ein Satz auf der Fläche, keine Nachricht. */
  fristHinweis: (verantwortliche: string) => `Verantwortlich für die wesentlichen Energieeinsätze: ${verantwortliche}.`,
  fristOhneVerantwortliche: (einsaetze: string) => `Ohne verantwortliche Person: ${einsaetze}.`,
  traegerOhneAnteil: (name: string, traeger: string, menge: number, einheit: string, monat: string, jahr: number, zustand: string) =>
    `${name} (${traeger}): ${bewertungZahl(menge)} ${einheit} im ${monat} ${jahr}, ${zustand} · ohne Anteil — ${traeger} hat keinen gemeinsamen Nenner mit Strom.`,
  leer: () => 'Noch keine Energieeinsätze. Legen Sie fest, welche Prozesse Energie einsetzen — die Rangliste entsteht aus den Messwerten.',
  grenze: () => UEMS_NORMGRENZE,
} as const;

/**
 * Konzept Auswerten a1 §6.7 (Captain-Freigabe 06.10.2026): die energetische Bewertung als Ergebnis-Seite - welche
 * Bereiche wesentlich sind, welche nicht, welche noch ohne Werte; Kriterien in Worten statt Kürzeln. „Bereich“ ist das
 * kurze Kundenwort für den Energieeinsatz; die Kürzel K1 bis K8 bleiben in Bericht, Prüfsumme und Kriterien-Dialog.
 * Glossar: `docs/fachmodell/glossar.md` › Einstufung (Abschnitt „Die Bewertung als Ergebnis“).
 */
export const UEMS_ENERGETISCHE_BEWERTUNG = 'Energetische Bewertung';
export const UEMS_ENERGETISCHE_BEWERTUNG_WORT = 'energetische Bewertung';
export const UEMS_WESENTLICHE_BEREICHE = 'Wesentliche Bereiche';
export const UEMS_NICHT_WESENTLICHE_BEREICHE = 'Nicht wesentlich';
export const UEMS_NOCH_NICHT_EINGESTUFT = 'Noch nicht eingestuft';
export const UEMS_NOCH_OHNE_WERTE = 'Noch ohne Werte';
export const UEMS_WEICHT_VOM_VORSCHLAG_AB = 'weicht vom Vorschlag ab';
export const UEMS_WIE_VOLTPILOT_VORSCHLAEGT = 'Wie VoltPilot vorschlägt';
// „Keinem Bereich zugeordnet“ steht einmal oben bei den Wörtern von Verbrauch, Bewertung und Energiebilanz (§6.1).

/**
 * UEMS AP-17 IP-4 (SP1–SP3) — Kundenwörter der Bezugsbasis. Die Norm-Wörter des Konzepts stehen nur dort und in
 * Verträgen; `copy.test.ts` (Block „Bezugsbasis“) hält sie von den Kundenflächen fern. Ein Urteil gibt es nur
 * bereinigt gegen eine freigegebene Bezugsbasis, mit Band und Bedingung (E8 = A) — nie an einer rohen Zahl (VG3).
 */
export const UEMS_ENERGIELEISTUNGSKENNZAHL = 'Energieleistungskennzahl';
export const UEMS_BEZUGSBASIS = 'Bezugsbasis';
export const UEMS_REFERENZPERIODE = 'Referenzperiode';
export const UEMS_EINFLUSSGROESSE = 'Einflussgröße';
export const UEMS_STATISCHER_FAKTOR = 'statischer Faktor';
export const UEMS_BEREINIGT = 'bereinigt';
export const UEMS_BEREINIGT_UM = (einflussgroesse: string) => `${UEMS_BEREINIGT} um ${einflussgroesse}`;
export const UEMS_ERWARTET = 'erwartet';
export const UEMS_GRUNDLAST = 'Grundlast';
export const UEMS_LEISTUNGSVERGLEICH = 'Leistungsvergleich';

/**
 * UEMS Portfolio-Übersicht (Konzept `data/vp-portfolio-konzept2-p2` §4.2) — die
 * „Leitkennzahl" ist die FÜHRENDE Kennzahl der Unternehmens-Übersicht: die
 * {@link UEMS_ENERGIELEISTUNGSKENNZAHL} mit offenem Energieziel, die das
 * Kachelraster als erste (breite) Kachel anführt. Kein neues Fachobjekt,
 * sondern die Präsentations-Rolle dieser einen Kennzahl im Portfolio-Kopf.
 * Fehlt ein offenes Ziel, führt stattdessen die Datenlage (Satz unten).
 * Glossar: `docs/fachmodell/glossar.md` › Energieleistungskennzahl
 * (Abschnitt „Leitkennzahl").
 */
export const UEMS_LEITKENNZAHL = 'Leitkennzahl';
export const UEMS_LEITKENNZAHL_OHNE_ZIEL_SATZ = `Noch keine ${UEMS_LEITKENNZAHL} gegen ein Ziel hinterlegt.`;

/**
 * Die Urteil-Wörter (U2, U3, SP1). Der Vertragswert `nicht_anwendbar` heißt auf der Kundenfläche „nicht bewertbar“;
 * seinen Grund nennt der Satz daneben (§5.8). Eine rohe Zahl hat kein Urteil und darum kein Wort.
 */
export const UEMS_BEZUGSBASIS_URTEILE = {
  besser: 'besser',
  schlechter: 'schlechter',
  im_rahmen: 'im Rahmen',
  nicht_anwendbar: 'nicht bewertbar',
} as const;

/** AP-17 E9 = C (Z4): die dritte Herkunft einer Einflussgröße — von VoltPilot aus dem Wetter-Archiv bezogen. */
export const UEMS_BEZOGEN = 'bezogen';
export const UEMS_TEMPERATUR_BEZOGEN = 'Temperatur von VoltPilot bezogen (Wetter-Archiv), nicht am Standort gemessen.';
export const UEMS_KOORDINATEN_FEHLEN = 'Koordinaten fehlen';
export const UEMS_KOORDINATEN_FEHLEN_SATZ = (standort: string) =>
  `Für den Standort ${standort} kann VoltPilot kein Wetter beziehen: die ${UEMS_KOORDINATEN_FEHLEN}. Eine Wetterbereinigung über Gradtage ist hier erst möglich, wenn der Standort Koordinaten hat.`;

/**
 * UEMS AP-18 IP-4 (SP1–SP4) — Kundenwörter des Bereichs „Ziele und Maßnahmen“. Die Norm-Wörter (Nichtkonformität,
 * Korrekturmaßnahme, Aktionsplan) stehen nur im Konzept und in Verträgen; `copy.test.ts` (Block „Ziele und
 * Maßnahmen“) hält sie von den Kundenflächen fern; einzige Ausnahme ist das Feld `fachwort` in `begriffe.ts`
 * (Konzept Verbessern v1, Entscheid 14). „Energieziel“, nie „Ziel“ allein — „Ziel: 2,2 kW“ gehört der
 * Steuerung (W6); „Verbesserung“ nur im Wirkungs-Satz mit Bedingung, nie als Beschriftung (W5).
 */
export { UEMS_ZIELE_UND_MASSNAHMEN } from './glossarEinstieg';
export const UEMS_ENERGIEZIEL = 'Energieziel';
export { UEMS_ENERGIEZIELE } from './glossarEinstieg';
export const UEMS_ZIELWERT = 'Zielwert';
export const UEMS_ZIELPERIODE = 'Zielperiode';
export const UEMS_MASSNAHME = 'Maßnahme';
export { UEMS_MASSNAHMEN } from './glossarEinstieg';
export const UEMS_TERMIN = 'Termin';
export const UEMS_UMGESETZT_AM = 'umgesetzt am';
export const UEMS_ABWEICHUNG = 'Abweichung';
export { UEMS_ABWEICHUNGEN } from './glossarEinstieg';
export const UEMS_AUFFAELLIGKEIT = 'Auffälligkeit';
export const UEMS_MESSGRUNDLAGE = 'Messgrundlage';
export const UEMS_AUSGANGSLAGE = 'Ausgangslage';
export const UEMS_ERWARTETE_WIRKUNG = 'erwartete Wirkung';
export const UEMS_BEWERTUNGSMETHODE = 'Bewertungsmethode';
export const UEMS_WIRKUNG = 'Wirkung';
export const UEMS_BEOBACHTET = 'beobachtet';
export const UEMS_BEOBACHTET_NICHT_BELEGT = `${UEMS_BEOBACHTET} — nicht belegt`;
export const UEMS_ZUR_KENNTNIS_GENOMMEN = 'zur Kenntnis genommen';
/** U1–U3: eine Ursache ist immer die Aussage einer Person — nie ein Satz des Systems, nie ein Vokabular. */
export const UEMS_AUSSAGE_VON = 'Aussage von';
export const UEMS_URSACHE_AUSSAGE_VON = `Ursache — ${UEMS_AUSSAGE_VON}`;
/** E2 = A: ohne Messgrundlage kann eine Maßnahme nur „nicht messbar“ bewertet werden. */
export const UEMS_OHNE_MESSGRUNDLAGE = 'ohne Messgrundlage';
export const UEMS_OHNE_MESSGRUNDLAGE_SATZ = `${UEMS_OHNE_MESSGRUNDLAGE} — ${UEMS_WIRKUNG} nicht messbar`;
/** E5 = A: beim Abruf abgeleitet — kein Läufer, keine Nachricht. */
export const UEMS_UEBERFAELLIG_SEIT = (tage: number) => `überfällig seit ${tage} Tag${tage === 1 ? '' : 'en'}`;
/** F1: am Energieziel nach dem Ende der Zielperiode — ebenso beim Abruf abgeleitet. */
export const UEMS_BEWERTUNG_FAELLIG_SEIT = (tage: number) => `Bewertung fällig seit ${tage} Tag${tage === 1 ? '' : 'en'}`;

/** Die geschlossenen Vokabulare (`verbesserung-vectors.json`) in der Kundensicht; `nicht_bewertbar` wie bei AP-17. */
export const UEMS_ENERGIEZIEL_ZUSTAENDE = { offen: 'offen', bewertet: 'bewertet', beendet: 'beendet' } as const;
export const UEMS_ENERGIEZIEL_ERGEBNISSE = {
  erreicht: 'erreicht',
  verfehlt: 'verfehlt',
  nicht_bewertbar: 'nicht bewertbar',
} as const;
export const UEMS_MASSNAHME_ZUSTAENDE = {
  geplant: 'geplant',
  umgesetzt: 'umgesetzt',
  bewertet: 'bewertet',
  verworfen: 'verworfen',
} as const;
/** E6 = A: „belegt“ sagt nur eine Person, als Stand mit Prüfsumme — das System zeigt „beobachtet“. */
export const UEMS_MASSNAHME_ERGEBNISSE = {
  belegt: 'belegt',
  nicht_belegt: 'nicht belegt',
  nicht_messbar: 'nicht messbar',
} as const;
export const UEMS_ABWEICHUNG_ZUSTAENDE = { offen: 'offen', abgeschlossen: 'abgeschlossen' } as const;
export const UEMS_ABWEICHUNG_ERGEBNISSE = {
  massnahme: UEMS_MASSNAHME,
  erklaert: 'erklärt',
  keine_abweichung: 'keine Abweichung',
  nicht_bewertbar: 'nicht bewertbar',
} as const;
export const UEMS_AUFFAELLIGKEIT_ANTWORTEN = {
  abweichung: `${UEMS_ABWEICHUNG} eröffnen`,
  zur_kenntnis: UEMS_ZUR_KENNTNIS_GENOMMEN,
} as const;

/**
 * Konzept Verbessern v1 §7 (Captain-Freigabe 06.10.2026): die Alltagswörter der Flächen. „auf Kurs“ ist der
 * Zwischenstand eines Energieziels (Entscheid 3); „Vorher“ und „gemessen an“ sagen auf den Flächen, was im Fachmodell
 * Ausgangslage und Messgrundlage heißt; „zweite Person“ ist das Vier-Augen-Prinzip; „Einsparung“ ist der Unterschied
 * zwischen erwartetem und gemessenem Verbrauch, nie „Einsparung durch“ eine Maßnahme. Die Normwörter (Aktionsplan,
 * Korrekturmaßnahme, Nichtkonformität, Energieleistungsverbesserung) stehen nur im Feld `fachwort` von `begriffe.ts`,
 * sichtbar in der letzten Zeile von „Was ist …?“ (Entscheid 14), sonst auf keiner Fläche.
 */
export const UEMS_AUF_KURS = 'auf Kurs';
export const UEMS_KNAPP_DAHINTER = 'knapp dahinter';
export const UEMS_NICHT_AUF_KURS = `nicht ${UEMS_AUF_KURS}`;
export const UEMS_VORHER = 'Vorher';
export const UEMS_GEMESSEN_AN = 'gemessen an';
export const UEMS_ZWEITE_PERSON = 'zweite Person';
export const UEMS_EINSPARUNG = 'Einsparung';

/** Gemessenes Δ mit einer Stelle; der Wert einer Person (erwartete Wirkung, Zielwert) so, wie sie ihn gesetzt hat. */
const verbesserungRichtung = (delta: number, stellen: number | null = 1) =>
  `${Math.abs(delta).toLocaleString('de-DE', { minimumFractionDigits: stellen ?? 0, maximumFractionDigits: stellen ?? 1 })} % ${delta < 0 ? 'weniger' : 'mehr'}`;

/**
 * Die Satzmuster aus AP-18 §5.9 (SP4). Jede Zahl mit Richtung trägt ihre Bedingung — Bezugsbasis und x von n
 * Monaten (SP3); ob eine Maßnahme etwas bewirkt hat, sagt eine Person (E6, U3).
 */
export const UEMS_VERBESSERUNG_SAETZE = {
  ursacheAussage: (person: string, datum: string, beleg: string | null, wortlaut: string) =>
    `${UEMS_URSACHE_AUSSAGE_VON} ${person}, ${datum} (${beleg ? `mit ${UEMS_BELEG}: ${beleg}` : 'keine Messung'}): ‚${wortlaut}‘`,
  ohneMessgrundlage: (kennung: string, titel: string, einsatz: string, beispiel: string) =>
    `${kennung} · ${titel} · ${UEMS_OHNE_MESSGRUNDLAGE_SATZ}. Um die ${UEMS_WIRKUNG} zu messen, braucht ${einsatz} eine ${UEMS_ENERGIELEISTUNGSKENNZAHL} (zum Beispiel ${beispiel}).`,
  wirkung: (kennung: string, delta: number, medium: string, zeitraum: string, bewertbar: number, monate: number,
    ausschluesse: string | null, erwartet: number | null) =>
    `${UEMS_WIRKUNG} von ${kennung}, ${UEMS_BEOBACHTET}: ${verbesserungRichtung(delta)} ${medium} als die ${UEMS_BEZUGSBASIS} erwarten lässt (${zeitraum}, ${bewertbar} von ${monate} Monaten${ausschluesse ? `; ${ausschluesse}` : ''})${erwartet === null ? '' : ` — erwartet waren ${verbesserungRichtung(erwartet, null)}`}. Ob die ${UEMS_MASSNAHME} das bewirkt hat, sagt eine Person.`,
  bewertungOffen: () => 'Beobachtet — nicht belegt. Eine Bewertung mit Begründung setzt eine Person.',
  energiezielStand: (kennung: string, name: string, zielwert: number, medium: string, zielperiode: string,
    verantwortlich: string, bewertbar: number, monate: number, delta: number, ausschluesse: string | null,
    basis: string, fassung: number) =>
    `${UEMS_ENERGIEZIEL} ${kennung} · ${name}: ${verbesserungRichtung(zielwert, null)} ${medium} als die ${UEMS_BEZUGSBASIS} erwarten lässt · ${zielperiode} · ${UEMS_VERANTWORTLICH} ${verantwortlich}. Stand nach ${bewertbar} von ${monate} Monaten: ${verbesserungRichtung(delta)}${ausschluesse ? ` (${ausschluesse})` : ''}. ${UEMS_BEZUGSBASIS} ${basis}, Fassung ${fassung}.`,
  ueberfaellig: (kennung: string, zustand: string, termin: string, tage: number, verantwortlich: string) =>
    `${kennung} · ${zustand} · ${UEMS_TERMIN} ${termin} · ${UEMS_UEBERFAELLIG_SEIT(tage)} · ${verantwortlich}.`,
  leer: () =>
    'Noch keine Energieziele, Maßnahmen oder Abweichungen. Sie entstehen aus Ihren Energieleistungskennzahlen: aus einer Auffälligkeit, aus einem Energieziel oder von Hand.',
  /** Konzept „Energiemanagement ohne Fachsprache“ K4: vor dem Leer-Satz steht, wozu der Bereich da ist. */
  wozu: () => 'Energieziele sagen, was Sie erreichen wollen, Maßnahmen, was Sie dafür tun, und Abweichungen, wo es anders lief als erwartet.',
  grenze: () => UEMS_NORMGRENZE,
} as const;

/**
 * UEMS AP-19 IP-3 (SP1–SP5) — Kundenwörter des Bereichs „Energiemanagement“. VoltPilot hält fest, der Kunde
 * entscheidet. Die Norm-Wörter (Nichtkonformität, Korrekturmaßnahme, Managementsystem, konform, zertifiziert …)
 * stehen nur im Konzept und in Verträgen; `copy.test.ts` (Block „Energiemanagement“) hält sie von den Flächen fern.
 * Keine Doppelbelegung (SP3, W6): „Anwendungsbereich“, nicht der „Geltungsbereich“ einer Kennzahl; „Aufgaben im
 * Energiemanagement“, nicht die „zuständige Box“; „Managementbewertung“, nie „Bewertung“ allein. „Fassung“ ist
 * `UEMS_FASSUNG`, „Überprüfung fällig“ ist `UEMS_UEBERPRUEFUNG_FAELLIG` — dieselben Wörter, keine zweite Konstante.
 */
export { UEMS_ENERGIEMANAGEMENT } from './glossarEinstieg';
export const UEMS_VERZEICHNIS = 'Verzeichnis';
export { UEMS_WIEDERVORLAGE } from './glossarEinstieg';
/**
 * Konzept Wiedervorlage w1 (Captain-Freigabe 05.10.2026): der Name bleibt, ein Satz darunter sagt, was er meint. Die
 * Liste ordnet nach Dringlichkeit; „Überfällig“ heißt abgelaufen („fällig“ allein hieße umgangssprachlich „jetzt dran“).
 */
export const UEMS_WIEDERVORLAGE_SATZ = 'Alle Fristen Ihres Energiemanagements';
export const UEMS_UEBERFAELLIG = 'Überfällig';
export const UEMS_KEINE_FRIST_UEBERFAELLIG = 'Keine Frist überfällig';
export const UEMS_NAECHSTE_FRISTEN = 'Nächste Fristen';
export const UEMS_ZULETZT_ERLEDIGT = 'Zuletzt erledigt';
export const UEMS_WOHER_FRISTEN = 'Woher kommen diese Fristen?';

/**
 * Konzept Messen m1 (Captain-Freigabe 05.10.2026): woher die Werte einer Messstelle kommen - die Spalte der Liste, die
 * zwei gleichwertigen Wege einer gemessenen Messstelle im Messstellen-Dialog und das Wort ohne Weg. „Quelle“ bleibt das
 * Fachwort im Aufklapper und in den Dialogen. Der Ableserhythmus ist fest monatlich (AP-09 Z7).
 * Glossar: `docs/fachmodell/glossar.md` › Logische Messstelle (Abschnitt „Woher die Werte kommen“).
 */
export const UEMS_WOHER_DIE_WERTE = 'Woher die Werte kommen';
export const UEMS_WEG_GERAET = 'Automatisch von einem Gerät';
export const UEMS_WEG_ABLESEN = 'Von Hand ablesen';
export const UEMS_NOCH_KEINE_QUELLE = 'noch keine Quelle';
export const UEMS_ABLESERHYTHMUS = 'Ableserhythmus';
/**
 * Konzept Messen m1 §6.4/§6.5 (Messen-Bau m2): die Seite einer Messstelle - EINE Karte „Zuordnung“ mit Ort, „Im
 * Stromnetz“ (Fachwort: elektrische Stellung), Prozess und Kostenstellen; beim Ablesezähler die Kachel „Nächste
 * Ablesung“ und oben genau ein Schritt. Glossar: `docs/fachmodell/glossar.md` › Logische Messstelle (Abschnitt „Seite
 * einer Messstelle“).
 */
export const UEMS_ZUORDNUNG = 'Zuordnung';
export const UEMS_IM_STROMNETZ = 'Im Stromnetz';
export const UEMS_NAECHSTE_ABLESUNG = 'Nächste Ablesung';
export const UEMS_ABLESUNG_EINTRAGEN = 'Ablesung eintragen';
/**
 * Konzept Messen m1 §6.5, Variante 3A (Messen-Bau m2): die Ablese-Runde je Gebäude - „Ablesen ›“ im Kopf der Ortskarte
 * öffnet „Halle 1 ablesen“. Glossar: `docs/fachmodell/glossar.md` › Logische Messstelle (Abschnitt „Ablese-Runde je
 * Gebäude“).
 */
export const UEMS_ABLESEN = 'Ablesen';
/**
 * Konzept Auswerten a1, Entscheid 9 (Messen-Bau m2): ein offener Messbedarf steht unter Messen als geplante Messstelle
 * an seinem Ort, bis jemand die Messstelle einrichtet. Glossar: `docs/fachmodell/glossar.md` › Messbedarf (Abschnitt
 * „Geplante Messstellen unter Messen“).
 */
export const UEMS_GEPLANTE_MESSSTELLE = 'geplante Messstelle';
/** Die Fristen nach den nächsten 30 Tagen bis zwölf Monate nach dem Abruf, nach Monaten (Vertrag 1.1, `spaeter`). */
export const UEMS_JAHRESPLAN = 'Jahresplan';
/**
 * Die Person einer Frist, wenn das Objekt keine nennt: die der „Aufgabe im Energiemanagement“, zu der die Frist gehört
 * („Ines Kaltenbach · laut Aufgabe „Dokumente des Energiemanagements pflegen““).
 */
export const UEMS_LAUT_AUFGABE = 'laut Aufgabe';
export const UEMS_DOKUMENT = 'Dokument';
export { UEMS_DOKUMENTE } from './glossarEinstieg';
export const UEMS_WORTLAUT = 'Wortlaut';
export const UEMS_VERWEIS = 'Verweis';
export const UEMS_GEFUEHRT_IN_IHREM_SYSTEM = 'Geführt in Ihrem System';
export const UEMS_ENERGIEPOLITIK = 'Energiepolitik';
export const UEMS_ANWENDUNGSBEREICH = 'Anwendungsbereich';
export const UEMS_PERSON_IM_ENERGIEMANAGEMENT = 'Person im Energiemanagement';
export const UEMS_AUFGABE_IM_ENERGIEMANAGEMENT = 'Aufgabe im Energiemanagement';
export const UEMS_AUFGABEN_IM_ENERGIEMANAGEMENT = 'Aufgaben im Energiemanagement';
export const UEMS_WER_IST_WOFUER_VERANTWORTLICH = 'Wer ist wofür verantwortlich';
export const UEMS_PERSON = 'Person';
/** Die Person mit der laufenden Aufgabe „Leitung des Unternehmens“ — keine Rolle, kein Konto. */
export const UEMS_LEITUNG = 'Leitung';
/** Zugriffsrolle: unternehmensweit nur ansehen, befristbar (E8 = A). */
export const UEMS_EINSICHT = 'Einsicht';
export const UEMS_INTERNES_AUDIT = 'internes Audit';
export const UEMS_HINWEIS = 'Hinweis';
/** Das Kundenwort einer Nichterfüllung (E9 = A, SP5) — `nichtkonformitaet` steht nur in Vertrag und Code. */
export const UEMS_FESTSTELLUNG = 'Feststellung';
export const UEMS_FESTSTELLUNGEN = 'Feststellungen';
export const UEMS_SOFORTIGE_BEHEBUNG = 'sofortige Behebung';
export const UEMS_AEHNLICHE_FAELLE = 'ähnliche Fälle';
/** Ein Stand Nr. n einer Person an der Feststellung — nicht die Wirkung einer Maßnahme (AP-18). */
export const UEMS_WIRKSAMKEIT = 'Wirksamkeit';
export { UEMS_MANAGEMENTBEWERTUNG } from './glossarEinstieg';
/** Konzept „Energiemanagement ohne Fachsprache“ K4: wozu die Managementbewertung da ist — vor ihrem Leer-Satz. */
export const UEMS_MANAGEMENTBEWERTUNG_WOZU =
  'Die Managementbewertung ist der Rückblick der Leitung: Sie sieht sich die Ergebnisse an und hält fest, was sie beschließt.';
export const UEMS_SITZUNG = 'Sitzung';
export const UEMS_BESCHLUSS = 'Beschluss';
export const UEMS_FOLGE = 'Folge';
/** Die zwei Träger jeder Entscheidung (G2): eine Person, auch ohne Konto · ein Konto. */
export const UEMS_ENTSCHIEDEN_VON = 'entschieden von';
export const UEMS_EINGETRAGEN_VON = 'eingetragen von';
export const UEMS_GEPRUEFT_BLEIBT = 'geprüft, bleibt';
/** Der Knopf dazu, an der Bezugsbasis (AP-17) und am Dokument (DK5): dasselbe Wort, eine Konstante. */
export const UEMS_GEPRUEFT_BLEIBT_KNOPF = 'Geprüft, bleibt';
export const UEMS_BEKANNT_GEMACHT = 'bekannt gemacht';
export const UEMS_NOCH_NICHTS_FESTGEHALTEN = 'Hier ist noch nichts festgehalten.';

/**
 * AP-19 SP4 (W7): der Verantwortungs-Satz steht auf jeder Energiemanagement-Fläche NEBEN dem Grenz-Satz
 * `UEMS_NORMGRENZE`. Der Grenz-Satz bleibt Wort für Wort — er steht in Berichts-Vorlagen und damit in Prüfsummen;
 * der Vorbehalt für AP-20 ist eingelöst: entschieden in AP-20: unverändert (E8 = A).
 */
export const UEMS_VERANTWORTUNG =
  'Inhalte und Entscheidungen Ihres Energiemanagements verantwortet Ihr Unternehmen. VoltPilot hält fest, wer was wann entschieden hat, und beurteilt nicht, ob Ihr Energiemanagement genügt.';

/**
 * Laden bei Bezug im Cockpit (Herzogau 24.09.2026, h4 §7 B2; `ladenBeiBezug.ts`):
 * die kurze Totzeit nach einer Wolkenkante ist kein Fehler und wird so gesagt;
 * ein bewusstes Netz-Laden des Fahrplans nennt seinen Grund.
 */
export { LADEN_BEI_BEZUG_WOLKE } from './glossarEinstieg';
export { LADEN_BEI_BEZUG_FAHRPLAN } from './glossarEinstieg';

/**
 * Konzept „Ein Gerät, ein Eintrag“ (Captain 23.10.2026, GD-5 A; Bau GE-6): der Weg zu einem Gerät heißt am Gerät
 * „Anbindung“, im Anlege-Assistenten ist er der Schritt „Anschluss“; die Kennung DQ-x steht nur klein daneben.
 * „Datenquelle“ bleibt allein beim Anbinden eines Gateways oder Loggers, hinter dem mehrere Geräte antworten.
 * Glossar: `docs/fachmodell/glossar.md` › Datenquelle (Abschnitt „Anbindung statt Datenquelle“).
 */
export const UEMS_ANBINDUNG = 'Anbindung';
export const UEMS_ANSCHLUSS = 'Anschluss';
export const UEMS_GATEWAY_ANBINDEN = 'Gateway oder Logger anbinden';

/**
 * Gerätesuche (Konzept „Geräte suchen“, Captain 30.10.2026, DP-1 C, DP-2 bis DP-7 A): der Knopf heißt „Geräte suchen“,
 * die Sache „Gerätesuche“ (auch im Satz „Update nötig für: Gerätesuche“). Das Filterfeld des Aufbaus trägt darum
 * „Liste durchsuchen“ - zwei Dinge mit einem Namen wären eins zu viel. Die Kachel im Katalog heißt „Im Heimnetz suchen“.
 * Glossar: `docs/fachmodell/glossar.md` › Gerät (Abschnitt „Gerätesuche“).
 */
export { UEMS_GERAETE_SUCHEN } from './glossarEinstieg';
export const UEMS_GERAETESUCHE = 'Gerätesuche';
export const UEMS_IM_HEIMNETZ_SUCHEN = 'Im Heimnetz suchen';
export const UEMS_LISTE_DURCHSUCHEN = 'Liste durchsuchen';

/**
 * Die Gerätegruppen im Aufbau (Konzept „Geräte gruppiert“, Captain 07.11.2026, GR-1 A · GR-2 A · GR-3 A): fünf feste
 * Gruppen in der Reihenfolge des Anlagenkopfs - dieselben Wörter wie Energiefluss und Cockpit. „Bereich“ ist kein
 * Gruppenwort (Ortswort des Unternehmens). Regeln: `aufbauGruppen.ts`.
 * Glossar: `docs/fachmodell/glossar.md` › Gerät (Abschnitt „Gerätegruppen im Aufbau“).
 */
export const AUFBAU_ERZEUGUNG = 'Erzeugung';
export const AUFBAU_SPEICHER = 'Speicher';
export const AUFBAU_NETZ = 'Netz';
export const AUFBAU_VERBRAUCH = 'Verbrauch';
export const AUFBAU_LADEN = 'Laden';

/**
 * **Anlagen-Check** (Bedienkonzept vp-privatkunde-bedienkonzept, BK-4/BK-5/BK-7 = A): die Kachel im Cockpit, die
 * Karte im Verlauf, die eine Zeile ohne Zuordnung und die Karte auf der Geräteseite des Speichers. Wörter der
 * Aussagen in `anlagenCheck.ts`. Glossar: `docs/fachmodell/glossar.md` › Solaranlage (Anlagen-Check),
 * Erzeugung nach Einheiten, Speicher-Bilanz · Vollzyklen, Gesundheit (Speicher).
 */
export const ANLAGEN_CHECK_SOLARANLAGE = 'Solaranlage';
export const ANLAGEN_CHECK_KARTE = 'Erzeugung nach Einheiten';
export const ANLAGEN_CHECK_GANZE_ANLAGE = 'Ganze Anlage';
export const ANLAGEN_CHECK_WIE_ERWARTET = 'liefert wie erwartet';
export const ANLAGEN_CHECK_SPEICHER_BILANZ = 'Speicher-Bilanz';
export const ANLAGEN_CHECK_VOLLZYKLEN = 'Vollzyklen';
export const ANLAGEN_CHECK_GESUNDHEIT = 'Gesundheit';

/**
 * **Was VoltPilot an einer Anlagensteuerung steuern darf** (Koppelbild, PFC200 Stufe 4): je Angebot der Steuerung drei
 * getrennte Zeilen und der Schalt-Test vor der Freigabe. „Stellplatz“ ist das Wort des Vertrags (`koppelbild.md`) und
 * steht nie in der Oberfläche: ein Angebot heißt nach seiner Art („Leistungsgrenze“). Wörter der Zeilen in
 * `koppelStellplaetze.ts`. Glossar: `docs/fachmodell/glossar.md` › Stellplatz, Antwort der Steuerung, Schalt-Test.
 */
export const KOPPEL_STEUERN_DARF = 'Was VoltPilot hier steuern darf';
export const KOPPEL_WUNSCH = 'Von VoltPilot';
export const KOPPEL_QUITTUNG = 'Antwort der Steuerung';
export const KOPPEL_WIRKSAM = 'Gilt gerade';
export const KOPPEL_SCHALT_TEST = 'Schalt-Test';

/**
 * **Ausstattung** einer Anlage (Konzept vp-portal-anlagenarten-konzept, AK-1/AK-2/AK-8 = A): was zur Anlage gehört,
 * als Menge von Arten aus der festen Liste in `ausstattung.ts` (Vertrag `docs/contracts/anlage-ausstattung-v1.md`).
 * Glossar: `docs/fachmodell/glossar.md` › Ausstattung · Angabe · Befund. Die Flächen folgen mit P3–P7.
 */
export const AUSSTATTUNG = 'Ausstattung';

/** Der Zwischenstand im Schritt „Anschluss“: der Weg ist gespeichert, das Gerät entsteht erst am Ende. */
export function anschlussGespeichert(kennzeichen: string, abschluss: string): string {
  return `${UEMS_ANSCHLUSS} gespeichert (Kennung ${kennzeichen}). Das Gerät entsteht erst mit „${abschluss}“.`;
}

// ---------------------------------------------------------------------------
// 3 · Die Suchwörter der Einstellungen
// ---------------------------------------------------------------------------

export interface GlossarEntry {
  /** Stabile Id (Testanker, React-Key). */
  id: string;
  /** Wie die Zeile auf der Seite heißt. */
  label: string;
  /** In welcher Gruppe sie steht. */
  group: SettingsGroupId;
  /**
   * Der kanonische Marktbegriff (Register A), wenn er vom Label abweicht — er
   * wird am Treffer genannt, damit das Fachwort mindestens einmal erreichbar
   * ist (die Regel des Zwei-Register-Modells).
   */
  fachwort?: string;
  /** Wörter, unter denen jemand danach sucht (inkl. der alten Namen). */
  synonyms: string[];
}

/**
 * Die Wörter, unter denen Kunden ihre Einstellungen suchen - Label, Fachwort
 * und Synonyme (auch die ALTEN Namen). Seit die Einstellungs-Seite keine eigene
 * Suche mehr hat (E5 = A), sind sie die Stichworte des Hilfe-Artikels
 * „Begriffe einfach erklärt" (`help/content/probleme.ts`): wer dort
 * „Anlagentyp" oder „Arbeitspreis" sucht, findet weiter die Erklärung.
 */
export const GLOSSAR: GlossarEntry[] = [
  {
    id: 'name',
    label: 'Name der Anlage',
    group: 'anlage',
    synonyms: ['name', 'bezeichnung', 'umbenennen', 'titel'],
  },
  {
    id: 'standort',
    label: 'Standort',
    group: 'anlage',
    synonyms: ['standort', 'adresse', 'karte', 'koordinaten', 'ort', 'wetter', 'gebotszone'],
  },
  {
    id: 'veraeusserungsform',
    label: VERAEUSSERUNGSFORM_LABEL,
    group: 'anlage',
    fachwort: 'Veräußerungsform (§ 21b EEG)',
    synonyms: [
      'veraeusserungsform',
      'anlagentyp',
      'verguetung',
      'einspeiseverguetung',
      'direktvermarktung',
      'eigenverbrauch',
      'wie wird mein strom verguetet',
    ],
  },
  {
    id: 'max-einspeisung',
    label: 'Maximale Einspeiseleistung',
    group: 'anlage',
    fachwort: 'Einspeisegrenze am Netzanschlusspunkt',
    synonyms: ['einspeisegrenze', 'einspeiseleistung', 'netzanschluss', 'kw', 'begrenzung', 'kappung'],
  },
  {
    id: 'stromtarif',
    label: 'Stromtarif',
    group: 'geld',
    fachwort: 'Arbeitspreis bzw. Bezugspreis',
    synonyms: [
      'stromtarif',
      'strompreis',
      'arbeitspreis',
      'bezugspreis',
      'tarif',
      'ct/kwh',
      'cent',
      'boersenpreis',
      'dynamisch',
      'fest',
      'aufschlag',
      'vertriebsaufschlag',
      'preisblatt',
      'netzentgelt',
      'stromsteuer',
      'umlagen',
      'konzessionsabgabe',
      'umsatzsteuer',
      'stromrechnung',
    ],
  },
  {
    id: 'einspeiseverguetung',
    label: 'Einspeisevergütung',
    group: 'geld',
    fachwort: 'feste Einspeisevergütung (EEG)',
    synonyms: [
      'einspeiseverguetung',
      'verguetung',
      'verguetungssatz',
      'einspeisung',
      'eeg',
      'einspeisetarif',
      'volleinspeisung',
      'altanlage',
      'ausgefoerdert',
      'ct/kwh',
    ],
  },
  {
    id: 'anzulegender-wert',
    label: 'Anzulegender Wert',
    group: 'geld',
    fachwort: 'anzulegender Wert (gleitende Marktprämie)',
    synonyms: ['anzulegender wert', 'marktpraemie', 'eeg', 'verguetungssatz', 'direktvermarktung'],
  },
  {
    id: 'netzladen',
    label: 'Netzladen des Speichers',
    group: 'geld',
    fachwort: 'Ausschließlichkeitsprinzip (EEG)',
    synonyms: ['netzladen', 'solarladen', 'arbitrage', 'aus dem netz laden', 'eeg', 'ausschliesslichkeit'],
  },
  {
    id: 'leistungspreis',
    label: 'Leistungspreis',
    group: 'geld',
    fachwort: 'Leistungspreis (€/kW)',
    synonyms: ['leistungspreis', 'lastspitze', 'spitzenlast', 'abrechnungsperiode', 'rlm'],
  },
  {
    id: 'geraet',
    label: 'Mein Gerät',
    group: 'geraet',
    synonyms: ['geraet', 'wechselrichter', 'geraete-id', 'box', 'verbinden', 'hinzufuegen', 'entfernen'],
  },
  {
    id: 'box',
    label: 'Ihre VoltPilot-Box',
    group: 'geraet',
    synonyms: ['box', 'geraeteseite', '8484', 'zaehler', 'erzeuger', 'vorzeichen', 'freigabe', 'kalibrierung'],
  },
  {
    id: 'speicher',
    label: 'Kapazität · Lade-/Entladeleistung',
    group: 'speicher',
    synonyms: ['speicher', 'batterie', 'kapazitaet', 'kwh', 'ladeleistung', 'entladeleistung', 'wirkungsgrad'],
  },
  {
    id: 'speicherschonung',
    label: 'Umgang mit dem Speicher',
    group: 'speicher',
    fachwort: 'Verschleißkosten je bewegter kWh',
    synonyms: ['speicherschonung', 'schonend', 'ausgewogen', 'aggressiv', 'zyklen', 'lebensdauer', 'verschleiss'],
  },
  {
    id: 'lastspitzen-reserve',
    label: 'Lastspitzen-Reserve',
    group: 'speicher',
    synonyms: ['reserve', 'lastspitze', 'notstrom', 'ladestand', 'soc'],
  },
  {
    id: 'mastr',
    label: 'Marktstammdatenregister',
    group: 'registrierung',
    fachwort: 'Marktstammdatenregister (MaStR)',
    synonyms: ['mastr', 'marktstammdaten', 'register', 'see-nummer', 'registrierung', 'bnetza', 'kwp'],
  },
  {
    id: 'app',
    label: 'Als App auf dem Handy',
    group: 'app',
    synonyms: [
      'app',
      'installieren',
      'startbildschirm',
      'homescreen',
      'handy',
      'iphone',
      'android',
      'vollbild',
      'symbol',
      'verknuepfung',
    ],
  },
  {
    id: 'loeschen',
    label: 'Anlage löschen',
    group: 'loeschen',
    synonyms: ['loeschen', 'entfernen', 'kuendigen', 'daten loeschen', 'unumkehrbar'],
  },
];

/**
 * Privatkunde (Bedienkonzept `vp-privatkunde-bedienkonzept` §5) — die Wörter der **Grundlast** (Grundlast, typische
 * Nacht, läuft immer, Hauslast) stehen in `glossarGrundlast.ts`: nur nachgeladene Stücke brauchen sie, und dieses
 * Modul liegt im Einstiegs-Bündel (`test/bundle-smoke.sh`). Nicht die „Grundlast“ der Bezugsbasis
 * ({@link UEMS_GRUNDLAST}). Glossar: `docs/fachmodell/glossar.md` › Grundlast (Privatkunde).
 */

// ---------------------------------------------------------------------------
// 4 · Vergleichen
// ---------------------------------------------------------------------------

/**
 * Normalisiert für den Vergleich: Kleinbuchstaben, Umlaute/ß aufgelöst,
 * Satzzeichen zu Leerzeichen. So findet „Veräußerungsform" auch, wer
 * „veraeusserungsform" oder „Veraeusserungs-Form" tippt.
 */
export function normalizeTerm(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9/]+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Der Netzbetreiber im Verlauf (VOE-314, Variante A) - Fachmodell-Glossar „netzanschluss“
// ---------------------------------------------------------------------------

/** Das Verb: dasselbe Wort wie im Cockpit („begrenzt auf 60 %“); „abgeregelt“ gehört der Fahrplan-Abregelung. */
export const NETZBETREIBER_VERB = 'begrenzt';

/** Die Titelzeile der Spur und der Wochen-/Monatszeile. */
export const NETZBETREIBER_HAT = `Netzbetreiber hat ${NETZBETREIBER_VERB}`;

/** Unter der geschätzten Energie: was die Zahl ist. */
export const NETZBETREIBER_NICHT_ERZEUGT = 'nicht erzeugt';

/** Die Anlage hielt sich an die Vorgabe (Server: bindend). */
export const NETZBETREIBER_ANLAGE_FOLGTE = 'Anlage folgte';

/** Eine strengere Grenze galt schon (Server: nicht bindend). */
export const NETZBETREIBER_ANDERE_GRENZE = 'andere Grenze war strenger';
