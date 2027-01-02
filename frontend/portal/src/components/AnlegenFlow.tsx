import { Recht } from './Recht';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { VpPicker } from './VpPicker';
import type { VpOption } from '../picker/optionen';
import {
  ApiError,
  type ComponentTemplate,
  type Device,
  type GeraetesucheBezug,
  type SiteComponents,
  type SiteComponentTemplate,
  type SiteComponentRow,
} from '../api';
import { api } from '../apiVoll';
import { ConfirmDialog } from './ConfirmDialog';
import { CenteredConfirmDialog } from './CenteredConfirmDialog';
import { SelbstbauAssistent } from './SelbstbauAssistent';
import { LadesaeuleAnbinden } from './LadesaeuleAnbinden';
import { WallboxAnleitungKarte } from './WallboxAnleitungKarte';
import { wallboxModell } from '../wallboxMarken';
import { nurMessen, type AusstattungStand } from '../ausstattungFlaechen';
import { HEBEL_HINWEIS, HEBEL_INTRO, SKALIERUNG_X10, hebel } from '../testHebel';
import { KATEGORIE_SYMBOL, einrichtenUnterzeile, kategorieVon, modellTitel } from '../geraeteKatalog';
import { Abschnitt, Abschnitte, EinrichtenFuss, EinrichtenKopf, EinrichtenSeite, type AbschnittZustand } from './Einrichten';
// Das Bauteil bringt sein Stylesheet SELBST mit (die RegelKarten-Lehre): sich
// auf den Import des Wirts zu verlassen liefert einem zweiten Wirt einen
// ungestylten Fluss.
import './KomponenteAssistent.css';
import './AnlegenFlow.css';
import * as socSchaetzung from '../socSchaetzung';
import {
  bilanzHinweis,
  fehlendeFelder,
  felder,
  initialeVerbindung,
  modellZusatz,
  nameHilfe,
  testErgebnis,
  uebernahmeHinweis,
  istProfilGeraet,
  istWallboxOhneOcpp,
  profilHinweise,
  vergleichAus,
  VERGLEICH_FRAGE,
  VERGLEICH_NEIN_SATZ,
  type ComponentMatch,
  type KomponentenRolle,
  type TemplateField,
  type TestErgebnis,
  type TestOverride,
  type TestZustand,
  type Vergleich,
} from '../komponentenAssistent';
import {
  AUTO_TEST_MS,
  feldGruppen,
  geraeteFuerTyp,
  neueKomponente,
  rollenWahl,
  typFuerTemplate,
  vorhandeneGeraete,
  vorschlagRolle,
  type TypId,
  type VorhandeneGeraete,
} from '../anlegenFlow';
import {
  auswirkungen,
  brauchtVerbindungstest,
  delta,
  istSecret,
  kundenRolle,
  normalisiereFeldEingabe,
  normalisiereSecretEingabe,
  verbindungFuerSpeichern,
} from '../geraeteEdit';
import { registerNavigationBlocker, type BlockedNavigation } from '../navigationBlocker';

function typFuerRolle(rolle: KomponentenRolle): TypId {
  if (rolle === 'consumer') return 'verbraucher';
  if (rolle === 'grid-meter') return 'zaehler';
  return 'wechselrichter';
}

/** Der Weg, auf dem eine BESTEHENDE Zeile bearbeitet wird: ihre Rolle entscheidet. */
function typFuerZeile(row: SiteComponentRow): TypId {
  return typFuerRolle(kundenRolle(row));
}

/**
 * Zählerbaum-Konzept: wie tief ein Zähler im Baum hängt (0 = der Netzanschluss
 * oder ein Unterzähler direkt an der Wurzel) - für die Einrückung im Picker
 * „Wo hängt er?". Bricht einen Kreis ab, statt endlos zu laufen (R6 verhindert
 * ihn serverseitig; hier nur eine Schutzgrenze gegen einen fehlerhaften Stand).
 */
function tiefeZaehler(id: string, alle: readonly SiteComponentRow[]): number {
  let tiefe = 0;
  let cur = alle.find((k) => k.id === id);
  const gesehen = new Set<string>();
  while (cur?.haengtAn && !gesehen.has(cur.id)) {
    gesehen.add(cur.id);
    tiefe += 1;
    cur = alle.find((k) => k.id === cur!.haengtAn);
  }
  return tiefe;
}

/**
 * Der ANLEGE-FLUSS nach dem Gerätekatalog (Konzept „Aufbau und
 * Gerätekatalog", Runde 2, K1–K6 = A).
 *
 * Art und Modell wählt der Kunde im Katalog (`GeraeteKatalog`); hier steht die
 * EINRICHTEN-SEITE: EINE Seite im zentrierten Dialog (am Telefon Vollbild) mit
 * den Abschnitten **Aufgabe** (nur, wo es eine Frage gibt) → **Anschluss**
 * (Pflichtfelder, Experten-Angaben unter „Weitere Angaben") → **Test mit echten
 * Werten** (er läuft VON SELBST, sobald der Anschluss vollständig ist: ehrlicher
 * Befund + Hebel + „Trotzdem fortfahren") → **Name**. Nach dem Speichern sagt
 * der Wirt, was entstanden ist, und springt darauf (`onFertig`).
 *
 * Die Wege ohne Vorlage (Ladesäule, Modbus-Gerät) und die Bearbeitung auf der Geräteseite laufen durch dieselbe Datei.
 *
 * <b>⚠ Die Anlege-SEMANTIK ist unverändert.</b> Dieselben Aufrufe mit denselben
 * Rümpfen (`testComponentConnection` → `matchComponent` → `createComponent`),
 * dieselbe Verbindungstest-Pflicht, dieselbe Übernahme-Entscheidung auf dem
 * SERVER. Was sich ändert, ist die Reihenfolge der Fragen und die Fläche.
 *
 * Diese Datei RENDERT nur; jede Regel kommt aus den reinen `anlegenFlow.ts`,
 * `komponentenAssistent.ts` und `testHebel.ts`.
 */
/** Was der Fluss beim Zurückgehen hergibt: die Verbindungswerte, die je Datenlogger gelten und nicht je Modell. */
export interface AnlegenStand {
  verbindung: Record<string, unknown>;
}

export function AnlegenFlow({
  siteId,
  box,
  boxes,
  vorlage,
  initialTyp,
  bearbeiten,
  inlineBearbeitung = false,
  siteName,
  geraetKennung,
  startTemplate = null,
  startRolle = null,
  wallboxModellId = null,
  ausstattung = null,
  startVerbindung = null,
  onZurueck = null,
  zurueckLabel,
  modellAendern = false,
  startHerkunft = null,
  startFund = null,
  onFertig,
  onClose,
  onSaved,
}: {
  siteId: string;
  /**
   * Die Box dieser Anlage - nur die Ladesäulen-Karte braucht sie: sie kennt
   * ihre eigene Adresse (D5), und daraus entsteht der `ws://`-Endpunkt. Ohne
   * sie nennt der Assistent ehrlich den Weg statt eine Adresse zu behaupten.
   */
  box?: Device;
  /** Alle Boxen der Anlage fuer die ausdrueckliche OCPP-Zielwahl. */
  boxes?: Device[];
  /**
   * Einheitsmodell Stufe 6: aus einer EIGENEN Vorlage ein Gerät machen. Mit
   * ihr startet der Fluss direkt im Eigenbau-Weg, vorbefüllt - die Typ-Wahl
   * wäre dann eine Frage, die der Kunde schon beantwortet hat.
   */
  vorlage?: SiteComponentTemplate | null;
  /**
   * Ein Weg ohne Vorlage aus dem Gerätekatalog: Ladesäule (`ladesaeule`)
   * oder Modbus-Gerät (`eigenbau`). Keine Anlege-Semantik ändert sich dadurch.
   */
  initialTyp?: TypId | null;
  /** Bestehende stabile Komponente: derselbe Assistent, mit ihren Sollwerten. */
  bearbeiten?: SiteComponentRow | null;
  /**
   * Auf der Geräteseite wird eine bestehende Komponente direkt IM SEITENKONTEXT
   * bearbeitet. Der Anlege-Dialog bleibt ausschließlich dem Anlegen und den
   * älteren Einstiegen vorbehalten.
   */
  inlineBearbeitung?: boolean;
  /** Lesbarer Standort und stabile Gerätekennung für die Inline-Identität. */
  siteName?: string;
  geraetKennung?: string | null;
  /**
   * Das im Gerätekatalog gewählte Modell (Konzept „Aufbau und Gerätekatalog"):
   * die Einrichten-Seite öffnet direkt mit ihm - Art und Modell sind beantwortet.
   */
  startTemplate?: ComponentTemplate | null;
  /** Über „Zähler" gewählt: das Gerät misst den Hausanschluss (Netz-Zähler). */
  startRolle?: KomponentenRolle | null;
  /** Im Katalog gewähltes Wallbox-Modell: der Anbinde-Assistent zeigt davor seine Anleitung. */
  wallboxModellId?: string | null;
  /** Reine Messkunden lesen in der Anleitung nichts über Steuern. */
  ausstattung?: AusstattungStand;
  /**
   * Ein bekannter Weg, an dem das Gerät hinzukommt („Gerät an diesem Gateway hinzufügen", GE-5): Adresse, Port und
   * freie Geräte-ID je Feld der Vorlage vorbelegt — der Kunde ändert sie, der Verbindungstest prüft sie wie immer.
   */
  startVerbindung?: Readonly<Record<string, unknown>> | null;
  /**
   * Zurück in den Katalog (Pfeil im Kopf, Hebel „Anderes Modell"). Die Verbindungswerte reisen mit: wer zur Modellwahl
   * der Gerätesuche zurückgeht, behält IP, Seriennummer und was er sonst am Datenlogger getippt hat.
   */
  onZurueck?: ((stand?: AnlegenStand) => void) | null;
  /** Aus der Modellwahl der Gerätesuche geöffnet: der Kopf nennt das Modell und bietet „Modell ändern" an. */
  modellAendern?: boolean;
  /** Wohin der Pfeil zurückführt, wenn nicht in den Katalog (Gerätesuche: „Zurück zur Gerätesuche"). */
  zurueckLabel?: string;
  /**
   * Woher die Vorbelegung stammt, als ein Satz am Anschluss („Aus der Gerätesuche: …"). Gesetzt nur aus der
   * Gerätesuche - dann bittet der Fluss nach dem bestandenen Test zusätzlich, die Richtung am Gerät zu vergleichen.
   */
  startHerkunft?: string | null;
  /**
   * Der Fund, aus dem „Übernehmen" vorbelegt hat (Suche + Schlüssel). Er reist beim Anlegen mit - der Server prüft
   * ihn, schreibt das Protokoll „übernommen" und hält die Herkunft „aus der Gerätesuche vom …" an der Komponente fest.
   */
  startFund?: GeraetesucheBezug | null;
  /** Nach dem Anlegen: was entstanden ist - der Wirt springt darauf und sagt es. */
  onFertig?: (info: { id: string | null; titel: string; uebernommen: boolean; hinweis?: string | null }) => void;
  onClose: () => void;
  onSaved: (result: SiteComponents) => void;
}) {
  const [templates, setTemplates] = useState<ComponentTemplate[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const edit = bearbeiten ?? null;
  // Aus dem Katalog: die Art folgt aus dem Modell - über „Zähler" misst es den Hausanschluss.
  const startTyp: TypId | null = startTemplate
    ? startRolle === 'grid-meter' ? 'zaehler' : typFuerTemplate(startTemplate)
    : null;
  // Die Art steht fest, sobald der Fluss öffnet (Katalog, Weg, Vorlage oder Bearbeiten).
  const [typ] = useState<TypId | null>(
    vorlage ? 'eigenbau' : (edit ? typFuerZeile(edit) : (startTyp ?? initialTyp ?? null)),
  );
  const [rolle, setRolle] = useState<KomponentenRolle | null>(() =>
    edit ? kundenRolle(edit) : startTyp ? vorschlagRolle(startTyp, [], startRolle, startTemplate?.deviceType) : null,
  );
  const [template, setTemplate] = useState<ComponentTemplate | null>(startTemplate);
  const [templateVersion, setTemplateVersion] = useState<number | null>(
    edit?.templateVersion ?? startTemplate?.version ?? null,
  );
  const [verbindung, setVerbindung] = useState<Record<string, unknown>>(
    () => (edit ? { ...(edit.connection ?? {}) } : startTemplate ? initialeVerbindung(startTemplate, startVerbindung) : {}),
  );
  const [erweitertOffen, setErweitertOffen] = useState(false);
  // Wer „Nein“ geantwortet hat, kommt zum Klären zurück: die Frage steht dann offen und im Blick.
  const [vergleichZuKlaeren] = useState(() => vergleichAus(edit?.connection) === 'nein');
  const [technikOffen, setTechnikOffen] = useState(vergleichZuKlaeren);
  const [testZustand, setTestZustand] = useState<TestZustand>('ungeprueft');
  const [testText, setTestText] = useState<TestErgebnis | null>(null);
  /** Die Antwort auf den Vergleich mit der Geräteanzeige; nur Geräteprofile stellen die Frage. */
  const [vergleich, setVergleich] = useState<Vergleich | null>(() => vergleichAus(edit?.connection));
  /**
   * Der abgenickte Kanal („Trotzdem fortfahren (nur Lesen)"). Er reist beim
   * Speichern mit und NENNT den Kanal - der Server prüft, dass genau dieser
   * auch der fehlende war.
   */
  const [ohneKanal, setOhneKanal] = useState<TestOverride | null>(null);
  const [fragOhneKanal, setFragOhneKanal] = useState(false);
  /**
   * Die zwei Eckpunkte des Speichers für die Ladestand-SCHÄTZUNG. Sie leben
   * bewusst HIER - im Ausweg-Bereich, der nur bei „das BMS meldet nichts"
   * erscheint - und nicht als reguläres Verbindungsfeld: eine Anlage mit
   * funktionierendem BMS soll gar nicht erst auf die Idee kommen (dieselbe
   * Zurückhaltung, aus der `allow_missing_soc` kein `:8484`-Feld hat).
   */
  const [socVolt, setSocVolt] = useState(socSchaetzung.leereEingabe());
  /**
   * ⚠ Ob die Schätzung ANGEBOTEN wird, hängt am Befund - und den entwertet jede
   * Eingabe, denn die Eckpunkte gehören zur Verbindung. Ohne dieses eigene
   * Merkmal verschwänden die Felder beim ersten Tastendruck. Es hält also die
   * FRAGE fest („diese Anlage meldet keinen Ladestand"), nicht die Antwort -
   * deshalb wird es nur mit dem Formular zurückgesetzt, nie durch einen Test.
   */
  const [socAngeboten, setSocAngeboten] = useState(false);
  const [name, setName] = useState(edit?.label ?? '');
  const [kwp, setKwp] = useState(edit?.capacityKwp == null ? '' : String(edit.capacityKwp));
  const [speichern, setSpeichern] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  // Die Geräte, die die Anlage schon hat (nur ANGEBUNDENE Zeilen, `vorhandeneGeraete`) - als
  // Rollen für die Aufgabe-Frage und mit Namen, damit eine Sperre das Gerät nennt.
  const [vorhandene, setVorhandene] = useState<string[]>([]);
  const [vorhandeneNamen, setVorhandeneNamen] = useState<VorhandeneGeraete['namen']>({});
  const [vorherigeIds, setVorherigeIds] = useState<{ id: string }[]>([]);
  /**
   * Zählerbaum-Konzept (E1 A, Bericht §4.3): die Komponenten der Anlage, aus
   * denen „Wo hängt er?" seine Auswahl baut - dieselbe Antwort wie `vorhandene`
   * oben, nur ungekürzt (Rolle, Typ, `haengtAn`), weil der Baum sie braucht.
   */
  const [komponenten, setKomponenten] = useState<SiteComponentRow[]>([]);
  /** „Wo hängt er?": die gewählte Eltern-Komponente, `null` = die Wurzel (der Netzanschluss). */
  const [haengtAn, setHaengtAn] = useState<string | null>(null);
  const [haengtAnBeruehrt, setHaengtAnBeruehrt] = useState(false);
  /** Die Komponente, die gerade entstanden ist - BELEGT, nie geraten. */
  /**
   * Die vorhandene Komponente, die dieses Gerät übernimmt - VOM SERVER, nie
   * hier abgeleitet (Alias-Kontinuität). `null` = es entsteht eine neue.
   */
  const [uebernahme, setUebernahme] = useState<ComponentMatch | null>(null);
  const [fragVerwerfen, setFragVerwerfen] = useState(false);
  const [fragRollenwechsel, setFragRollenwechsel] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<BlockedNavigation | null>(null);

  useEffect(() => {
    let alive = true;
    api.componentTemplates().then(async (list) => {
      if (!alive) return;
      if (!edit?.templateRef || list.some((item) => item.templateRef === edit.templateRef)) {
        setTemplates(list);
        return;
      }
      try {
        const current = await api.componentTemplate(edit.templateRef);
        if (alive) setTemplates([...list, current]);
      } catch {
        if (alive) {
          setTemplates(list);
          setLadeFehler('Die bisherige Gerätevorlage konnte nicht geladen werden. Die gespeicherte Fassung bleibt aktiv.');
        }
      }
    }).catch(() => alive && setLadeFehler('Die Geräte-Auswahl konnte nicht geladen werden.'));
    api
      .siteComponents(siteId)
      .then((c) => {
        if (!alive) return;
        const { rollen, namen } = vorhandeneGeraete(c.components, edit?.id);
        setVorhandene(rollen);
        setVorhandeneNamen(namen);
        setKomponenten(c.components);
        if (startTyp && !edit) {
          setRolle((aktuell) => {
            const wahlen = rollenWahl(startTyp, rollen, {}, startTemplate?.deviceType);
            const bleibtGueltig = wahlen.some((wahl) => wahl.rolle === aktuell && wahl.verfuegbar);
            // ⚠ Nur ein AUTOMATISCHER Vorschlag wird nachgeführt: hat die Anlage
            // schon einen Hauptwechselrichter, meint der Kunde fast immer einen
            // weiteren Erzeuger (`vorschlagRolle`).
            const vorschlag = vorschlagRolle(startTyp, rollen, startRolle, startTemplate?.deviceType);
            return bleibtGueltig && (aktuell === startRolle || wahlen.length === 1) ? aktuell : vorschlag;
          });
        }
        setVorherigeIds(c.components.map((r) => ({ id: r.id })));
      })
      .catch(() => {
        /* Die Rollen-Vorprüfung ist Komfort; der Server prüft ohnehin. */
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.id, siteId]);

  useEffect(() => {
    if (!edit || !templates || template) return;
    const found = templates.find((t) => t.templateRef === edit.templateRef) ?? null;
    if (!found) {
      setLadeFehler('Die bisherige Gerätevorlage ist nicht mehr auswählbar. Die gespeicherte Fassung bleibt aktiv.');
      return;
    }
    setTemplate(found);
    setTemplateVersion(edit.templateVersion ?? found.version);
  }, [edit, template, templates]);

  const alle = useMemo(() => templates ?? [], [templates]);
  const auswahl = useMemo(
    () => (typ ? geraeteFuerTyp(alle, typ) : { templates: [], erweitert: false }),
    [alle, typ],
  );
  const rollen = typ ? rollenWahl(typ, vorhandene, vorhandeneNamen, template?.deviceType) : [];

  /**
   * Zählerbaum-Konzept (E1 A, Bericht §4.3): „Wo hängt er?" nur für einen
   * NEUEN Unterzähler - ein Netz-Zähler hängt nie irgendwo (R6
   * `wurzel_haengt_nirgends`), ein Umhängen ist der eigene Weg im Gerätemenü.
   */
  const zeigeWoHaengtEr = !edit && typ === 'zaehler' && rolle === 'consumer';
  const zaehlerAuswahl = useMemo(
    () =>
      komponenten.filter((k) => k.role === 'grid-meter' || k.entityType === 'sub-meter'),
    [komponenten],
  );
  const netzanschluss = zaehlerAuswahl.find((k) => k.role === 'grid-meter') ?? null;
  // Vorbelegung: der Netzanschluss, solange der Kunde noch nicht selbst gewählt hat
  // (Bericht: „nie aus Messwerten geraten" - hier ist noch nicht einmal eine
  // Komponente angelegt, also bleibt nur die Wurzel als ehrliche Vorgabe).
  useEffect(() => {
    if (zeigeWoHaengtEr && !haengtAnBeruehrt && netzanschluss) setHaengtAn(netzanschluss.id);
  }, [zeigeWoHaengtEr, haengtAnBeruehrt, netzanschluss]);

  /**
   * Die Picker-Zeilen: EINE Zeile je Modell, gruppiert nach Marke. Die
   * Nebenzeile ist `modellZusatz` (Leistung · Bauart · Anbindung), Familie und
   * Modellcode reisen als unsichtbare Stichwörter mit - so findet die Suche
   * „SG02" auch dort, wo es im Namen gar nicht steht.
   */
  const modellOptionen = useMemo<VpOption[]>(
    () =>
      auswahl.templates.map((t) => ({
        value: t.templateRef,
        label: t.modelLabel,
        sub: modellZusatz(t) || null,
        group: t.brand,
        disabled: Boolean(edit && t.templateRef === edit.templateRef && t.supersededBy),
        disabledHint: edit && t.templateRef === edit.templateRef && t.supersededBy
          ? 'Bisherige Vorlage – bleibt für dieses Gerät aktiv.'
          : null,
        keywords: [t.model, t.family ?? '', t.familyLabel ?? '', t.communicationLabel ?? ''].join(
          ' ',
        ),
      })),
    [auswahl.templates],
  );
  const modellGruppen = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of auswahl.templates) if (!seen.has(t.brand)) seen.set(t.brand, t.brandLabel);
    return [...seen.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'de'));
  }, [auswahl.templates]);

  const fields = felder(template);
  const gruppen = feldGruppen<TemplateField>(fields);
  const kwpWert = kwp.trim() === '' ? null : Number(kwp);
  const kwpUngueltig = rolle === 'pv-generation'
    && kwpWert !== null
    && (!Number.isFinite(kwpWert) || kwpWert <= 0);
  const testNoetig = edit
    ? brauchtVerbindungstest(edit, template, templateVersion, verbindung)
    : true;
  const fehlend = edit && !testNoetig ? [] : fehlendeFelder(template, verbindung);
  const aenderungen = edit && template && rolle
    ? delta(edit, template, templateVersion, rolle, name, verbindung, kwp)
    : [];
  const einfachGeaendert = Boolean(edit && (
    (edit.label?.trim() || '') !== name.trim()
    || kundenRolle(edit) !== rolle
    || (edit.capacityKwp ?? null) !== kwpWert
  ));
  const vergleichGeaendert = Boolean(edit && vergleich !== vergleichAus(edit.connection));
  const hatAenderungen = Boolean(edit && (aenderungen.length > 0 || einfachGeaendert || vergleichGeaendert));
  // Gefragt wird bei einer neuen Baureihe und solange ein „Nein“ offen ist.
  const vergleichFragen = istProfilGeraet(template) && (template?.neu === true || vergleichAus(edit?.connection) === 'nein');
  const vergleichOffen = vergleichFragen && template?.neu === true && testNoetig && vergleich === null;
  // Beim Bearbeiten ohne neuen Test gibt es sonst nichts zu vergleichen.
  const vergleichLesen = Boolean(edit && inlineBearbeitung && technikOffen && vergleichFragen && !testNoetig);
  const rollenwechsel = aenderungen.some((row) => row.feld === 'Elektrische Rolle');
  const technischeAenderung = aenderungen.some((row) => ![
    'Anzeigename', 'Nennleistung', 'Elektrische Rolle',
  ].includes(row.feld));
  const editorBusy = speichern || testZustand === 'laeuft';
  // ⚠ Die HEBEL entstehen aus BELEGEN (Server-Fehlerklasse + Befund) und aus
  // dem, was die Vorlage strukturell hergibt - nie aus einer eigenen Diagnose
  // der gelesenen Zahlen. Die ganze Regel liegt rein in `testHebel.ts`.
  const hebelListe = hebel({ ergebnis: testText, template, templates, verbindung });

  useEffect(() => {
    if (vergleichLesen && testZustand === 'ungeprueft') void testen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vergleichLesen]);

  /*
   * Inline heißt: dieselbe ROUTE bleibt sichtbar. Normale Link-Navigation und
   * ein echtes Neuladen dürfen geänderte Eingaben trotzdem nicht lautlos
   * verlieren. Der Link wird erst nach der bewussten Verwerfen-Bestätigung
   * ausgeführt; Browser-Schließen nutzt den nativen Schutzdialog.
   */
  useEffect(() => {
    if (!inlineBearbeitung || !hatAenderungen) return undefined;
    const vorVerlassen = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const unregister = registerNavigationBlocker((navigation) => {
      if (speichern) return;
      setPendingNavigation(navigation);
      setFragVerwerfen(true);
    });
    window.addEventListener('beforeunload', vorVerlassen);
    return () => {
      unregister();
      window.removeEventListener('beforeunload', vorVerlassen);
    };
  }, [hatAenderungen, inlineBearbeitung, speichern]);

  /**
   * Der Test läuft im Schritt „Verbinden" VON SELBST, sobald alle Pflichtfelder
   * stehen (E4) - ohne einen Knopf davor, der nur eine zweite Hürde vor
   * derselben Handlung wäre. Während getippt wird, wartet er, bis die Eingabe
   * ruht (`AUTO_TEST_MS`); wer das Feld verlässt, stößt ihn sofort an. So
   * prüft nicht jeder Tastendruck die Box. „Erneut testen" bleibt für den
   * zweiten Anlauf.
   */
  const laeuft = useRef(false);
  /** Jeder Lauf trägt eine Nummer; ein Ergebnis zu einer ÄLTEREN Eingabe verfällt. */
  const testLauf = useRef(0);
  const letzteEingabe = useRef(0);
  const [anstoss, setAnstoss] = useState(0);
  useEffect(() => {
    // Auf der Einrichten-Seite läuft er, sobald alles dasteht; die Bearbeitung
    // auf der Geräteseite prüft ausdrücklich per Knopf.
    if (inlineBearbeitung || typ === 'eigenbau' || typ === 'ladesaeule')
      return;
    if (!template || !testNoetig || testZustand !== 'ungeprueft' || laeuft.current) return;
    if (fehlend.length > 0) return;
    const seitEingabe = Date.now() - letzteEingabe.current;
    const t = window.setTimeout(() => void testen(), Math.max(0, AUTO_TEST_MS - seitEingabe));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, testNoetig, testZustand, typ, fehlend.length, verbindung, anstoss]);

  /** Ein Feld verlassen = fertig getippt: der Test darf sofort laufen. */
  function feldVerlassen() {
    letzteEingabe.current = 0;
    setAnstoss((n) => n + 1);
  }

  function waehleTemplate(ref: string) {
    const t = auswahl.templates.find((x) => x.templateRef === ref);
    if (!t) return;
    if (template?.templateRef === t.templateRef) return;
    setTemplate(t);
    setTemplateVersion(t.version);
    const istBisherige = edit?.templateRef === t.templateRef;
    setVerbindung(istBisherige ? { ...(edit.connection ?? {}) } : initialeVerbindung(t, startVerbindung));
    setSocVolt(socSchaetzung.leereEingabe());
    setSocAngeboten(false);
    // ⚠ NICHT mit dem Modellnamen vorbefüllen (Alias-Kontinuität, Live-Fall
    // Herzogau 20.08.2026): ein vorbefülltes Feld wird mitgeschickt und
    // überschreibt beim Übernehmen den Namen, den der Kunde vergeben hat.
    if (!edit) setName('');
    setUebernahme(null);
    setTestZustand('ungeprueft');
    setTestText(null);
    setOhneKanal(null);
    setVergleich(istBisherige ? vergleichAus(edit.connection) : null);
  }

  /**
   * Die Eckpunkte gehören IN die Verbindung: sie reisen zur Box, und der Beleg
   * des Verbindungstests keyt auf die ganze Verbindung. Deshalb entwerten sie
   * den Test wie jedes andere Feld - was hier kein Reibungspunkt ist, sondern
   * der Weg: erst der erneute Test zeigt, was aus DIESEN Werten geschätzt wird.
   */
  function setzeSocVolt(next: socSchaetzung.SocVoltageEingabe) {
    setSocVolt(next);
    const wert = socSchaetzung.verbindungsWert(next);
    setVerbindung((v) => {
      const out = { ...v };
      if (wert) out[socSchaetzung.SOC_VOLTAGE_KEY] = wert;
      else delete out[socSchaetzung.SOC_VOLTAGE_KEY];
      return out;
    });
    letzteEingabe.current = Date.now();
    testLauf.current += 1;
    laeuft.current = false;
    setTestZustand('ungeprueft');
    setTestText(null);
    setOhneKanal(null);
  }

  function setzeFeld(field: TemplateField, value: unknown) {
    // Erst auf den Typ des Schemas ("01" → 1), dann die Geheimnis-Regel.
    const normalized = normalisiereSecretEingabe(
      field,
      normalisiereFeldEingabe(field, value),
      edit?.connection?.[field.key],
    );
    setVerbindung((v) => ({ ...v, [field.key]: normalized }));
    // Jede Änderung entwertet den Beleg - genau das ist der Sinn der Pflicht.
    // Auch ein Lauf, der gerade noch unterwegs ist, gilt der ALTEN Eingabe.
    letzteEingabe.current = Date.now();
    testLauf.current += 1;
    laeuft.current = false;
    setTestZustand('ungeprueft');
    setTestText(null);
    // ... und damit auch die Ausnahme: sie galt GENAU dieser Verbindung.
    setOhneKanal(null);
    // ⚠ Und den ÜBERNAHME-Vorschlag: eine andere Adresse ist ein anderes Gerät.
    setUebernahme(null);
  }

  /**
   * Ein Hebel-Klick. ⚠ Er ÄNDERT so wenig wie möglich: die Adress-Hebel
   * springen ihr Feld nur AN (der Mensch weiß, was dort stehen muss, VoltPilot
   * nicht), und nur die Skalierung setzt wirklich einen Wert - sie hat genau
   * eine sinnvolle Alternative.
   */
  function hebelKlick(h: { id: string; feld: string | null }) {
    if (h.id === 'modell') {
      if (inlineBearbeitung) {
        setTechnikOffen(true);
        window.setTimeout(() => document.getElementById('anlegen-modell')?.focus(), 0);
        return;
      }
      // Zurück in den Katalog: dort steht die Modellwahl.
      onZurueck?.({ verbindung });
      return;
    }
    if (!h.feld) return;
    if (h.id === 'skalierung') {
      const f = fields.find((x) => x.key === h.feld);
      if (f) setzeFeld(f, SKALIERUNG_X10);
    }
    // ⚠ Das Feld liegt eine Ebene zurück - und womöglich unter „Erweitert".
    // Ein Sprung ins Eingeklappte wäre ein Klick ins Unsichtbare.
    if (inlineBearbeitung) setTechnikOffen(true);
    if (gruppen.erweitert.some((f) => f.key === h.feld)) setErweitertOffen(true);
    window.setTimeout(() => {
      const el = document.getElementById(`anlegen-${h.feld}`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: 'center' });
        el.focus();
      }
    }, 0);
  }

  async function testen() {
    if (!template) return;
    const lauf = ++testLauf.current;
    laeuft.current = true;
    setTestZustand('laeuft');
    setTestText(null);
    // Ein neuer Lauf beantwortet die Frage neu - eine Ausnahme aus dem vorigen
    // gilt nicht weiter.
    setOhneKanal(null);
    // Neue Werte brauchen eine neue Antwort; beim Bearbeiten bleibt die gegebene stehen, bis sie geändert wird.
    if (!edit) setVergleich(null);
    try {
      const antwort = await api.testComponentConnection(siteId, {
        deviceId: box?.id,
        templateRef: template.templateRef,
        templateVersion: templateVersion ?? undefined,
        role: rolle ?? undefined,
        connection: verbindungFuerSpeichern(template, verbindung),
        entityId: edit?.id,
      });
      if (lauf !== testLauf.current) return;
      const ergebnis = testErgebnis(antwort, istProfilGeraet(template), istWallboxOhneOcpp(template));
      setTestText(ergebnis);
      setTestZustand(ergebnis.zustand);
      if (ergebnis.override?.channel === 'soc_pct') setSocAngeboten(true);
      if (ergebnis.zustand === 'bestanden') void frageUebernahme();
    } catch (e) {
      if (lauf !== testLauf.current) return;
      setTestZustand('fehlgeschlagen');
      setTestText({
        zustand: 'fehlgeschlagen',
        text: e instanceof ApiError ? e.message : 'Die Prüfung ist fehlgeschlagen.',
        messwerte: [],
      });
    } finally {
      if (lauf === testLauf.current) laeuft.current = false;
    }
  }

  /**
   * Fragen, ob dieses Gerät schon eine Komponente hat - sobald die Verbindung
   * BELEGT steht (nach dem bestandenen Test). Fehlschlag = kein Vorschlag
   * (fail-soft): ein älteres Backend kennt die Route nicht, und ohne Vorschlag
   * verhält sich der Fluss exakt wie vorher.
   */
  async function frageUebernahme() {
    if (!template || !rolle) return;
    try {
      const hit = await api.matchComponent(siteId, {
        templateRef: template.templateRef,
        role: rolle,
        connection: verbindungFuerSpeichern(template, verbindung),
      });
      setUebernahme(hit ?? null);
    } catch {
      setUebernahme(null);
    }
  }

  async function anlegen() {
    if (!template || !rolle || speichern) return;
    if (kwpUngueltig) {
      setFehler('Geben Sie eine gültige Leistung größer als 0 kWp ein.');
      if (inlineBearbeitung) fokussiere('anlegen-kwp');
      return;
    }
    setSpeichern(true);
    setFehler(null);
    try {
      const verbindungNeu = verbindungFuerSpeichern(template, verbindung);
      const body = {
        templateRef: template.templateRef,
        templateVersion: templateVersion ?? undefined,
        label: edit ? name.trim() : (name.trim() || undefined),
        role: rolle,
        connection: istProfilGeraet(template) && vergleich ? { ...verbindungNeu, vergleich } : verbindungNeu,
        capacityKwp: rolle === 'pv-generation' && kwpWert !== null ? kwpWert : undefined,
        acceptMissingChannel: ohneKanal?.channel,
        expectedRevision: edit?.definitionVersion,
        effectiveAt: edit ? new Date().toISOString() : undefined,
        geraetesuche: !edit && startFund ? startFund : undefined,
        // „an der Wurzel" (Netzanschluss-Rolle, oder kein Ziel gewählt) schreibt
        // ausdrücklich KEINE Zuordnung - das ist die Vorgabe des Berichts, nicht
        // ein unvollständiges Formular.
        haengtAn: zeigeWoHaengtEr && haengtAn !== netzanschluss?.id ? haengtAn : undefined,
      };
      const result = edit
        ? await api.updateComponent(siteId, edit.id, body)
        : await api.createComponent(siteId, body);
      const neu = edit?.id ?? neueKomponente(vorherigeIds, result.components, uebernahme?.entityId);
      if (!edit) {
        onSaved(result);
        onFertig?.({
          id: neu,
          titel: name.trim() || uebernahme?.label?.trim() || template.modelLabel,
          uebernommen: Boolean(uebernahme),
        });
        onClose();
        return;
      }
      setVorherigeIds(result.components.map((r) => ({ id: r.id })));
      const danach = vorhandeneGeraete(result.components, edit?.id);
      setVorhandene(danach.rollen);
      setVorhandeneNamen(danach.namen);
      onSaved(result);
    } catch (e) {
      setFehler(e instanceof ApiError
        ? e.message
        : typeof navigator !== 'undefined' && !navigator.onLine
          ? 'Keine Verbindung. Ihre Eingaben bleiben erhalten — versuchen Sie es wieder, sobald Sie online sind.'
          : 'Speichern ist fehlgeschlagen. Ihre Eingaben bleiben erhalten; versuchen Sie es erneut.');
    } finally {
      setSpeichern(false);
    }
  }

  function fokussiere(id: string) {
    window.setTimeout(() => {
      const ziel = document.getElementById(id);
      ziel?.scrollIntoView({ block: 'center' });
      ziel?.focus();
    }, 0);
  }

  const vergleichRef = useRef<HTMLDivElement | null>(null);
  // Stabil, damit nur das erste Erscheinen der Frage scrollt und nicht jede Eingabe.
  const zeigeVergleich = useCallback((el: HTMLDivElement | null) => {
    vergleichRef.current = el;
    if (el && vergleichZuKlaeren) el.scrollIntoView?.({ block: 'center' });
  }, [vergleichZuKlaeren]);
  // Die gelesenen Werte schieben die Frage sonst unter die Speicherleiste.
  useEffect(() => {
    if (vergleichZuKlaeren && testZustand === 'bestanden') vergleichRef.current?.scrollIntoView?.({ block: 'center' });
  }, [vergleichZuKlaeren, testZustand]);

  const vergleichFrage = vergleichFragen && template ? (
    <div ref={zeigeVergleich} className="vp-assist-vergleich" role="group" aria-label={VERGLEICH_FRAGE}>
      <strong>{VERGLEICH_FRAGE}</strong>
      {template.neu && <p>{template.modelLabel} ist neu bei VoltPilot. Ihre Antwort hilft allen mit diesem Gerät.</p>}
      <div>
        {([['ja', 'Ja, stimmt'], ['nein', 'Nein']] as const).map(([wert, wort]) => (
          <Recht key={wert} aktion="geraet.einrichten">
            <Button
              variant={vergleich === wert ? 'primary' : 'outline'}
              size="sm"
              aria-pressed={vergleich === wert}
              onClick={() => setVergleich(wert)}
              disabled={speichern}
            >
              {wort}
            </Button>
          </Recht>
        ))}
      </div>
      {vergleich === 'nein' && <p role="status">{VERGLEICH_NEIN_SATZ}</p>}
    </div>
  ) : null;

  /** Der Inline-Speicherweg erklärt jede Sperre an der betroffenen Stelle. */
  function inlineSpeichern() {
    if (speichern) return;
    setFehler(null);
    if (!template || !rolle) {
      setFehler('Die Gerätevorlage wird noch geladen oder ist nicht mehr verfügbar. Ihre Eingaben bleiben erhalten.');
      return;
    }
    if (kwpUngueltig) {
      setFehler('Geben Sie eine gültige Leistung größer als 0 kWp ein.');
      fokussiere('anlegen-kwp');
      return;
    }
    if (fehlend.length > 0) {
      setTechnikOffen(true);
      setFehler(`Für die Verbindung fehlt noch: ${fehlend.map((field) => field.label).join(', ')}.`);
      fokussiere(`anlegen-${fehlend[0].key}`);
      return;
    }
    if (testNoetig && testZustand !== 'bestanden' && !ohneKanal) {
      setTechnikOffen(true);
      setFehler('Prüfen Sie die geänderte Verbindung, bevor Sie speichern.');
      fokussiere('geraet-edit-test');
      return;
    }
    if (vergleichOffen) {
      setTechnikOffen(true);
      setFehler('Bitte vergleichen Sie zuerst die Werte mit der Anzeige am Gerät.');
      return;
    }
    if (rollenwechsel) {
      setFragRollenwechsel(true);
      return;
    }
    void anlegen();
  }

  function inlineSchliessen() {
    if (speichern) return;
    setPendingNavigation(null);
    if (hatAenderungen) setFragVerwerfen(true);
    else onClose();
  }

  function verwerfen() {
    if (speichern) return;
    const navigation = pendingNavigation;
    setFragVerwerfen(false);
    setPendingNavigation(null);
    onClose();
    if (navigation) window.setTimeout(navigation.resume, 0);
  }

  /*
   * BESTEHENDES Gerät auf seiner EIGENEN Seite: kein Portal, kein Scrim, keine
   * künstliche Schrittzahl. Die seltene Technik bleibt vollständig erhalten,
   * wird aber erst auf Wunsch sichtbar. Alle Zustands- und Speicherregeln oben
   * sind dieselben wie im bisherigen Assistenten.
   */
  if (edit && inlineBearbeitung) {
    const modell = template
      ? `${template.brandLabel} ${template.modelLabel}`.trim()
      : [edit.brand, edit.model].filter(Boolean).join(' ') || 'Technische Angaben werden geladen';
    const technikText = [modell, template?.communicationLabel ?? edit.communication]
      .filter(Boolean).join(' · ');
    const nurName = aenderungen.length === 1 && aenderungen[0].feld === 'Anzeigename';

    return (
      <section className="vp-geraet-edit" data-testid="geraet-bearbeiten" aria-busy={speichern}>
        <header className="vp-geraet-edit-head">
          <div>
            <p className="vp-geraet-edit-eyebrow">Bearbeitungsmodus</p>
            <h1>{edit.label?.trim() || modell || 'Gerät'} bearbeiten</h1>
            <p>Allgemeine Angaben können Sie direkt speichern. Technische Änderungen werden vorher geprüft.</p>
          </div>
          <span className="vp-pill vp-pill-info">Fassung {edit.definitionVersion}</span>
        </header>

        {ladeFehler && <p className="vp-assist-error" role="alert">{ladeFehler}</p>}

        <div className="vp-geraet-edit-grid">
          <section className="vp-geraet-edit-card" aria-labelledby="geraet-edit-allgemein">
            <div className="vp-geraet-edit-cardhead">
              <div>
                <h2 id="geraet-edit-allgemein">Allgemeine Angaben</h2>
                <p>Diese Angaben benötigen keinen Verbindungstest.</p>
              </div>
            </div>
            <div className="vp-assist-field">
              <label htmlFor="anlegen-name">Anzeigename</label>
              <Input
                id="anlegen-name"
                value={name}
                placeholder={template?.modelLabel ?? edit.model ?? 'Gerät'}
                onChange={(event) => setName(event.target.value)}
                disabled={editorBusy}
                autoFocus
              />
              <p className="vp-assist-help">So erscheint das Gerät in Ihrer Anlage.</p>
            </div>

            {rollen.length > 1 ? (
              <div className="vp-geraet-edit-role">
                <span id="geraet-edit-rolle">Aufgabe in der Anlage</span>
                <div className="vp-assist-roles" role="radiogroup" aria-labelledby="geraet-edit-rolle">
                  {rollen.map((wahl) => (
                    <button
                      key={wahl.rolle}
                      type="button"
                      role="radio"
                      aria-checked={rolle === wahl.rolle}
                      className={`vp-assist-role${rolle === wahl.rolle ? ' is-on' : ''}${wahl.verfuegbar ? '' : ' is-soon'}`}
                      disabled={editorBusy || !wahl.verfuegbar}
                      onClick={() => setRolle(wahl.rolle)}
                    >
                      <strong>{wahl.label}</strong>
                      <span>{wahl.hint}</span>
                      {!wahl.verfuegbar && wahl.grund && <em className="vp-assist-soon">{wahl.grund}</em>}
                    </button>
                  ))}
                </div>
              </div>
            ) : rollen.length === 1 ? (
              <div className="vp-geraet-edit-static">
                <span>Aufgabe in der Anlage</span>
                <strong>{rollen[0].label}</strong>
                <small>{rollen[0].hint}</small>
              </div>
            ) : null}

            {rolle === 'pv-generation' && (
              <div className="vp-assist-field">
                <label htmlFor="anlegen-kwp">Nennleistung (kWp)</label>
                <Input
                  id="anlegen-kwp"
                  type="number"
                  inputMode="decimal"
                  value={kwp}
                  onChange={(event) => setKwp(event.target.value)}
                  disabled={editorBusy}
                />
                <p className="vp-assist-help">Optional – sie zählt zur Gesamtleistung Ihrer Anlage.</p>
              </div>
            )}
          </section>

          <aside className="vp-geraet-edit-card vp-geraet-edit-identity" aria-labelledby="geraet-edit-identitaet">
            <div className="vp-geraet-edit-cardhead">
              <div>
                <h2 id="geraet-edit-identitaet">Geräteidentität</h2>
                <p>Beim Verbinden festgelegt und hier bewusst nur lesbar.</p>
              </div>
            </div>
            <dl>
              <div><dt>Geräte-ID</dt><dd className="vp-mono">{geraetKennung || edit.edgeSourceId || edit.id}</dd></div>
              <div><dt>Standort</dt><dd>{siteName || 'Dieser Standort'}<small>Feste Zuordnung</small></dd></div>
            </dl>
          </aside>
        </div>

        <section className={`vp-geraet-edit-card vp-geraet-edit-technik${technikOffen ? ' is-open' : ''}`} aria-labelledby="geraet-edit-technik">
          <div className="vp-geraet-edit-techhead">
            <div>
              <h2 id="geraet-edit-technik">Verbindung &amp; Modell</h2>
              <p>{technikText}</p>
            </div>
            <Button
              variant="outline"
              aria-expanded={technikOffen}
              aria-controls="geraet-edit-technik-inhalt"
              onClick={() => setTechnikOffen((offen) => !offen)}
              disabled={editorBusy}
            >
              {technikOffen ? 'Technische Daten schließen' : 'Technische Daten ändern'}
            </Button>
          </div>

          {technikOffen && (
            <div id="geraet-edit-technik-inhalt" className="vp-geraet-edit-techbody">
              <div className="vp-assist-pick">
                <VpPicker
                  id="anlegen-modell"
                  label="Hersteller und Modell"
                  options={modellOptionen}
                  groups={modellGruppen}
                  value={template?.templateRef ?? null}
                  onChange={waehleTemplate}
                  disabled={editorBusy}
                  placeholder="Marke und Modell wählen …"
                  searchPlaceholder="Marke oder Modell suchen"
                  search="immer"
                  emptyText={(query) => `Keine Vorlage passt zu „${query}“.`}
                  hint="Eine Modelländerung kann Decoder, Register und Bilanz beeinflussen."
                />
              </div>

              {template && (
                <>
                  <ProfilHinweise template={template} />
                  {gruppen.pflicht.map((field) => (
                    <Feld key={field.key} feld={field} wert={verbindung[field.key]} onChange={setzeFeld} disabled={editorBusy} />
                  ))}
                  {gruppen.erweitert.length > 0 && (
                    <details
                      className="vp-anlegen-erweitert"
                      open={erweitertOffen}
                      onToggle={(event) => setErweitertOffen(event.currentTarget.open)}
                    >
                      <summary>Erweiterte Verbindungsdaten</summary>
                      <p className="vp-assist-help">Ändern Sie diese Vorgaben nur, wenn Ihr Gerät es verlangt.</p>
                      {gruppen.erweitert.map((field) => (
                        <Feld key={field.key} feld={field} wert={verbindung[field.key]} onChange={setzeFeld} disabled={editorBusy} />
                      ))}
                    </details>
                  )}
                </>
              )}

              {fehlend.length > 0 && (
                <p className="vp-assist-warn">Noch erforderlich: {fehlend.map((field) => field.label).join(', ')}</p>
              )}

              <div className="vp-geraet-edit-test" aria-labelledby="geraet-edit-test-titel">
                <div>
                  <h3 id="geraet-edit-test-titel">Verbindung prüfen</h3>
                  <p>
                    {testNoetig
                      ? 'Technische Änderungen werden erst nach einem erfolgreichen Test gespeichert.'
                      : vergleichFragen
                        ? 'Das sind die Werte, die VoltPilot gerade liest. Vergleichen Sie sie mit der Anzeige am Gerät.'
                        : 'Verbindung und Modell sind unverändert – kein neuer Test nötig.'}
                  </p>
                </div>

                {!testNoetig && !vergleichFragen && (
                  <p className="vp-assist-ok" role="status"><Icon name="check" size={16} /> Kein Verbindungstest erforderlich.</p>
                )}
                {(testNoetig || vergleichFragen) && testZustand === 'laeuft' && <p role="status">Prüfe Verbindung …</p>}
                {testText && (
                  <div className={testText.zustand === 'bestanden' ? 'vp-assist-ok' : 'vp-assist-error'} role="status">
                    <p>{testText.text}</p>
                    {testText.regelText && <p className="vp-assist-regel">{testText.regelText}</p>}
                    {testText.messwerte.length > 0 && (
                      <ul className="vp-assist-readings">
                        {testText.messwerte.map((messwert) => (
                          <li key={messwert.label}><span>{messwert.label}</span><strong>{messwert.wert}</strong></li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {(!testNoetig || testZustand === 'bestanden') && vergleichFrage}
                {(testNoetig || vergleichFragen) && testZustand !== 'laeuft' && (
                  <Recht aktion="geraet.einrichten"><Button id="geraet-edit-test" variant="outline" onClick={testen} disabled={editorBusy || fehlend.length > 0 || !template}>
                    {testZustand === 'ungeprueft' ? 'Verbindung prüfen' : 'Erneut prüfen'}
                  </Button></Recht>
                )}

                {hebelListe.length > 0 && (
                  <div className="vp-assist-hebel" data-testid="test-hebel">
                    <p className="vp-assist-hebel-intro">{HEBEL_INTRO}</p>
                    <ul>
                      {hebelListe.map((item) => (
                        <li key={item.id}>
                          <div><strong>{item.titel}</strong><span>{item.satz}</span></div>
                          <Button variant="outline" size="sm" onClick={() => hebelKlick(item)} disabled={editorBusy}>{item.aktion}</Button>
                        </li>
                      ))}
                    </ul>
                    <p className="vp-assist-hebel-note">{HEBEL_HINWEIS}</p>
                  </div>
                )}

                {socAngeboten && (
                  <div className="vp-assist-socvolt" data-testid="soc-schaetzung">
                    <strong>{socSchaetzung.SOC_VOLTAGE_TITEL}</strong>
                    <p className="vp-assist-help">{socSchaetzung.SOC_VOLTAGE_INTRO}</p>
                    {socSchaetzung.SOC_VOLTAGE_FELDER.map((field) => (
                      <div className="vp-assist-field" key={field.id}>
                        <label htmlFor={field.id}>{field.label}</label>
                        <Input
                          id={field.id}
                          inputMode="decimal"
                          value={socVolt[field.key]}
                          placeholder={field.platzhalter}
                          onChange={(event) => setzeSocVolt({ ...socVolt, [field.key]: event.target.value })}
                          disabled={editorBusy}
                        />
                        <p className="vp-assist-help">{field.hilfe}</p>
                      </div>
                    ))}
                    {socSchaetzung.fehler(socVolt) && <p className="vp-assist-warn">{socSchaetzung.fehler(socVolt)}</p>}
                    {socSchaetzung.schaetzungSatz(testText?.befund) && (
                      <p className="vp-assist-uebernahme">{socSchaetzung.schaetzungSatz(testText?.befund)}</p>
                    )}
                    <ul className="vp-assist-folgen">{socSchaetzung.SOC_VOLTAGE_FOLGEN.map((line) => <li key={line}>{line}</li>)}</ul>
                  </div>
                )}

                {testZustand === 'fehlgeschlagen' && testText?.override && !ohneKanal && (
                  <Button variant="outline" onClick={() => setFragOhneKanal(true)} disabled={editorBusy}>{testText.override.label}</Button>
                )}
                {ohneKanal && (
                  <p className="vp-assist-uebernahme" data-testid="override-aktiv">
                    Sie fahren ohne diesen Messkanal fort. Alle anderen Messwerte laufen normal; die davon abhängige Steuerung bleibt aus.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>

        {aenderungen.length > 0 && !nurName && (
          <section className="vp-geraet-edit-card vp-geraet-edit-review" aria-labelledby="geraet-edit-pruefen">
            <div className="vp-geraet-edit-cardhead">
              <div><h2 id="geraet-edit-pruefen">Änderungen und Auswirkungen</h2><p>Es wird eine neue Fassung angelegt; die Geräteidentität und Historie bleiben erhalten.</p></div>
            </div>
            <dl className="vp-edit-delta" aria-label="Änderungen">
              {aenderungen.map((row) => (
                <div key={row.feld}><dt>{row.feld}</dt><dd><del>{row.vorher}</del><span aria-hidden="true">→</span><ins>{row.nachher}</ins></dd></div>
              ))}
            </dl>
            <div className="vp-edit-effects"><strong>Auswirkungen</strong><ul>{auswirkungen(aenderungen).map((line) => <li key={line}>{line}</li>)}</ul></div>
          </section>
        )}

        {fehler && <p className="vp-assist-error vp-geraet-edit-error" role="alert">{fehler}</p>}

        <div className="vp-geraet-edit-actions">
          <p aria-live="polite">
            {hatAenderungen
              ? `${aenderungen.length || 1} ${(aenderungen.length || 1) === 1 ? 'Änderung' : 'Änderungen'} bereit`
              : 'Noch keine Änderung'}
            {technischeAenderung && testNoetig ? ' · Verbindungstest erforderlich' : ''}
          </p>
          <div>
            <Button variant="ghost" onClick={inlineSchliessen} disabled={speichern}>Abbrechen</Button>
            <Recht aktion="geraet.einrichten"><Button onClick={inlineSpeichern} disabled={speichern || !hatAenderungen}>
              {speichern ? 'Speichere …' : 'Änderungen speichern'}
            </Button></Recht>
          </div>
        </div>

        <CenteredConfirmDialog
          open={fragVerwerfen}
          title="Änderungen verwerfen?"
          intro="Ihre Eingaben wurden noch nicht gespeichert."
          consequences={['Alle Änderungen in diesem Bearbeitungsmodus gehen verloren.', 'Die aktuell aktive Gerätefassung bleibt unverändert.']}
          confirmLabel="Änderungen verwerfen"
          tone="danger"
          busy={speichern}
          onCancel={() => { setFragVerwerfen(false); setPendingNavigation(null); }}
          onConfirm={verwerfen}
        />
        <CenteredConfirmDialog
          open={fragRollenwechsel}
          title="Aufgabe des Geräts ändern?"
          intro="Die Aufgabe bestimmt, wie VoltPilot dieses Gerät bilanziert und steuert."
          consequences={auswirkungen(aenderungen)}
          confirmLabel="Aufgabe ändern und speichern"
          busy={speichern}
          onCancel={() => setFragRollenwechsel(false)}
          onConfirm={() => { setFragRollenwechsel(false); void anlegen(); }}
        />
        <CenteredConfirmDialog
          open={fragOhneKanal && !!testText?.override}
          title="Ohne Messkanal fortfahren?"
          intro="Ihr Gerät antwortet, meldet aber den benötigten Messkanal nicht."
          consequences={testText?.override?.folgen ?? []}
          confirmLabel="Trotzdem fortfahren"
          busy={editorBusy}
          onCancel={() => setFragOhneKanal(false)}
          onConfirm={() => {
            setOhneKanal(testText?.override ?? null);
            setFragOhneKanal(false);
          }}
        />
      </section>
    );
  }

  /*
   * Die EINRICHTEN-SEITE eines Katalog-Geräts (Konzept „Aufbau und
   * Gerätekatalog", Runde 2): Art und Modell sind im Katalog beantwortet. EINE
   * Seite statt Schritten - die Aufgabe (nur wo es eine Frage gibt), der
   * Anschluss, der Test mit echten Werten (er läuft von selbst) und der Name.
   * Gespeichert wird erst mit Beleg: bestandener Test oder die abgenickte
   * Ausnahme. Aufrufe und Rümpfe sind dieselben wie zuvor im Assistenten.
   */
  if (!edit && template && typ && typ !== 'eigenbau' && typ !== 'ladesaeule') {
    const symbol = KATEGORIE_SYMBOL[typ === 'zaehler' ? 'zaehler' : kategorieVon(template)];
    const vorschlag = vorschlagRolle(typ, vorhandene, startRolle, template?.deviceType);
    const rolleOk = rollen.some((r) => r.rolle === rolle && r.verfuegbar);
    const rollenFrage = rollen.length > 1 || typ === 'zaehler' || !rolleOk;
    const belegt = testZustand === 'bestanden' || Boolean(ohneKanal);
    const wallboxDirekt = istWallboxOhneOcpp(template);
    const speichernLabel = wallboxDirekt ? 'Wallbox übernehmen' : 'Speichern';
    const vorWoHaengtEr = (rollenFrage ? 2 : 1) + (zeigeWoHaengtEr ? 1 : 0);
    const nr = { anschluss: vorWoHaengtEr, test: vorWoHaengtEr + 1, name: vorWoHaengtEr + 2 };
    // Kurz: welche Angaben es sind, steht im Kopf („Sie brauchen") und an den Feldern.
    const fehlendText = fehlend.length === 1 ? `es fehlt: ${fehlend[0].label}` : `${fehlend.length} Angaben fehlen`;
    const testStand: { zustand: AbschnittZustand; stand: string | null } =
      fehlend.length > 0
        ? { zustand: 'spaeter', stand: null }
        : testZustand === 'bestanden'
          ? { zustand: 'fertig', stand: 'bestanden' }
          : testZustand === 'fehlgeschlagen'
            ? ohneKanal
              ? { zustand: 'fertig', stand: 'mit Ausnahme' }
              : { zustand: 'fehler', stand: 'nicht bestanden' }
            : { zustand: 'aktiv', stand: 'läuft von selbst' };
    const grund = speichern
      ? null
      : !rolleOk
        ? rollen.find((r) => !r.verfuegbar)?.grund ?? 'Wählen Sie die Aufgabe in Ihrer Anlage.'
        : fehlend.length > 0
          ? `${wallboxDirekt ? 'Übernehmen' : 'Speichern'} geht, sobald der Test echte Werte zeigt.`
          : testZustand === 'fehlgeschlagen' && !ohneKanal
            ? 'Ohne gültige Werte des Geräts wird nicht gespeichert.'
            : !belegt
              ? 'Der Test läuft …'
              : vergleichOffen
                ? 'Bitte vergleichen Sie zuerst die Werte mit der Anzeige am Gerät.'
                : kwpUngueltig
                  ? 'Geben Sie eine gültige Leistung größer als 0 kWp ein.'
                  : null;

    const testBlock = (
      <div className="vp-assist-test">
        {(testZustand === 'laeuft' || testZustand === 'ungeprueft') && (
          <p className="vp-ein-laeuft" role="status">
            <span className="vp-spinner vp-ein-spin" aria-hidden="true" />
            Ihre Box fragt das Gerät ab …
          </p>
        )}
        {testText && (
          <div
            className={testText.zustand === 'bestanden' ? 'vp-assist-ok' : 'vp-assist-error'}
            role="status"
          >
            <p>{testText.text}</p>
            {/* Die VERLETZTE REGEL im Klartext - direkt über den Werten,
                die wirklich ankamen. */}
            {testText.regelText && <p className="vp-assist-regel">{testText.regelText}</p>}
            {testText.messwerte.length > 0 && (
              <ul className={`vp-assist-readings${wallboxDirekt ? ' is-kacheln' : ''}`}>
                {testText.messwerte.map((m) => (
                  <li key={m.label}>
                    <span>{m.label}</span>
                    <strong>{m.wert}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {testZustand === 'bestanden' && vergleichFrage}
        {/* Aus der Gerätesuche (Bericht §4 „Übernehmen"): die Werte kamen an - stimmt auch die Richtung? */}
        {startHerkunft && testZustand === 'bestanden' && !vergleichFrage && (
          <p className="vp-ein-notiz" data-testid="richtung-pruefen">
            <Icon name="info" size={15} />
            <span>Stimmen Laden/Entladen und Bezug/Einspeisung mit der Anzeige am Gerät überein?</span>
          </p>
        )}
        {(testZustand === 'bestanden' || testZustand === 'fehlgeschlagen') && (
          <Recht aktion="geraet.einrichten"><Button variant="outline" className="vp-anlegen-nochmal" onClick={testen} disabled={speichern}>
            Erneut testen
          </Button></Recht>
        )}
        {/* Die HEBEL: konkrete Wege statt eines Fließtexts. Sie erscheinen
            auch neben einem BESTANDENEN Test - der Faktor-10-Fall verletzt
            keine Plausibilitätsregel und käme sonst nie zur Sprache. */}
        {hebelListe.length > 0 && (
          <div className="vp-assist-hebel" data-testid="test-hebel">
            <p className="vp-assist-hebel-intro">{HEBEL_INTRO}</p>
            <ul>
              {hebelListe.map((h) => (
                <li key={h.id}>
                  <div>
                    <strong>{h.titel}</strong>
                    <span>{h.satz}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid={`hebel-${h.id}`}
                    onClick={() => hebelKlick(h)}
                  >
                    {h.aktion}
                  </Button>
                </li>
              ))}
            </ul>
            <p className="vp-assist-hebel-note">{HEBEL_HINWEIS}</p>
          </div>
        )}
        {/* Der Ladestand aus der Batteriespannung - NUR im selben Fall, in
            dem es überhaupt einen Ausweg gibt („das BMS meldet nichts").
            Eine Anlage mit funktionierendem BMS sieht die Felder nie. */}
        {socAngeboten && (
          <div className="vp-assist-socvolt" data-testid="soc-schaetzung">
            <strong>{socSchaetzung.SOC_VOLTAGE_TITEL}</strong>
            <p className="vp-assist-help">{socSchaetzung.SOC_VOLTAGE_INTRO}</p>
            {socSchaetzung.SOC_VOLTAGE_FELDER.map((f) => (
              <div className="vp-assist-field" key={f.id}>
                <label htmlFor={f.id}>{f.label}</label>
                <Input
                  id={f.id}
                  inputMode="decimal"
                  value={socVolt[f.key]}
                  placeholder={f.platzhalter}
                  onChange={(e) => setzeSocVolt({ ...socVolt, [f.key]: e.target.value })}
                />
                <p className="vp-assist-help">{f.hilfe}</p>
              </div>
            ))}
            {socSchaetzung.fehler(socVolt) && (
              <p className="vp-assist-warn" data-testid="soc-schaetzung-fehler">
                {socSchaetzung.fehler(socVolt)}
              </p>
            )}
            {/* Der BELEG der Box - die Rückmeldung, an der der Kunde seine
                Angaben kalibriert. Ohne ihn wird nichts behauptet. */}
            {socSchaetzung.schaetzungSatz(testText?.befund) && (
              <p className="vp-assist-uebernahme" data-testid="soc-schaetzung-beleg">
                {socSchaetzung.schaetzungSatz(testText?.befund)}
              </p>
            )}
            {!socSchaetzung.schaetzungSatz(testText?.befund)
              && !socSchaetzung.istLeer(socVolt)
              && !socSchaetzung.fehler(socVolt) && (
              <p className="vp-assist-help" data-testid="soc-schaetzung-erneut">
                {socSchaetzung.SOC_VOLTAGE_ERNEUT_TESTEN}
              </p>
            )}
            <ul className="vp-assist-folgen">
              {socSchaetzung.SOC_VOLTAGE_FOLGEN.map((z) => (
                <li key={z}>{z}</li>
              ))}
            </ul>
          </div>
        )}
        {/* Der Ausweg - NUR wenn der Server ihn als solchen ausweist. */}
        {testZustand === 'fehlgeschlagen' && testText?.override && !ohneKanal && (
          <Button
            variant="outline"
            onClick={() => setFragOhneKanal(true)}
            data-testid="override-anbieten"
          >
            {testText.override.label}
          </Button>
        )}
        {ohneKanal && (
          <p className="vp-assist-uebernahme" data-testid="override-aktiv">
            Sie fahren fort, ohne dass diese Komponente einen Ladestand meldet. Alle anderen
            Messwerte laufen normal; die Steuerung des Speichers bleibt aus.
          </p>
        )}
      </div>
    );

    return (
      <EinrichtenSeite
        titel="Gerät einrichten"
        onClose={onClose}
        onZurueck={onZurueck ? () => onZurueck({ verbindung }) : null}
        zurueckLabel={zurueckLabel}
        kopf={
          <EinrichtenKopf
            aendern={modellAendern && onZurueck ? { label: 'Modell ändern', onClick: () => onZurueck({ verbindung }) } : undefined}
            titel={modellTitel(template)}
            unterzeile={wallboxDirekt ? 'Laden · Ihre Box fragt sie ab' : einrichtenUnterzeile(template)}
            kategorie={symbol.kategorie}
            icon={symbol.icon}
            brauchen={wallboxDirekt ? ['Netzwerkkabel zur Wallbox', 'Elektrofachkraft'] : gruppen.pflicht.map((f) => f.label)}
          />
        }
        fuss={
          <EinrichtenFuss
            grund={grund}
            onAbbrechen={onClose}
            primaer={{
              label: speichern ? 'Speichere …' : speichernLabel,
              onClick: () => void anlegen(),
              disabled: speichern || !rolleOk || fehlend.length > 0 || !belegt || kwpUngueltig || vergleichOffen,
              testId: 'einrichten-speichern',
              aktion: 'geraet.einrichten',
            }}
          />
        }
      >
        <Abschnitte>
          {rollenFrage && (
            <Abschnitt
              nummer={1}
              zustand={rolleOk ? 'fertig' : rollen.some((r) => r.verfuegbar) ? 'aktiv' : 'fehler'}
              titel="Aufgabe in Ihrer Anlage"
            >
              {rollen.length > 1 ? (
                <>
                  <div className="vp-assist-roles" role="radiogroup" aria-label="Aufgabe in Ihrer Anlage" data-testid="rollen-wahl">
                    {rollen.map((r) => (
                      <button
                        key={r.rolle}
                        type="button"
                        role="radio"
                        aria-checked={rolle === r.rolle}
                        className={`vp-assist-role${rolle === r.rolle ? ' is-on' : ''}${r.verfuegbar ? '' : ' is-soon'}`}
                        disabled={!r.verfuegbar || speichern}
                        onClick={() => setRolle(r.rolle)}
                      >
                        <strong>
                          {r.label}
                          {r.rolle === vorschlag && <span className="vp-ein-vorschlag">Vorschlag</span>}
                        </strong>
                        <span>{r.hint}</span>
                        {!r.verfuegbar && r.grund && <em className="vp-assist-soon">{r.grund}</em>}
                      </button>
                    ))}
                  </div>
                  {vorschlag === 'pv-generation' && vorhandene.includes('inverter') && (
                    <p className="vp-assist-help">Vorschlag, weil Ihre Anlage schon einen Hauptwechselrichter hat.</p>
                  )}
                </>
              ) : rollen[0]?.verfuegbar ? (
                <p className="vp-ein-notiz">
                  <Icon name="info" size={15} />
                  <span>
                    <b>{rollen[0].label}:</b> {rollen[0].hint}
                  </span>
                </p>
              ) : (
                <p className="vp-assist-error">{rollen[0]?.grund}</p>
              )}
            </Abschnitt>
          )}

          {zeigeWoHaengtEr && (
            <Abschnitt
              nummer={vorWoHaengtEr}
              zustand={haengtAn ? 'fertig' : 'aktiv'}
              titel="Wo hängt er?"
            >
              <p className="vp-ein-notiz">
                <Icon name="info" size={15} />
                <span>Hinter welchem Zähler ist er eingebaut?</span>
              </p>
              <div className="vp-assist-roles" role="radiogroup" aria-label="Wo hängt er?" data-testid="wo-haengt-er">
                {netzanschluss && (
                  <button
                    key={netzanschluss.id}
                    type="button"
                    role="radio"
                    aria-checked={haengtAn === netzanschluss.id}
                    className={`vp-assist-role${haengtAn === netzanschluss.id ? ' is-on' : ''}`}
                    disabled={speichern}
                    onClick={() => { setHaengtAn(netzanschluss.id); setHaengtAnBeruehrt(true); }}
                  >
                    <strong>{netzanschluss.label ?? 'Netzanschluss'}</strong>
                    <span>Der Hausanschluss - die Wurzel des Zählerbaums.</span>
                  </button>
                )}
                {[...zaehlerAuswahl]
                  .filter((k) => k.id !== netzanschluss?.id)
                  .sort((a, b) => tiefeZaehler(a.id, zaehlerAuswahl) - tiefeZaehler(b.id, zaehlerAuswahl)
                    || (a.label ?? '').localeCompare(b.label ?? '', 'de'))
                  .map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      role="radio"
                      aria-checked={haengtAn === k.id}
                      className={`vp-assist-role${haengtAn === k.id ? ' is-on' : ''}`}
                      style={{ marginLeft: `${tiefeZaehler(k.id, zaehlerAuswahl) * 20}px` }}
                      disabled={speichern}
                      onClick={() => { setHaengtAn(k.id); setHaengtAnBeruehrt(true); }}
                    >
                      <strong>{k.label ?? 'Unterzähler'}</strong>
                      <span>Unterzähler - eine Unterverteilung oder eine Halle.</span>
                    </button>
                  ))}
              </div>
              {haengtAn && haengtAn !== netzanschluss?.id && (
                <p className="vp-assist-help">
                  {name.trim() || 'Dieses Gerät'} misst dann einen Teil von{' '}
                  {zaehlerAuswahl.find((k) => k.id === haengtAn)?.label ?? 'diesem Zähler'}. Dieser zeigt dafür, was
                  ohne eigenen Zähler übrig bleibt.
                </p>
              )}
            </Abschnitt>
          )}

          {wallboxDirekt && (
            <Abschnitt nummer={1} zustand={testZustand === 'bestanden' ? 'fertig' : 'aktiv'} titel="Wallbox vorbereiten">
              {template.brand === 'keba' && <KebaSchalter />}
              <ProfilHinweise template={template} />
            </Abschnitt>
          )}

          <Abschnitt
            nummer={wallboxDirekt ? 2 : nr.anschluss}
            zustand={wallboxDirekt
              ? testStand.zustand === 'spaeter' ? 'aktiv' : testStand.zustand
              : fehlend.length > 0 ? 'aktiv' : 'fertig'}
            titel={wallboxDirekt ? 'Adresse prüfen' : 'Anschluss'}
            stand={fehlend.length > 0 ? fehlendText : wallboxDirekt ? testStand.stand : 'vollständig'}
          >
            {!wallboxDirekt && <ProfilHinweise template={template} />}
            {gruppen.pflicht.map((f) => (
              <Feld key={f.key} feld={f} wert={verbindung[f.key]} onChange={setzeFeld} onBlur={feldVerlassen} disabled={speichern} />
            ))}
            {gruppen.erweitert.length > 0 && (
              <details
                className="vp-anlegen-erweitert"
                open={erweitertOffen}
                onToggle={(e) => setErweitertOffen((e.currentTarget as HTMLDetailsElement).open)}
              >
                <summary>Weitere Angaben ({gruppen.erweitert.length})</summary>
                <p className="vp-assist-help">
                  Vorgaben, die fast immer passen. Nur ändern, wenn Ihr Gerät es verlangt.
                </p>
                {gruppen.erweitert.map((f) => (
                  <Feld key={f.key} feld={f} wert={verbindung[f.key]} onChange={setzeFeld} onBlur={feldVerlassen} disabled={speichern} />
                ))}
              </details>
            )}
            {startHerkunft && (
              <p className="vp-ein-notiz" data-testid="aus-der-suche">
                <Icon name="search" size={15} />
                <span>{startHerkunft}</span>
              </p>
            )}
            {wallboxDirekt && fehlend.length === 0 && testBlock}
          </Abschnitt>

          {!wallboxDirekt && <Abschnitt
            nummer={nr.test}
            zustand={testStand.zustand}
            titel="Test mit echten Werten"
            stand={testStand.stand}
            spaeter="Startet von selbst, sobald der Anschluss vollständig ist."
          >
          {testBlock}
          </Abschnitt>}

          <Abschnitt
            nummer={wallboxDirekt ? 3 : nr.name}
            zustand={belegt ? 'aktiv' : 'spaeter'}
            titel={wallboxDirekt ? 'Übernehmen' : 'Name'}
            spaeter="Nach dem Test."
          >
            {uebernahmeHinweis(uebernahme, template) && (
              <p className="vp-assist-uebernahme">{uebernahmeHinweis(uebernahme, template)}</p>
            )}
            <div className="vp-assist-field">
              <label htmlFor="anlegen-name">So erscheint es im Aufbau</label>
              <Input
                id="anlegen-name"
                value={name}
                placeholder={uebernahme?.label?.trim() || template.modelLabel}
                onChange={(e) => setName(e.target.value)}
                disabled={speichern}
              />
              <p className="vp-assist-help">{nameHilfe(uebernahme)}</p>
            </div>
            {rolle === 'pv-generation' && (
              <div className="vp-assist-field">
                <label htmlFor="anlegen-kwp">Leistung (kWp)</label>
                <Input
                  id="anlegen-kwp"
                  type="number"
                  inputMode="decimal"
                  value={kwp}
                  onChange={(e) => setKwp(e.target.value)}
                  disabled={speichern}
                />
                <p className="vp-assist-help">Optional - sie zählt zur Gesamtleistung Ihrer Anlage.</p>
              </div>
            )}
            {rolle && <p className="vp-assist-balance">{bilanzHinweis(rolle)}</p>}
          </Abschnitt>
        </Abschnitte>

        {fehler && (
          <p className="vp-assist-error" role="alert">
            {fehler}
          </p>
        )}

        {/* Die Rückfrage im HAUS-MUSTER (Folgenliste statt window.confirm): sie
            nennt ausdrücklich auch, was GLEICH bleibt. */}
        <ConfirmDialog
          open={fragOhneKanal && !!testText?.override}
          title="Ohne Ladestand fortfahren?"
          intro={
            'Ihr Gerät antwortet, meldet aber keinen Ladestand. Diese Komponente wird dann nur '
            + 'ausgelesen.'
          }
          consequences={testText?.override?.folgen ?? []}
          confirmLabel="Trotzdem fortfahren"
          onCancel={() => setFragOhneKanal(false)}
          onConfirm={() => {
            setOhneKanal(testText?.override ?? null);
            setFragOhneKanal(false);
            void frageUebernahme();
          }}
        />
      </EinrichtenSeite>
    );
  }

  /*
   * Das MODBUS-GERÄT (auch aus einer eigenen Vorlage): Anschluss, Messwerte und
   * Name auf einer Seite - der Assistent zeichnet sie selbst, denn nur er weiß,
   * wann „Speichern" freigibt.
   */
  if (typ === 'eigenbau') {
    return (
      <SelbstbauAssistent
        siteId={siteId}
        vorlage={vorlage}
        vorher={vorherigeIds}
        startAdresse={
          typeof startVerbindung?.ip === 'string'
            ? { host: startVerbindung.ip, port: typeof startVerbindung.port === 'number' ? startVerbindung.port : null }
            : null
        }
        startFund={startFund}
        onZurueck={onZurueck}
        zurueckLabel={zurueckLabel}
        onClose={onClose}
        onGespeichert={(result, info) => {
          onSaved(result);
          onFertig?.({ id: info.id, titel: info.titel, uebernommen: false, hinweis: info.hinweis });
          onClose();
        }}
      />
    );
  }

  /*
   * Die LADESÄULE mit OCPP legt weiterhin NICHTS an (§13.4) - sie meldet sich
   * selbst bei der Box. Hier steht der ANBINDE-ASSISTENT, derselbe Körper wie im
   * Drawer der Ladevorgänge-Seite: eine zweite Kopie wären zwei Wahrheiten über
   * denselben Weg.
   */
  if (typ === 'ladesaeule') {
    const wallbox = wallboxModellId ? wallboxModell(wallboxModellId) : null;
    return (
      <EinrichtenSeite
        titel="Gerät einrichten"
        onClose={onClose}
        onZurueck={onZurueck}
        zurueckLabel={zurueckLabel}
        kopf={
          <EinrichtenKopf
            titel={wallbox?.name ?? 'Ladesäule mit OCPP 1.6'}
            unterzeile="Laden · meldet sich selbst bei Ihrer Box"
            kategorie="ev"
            icon="link"
            brauchen={[`Zugang zur App oder Weboberfläche der ${wallbox ? 'Wallbox' : 'Säule'}`]}
          />
        }
        fuss={<EinrichtenFuss grund={null} primaer={{ label: 'Fertig', onClick: onClose }} />}
      >
        <section data-testid="typ-ladesaeule">
          {wallbox?.anleitung && (
            <WallboxAnleitungKarte modellId={wallbox.id} anleitung={wallbox.anleitung} messtNur={nurMessen(ausstattung)} />
          )}
          <LadesaeuleAnbinden siteId={siteId} device={box} devices={boxes} />
        </section>
      </EinrichtenSeite>
    );
  }

  return null;
}

/** Schalterblock 1 der KEBA P30: nur Schalter 3 steht oben (DSW1.3 = Modbus TCP). */
function KebaSchalter() {
  return (
    <div className="vp-anlegen-schalter" role="img" aria-label="Schalterblock 1: nur Schalter 3 steht auf ON">
      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
        <span key={n} className={n === 3 ? 'is-on' : undefined}>
          <i />
          {n}
        </span>
      ))}
    </div>
  );
}

function ProfilHinweise({ template }: { template: ComponentTemplate | null | undefined }) {
  return (
    <>
      {profilHinweise(template).map((satz) => (
        <p key={satz} className="vp-ein-notiz">
          <Icon name="info" size={15} />
          <span>{satz}</span>
        </p>
      ))}
    </>
  );
}

/** EIN Verbindungsfeld, GENERISCH aus dem `transport_schema` der Vorlage. */
function Feld({
  feld,
  wert,
  onChange,
  onBlur,
  disabled = false,
}: {
  feld: TemplateField;
  wert: unknown;
  onChange: (feld: TemplateField, value: unknown) => void;
  /** Das Feld verlassen - der Anlege-Weg stößt damit den Test sofort an. */
  onBlur?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="vp-assist-field">
      <label htmlFor={`anlegen-${feld.key}`}>
        {feld.label}
        {feld.required && <span aria-hidden="true"> *</span>}
      </label>
      {feld.type === 'checkbox' ? (
        <input
          id={`anlegen-${feld.key}`}
          type="checkbox"
          checked={Boolean(wert)}
          onChange={(e) => onChange(feld, e.target.checked)}
          onBlur={onBlur}
          disabled={disabled}
        />
      ) : feld.options ? (
        <VpPicker
          id={`anlegen-${feld.key}`}
          ariaLabel={feld.label}
          options={feld.options.map((o) => ({ value: String(o.value), label: o.label }))}
          value={String(wert ?? '')}
          onChange={(v) => onChange(feld, v)}
          disabled={disabled}
        />
      ) : (
        <Input
          id={`anlegen-${feld.key}`}
          type={istSecret(feld) ? 'password' : feld.type === 'number' ? 'number' : 'text'}
          value={istSecret(feld) && String(wert ?? '') === '••••••••' ? '' : String(wert ?? '')}
          placeholder={istSecret(feld) && wert ? '•••••••• (unverändert)' : undefined}
          autoComplete={istSecret(feld) ? 'new-password' : undefined}
          onChange={(e) => onChange(feld, e.target.value)}
          onBlur={onBlur}
          disabled={disabled}
        />
      )}
      {istSecret(feld) && Boolean(wert) && (
        <p className="vp-assist-help">Gespeichert und verborgen. Leer lassen, um es beizubehalten.</p>
      )}
      {feld.help && <p className="vp-assist-help">{feld.help}</p>}
    </div>
  );
}
