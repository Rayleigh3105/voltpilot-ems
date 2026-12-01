import { Recht } from '../components/Recht';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import type { IconName } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { Modal } from '../../designsystem/components/shell/Modal';
import { VpPicker } from '../components/VpPicker';
import {
  ApiError,
  type Device,
  type EinheitGeraet,
  type Einspeiseverguetung,
  type Erzeugungseinheit,
  type PlantKind,
  type RegisterEinheit,
  type RegisterEinheitHinweis,
  type Site,
  type SiteAsset,
  type SiteDeletionPreview,
  type UmzugMerkzettel,
} from '../api';
import { api } from '../apiVoll';
import { BATTERY_NO_DEVICE_WARNING, parseFeedInCapInput, premiumInputText, tarifArtLabel } from '../fleet';
import { buildSitePayload } from '../anlage';
import { compassLabel, fmtCoords, fmtNum, fmtRelative, zoneLabel } from '../format';
import { settingsPageSettings, type ModeSettingDef } from '../modeSettings';
import { parseSettingsAnchor, SETTING_HINT, settingsGroupFor, type TechnikAbschnitt } from '../settingsNav';
import {
  effectChips,
  honestyNote,
  honestyOf,
  VOLTPILOT_ROW_NOTE,
  voltpilotRows,
} from '../settingsSurface';
import { VERAEUSSERUNGSFORM_FRAGE, VERAEUSSERUNGSFORM_LABEL, VERAEUSSERUNGSFORM_TIP } from '../glossar';
import { protectionItems, type ProtectionItem } from '../steuerungArea';
import { PROVENIENZ } from '../provenienz';
import {
  presetOf,
  SPEICHERSCHONUNG_OPTIONS,
  speicherschonungLabel,
  type SpeicherschonungPreset,
} from '../speicherschonung';
import { anlageRoute, hashForRoute } from '../nav';
import { LocationMap } from '../components/LocationMap';
import { AnlageStandortZeile, useAnlageStandort } from '../components/AnlageStandortZeile';
import { AnlageOrtZeile } from '../components/AnlageOrtZeile';
import { UmzugMerkzettelKarte } from '../components/UmzugMerkzettelKarte';
import { koordinatenLabel } from '../anlageStandort';
import { EinspeiseverguetungBlatt } from '../components/EinspeiseverguetungBlatt';
import { OHNE_ANGABE, ruhtErklaerung, verguetungFolge, verguetungZeile } from '../einspeiseverguetung';
import { Aufklapper } from '../components/Aufklapper';
import { DangerZone } from '../components/DangerZone';
import { InfoTip } from '../components/InfoTip';
import { MastrDrawer } from '../components/MastrDrawer';
import { canEditSetting, SettingEditForm, settingReadValue } from '../components/SettingEditors';
import { ErrorState, TextSkeleton } from '../components/States';
import { GemeinsameSteuerungKarte, useGemeinsameSteuerung, type GemeinsameSteuerungDaten } from '../components/GemeinsameSteuerungKarte';
import type { VerlustVariante } from '../gemeinsameSteuerungFlaeche';
import { showTechnicalLayer, useRollen } from '../rollen';
import { TEXTE } from '../rechteTexte';
import { FLAECHE } from '../uemsGemeinsameSteuerung';
import {
  direktvermarkterHinweis,
  direktvermarkterWert,
  einheitName,
  einheitNummer,
  einheitTyp,
  einspeisemanagementWert,
  sortiert,
  typHinweis,
} from '../anlagensteuerung';
import { useAnlagensteuerung } from '../useAnlagensteuerung';
import {
  DirektvermarkterForm,
  EinheitForm,
  EinspeisemanagementForm,
  NetzbetreiberBlatt,
} from '../components/NetzVermarktungFormen';
import '../components/Profile.css';
import './Einstellungen.css';

/**
 * **„Einstellungen"** (Konzept „Anlage – neu gedacht", Entscheid E5 = A vom
 * 25.09.2026): eine kurze, sortierte Liste statt sieben erklärter Blöcke.
 *
 * - **Jede Zeile zeigt ihren aktuellen Wert.** Tippen öffnet ein kleines Blatt
 *   (das zentrierte `Modal`, am Telefon ein Vollbild-Blatt) mit dem
 *   Bearbeiten-Formular - und dort, nicht an der Zeile, stehen Erklärung und
 *   „Wirkt auf …".
 * - **Einfache Schalter wirken direkt**: Netzladen und der Umgang mit dem
 *   Speicher speichern beim Umlegen, sagen danach die Folge und bieten
 *   „Rückgängig". Was vorher gilt, steht schon vor dem Umlegen an der Zeile.
 * - **Schloss = von VoltPilot eingerichtet** (Stufe ②). Die Legende ①②③, die
 *   Suche und die Abschnitts-Navigation sind entfallen - bei gut einem Dutzend
 *   Zeilen steht alles auf einen Blick da.
 * - **Umgezogen:** die Box in den Aufbau (dort steht sie ohnehin), „Als App auf
 *   dem Handy" ins Konto-Menü (sie gilt dem Gerät, nicht der Anlage).
 *
 * Die Formulare und Speicherwege sind UNVERÄNDERT: `SettingEditForm` (Tarif,
 * anzulegender Wert, Umgang), `StammdatenEditForm`, `BatteryEditForm`, das
 * Profil über die schmale Route, die Löschung mit ihrer Folgenliste. Jeder
 * Site-Save bleibt eine Voll-Repräsentation (`buildSitePayload`).
 *
 * Die Direktlinks `…/modell?abschnitt=…` (`settingsNav.ts`; seit Scheibe S3
 * `modell` statt `technik` - Aufbau und Einstellungen sind eine Seite) landen
 * weiter auf ihrer Gruppe; `geraet` führt in den Aufbau.
 *
 * **UEMS auf derselben Seite:** jede Zeile, die etwas ändert, trägt ihr Recht
 * (AP-03 IP-12, `recht=` - ohne Recht bleibt der Wert lesbar, der Hebel wird
 * zum Satz); „Anlage" nennt das Standort-Objekt über den Koordinaten
 * (AP-02 IP-8); die Karte „Gemeinsame Steuerung" (AP-15 IP-23/24) steht als
 * eigener Abschnitt `technik-gemeinsam` unter den Gruppen - nur an einer
 * steuernden Anlage mit mehr als einer Box.
 */

/** Die Folge nach dem Umlegen - sie steht, bis der nächste Schritt kommt. */
const NETZLADEN_FOLGE = {
  an: 'Ab dem nächsten Fahrplan darf der Speicher aus dem Netz laden.',
  aus: 'Ab dem nächsten Fahrplan lädt der Speicher nur aus Sonnenstrom.',
};

/**
 * Review 1 zu PR #2067, Punkt 3 (Bericht §6.2): eine fehlende Angabe an "Strompreis" oder
 * "Einspeisung" heißt an DIESEN beiden Zeilen "Bitte angeben" (orange), nicht "Ohne Angabe" -
 * ein Satz, der zum Handeln auffordert, statt nur einen Zustand zu nennen.
 */
const BITTE_ANGEBEN = 'Bitte angeben';

const SCHALT_FEHLER = 'Die Änderung wurde nicht gespeichert. Bitte versuchen Sie es erneut.';

type BlattArt =
  // `nur`: die Zeile öffnet nur IHR Feld (Name, Veräußerungsform, Einspeisegrenze, Standort).
  | { art: 'stammdaten'; nur: StammdatenFeld }
  | { art: 'einstellung'; setting: ModeSettingDef }
  | { art: 'voltpilot'; setting: ModeSettingDef }
  // Die Einspeisevergütung braucht den Stand vom Server (Herleitung, Herkunft).
  | { art: 'verguetung' }
  | { art: 'speicher'; bearbeiten: boolean }
  | { art: 'registrierung' }
  | { art: 'loeschen' }
  // UEMS EZ-10: Stammdaten Netz und Vermarktung einer Anlage mit Anlagensteuerung.
  | { art: 'netzbetreiber' }
  | { art: 'direktvermarkter' }
  | { art: 'einspeisemanagement' }
  | { art: 'einheit'; geraetId: string; einheit: Erzeugungseinheit };

interface Folge {
  key: 'netzladen' | 'speicherschonung' | 'verguetung';
  text: string;
  zurueck: (() => void) | null;
}

/** Die per Direktlink angesprungene Gruppe - beim Aufbau UND bei jedem Hash-Wechsel. */
function useSettingsAnchor(): TechnikAbschnitt | null {
  const [group, setGroup] = useState<TechnikAbschnitt | null>(() =>
    typeof window === 'undefined' ? null : parseSettingsAnchor(window.location.hash),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHash = () => setGroup(parseSettingsAnchor(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return group;
}

/**
 * Welches Recht ein Einstellungs-Formular braucht - dieselbe Regel wie `SettingRow`
 * (`SettingEditors.tsx`): der Umgang mit dem Speicher ist Geräte-Einrichtung,
 * alles andere Anlagen-Verwaltung.
 */
function einstellungsRecht(id: ModeSettingDef['id']): 'geraet.einrichten' | 'anlage.verwalten' {
  return id === 'speicherschonung' ? 'geraet.einrichten' : 'anlage.verwalten';
}

/**
 * AP-15 IP-24: das Betreiber-Blatt lädt nur für die Plattform-Rolle (eigener Chunk) — Kundenkonten laden es nie.
 */
const GemeinsameSteuerungBetreiberBlatt = lazy(() =>
  import('./admin/GemeinsameSteuerungBetreiberBlatt').then((m) => ({ default: m.GemeinsameSteuerungBetreiberBlatt })),
);

/**
 * Steuerlogik Stufe 2: das Blatt des Mitlaufs lädt nur für die Plattform-Rolle (eigener Chunk) — Kundenkonten laden
 * es nie.
 */
const SteuerlogikMitlaufBlatt = lazy(() =>
  import('./admin/SteuerlogikMitlaufBlatt').then((m) => ({ default: m.SteuerlogikMitlaufBlatt })),
);

/**
 * Die Karte „Gemeinsame Steuerung“ (UEMS AP-15 IP-23, §5.2) als eigener Abschnitt der Einstellungen — erscheint
 * nur, wenn die Anlage steuert UND mehr als eine Box hat; wer nur misst, sieht sie nie. Seit „Anlage – neu
 * gedacht“ (E5) eine Gruppe wie die übrigen, unter ihnen; `?abschnitt=gemeinsam` springt sie an. Exportiert
 * für die E2E-Bühne.
 */
export function GemeinsameSteuerungAbschnitt({
  siteId,
  siteDevices,
  daten,
  jetzt,
  verlustVariante,
}: {
  siteId: string;
  siteDevices: readonly Device[];
  daten: GemeinsameSteuerungDaten;
  /** Früher klappte die Telefon-Karte beim Direktlink auf; die Gruppe steht jetzt immer offen. */
  deepLinked?: boolean;
  jetzt?: Date;
  verlustVariante?: VerlustVariante;
}) {
  if (!daten.sichtbar) return null;
  return (
    <section id="technik-gemeinsam" className="vp-einst-grp vp-einst-gemeinsam" aria-labelledby="technik-gemeinsam-h">
      <h3 id="technik-gemeinsam-h">Gemeinsame Steuerung</h3>
      <p className="vp-note">{FLAECHE.karte_erklaerung}</p>
      <GemeinsameSteuerungKarte siteId={siteId} siteDevices={siteDevices} daten={daten} jetzt={jetzt} verlustVariante={verlustVariante} />
      {/* IP-24: unter der Kundenkarte das Betreiber-Blatt — nur hinter dem EINEN Rollen-Tor, nur mit Einrichtung. */}
      {showTechnicalLayer() && daten.zustand?.eingerichtet && (
        <Suspense fallback={null}>
          <GemeinsameSteuerungBetreiberBlatt siteId={siteId} siteDevices={siteDevices} daten={daten} jetzt={jetzt} />
        </Suspense>
      )}
    </section>
  );
}

export function TechnikSection({
  site,
  devices,
  onReload,
  onSiteSaved,
  onSiteDeleted,
}: {
  site: Site;
  /** All devices of the tenant; the section filters to this site's. */
  devices: Device[];
  /** All Anlagen of the tenant (Teil des Seitenvertrags; die Box wohnt im Aufbau). */
  sites: Site[];
  onReload: (selectSiteId?: string) => void;
  onSiteSaved: (updated: Site) => void;
  onSiteDeleted: () => void;
}) {
  const rollen = useRollen();
  const [assets, setAssets] = useState<SiteAsset[] | null>(null);
  const [assetsError, setAssetsError] = useState(false);
  const [assetsReloadKey, setAssetsReloadKey] = useState(0);
  // S1/S2/S3 (vp-mastr-mehrere-einheiten-konzept): die Gruppe "Solaranlage"
  // (Sonnenrose) - lädt mit den Assets, scheitert aber FAIL-SOFT (ein alter
  // Fehler hier darf die Anlage nicht unlesbar machen, anders als assetsError).
  const [registerEinheiten, setRegisterEinheiten] = useState<RegisterEinheit[] | null>(null);
  // S5 (§4.4, "fehlt eine Einheit?"): fail-soft wie registerEinheiten - ein
  // Fehler hier zeigt einfach keinen Hinweis, nie einen Fehlerzustand.
  const [registerHinweis, setRegisterHinweis] = useState<RegisterEinheitHinweis | null>(null);
  const [preview, setPreview] = useState<SiteDeletionPreview | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [blatt, setBlatt] = useState<BlattArt | null>(null);
  const [mastrOpen, setMastrOpen] = useState(false);
  const [mastrPrefill, setMastrPrefill] = useState<string | null>(null);
  const [folge, setFolge] = useState<Folge | null>(null);
  // Die Karte „Einspeisevergütung": der Stand vom Server, gemerkt mit SEINER
  // Anlage - beim Wechsel der Anlage steht nie der Stand der vorigen da.
  const [verguetungGeladen, setVerguetungGeladen] = useState<{ siteId: string; stand: Einspeiseverguetung } | null>(
    null,
  );
  const [verguetungFehler, setVerguetungFehler] = useState(false);
  const [verguetungKey, setVerguetungKey] = useState(0);
  const verguetung = verguetungGeladen?.siteId === site.id ? verguetungGeladen.stand : null;
  const setVerguetung = (stand: Einspeiseverguetung) => setVerguetungGeladen({ siteId: site.id, stand });
  const [schaltBusy, setSchaltBusy] = useState<Folge['key'] | null>(null);
  const [schaltFehler, setSchaltFehler] = useState<{ key: Folge['key']; text: string } | null>(null);
  // „Ein Ort fürs Laden" Scheibe 4 (E5 = A), seit Scheibe S3 Teil der Zeile „Netzanschluss":
  // der heutige Wert, ohne die Haupt-Ladefolge der Einstellungen damit zu belasten -
  // `StammdatenEditForm` (`nur: 'netzanschluss'`) holt ihn nur zum Vorbelegen.
  const [gridLimitKw, setGridLimitKw] = useState<number | null>(null);
  // Umzug (§7, E1 = B, Bericht 6.6 Punkt 7): der Merkzettel "Neues Haus? Bitte prüfen" ist je
  // Anlage gespeichert und auf jedem Gerät sichtbar - nicht nur auf dem, das den Umzug speicherte.
  const [umzugMerkzettel, setUmzugMerkzettel] = useState<{ siteId: string; wert: UmzugMerkzettel | null } | null>(
    null,
  );
  useEffect(() => {
    let cancelled = false;
    const id = site.id;
    api.umzugMerkzettelLesen(id).then((wert) => !cancelled && setUmzugMerkzettel({ siteId: id, wert })).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [site.id]);
  const merkzettel = umzugMerkzettel?.siteId === site.id ? umzugMerkzettel.wert : null;

  // Ein Rückgängig baut auf dem NEUESTEN Stand auf, nie auf dem des Klicks -
  // sonst setzte es eine inzwischen gespeicherte andere Änderung mit zurück.
  const siteRef = useRef(site);
  siteRef.current = site;

  const siteDevices = useMemo(() => devices.filter((d) => d.siteId === site.id), [devices, site.id]);
  const anchored = useSettingsAnchor();
  // UEMS AP-02 IP-8 (T6a, W4): das Objekt „Standort“ der Anlage. Ohne eines bleibt
  // die Gruppe „Anlage“ Zeichen für Zeichen, wie sie ist (AnlageTechnik.standort.test.tsx).
  const { anlageStandort, antwort: standortAntwort, neuLaden: standortNeuLaden } = useAnlageStandort(site.id);
  // UEMS AP-15 IP-23: die Karte „Gemeinsame Steuerung“ - sichtbar nur an steuernden Anlagen mit mehreren Boxen.
  const gemeinsam = useGemeinsameSteuerung(site.id, siteDevices);
  // UEMS EZ-10: nur an einer Anlage mit Anlagensteuerung stehen Netzbetreiber, Direktvermarkter,
  // Einspeisemanagement und die Einheiten unter „Strom & Geld“ (EW-3 A: kein neuer Reiter).
  const erzeuger = useAnlagensteuerung(site.id, false);
  const steuerungen = erzeuger.liste?.steuerungen ?? [];
  const nv = steuerungen.length > 0 ? erzeuger.netzVermarktung : null;

  useEffect(() => {
    setBlatt(null);
    setFolge(null);
    setPreview(null);
    setDeleteError(null);
    let cancelled = false;
    setAssets(null);
    setAssetsError(false);
    setRegisterEinheiten(null);
    api
      .siteAssets(site.id)
      .then((a) => !cancelled && setAssets(a))
      // „Nicht geladen" ist nicht „keine": ein Fehler zeigt sich als Fehler.
      .catch(() => !cancelled && setAssetsError(true));
    setRegisterHinweis(null);
    api
      .registerEinheiten(site.id)
      .then((e) => !cancelled && setRegisterEinheiten(e))
      // Fail-soft: ohne Einheiten zeigt die Gruppe einfach ihren heutigen Stand.
      .catch(() => !cancelled && setRegisterEinheiten([]));
    api
      .registerEinheitenHinweis(site.id)
      .then((h) => !cancelled && setRegisterHinweis(h))
      .catch(() => undefined);
    api
      .siteDeletionPreview(site.id)
      .then((p) => !cancelled && setPreview(p))
      .catch(() => {
        // Die Löschung bleibt möglich; die Folgenliste nennt dann weniger Zahlen.
      });
    return () => {
      cancelled = true;
    };
  }, [site.id, assetsReloadKey]);

  useEffect(() => {
    let cancelled = false;
    setGridLimitKw(null);
    api.chargingConfig(site.id)
      .then((c) => !cancelled && setGridLimitKw(c.gridLimitKw ?? null))
      // Fail-soft: die Zeile zeigt dann „noch nicht hinterlegt" - dasselbe
      // Bild wie bei einer Anlage, die wirklich keine Grenze gesetzt hat.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [site.id]);

  // Die Einspeisevergütung hängt an Veräußerungsform, Netzladen und dem
  // PV-Eintrag (Inbetriebnahme, kWp; neu nach der MaStR-Verknüpfung) - nach
  // jeder dieser Änderungen neu lesen.
  useEffect(() => {
    let cancelled = false;
    const id = site.id;
    setVerguetungFehler(false);
    api
      .einspeiseverguetung(id)
      .then((stand) => !cancelled && setVerguetungGeladen({ siteId: id, stand }))
      // „Nicht geladen" ist nicht „keine Angabe": ein Fehler zeigt sich als Fehler.
      .catch(() => !cancelled && setVerguetungFehler(true));
    return () => {
      cancelled = true;
    };
  }, [site.id, site.plantKind, site.netzladenErlaubt, assetsReloadKey, verguetungKey]);

  const battery = (assets ?? []).find((a) => a.type === 'battery') ?? null;
  const batteryRef = useRef(battery);
  batteryRef.current = battery;
  const linkedAssets = (assets ?? []).filter((a) => a.registry != null);
  const lastFetched = linkedAssets
    .map((a) => a.registryFetchedAt)
    .filter((t): t is string => t != null)
    .sort()
    .pop();
  // Die Gruppe "Solaranlage" (E1=B, S1-S3): bestätigte Einheiten - eine
  // Vorschlags-Zeile des Hintergrund-Abgleichs (E5) zeigt sich erst, wenn der
  // Kunde sie öffnet, nie ungefragt in der Summe.
  const pvEinheitenBestaetigt = (registerEinheiten ?? []).filter((e) => e.art === 'pv' && e.bestaetigtAm != null);
  const unbestaetigteVorschlaege = (registerEinheiten ?? []).filter((e) => e.bestaetigtAm == null);
  // Review 1 Punkt 1: dieselbe EINE Bedingung entscheidet sowohl, WIE die Angabe "Einspeisung" den
  // MaStR-Weg beschriftet ("Einheiten verwalten" statt "Anlage verknüpfen"), als auch, WAS der Weg
  // tatsächlich öffnet - Beschriftung und Verhalten dürfen nie auseinanderlaufen.
  const mastrVerwaltung = pvEinheitenBestaetigt.length > 0 || linkedAssets.length > 0 || Boolean(assetsError);

  const pageSettings = settingsPageSettings({ plantKind: site.plantKind });
  const geld = pageSettings.filter((s) => settingsGroupFor(s.id) === 'geld');
  // Scheibe S3 (E3 = A): Stromtarif und Vergütung stehen seit dieser Scheibe bei den fünf Angaben
  // (Gruppe "anlage"), nicht mehr bei "Strom & Geld" - `settingsGroupFor` folgt ihnen dorthin, also
  // kommen sie aus `pageSettings` direkt, nicht mehr aus dem auf "geld" gefilterten `geld`.
  const tarif = pageSettings.find((s) => s.id === 'stromtarif') ?? null;
  const verguetungSetting = pageSettings.find((s) => s.id === 'einspeiseverguetung') ?? null;

  // Direktlinks: die Gruppe in den Blick holen - oder (Review 1, Punkt 10, §6.13) bei einer
  // einzelnen Angabe gleich ihr Blatt öffnen, eine ganze Gruppe von fünf Zeilen anzuspringen
  // träfe dort nicht mehr genau genug. Die Box wohnt im Aufbau.
  useEffect(() => {
    if (!anchored) return;
    if (anchored === 'geraet') {
      window.location.replace(hashForRoute(anlageRoute(site.id, 'modell')));
      return;
    }
    if (anchored === 'stromtarif') {
      if (!tarif) return;
      oeffne({ art: 'einstellung', setting: tarif });
      return;
    }
    if (anchored === 'einspeiseverguetung') {
      if (!verguetungSetting) return;
      oeffne({ art: 'verguetung' });
      return;
    }
    if (anchored === 'netzanschluss') {
      oeffne({ art: 'stammdaten', nur: 'netzanschluss' });
      return;
    }
    document.getElementById(`technik-${anchored}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `oeffne`/`tarif`/`verguetungSetting` sind abgeleitet, nicht Teil des Adress-Zustands.
  }, [anchored, site.id, tarif, verguetungSetting]);

  const anzulegend = geld.find((s) => s.id === 'anzulegender-wert') ?? null;
  const netzladen = geld.find((s) => s.id === 'netzladen') ?? null;
  const schonung = pageSettings.find((s) => s.id === 'speicherschonung') ?? null;

  function oeffne(b: BlattArt) {
    // Ein offenes „Rückgängig" gilt nur, solange nichts anderes geändert wurde.
    setFolge(null);
    setBlatt(b);
  }
  const schliesse = () => setBlatt(null);

  // Das Modal blendet aus: sein Inhalt bleibt während der Ausblendung stehen.
  const letztesBlatt = useRef<BlattArt | null>(null);
  if (blatt) letztesBlatt.current = blatt;
  const blattInhalt = blatt ?? letztesBlatt.current;

  async function netzladenSetzen(erlaubt: boolean, mitRueckweg: boolean) {
    setSchaltBusy('netzladen');
    setSchaltFehler(null);
    try {
      const updated = await api.updateSite(site.id, buildSitePayload(siteRef.current, { netzladenErlaubt: erlaubt }));
      onSiteSaved(updated);
      setFolge({
        key: 'netzladen',
        text: erlaubt ? NETZLADEN_FOLGE.an : NETZLADEN_FOLGE.aus,
        zurueck: mitRueckweg ? () => void netzladenSetzen(!erlaubt, false) : null,
      });
    } catch {
      setSchaltFehler({ key: 'netzladen', text: SCHALT_FEHLER });
    } finally {
      setSchaltBusy(null);
    }
  }

  async function schonungSetzen(wahl: SpeicherschonungPreset, mitRueckweg: boolean) {
    const b = batteryRef.current;
    if (!b || b.capacityKwh == null || b.maxChargeKw == null || b.maxDischargeKw == null) return;
    const vorher = presetOf(b.speicherschonung);
    setSchaltBusy('speicherschonung');
    setSchaltFehler(null);
    try {
      // Dieselbe Voll-Repräsentation wie der Umgang-Editor: alle Parameter
      // reisen unverändert mit, nur die Wahl ist neu.
      const neu = await api.saveBattery(site.id, {
        capacityKwh: b.capacityKwh,
        maxChargeKw: b.maxChargeKw,
        maxDischargeKw: b.maxDischargeKw,
        roundtripEfficiencyPct: b.roundtripEfficiencyPct,
        deviceId: b.deviceId,
        speicherschonung: wahl,
      });
      setAssets(neu);
      setFolge({
        key: 'speicherschonung',
        text: SPEICHERSCHONUNG_OPTIONS.find((o) => o.value === wahl)?.sentence ?? '',
        zurueck: mitRueckweg && vorher ? () => void schonungSetzen(vorher, false) : null,
      });
    } catch {
      setSchaltFehler({ key: 'speicherschonung', text: SCHALT_FEHLER });
    } finally {
      setSchaltBusy(null);
    }
  }

  /** Setzt die Angabe zurück auf den vorigen Stand - das „Rückgängig" der Folge. */
  async function verguetungZurueck(vorher: Einspeiseverguetung, gueltigAb: string) {
    setSchaltBusy('verguetung');
    setSchaltFehler(null);
    try {
      // Der vorige Stand samt seiner Antwort zu § 51a (nur ohne Datum gespeichert).
      const neu = await api.setEinspeiseverguetung(
        site.id,
        vorher.angegebenCtKwh,
        vorher.angegebenCtKwh == null ? null : vorher.inbetriebnahmeAbSolarspitzengesetz,
        // Rückgängig ab DEMSELBEN Tag wie die Änderung (vp-tarif-ab-tag).
        gueltigAb,
      );
      setVerguetung(neu);
      setFolge({ key: 'verguetung', text: verguetungFolge(neu), zurueck: null });
    } catch {
      setSchaltFehler({ key: 'verguetung', text: SCHALT_FEHLER });
    } finally {
      setSchaltBusy(null);
    }
  }

  async function deleteSite() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.deleteSite(site.id);
      onSiteDeleted();
      onReload();
    } catch (e) {
      setDeleteError(
        e instanceof ApiError && e.message
          ? e.message
          : 'Die Anlage konnte nicht gelöscht werden. Bitte versuchen Sie es erneut.',
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('de-DE');
  // vp-anlage-konzept-n1 E6: "Anlage löschen" meldet eine noch zugeordnete Box selbst ab - kein
  // Umweg mehr über "Entfernen Sie die Box zuerst im Aufbau" (Abschnitt 6.7, Bildschirm e18).
  function deleteConsequences(): string[] {
    const items = [`Alle Werte, Preise und Geräte der Anlage „${site.name}" werden gelöscht.`];
    if (preview && preview.deviceCount > 0) {
      items.push(
        preview.deviceCount === 1
          ? 'Die VoltPilot-Box wird abgemeldet und ist wieder frei.'
          : `Die ${preview.deviceCount} VoltPilot-Boxen werden abgemeldet und sind wieder frei.`,
      );
    }
    if (preview && preview.telemetryCount > 0 && preview.telemetryFrom && preview.telemetryTo) {
      items.push(
        `Alle Messdaten (${fmtNum(preview.telemetryCount, '', 0)} Messwerte vom ${fmtDay(preview.telemetryFrom)} bis ${fmtDay(preview.telemetryTo)})`,
      );
    }
    if (preview && (preview.forecastCount > 0 || preview.scheduleCount > 0)) {
      items.push('Alle Prognosen und Fahrpläne dieser Anlage');
    }
    if (preview && preview.weatherCount > 0) {
      items.push('Die gespeicherten Wetterdaten dieser Anlage');
    }
    items.push('Ihr Konto bleibt.');
    return items;
  }

  const folgeZeile = (key: Folge['key']) =>
    folge?.key === key || schaltFehler?.key === key ? (
      <div
        className={`vp-einst-folge${schaltFehler?.key === key ? ' is-fehler' : ''}`}
        role={schaltFehler?.key === key ? 'alert' : 'status'}
      >
        <Icon name={schaltFehler?.key === key ? 'alert-triangle' : 'info'} size={15} />
        <span>{schaltFehler?.key === key ? schaltFehler.text : folge?.text}</span>
        {folge?.key === key && folge.zurueck && schaltFehler?.key !== key && (
          <button type="button" className="vp-linklike" onClick={folge.zurueck} disabled={schaltBusy != null}>
            Rückgängig
          </button>
        )}
      </div>
    ) : null;

  const batteryNeedsDevice = battery != null && battery.deviceId == null;
  const coords = fmtCoords(site.latitude, site.longitude);
  const vpGeld = voltpilotRows('geld', site);
  const vpSpeicher = voltpilotRows('speicher', site);

  // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkte 6 + 7d): dieselbe Ableitung wie auf der
  // Steuerung (`protectionItems`) - „EEG: nur Solarladen" wirkt am Netzladen-Schalter, der Rest
  // (§14a-Schutz, ggf. Negativpreis-Abregelung) im Netzanschluss-Blatt unter „Details". Keine
  // eigene Fußzeile der ganzen Seite mehr dafür.
  const schutzAlle = protectionItems(site);
  const eegSchutz = schutzAlle.find((p) => p.key === 'eeg') ?? null;
  const netzanschlussSchutz = schutzAlle.filter((p) => p.key !== 'eeg');

  // B14: fehlen derselben Person mehrere der Rechte dieser Seite (ein Installateur ohne
  // Schreibrecht sieht acht gesperrte Zeilen), sagt EIN Satz oben, wer helfen kann - jede
  // einzelne Zeile unten nennt dann nur noch den kurzen Grund (`Zeile`-Prop `kurzGrund`),
  // statt denselben Kundenadministrator acht Mal zu nennen.
  const SEITEN_RECHTE = ['anlage.verwalten', 'betriebsweise.aendern', 'geraet.einrichten', 'grenze.eintragen'] as const;
  const mehrfachGesperrt = SEITEN_RECHTE.filter((r) => !rollen.darf(r)).length >= 2;

  return (
    <div className="vp-einst vp-einst--modell">
      {/* `vp-einst-voll`: bubbelt (wie alles hier, `.vp-einst--modell` ist `display: contents`)
          ins Raster der Elternseite - diese Markierung sagt ihm, über die volle Breite zu
          stehen, egal was sonst noch vor den Angaben erscheint (Review 1, Punkt 5). */}
      {(mehrfachGesperrt || merkzettel) && (
        <div className="vp-einst-voll">
          {mehrfachGesperrt && (
            <p className="vp-note" role="note">{rollen.grund}</p>
          )}
          {merkzettel && (
            <UmzugMerkzettelKarte
              siteId={site.id}
              merkzettel={merkzettel}
              onGeaendert={(wert) => setUmzugMerkzettel({ siteId: site.id, wert })}
            />
          )}
        </div>
      )}
      {/* §6.12 (Review 1, Punkt 5): am Rechner Baum links, Angaben rechts (siehe
          `.vp-einst-angaben` in Einstellungen.css, `display: contents` auf `.vp-einst` trägt sie
          in das Raster der Elternseite); am Telefon Baum, darunter die Angaben wie der Rest. */}
      <div className="vp-einst-angaben">
        {/* ---------- Anlage ---------- */}
        {/* vp-anlage-konzept-n1 Scheibe S3 (E3 = A, Bericht §6.6): FÜNF Angaben statt der
            früheren dreizehn Zeilen - Strompreis, Einspeisung, Netzanschluss, Standort, Name.
            Strompreis und Einspeisung ziehen hierher aus "Strom & Geld" (die Gruppe behält nur
            den anzulegenden Wert und Netzladen, `settingsGroupFor` folgt). "Profil" entfällt als
            Kundenzeile (die Registrierung fragt "Zuhause oder Unternehmen" schon). Einspeisegrenze
            und Anschlussgrenze werden EINE Zeile "Netzanschluss" ("Bezug höchstens"/"Einspeisung
            höchstens", `StammdatenEditForm` `nur: 'netzanschluss'`). Veräußerungsform bleibt
            vorerst eine eigene, benachbarte Zeile - ihr vollständiges Aufgehen in der
            Einspeisung-Antwort (Feste Vergütung/Eigener Satz/Direktvermarktung EINER Frage) ist
            ein eigener, sorgfältig zu prüfender Schritt. */}
        <Gruppe
          id="anlage"
          titel="Angaben"
          vorne={
            // Review 1 Punkt 1: die Solaranlage-Nachfragen zur MaStR-Verknüpfung gehören jetzt zur
            // Angabe "Einspeisung" - ohne die frühere eigene Kundenzeile "Registrierung (MaStR)"
            // bleibt nur noch der Hinweis selbst (die Sonnenrose-Vorschau lebt in "Einheiten
            // verwalten", nicht mehr lose auf der Seite).
            unbestaetigteVorschlaege.length > 0 ? (
              <div className="vp-alert vp-alert-info" role="status">
                {unbestaetigteVorschlaege.length === 1
                  ? 'Wir haben eine weitere Einheit an Ihrem Anschluss gefunden.'
                  : `Wir haben ${unbestaetigteVorschlaege.length} weitere Einheiten an Ihrem Anschluss gefunden.`}{' '}
                <button type="button" className="vp-linklike" onClick={() => oeffne({ art: 'registrierung' })}>
                  Ansehen
                </button>
              </div>
            ) : registerHinweis?.moeglicherweiseFehlendeEinheit ? (
              <div className="vp-alert vp-alert-info" role="status">
                Die gemessene PV-Spitze liegt deutlich über der Summe Ihrer bestätigten Einheiten - fehlt eine
                weitere Einheit an Ihrem Anschluss?{' '}
                <button type="button" className="vp-linklike" onClick={() => setMastrOpen(true)}>
                  Anlage verknüpfen
                </button>
              </div>
            ) : null
          }
        >
          {tarif && (
            <Zeile
              icon="zap"
              kat="dynamic"
              label={tarif.label}
              wert={site.tarifArt === 'ohne' ? BITTE_ANGEBEN : tarifArtLabel(site.tarifArt, site.tarifParamCtKwh)}
              warn={site.tarifArt === 'ohne'}
              recht="anlage.verwalten"
              kurzGrund={mehrfachGesperrt}
              onClick={() => oeffne({ art: 'einstellung', setting: tarif })}
            />
          )}
          {/* Review 1 Punkt 1 (Bericht §6.6): "Einspeisung" ersetzt die frühere "Veräußerungsform"
              und die eigenen Zeilen "Direktvermarktung" (Strom & Geld) und "Registrierung (MaStR)"
              (Solaranlage) - EINE Frage, drei Antworten (`EinspeiseverguetungBlatt`). */}
          {verguetungSetting && (
            <VerguetungZeile
              label="Einspeisung"
              stand={verguetung}
              fehler={verguetungFehler}
              onBlatt={() => oeffne({ art: 'verguetung' })}
              onNeuLaden={() => setVerguetungKey((k) => k + 1)}
              folge={folgeZeile('verguetung')}
              kurzGrund={mehrfachGesperrt}
            />
          )}
          {/* "Ein Ort fürs Laden" Scheibe 4 (E5 = A) brachte die Anschlussgrenze schon neben die
              Einspeisegrenze; Scheibe S3 macht aus beiden EINE Zeile "Netzanschluss". Die Rechnung
              selbst bleibt im bewährten `RahmenBlatt`/`saveCustomerChargingFrame`. */}
          <Zeile
            icon="sliders"
            kat="grid"
            label="Netzanschluss"
            wert={[
              gridLimitKw != null ? `Bezug ${fmtNum(gridLimitKw, 'kW', 1)}` : 'Bezug noch nicht hinterlegt',
              site.maxFeedInKw != null ? `Einspeisung ${fmtNum(site.maxFeedInKw, 'kW', 1)}` : 'Einspeisung ohne Grenze',
            ].join(' · ')}
            // Review 1, Punkt 7c: die Zeile schreibt zwei Felder über zwei VERSCHIEDENE Rechte
            // (Bezug über `grenze.eintragen`, Einspeisung über `anlage.verwalten`, siehe
            // `SiteChargingConfigController`/`SiteController`) - EINE Rolle (Unterstützer mit
            // Umfang "Einrichten/Bedienen") hat nur das eine. Die Zeile öffnet daher schon mit
            // irgendeinem der beiden Rechte; das Blatt selbst zeigt jedes Feld einzeln gesperrt,
            // wenn das jeweilige Recht fehlt (nie ein stiller Halb-Speichern-Versuch).
            recht={rollen.darf('grenze.eintragen') ? 'grenze.eintragen' : 'anlage.verwalten'}
            kurzGrund={mehrfachGesperrt}
            onClick={() => oeffne({ art: 'stammdaten', nur: 'netzanschluss' })}
          />
          {/* vp-standort-konzept §6.1 (B1/B3/B6, E3): ein vollständiger Standort (Adresse UND Lage)
              bekommt EINE Zeile mit Adresse und kleiner Karte statt des Standort-Objekts und der
              getrennten Zeile "Standort auf der Karte" - B1 nennt das ausdrücklich den Fall einer
              VOLLSTÄNDIGEN, nur falschen Adresse. Ein Entwurf (es fehlt noch etwas, z. B. gerade
              erst automatisch angelegt) bleibt beim bestehenden "Adresse nachtragen". Captain-
              Korrektur: die vollständige Zeile sieht wie ihre Nachbarn aus (eigenes `<li>`, kein
              `vp-kv`), der Entwurf behält seine alte `vp-kv`-Hülle (Bestandsschutz). */}
          {anlageStandort && standortAntwort && anlageStandort.standort.esFehlt.length === 0 && (
            <AnlageOrtZeile
              siteId={site.id}
              standort={anlageStandort.standort}
              antwort={standortAntwort}
              onGeaendert={(ergebnis) => {
                standortNeuLaden();
                onSiteSaved(ergebnis.site);
              }}
              onStandorteNeuLaden={standortNeuLaden}
            />
          )}
          {anlageStandort && standortAntwort && anlageStandort.standort.esFehlt.length > 0 && (
            <li className="vp-einst-standort">
              <dl className="vp-kv">
                <AnlageStandortZeile
                  anlageStandort={anlageStandort}
                  antwort={standortAntwort}
                  onGeaendert={standortNeuLaden}
                />
              </dl>
            </li>
          )}
          {!(anlageStandort && anlageStandort.standort.esFehlt.length === 0) && (
            <Zeile
              icon="map-pin"
              kat="navy"
              label={koordinatenLabel(anlageStandort)}
              wert={coords ? `${coords} · ${zoneLabel(site.biddingZone)}` : 'noch nicht hinterlegt'}
              sub={coords ? null : 'Ohne Standort auf der Karte gibt es keine Wettervorhersage.'}
              warn={!coords}
              recht="anlage.verwalten"
              kurzGrund={mehrfachGesperrt}
              onClick={() => oeffne({ art: 'stammdaten', nur: 'standort' })}
            />
          )}
          <Zeile icon="home" kat="home" label="Name" wert={site.name} recht="anlage.verwalten" kurzGrund={mehrfachGesperrt} onClick={() => oeffne({ art: 'stammdaten', nur: 'name' })} />
        </Gruppe>
        {/* §6.2/Review 1 Punkt 5: ein roter TEXT-Knopf direkt unter den Angaben, keine eigene
            Gruppe "Weiteres" mehr dafür. */}
        <button type="button" id="technik-loeschen" className="vp-linklike vp-anlage-loeschen-knopf" onClick={() => oeffne({ art: 'loeschen' })}>
          Anlage löschen
        </button>
      </div>

      {/* Was von den früheren Einstellungen noch bleibt, bis spätere Scheiben (S5/S7) es umziehen
          (Netzladen, anzulegender Wert, Speicher, Solaranlage-Registrierung …) - unter den
          Angaben, nicht gleichrangig daneben (§6.2/Review 1, Punkt 5). */}
      <div className="vp-einst-raster vp-einst-rest">
        {/* ---------- Strom & Geld ---------- */}
        {/* Strompreis und Einspeisung stehen seit Scheibe S3 oben bei den fünf Angaben
            (`settingsGroupFor` zeigt `?abschnitt=` dorthin). */}
        <Gruppe id="geld" titel="Strom & Geld">
          {anzulegend && (
            <Zeile
              icon="euro"
              kat="dynamic"
              label={anzulegend.label}
              wert={settingReadValue(anzulegend.id, site, battery)}
              recht="anlage.verwalten"
              kurzGrund={mehrfachGesperrt}
              onClick={() => oeffne({ art: 'einstellung', setting: anzulegend })}
            />
          )}
          {netzladen && (
            <li id="technik-netzladen">
              <div className="vp-einst-zeile is-statisch">
                <Kachel icon="battery-charging" kat="battery" />
                <span className="vp-einst-lab">
                  <b id="einst-netzladen-l">Netzladen</b>
                  <small>Speicher darf aus dem Netz laden – nur ohne EEG-Vergütung</small>
                </span>
                <span className="vp-einst-ende">
                  {canEditSetting(netzladen, battery) ? (
                    mehrfachGesperrt && !rollen.darf('anlage.verwalten') ? (
                      <small>{TEXTE.recht_fehlt}</small>
                    ) : (
                      <Recht aktion="anlage.verwalten"><button
                        type="button"
                        role="switch"
                        aria-checked={site.netzladenErlaubt}
                        aria-labelledby="einst-netzladen-l"
                        className={`vp-switch${site.netzladenErlaubt ? ' on' : ''}`}
                        disabled={schaltBusy != null}
                        onClick={() => void netzladenSetzen(!site.netzladenErlaubt, true)}
                      >
                        <span className="vp-switch-knob" aria-hidden="true" />
                      </button></Recht>
                    )
                  ) : (
                    <span className="vp-einst-wert">{site.netzladenErlaubt ? 'erlaubt' : 'nur Solarladen'}</span>
                  )}
                </span>
              </div>
              {folgeZeile('netzladen')}
              {/* vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 6): „EEG: nur Solarladen" wirkt
                  HIER, nicht in einer Schutz-Fußzeile der ganzen Seite - derselbe Satz wie auf der
                  Steuerung (`protectionItems`), nur dort angezeigt, wo er auch gilt. */}
              {eegSchutz && (
                <p className="vp-note vp-einst-netzladen-schutz">{eegSchutz.tip}</p>
              )}
            </li>
          )}
          {nv && (
            <>
              <Zeile
                id="technik-netzbetreiber"
                icon="pole"
                kat="grid"
                label="Netzbetreiber"
                wert={nv.netzbetreiber ?? 'nicht eingetragen'}
                sub={nv.hinweise[0]?.text ?? null}
                warn={nv.hinweise.length > 0}
                onClick={() => oeffne({ art: 'netzbetreiber' })}
              />
              <Zeile
                id="technik-direktvermarkter"
                icon="trending-up"
                kat="dynamic"
                label="Direktvermarkter"
                wert={direktvermarkterWert(nv)}
                sub={direktvermarkterHinweis(nv)}
                recht="anlage.verwalten"
                kurzGrund={mehrfachGesperrt}
                onClick={() => oeffne({ art: 'direktvermarkter' })}
              />
              <Zeile
                id="technik-einspeisemanagement"
                icon="sliders"
                kat="grid"
                label="Einspeisemanagement"
                wert={einspeisemanagementWert(nv)}
                recht="anlage.verwalten"
                kurzGrund={mehrfachGesperrt}
                onClick={() => oeffne({ art: 'einspeisemanagement' })}
              />
              {steuerungen.flatMap((st) =>
                sortiert(st.einheiten).map((e) => (
                  <Zeile
                    key={e.teil_id}
                    icon={e.einheit_art === 'bhkw_motor' ? 'zap' : e.einheit_art === 'pv_wechselrichter' ? 'sun' : 'cpu'}
                    kat="home"
                    label={einheitName(e)}
                    wert={e.registry_unit_id ?? 'MaStR-Nummer nicht erfasst'}
                    sub={typHinweis(e) ?? ([e.bezeichnung ? einheitNummer(e) : null, einheitTyp(e)].filter(Boolean).join(' · ') || null)}
                    recht="geraet.einrichten"
                    kurzGrund={mehrfachGesperrt}
                    onClick={() => oeffne({ art: 'einheit', geraetId: st.geraet_id, einheit: e })}
                  />
                )),
              )}
            </>
          )}
          {vpGeld.map((s) => (
            <Zeile
              key={s.id}
              icon={s.id === 'abrechnung-leistung' ? 'calendar' : 'euro'}
              kat="grid"
              label={s.label}
              wert={settingReadValue(s.id, site, battery)}
              schloss
              onClick={() => oeffne({ art: 'voltpilot', setting: s })}
            />
          ))}
        </Gruppe>

        {/* ---------- Speicher ---------- */}
        <Gruppe
          id="speicher"
          titel="Speicher"
          vorne={
            batteryNeedsDevice ? (
              <div className="vp-alert vp-alert-warn vp-einst-warnung">
                <span>{BATTERY_NO_DEVICE_WARNING}</span>
                <Recht aktion="geraet.einrichten"><button type="button" className="vp-linklike" onClick={() => oeffne({ art: 'speicher', bearbeiten: true })}>
                  Gerät zuordnen
                </button></Recht>
              </div>
            ) : null
          }
        >
          {assetsError ? (
            <li className="vp-einst-platz">
              <ErrorState
                message="Die Speicherdaten konnten nicht geladen werden."
                onRetry={() => setAssetsReloadKey((k) => k + 1)}
              />
            </li>
          ) : assets === null ? (
            <li className="vp-einst-platz">
              <TextSkeleton lines={2} />
            </li>
          ) : battery == null ? (
            <Zeile
              icon="battery"
              kat="battery"
              label="Speicher hinzufügen"
              sub="Damit der Fahrplan ihn optimal lädt und entlädt."
              recht="geraet.einrichten"
              kurzGrund={mehrfachGesperrt}
              onClick={() => oeffne({ art: 'speicher', bearbeiten: true })}
            />
          ) : (
            <>
              <Zeile
                icon="battery"
                kat="battery"
                label="Kapazität"
                wert={battery.capacityKwh != null ? fmtNum(battery.capacityKwh, 'kWh', 1) : 'nicht hinterlegt'}
                sub="Leistung, Wirkungsgrad, steuerndes Gerät"
                // Wer bearbeiten darf, landet direkt im Formular - kein Lese-Blatt mit „Speicher bearbeiten“ davor.
                onClick={() => oeffne({ art: 'speicher', bearbeiten: rollen.darf('geraet.einrichten') })}
              />
              {schonung && (
                <UmgangZeile
                  setting={schonung}
                  battery={battery}
                  busy={schaltBusy != null}
                  onWahl={(w) => void schonungSetzen(w, true)}
                  onBlatt={() => oeffne({ art: 'einstellung', setting: schonung })}
                  folge={folgeZeile('speicherschonung')}
                  kurzGrund={mehrfachGesperrt}
                />
              )}
            </>
          )}
          {vpSpeicher.map((s) => (
            <Zeile
              key={s.id}
              icon="shield"
              kat="battery"
              label={s.label}
              wert={settingReadValue(s.id, site, battery)}
              schloss
              onClick={() => oeffne({ art: 'voltpilot', setting: s })}
            />
          ))}
        </Gruppe>

      </div>

      <div className="vp-einst-voll">
        <GemeinsameSteuerungAbschnitt siteId={site.id} siteDevices={siteDevices} daten={gemeinsam} deepLinked={anchored === 'gemeinsam'} />

        {/* Steuerlogik Stufe 2: Logiken, die auf der Box mitlaufen - nur hinter dem EINEN Rollen-Tor. */}
        {showTechnicalLayer() && (
          <Suspense fallback={null}>
            <SteuerlogikMitlaufBlatt siteId={site.id} />
          </Suspense>
        )}
      </div>

      {/* vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 6): die frühere Schutz-Fußzeile
          („Läuft immer mit, ganz ohne Einstellung: …") und der Satz „Geräte und VoltPilot-Boxen
          richten Sie im Aufbau ein." sind entfallen - Letzterer verlinkte seit der Seiten-
          Verschmelzung (E1 = A) nur noch auf sich selbst. „EEG: nur Solarladen" steht jetzt am
          Netzladen-Schalter (`eegSchutz` oben), der Rest im Netzanschluss-Blatt unter „Details"
          (`netzanschlussSchutz`, siehe die Zeile „Netzanschluss"). */}

      {/* ---------- das eine Blatt ---------- */}
      <Modal open={blatt != null} onClose={schliesse} title={blattTitel(blattInhalt, battery, koordinatenLabel(anlageStandort))}>
        {blattInhalt?.art === 'stammdaten' && (
          <StammdatenEditForm
            site={site}
            nur={blattInhalt.nur}
            gridLimitKw={gridLimitKw}
            netzanschlussSchutz={netzanschlussSchutz}
            onNetzanschlussSaved={setGridLimitKw}
            onCancel={schliesse}
            onSaved={(updated) => {
              schliesse();
              onSiteSaved(updated);
              onReload(updated.id);
            }}
          />
        )}
        {blattInhalt?.art === 'einstellung' && (
          <div className="vp-einst-blatt">
            {/* Review 2 zu PR #2067, Punkt 3 (§6.13): Strompreis zeigt im ersten Blick weder die
                Erklärzeile noch die "Wirkt auf …"-Chips noch die Bezugspreis-Vorschau - alles drei
                gehört ins ausführliche Preisblatt, nicht in dieses ruhige Blatt. */}
            {blattInhalt.setting.id !== 'stromtarif' && SETTING_HINT[blattInhalt.setting.id] && (
              <p className="vp-note">{SETTING_HINT[blattInhalt.setting.id]}</p>
            )}
            {blattInhalt.setting.id !== 'stromtarif' && <Wirkung id={blattInhalt.setting.id} />}
            <Recht aktion={einstellungsRecht(blattInhalt.setting.id)}><SettingEditForm
              setting={blattInhalt.setting}
              site={site}
              battery={battery}
              onCancel={schliesse}
              onSiteSaved={(updated) => {
                schliesse();
                onSiteSaved(updated);
              }}
              onBatterySaved={(a) => {
                schliesse();
                setAssets(a);
              }}
            /></Recht>
          </div>
        )}
        {blattInhalt?.art === 'verguetung' && verguetung && (
          <div className="vp-einst-blatt">
            {/* Review 2 zu PR #2067, Punkt 1 (§6.13): die Erklärzeile und die "Wirkt auf …"-Chips
                gehören nicht in den ersten Blick dieses Blatts - die Frage selbst sagt schon, was
                die Angabe bewirkt. Nur bei Netzladen (der einzige echte Ruhe-Zustand, kein
                Fragenweg) bleibt die Erklärung, weil dort nichts sonst erklärt, warum der
                Börsenpreis gilt - Direktvermarktung ist seit Review 1 eine normale Antwort
                derselben Frage und zeigt deshalb KEINE Erklärung mehr. */}
            {verguetung.zustand === 'netzladen' && <p className="vp-note">{SETTING_HINT.einspeiseverguetung}</p>}
            <EinspeiseverguetungBlatt
              siteId={site.id}
              stand={verguetung}
              onCancel={schliesse}
              // Dieselbe Entscheidung wie die frühere eigene Zeile "Registrierung (MaStR)": mit
              // bestätigten Einheiten (oder einem Fehler) die volle Pflege, sonst direkt verknüpfen.
              mastrLinkLabel={mastrVerwaltung ? 'Einheiten verwalten ›' : 'Anlage verknüpfen ›'}
              zeigeMastrWeg={mastrVerwaltung}
              onMastr={() => {
                schliesse();
                if (mastrVerwaltung) {
                  oeffne({ art: 'registrierung' });
                } else {
                  setMastrOpen(true);
                }
              }}
              onInbetriebnahmeGespeichert={() => setVerguetungKey((k) => k + 1)}
              onDirektvermarktung={() => {
                schliesse();
                void (async () => {
                  if (site.plantKind !== 'direktvermarktung') {
                    try {
                      const updated = await api.updateSite(site.id, buildSitePayload(site, { plantKind: 'direktvermarktung' }));
                      onSiteSaved(updated);
                    } catch {
                      // Best-effort: die Anlage erreicht die Zielseite trotzdem: dort lässt sich die
                      // Veräußerungsform ebenfalls setzen, ein zweiter Versuch ist kein Holzweg.
                    }
                  }
                  window.location.hash = hashForRoute(anlageRoute(site.id, 'direktvermarktung'));
                })();
              }}
              onSaved={(neu, vorher, gueltigAb) => {
                schliesse();
                setVerguetung(neu);
                setFolge({
                  key: 'verguetung',
                  text: verguetungFolge(neu),
                  zurueck: () => void verguetungZurueck(vorher, gueltigAb),
                });
              }}
            />
          </div>
        )}
        {blattInhalt?.art === 'voltpilot' && (
          <div className="vp-einst-blatt">
            <p className="vp-einst-gross">{settingReadValue(blattInhalt.setting.id, site, battery)}</p>
            <p className="vp-note">{VOLTPILOT_ROW_NOTE}</p>
            <Wirkung id={blattInhalt.setting.id} />
          </div>
        )}
        {blattInhalt?.art === 'speicher' && (
          <div className="vp-einst-blatt">
            <BatteryControlSection
              key={blattInhalt.bearbeiten ? 'bearbeiten' : 'lesen'}
              siteId={site.id}
              battery={battery}
              devices={siteDevices}
              startEditing={blattInhalt.bearbeiten}
              onSaved={(a) => {
                setAssets(a);
                if (blattInhalt.bearbeiten) schliesse();
              }}
              onEditCancel={blattInhalt.bearbeiten ? schliesse : undefined}
            />
          </div>
        )}
        {blattInhalt?.art === 'registrierung' &&
          (assetsError ? (
            <ErrorState
              message="Die Anlagendaten konnten nicht geladen werden."
              onRetry={() => setAssetsReloadKey((k) => k + 1)}
            />
          ) : (
            <RegistrierungInhalt
              siteId={site.id}
              assets={linkedAssets}
              registerEinheiten={registerEinheiten ?? []}
              lastFetched={lastFetched ?? null}
              onAbrufen={() => {
                schliesse();
                setMastrOpen(true);
              }}
              onVorschlagAnsehen={(nummer) => {
                schliesse();
                setMastrPrefill(nummer);
                setMastrOpen(true);
              }}
            />
          ))}
        {blattInhalt?.art === 'netzbetreiber' && nv && <NetzbetreiberBlatt nv={nv} />}
        {blattInhalt?.art === 'direktvermarkter' && nv && (
          <DirektvermarkterForm
            siteId={site.id}
            nv={nv}
            onCancel={schliesse}
            onSaved={(neu) => {
              erzeuger.setzeNetzVermarktung(neu);
              schliesse();
            }}
          />
        )}
        {blattInhalt?.art === 'einspeisemanagement' && nv && (
          <EinspeisemanagementForm
            siteId={site.id}
            nv={nv}
            onCancel={schliesse}
            onSaved={(neu) => {
              erzeuger.setzeNetzVermarktung(neu);
              schliesse();
            }}
          />
        )}
        {blattInhalt?.art === 'einheit' && (
          <EinheitForm
            key={blattInhalt.einheit.teil_id}
            geraetId={blattInhalt.geraetId}
            einheit={blattInhalt.einheit}
            onCancel={schliesse}
            onSaved={() => {
              erzeuger.neuLaden();
              schliesse();
            }}
          />
        )}
        {blattInhalt?.art === 'loeschen' && (
          <DangerZone
            recht="anlage.verwalten"
            variant="inline"
            actionLabel="Anlage löschen"
            description="Eine gelöschte Anlage kann nicht wiederhergestellt werden."
            consequences={deleteConsequences()}
            confirmLabel="Endgültig löschen"
            typeToConfirm={site.name}
            busy={deleteBusy}
            error={deleteError}
            onConfirm={() => void deleteSite()}
          />
        )}
      </Modal>

      <MastrDrawer
        site={site}
        open={mastrOpen}
        initialNummer={mastrPrefill}
        onClose={() => {
          setMastrOpen(false);
          setMastrPrefill(null);
        }}
        onApplied={(einheiten) => {
          setRegisterEinheiten(einheiten);
          // Die Summen-Zeile (asset.pv_capacity_kwp) hat der Server mit-
          // synchronisiert (Abschnitt 5.2) - neu lesen statt raten.
          setAssetsReloadKey((k) => k + 1);
          // Inbetriebnahme und kWp aus dem Register: die Herleitung neu lesen.
          setVerguetungKey((k) => k + 1);
        }}
      />
    </div>
  );
}

function blattTitel(b: BlattArt | null, battery: SiteAsset | null, standortZeile: string): string {
  switch (b?.art) {
    case 'stammdaten':
      // Die Standort-Zeile heißt je nach Standort-Objekt „Standort" oder „Standort auf der Karte".
      return b.nur === 'standort' ? standortZeile : STAMMDATEN_TITEL[b.nur];
    case 'einstellung':
    case 'voltpilot':
      return b.setting.label;
    case 'verguetung':
      return 'Einspeisung';
    case 'speicher':
      return battery ? 'Speicher' : 'Speicher hinzufügen';
    case 'registrierung':
      return 'Registrierung (MaStR)';
    case 'loeschen':
      return 'Anlage löschen';
    case 'netzbetreiber':
      return 'Netzbetreiber';
    case 'direktvermarkter':
      return 'Direktvermarkter';
    case 'einspeisemanagement':
      return 'Einspeisemanagement';
    case 'einheit':
      return einheitName(b.einheit);
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------

type Kategorie = 'home' | 'dynamic' | 'grid' | 'navy' | 'battery' | 'gefahr';

function Kachel({ icon, kat }: { icon: IconName; kat: Kategorie }) {
  return (
    <span className={`vp-einst-tile is-${kat}`} aria-hidden="true">
      <Icon name={icon} size={16} />
    </span>
  );
}

/** Eine Gruppe: Überschrift und eine ruhige, weiße Liste. */
function Gruppe({
  id,
  titel,
  vorne,
  children,
}: {
  id: TechnikAbschnitt | 'weiteres';
  titel: string;
  vorne?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={`technik-${id}`} className="vp-einst-grp" aria-labelledby={`technik-${id}-h`}>
      {/* h2, nicht h3: die Seite trägt bereits ein h1, kein h2 dazwischen (1.3.1). */}
      <h2 id={`technik-${id}-h`}>{titel}</h2>
      {vorne}
      <ul className="vp-einst-liste">{children}</ul>
    </section>
  );
}

/**
 * Eine Zeile: Kachel · Name mit aktuellem Wert · Pfeil. Das Schloss ersetzt den
 * Pfeil, wo VoltPilot den Wert eingerichtet hat - getippt erklärt ein Blatt,
 * wie er sich ändern lässt.
 */
function Zeile({
  id,
  icon,
  kat,
  label,
  wert = null,
  sub = null,
  warn = false,
  schloss = false,
  gefahr = false,
  recht,
  statisch = false,
  kurzGrund = false,
  onClick,
  nach = null,
}: {
  id?: string;
  icon: IconName;
  kat: Kategorie;
  label: string;
  wert?: ReactNode;
  sub?: ReactNode;
  warn?: boolean;
  schloss?: boolean;
  gefahr?: boolean;
  /** Was unter der Zeile im selben Eintrag steht (die Folge nach dem Speichern). */
  nach?: ReactNode;
  /**
   * Das Recht, das die Änderung hinter dieser Zeile braucht (UEMS AP-03 IP-12). Ohne
   * es bleibt der Wert lesbar, die Zeile öffnet nichts, und der Grund steht darunter.
   */
  recht?: string;
  /**
   * Es gibt hier nichts zu tun: die Zeile nennt Wert und Grund und öffnet kein
   * Blatt (ein Blatt mit nur einem Satz und „Verstanden" wäre ein unnötiges Modal).
   */
  statisch?: boolean;
  /**
   * B14: fehlen derselben Person MEHRERE Rechte auf dieser Seite (ein Installateur ohne
   * Schreibrecht sieht acht gesperrte Zeilen), sagt EINE Zeile gemeinsam, wer helfen kann
   * (`TechnikSection`); jede einzelne Zeile nennt hier nur noch den kurzen Satz, statt ihn
   * acht Mal zu wiederholen.
   */
  kurzGrund?: boolean;
  onClick: () => void;
}) {
  const rollen = useRollen();
  const ohneRecht = recht != null && !rollen.darf(recht);
  if (ohneRecht || statisch) {
    return (
      <li id={id}>
        <div className={`vp-einst-zeile is-statisch${gefahr ? ' is-gefahr' : ''}`}>
          <Kachel icon={icon} kat={kat} />
          <span className="vp-einst-lab">
            <b>{label}</b>
            {wert != null && <span className="vp-einst-wert">{wert}</span>}
            {ohneRecht ? (
              <small>
                {kurzGrund ? TEXTE.recht_fehlt : <Recht aktion={recht}>{null}</Recht>}
              </small>
            ) : (
              sub && <small className={warn ? 'is-warn' : undefined}>{sub}</small>
            )}
          </span>
          <span />
        </div>
        {nach}
      </li>
    );
  }
  return (
    <li id={id}>
      <button
        type="button"
        className={`vp-einst-zeile${gefahr ? ' is-gefahr' : ''}`}
        onClick={onClick}
        aria-haspopup="dialog"
      >
        <Kachel icon={icon} kat={kat} />
        <span className="vp-einst-lab">
          <b>{label}</b>
          {wert != null && <span className="vp-einst-wert">{wert}</span>}
          {sub && <small className={warn ? 'is-warn' : undefined}>{sub}</small>}
        </span>
        <span className="vp-einst-ende">
          {schloss ? (
            <span className="vp-einst-schloss" title="Von VoltPilot eingerichtet">
              <Icon name="lock" size={15} />
              <span className="vp-visually-hidden">Von VoltPilot eingerichtet</span>
            </span>
          ) : (
            <Icon name="chevron-right" size={18} />
          )}
        </span>
      </button>
      {nach}
    </li>
  );
}

/**
 * Die Zeile „Einspeisevergütung" unter dem Stromtarif: der Satz, der gerade
 * gilt, und darunter, woher er kommt („hergeleitet aus EEG, Inbetriebnahme …"
 * bzw. „von Ihnen angegeben"). Ohne Grundlage steht „Ohne Angabe" da - nie eine
 * Null. Bei Direktvermarktung und Netzladen öffnet sie ein erklärendes Blatt
 * ohne Recht-Schranke (es ändert nichts), sonst braucht sie „Anlage verwalten"
 * wie der Stromtarif.
 */
function VerguetungZeile({
  label,
  stand,
  fehler,
  onBlatt,
  onNeuLaden,
  folge,
  kurzGrund = false,
}: {
  label: string;
  stand: Einspeiseverguetung | null;
  fehler: boolean;
  onBlatt: () => void;
  onNeuLaden: () => void;
  folge: ReactNode;
  /** B14: siehe `Zeile`. */
  kurzGrund?: boolean;
}) {
  if (fehler) {
    return (
      <Zeile
        id="technik-verguetung"
        icon="sun"
        kat="dynamic"
        label={label}
        wert="nicht geladen"
        sub="Tippen, um es erneut zu versuchen"
        warn
        onClick={onNeuLaden}
      />
    );
  }
  if (stand == null) {
    return (
      <Zeile id="technik-verguetung" icon="sun" kat="dynamic" label={label} wert="wird geladen …" onClick={() => undefined} />
    );
  }
  const z = verguetungZeile(stand);
  // Review 1 Punkt 3 (§6.2): fehlende Angabe ist "Bitte angeben" (orange), nicht "Ohne Angabe" -
  // nur an DIESER Zeile; "Gilt jetzt" im Blatt selbst bleibt unverändert.
  const wert = z.wert === OHNE_ANGABE ? BITTE_ANGEBEN : z.wert;
  // Netzladen ist der einzige echte Ruhe-Zustand (eine Batterie-Einstellung, unabhängig von der
  // Veräußerungsform) - Direktvermarktung ist seit Review 1 Punkt 1 eine normale, klickbare
  // dritte Antwort derselben Zeile/desselben Blatts.
  if (stand.zustand === 'netzladen') {
    const ruht = ruhtErklaerung(stand);
    return (
      <Zeile
        id="technik-verguetung"
        icon="sun"
        kat="dynamic"
        label={label}
        wert={wert}
        sub={ruht ? <>{z.sub}<span className="vp-einst-grund">{ruht}</span></> : z.sub}
        statisch
        onClick={onBlatt}
        nach={folge}
      />
    );
  }
  return (
    <Zeile
      id="technik-verguetung"
      icon="sun"
      kat="dynamic"
      label={label}
      wert={wert}
      // Review 2 zu PR #2067, Punkt 2 (§6.2): fehlende Angabe ist NUR "Bitte angeben" (orange) -
      // keine zweite Zeile "Vergütung nicht hinterlegt" darunter.
      sub={z.wert === OHNE_ANGABE ? undefined : z.sub}
      warn={z.warn}
      recht="anlage.verwalten"
      kurzGrund={kurzGrund}
      onClick={onBlatt}
      nach={folge}
    />
  );
}

/**
 * „Umgang mit dem Speicher": drei Stufen als Umschalter, die direkt wirken.
 * Eine von VoltPilot eingerichtete „individuelle" Einstellung öffnet
 * stattdessen das Blatt - dort steht, dass eine Wahl sie ersetzt (ein
 * Rückgängig könnte sie nicht wiederherstellen).
 */
function UmgangZeile({
  setting,
  battery,
  busy,
  onWahl,
  onBlatt,
  folge,
  kurzGrund = false,
}: {
  setting: ModeSettingDef;
  battery: SiteAsset;
  busy: boolean;
  onWahl: (w: SpeicherschonungPreset) => void;
  onBlatt: () => void;
  folge: ReactNode;
  /** B14: siehe `Zeile`. */
  kurzGrund?: boolean;
}) {
  const editierbar = canEditSetting(setting, battery);
  const wahl = presetOf(battery.speicherschonung);
  if (editierbar && wahl == null) {
    return (
      <Zeile
        icon="shield"
        kat="battery"
        label={setting.label}
        wert={speicherschonungLabel(battery.speicherschonung)}
        recht="geraet.einrichten"
        kurzGrund={kurzGrund}
        onClick={onBlatt}
      />
    );
  }
  const aktuell = SPEICHERSCHONUNG_OPTIONS.find((o) => o.value === wahl);
  return (
    <li id="technik-umgang">
      <div className="vp-einst-zeile is-statisch">
        <Kachel icon="shield" kat="battery" />
        <span className="vp-einst-lab">
          <b id="einst-umgang-l">{setting.label}</b>
          <small>
            {editierbar
              ? aktuell?.recommended
                ? 'Empfohlen'
                : 'Wirkt ab dem nächsten Fahrplan'
              : 'Erst Kapazität und Leistungen eintragen'}
          </small>
        </span>
        <span />
      </div>
      {/* B14: dieselbe Rechte-Zeile wie oben am früh zurückkehrenden Zweig - ohne `kurzGrund` wiederholte
          auch dieser Baustein den Kundenadministrator-Satz. */}
      {kurzGrund ? (
        <p className="vp-note">{TEXTE.recht_fehlt}</p>
      ) : (
        <Recht aktion="geraet.einrichten"><div className="vp-einst-seg" role="radiogroup" aria-labelledby="einst-umgang-l">
          {SPEICHERSCHONUNG_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={wahl === o.value}
              title={o.sentence}
              disabled={!editierbar || busy}
              onClick={() => wahl !== o.value && onWahl(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div></Recht>
      )}
      {folge}
    </li>
  );
}

/** „Wirkt auf …" und die Art der Zahl - seit E5 im Blatt, nicht an der Zeile. */
function Wirkung({ id }: { id: ModeSettingDef['id'] }) {
  const chips = effectChips(id);
  const honesty = honestyOf(id);
  if (chips.length === 0 && !honesty) return null;
  return (
    <ul className="vp-setting-chips">
      {chips.map((c) => (
        <li key={c} className="vp-setting-chip">
          {c}
        </li>
      ))}
      {honesty && (
        <li className={`vp-setting-chip vp-setting-prov vp-setting-prov-${honesty}`} title={honestyNote(honesty)}>
          {PROVENIENZ[honesty].label}
        </li>
      )}
    </ul>
  );
}

/** Die registrierten Werte aus dem Marktstammdatenregister - mit dem Weg zum Neuabruf. */
function RegistrierungInhalt({
  siteId,
  assets,
  registerEinheiten,
  lastFetched,
  onAbrufen,
  onVorschlagAnsehen,
}: {
  siteId: string;
  assets: SiteAsset[];
  /** S1/S2/S3: jede Einheit der Anlage, bestätigt oder vorgeschlagen (E5). */
  registerEinheiten: RegisterEinheit[];
  lastFetched: string | null;
  onAbrufen: () => void;
  onVorschlagAnsehen: (registryUnitId: string) => void;
}) {
  const pvEinheiten = registerEinheiten.filter((e) => e.art === 'pv' && e.bestaetigtAm != null);
  const speicherEinheiten = registerEinheiten.filter((e) => e.art === 'speicher' && e.bestaetigtAm != null);
  const vorschlaege = registerEinheiten.filter((e) => e.bestaetigtAm == null && e.registryUnitId != null);
  const pv = assets.find((a) => a.type === 'pv');
  const speicher = assets.find((a) => a.type === 'battery');

  return (
    <div className="vp-einst-blatt">
      <p className="vp-note">
        Prognose und Optimierung rechnen mit den amtlich registrierten Werten
        {lastFetched ? ` · zuletzt abgerufen ${fmtRelative(lastFetched)}` : '.'}
      </p>
      {vorschlaege.length > 0 && (
        <div className="vp-alert vp-alert-info">
          <p style={{ marginTop: 0 }}>
            {vorschlaege.length === 1
              ? 'Wir haben eine weitere Einheit an Ihrem Anschluss gefunden - noch nicht übernommen.'
              : `Wir haben ${vorschlaege.length} weitere Einheiten an Ihrem Anschluss gefunden - noch nicht übernommen.`}
          </p>
          {vorschlaege.map((v) => (
            <Button
              key={v.id}
              variant="outline"
              size="sm"
              style={{ marginRight: 'var(--vp-space-2)', marginBottom: 'var(--vp-space-2)' }}
              onClick={() => onVorschlagAnsehen(v.registryUnitId!)}
            >
              {v.registryUnitId} ansehen
            </Button>
          ))}
        </div>
      )}
      {pvEinheiten.length >= 2 ? (
        <dl className="vp-kv">
          {pvEinheiten.map((e, i) => (
            <div className="vp-kv-row" key={e.id}>
              <dt className="vp-kv-k">
                {i === 0 ? 'Älteste' : i === pvEinheiten.length - 1 ? 'Neueste' : `Einheit ${i + 1}`}
                {e.inbetriebnahme ? ` seit ${e.inbetriebnahme.slice(0, 4)}` : ''}
              </dt>
              <dd className="vp-kv-v vp-mono">
                {e.leistungKwp != null ? fmtNum(e.leistungKwp, 'kWp', 2) : '-'} · {e.registryUnitId}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        pv && (
          <dl className="vp-kv">
            <div className="vp-kv-row">
              <dt className="vp-kv-k">PV-Leistung</dt>
              <dd className="vp-kv-v">
                {pv.pvCapacityKwp != null ? fmtNum(pv.pvCapacityKwp, 'kWp', 2) : '-'}
                {pv.moduleCount != null ? ` · ${pv.moduleCount} Module` : ''}
              </dd>
            </div>
            <div className="vp-kv-row">
              <dt className="vp-kv-k">Ausrichtung / Neigung</dt>
              <dd className="vp-kv-v">
                {pv.azimuthDeg != null
                  ? compassLabel(pv.azimuthDeg) ?? fmtNum(pv.azimuthDeg, '°', 0)
                  : 'Standard (Süd)'}
                {' · '}
                {pv.tiltDeg != null ? fmtNum(pv.tiltDeg, '°', 0) : 'Standard (30°)'}
              </dd>
            </div>
            <div className="vp-kv-row">
              <dt className="vp-kv-k">MaStR-Nummer PV</dt>
              <dd className="vp-kv-v vp-mono">{pv.registryUnitId}</dd>
            </div>
          </dl>
        )
      )}
      {pvEinheiten.length > 0 && <GeraeteZuordnung siteId={siteId} einheiten={pvEinheiten} />}
      {speicherEinheiten.length > 0 ? (
        <dl className="vp-kv">
          {speicherEinheiten.map((e) => (
            <div className="vp-kv-row" key={e.id}>
              <dt className="vp-kv-k">MaStR-Nummer Speicher</dt>
              <dd className="vp-kv-v vp-mono">{e.registryUnitId}</dd>
            </div>
          ))}
        </dl>
      ) : (
        speicher?.registryUnitId && (
          <dl className="vp-kv">
            <div className="vp-kv-row">
              <dt className="vp-kv-k">MaStR-Nummer Speicher</dt>
              <dd className="vp-kv-v vp-mono">{speicher.registryUnitId}</dd>
            </div>
          </dl>
        )
      )}
      <Recht aktion="anlage.verwalten">
        <Button variant="outline" size="sm" iconLeft={<Icon name="refresh-cw" size={16} />} onClick={onAbrufen}>
          {pvEinheiten.length > 0 ? 'Weitere Einheit verknüpfen' : 'Neu aus dem Register abrufen'}
        </Button>
      </Recht>
    </div>
  );
}

/**
 * S5 (vp-mastr-mehrere-einheiten-konzept §5.1/§8, "Zuordnung zu
 * Wechselrichtern"): je bestätigter PV-Einheit die Geräte, die sie speisen -
 * freiwillig, reine Anzeige, keine Berechnung hängt daran. Lädt die
 * Zuordnung EINMAL für die ganze Anlage (ein Fetch, nicht je Einheit).
 */
function GeraeteZuordnung({ siteId, einheiten }: { siteId: string; einheiten: RegisterEinheit[] }) {
  const [daten, setDaten] = useState<EinheitGeraet | null>(null);
  const [zuordnenFuer, setZuordnenFuer] = useState<string | null>(null);
  const [auswahl, setAuswahl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [entfernenBusy, setEntfernenBusy] = useState<string | null>(null);

  const laden = () => {
    api
      .einheitGeraet(siteId)
      .then(setDaten)
      .catch(() => undefined);
  };
  useEffect(laden, [siteId]);

  if (daten == null) return null;

  async function zuordnen() {
    if (!zuordnenFuer || !auswahl) return;
    const kandidat = daten!.freieGeraete.find((k) => `${k.art}:${k.id}` === auswahl);
    if (!kandidat) return;
    setBusy(true);
    setFehler(null);
    try {
      const neu = await api.einheitGeraetZuordnen(siteId, zuordnenFuer, kandidat.id, kandidat.art);
      setDaten(neu);
      setZuordnenFuer(null);
      setAuswahl(null);
    } catch {
      setFehler('Das Gerät konnte nicht zugeordnet werden. Bitte versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  }

  async function entfernen(einheitId: string, linkId: string) {
    setEntfernenBusy(linkId);
    setFehler(null);
    try {
      const neu = await api.einheitGeraetEntfernen(siteId, einheitId, linkId);
      setDaten(neu);
    } catch {
      setFehler('Das Gerät konnte nicht entfernt werden. Bitte versuchen Sie es erneut.');
    } finally {
      setEntfernenBusy(null);
    }
  }

  return (
    <div className="vp-geraete-zuordnung">
      <h4 className="vp-kv-k" style={{ marginBottom: 'var(--vp-space-2)' }}>
        Geräte
      </h4>
      {fehler && (
        <div className="vp-alert vp-alert-err" role="alert" style={{ marginBottom: 'var(--vp-space-2)' }}>
          {fehler}
        </div>
      )}
      {einheiten.map((e) => {
        const zugeordnet = daten.zuordnungen.filter((z) => z.einheitId === e.id);
        return (
          <div key={e.id} className="vp-geraete-zuordnung-zeile">
            {/* NIE die rohe registryUnitId wiederholen - sie steht schon in
                der Liste darüber; ein zweiter Treffer macht Text-Suchen dort
                mehrdeutig. */}
            <span className="vp-note">
              {e.bezeichnung ?? (e.inbetriebnahme ? `Einheit seit ${e.inbetriebnahme.slice(0, 4)}` : 'Einheit')}
            </span>
            <ul className="vp-geraete-zuordnung-liste">
              {zugeordnet.map((z) => (
                <li key={z.id}>
                  {z.bezeichnung}
                  <Recht aktion="geraet.einrichten">
                    <button
                      type="button"
                      className="vp-linklike"
                      aria-label={`${z.bezeichnung} nicht mehr zuordnen`}
                      disabled={entfernenBusy === z.id}
                      onClick={() => void entfernen(e.id, z.id)}
                    >
                      {entfernenBusy === z.id ? 'wird entfernt …' : 'entfernen'}
                    </button>
                  </Recht>
                </li>
              ))}
              {zugeordnet.length === 0 && <li className="vp-note">Kein Gerät zugeordnet</li>}
            </ul>
            {daten.freieGeraete.length > 0 && (
              <Recht aktion="geraet.einrichten">
                <Button variant="ghost" size="sm" onClick={() => { setFehler(null); setZuordnenFuer(e.id); }}>
                  + Gerät zuordnen
                </Button>
              </Recht>
            )}
          </div>
        );
      })}
      <Modal open={zuordnenFuer != null} onClose={() => setZuordnenFuer(null)} title="Gerät zuordnen">
        <div className="vp-setting-editform">
          <VpPicker
            label="Welches Gerät speist diese Einheit?"
            options={daten.freieGeraete.map((k) => ({
              value: `${k.art}:${k.id}`,
              label: k.bezeichnung,
              sub: k.nennleistungKw != null ? fmtNum(k.nennleistungKw, 'kW', 1) : null,
            }))}
            value={auswahl}
            onChange={setAuswahl}
          />
          {fehler && (
            <div className="vp-alert vp-alert-err" role="alert" style={{ marginTop: 'var(--vp-space-2)' }}>
              {fehler}
            </div>
          )}
          <div className="vp-setting-editactions">
            <Button variant="ghost" size="sm" onClick={() => setZuordnenFuer(null)} disabled={busy}>
              Abbrechen
            </Button>
            <Button variant="primary" size="sm" onClick={() => void zuordnen()} disabled={busy || !auswahl}>
              {busy ? 'Wird zugeordnet …' : 'Zuordnen'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** Das eine Feld, das eine Zeile der Einstellungen öffnet. */
export type StammdatenFeld = 'name' | 'veraeusserung' | 'netzanschluss' | 'standort';

/** Der Titel des Blatts je Zeile - wortgleich mit der Zeile, die es öffnet. */
const STAMMDATEN_TITEL: Record<StammdatenFeld, string> = {
  name: 'Name',
  veraeusserung: VERAEUSSERUNGSFORM_LABEL,
  netzanschluss: 'Netzanschluss',
  standort: 'Standort',
};

/**
 * Das Formular der Grunddaten: Name, Veräußerungsform und die Einspeisegrenze - dazu, nur ohne
 * vollständigen Standort (vp-standort-konzept: die Zeile „Standort" mit `AnlageOrtZeile`/
 * `AnlageOrtBlatt` übernimmt Gebotszone und Kartenpunkt sonst, B6: die Gebotszone folgt dem Land,
 * niemand trägt sie von Hand ein), die alte Gebotszone+Karte als Rückfall. Es trägt die WHOLE
 * site unverändert mit (`buildSitePayload`, Voll-Repräsentation), damit ein fokussierter Save nie
 * ein Feld blankt, das eine andere Zeile besitzt.
 *
 * Mit `nur` zeigt es genau das Feld der Zeile, die es geöffnet hat (Standort = Karte und
 * Gebotszone) - wer den Namen ändert, sieht nicht die Karte und zwei Absätze zur Einspeisung.
 * Gespeichert wird trotzdem die ganze Anlage.
 */
export function StammdatenEditForm({
  site,
  nur,
  gridLimitKw = null,
  netzanschlussSchutz = [],
  onCancel,
  onSaved,
  onNetzanschlussSaved,
}: {
  site: Site;
  nur?: StammdatenFeld;
  /** „Bezug höchstens" (Scheibe S3): lebt NICHT auf `Site`, sondern in `ChargingConfig` - die
   *  Aufruferin hat ihn schon geladen (dieselbe Zeile zeigt ihn), hier nur zum Vorbelegen. */
  gridLimitKw?: number | null;
  /** Nur mit `nur === 'netzanschluss'` (Review 1, Punkt 7d): was unter „Details" wirklich für
   *  DIESE Anlage mitläuft - dieselbe Ableitung wie auf der Steuerung, nie ein erfundener Satz. */
  netzanschlussSchutz?: ProtectionItem[];
  onCancel: () => void;
  onSaved: (updated: Site) => void;
  /** Nur mit `nur === 'netzanschluss'`: der neu gespeicherte „Bezug höchstens" (kW), oder `null`. */
  onNetzanschlussSaved?: (gridLimitKw: number | null) => void;
}) {
  const zeige = (f: StammdatenFeld) => nur == null || nur === f;
  const rollen = useRollen();
  const [name, setName] = useState(site.name);
  const [biddingZone, setBiddingZone] = useState(site.biddingZone);
  const [plantKind, setPlantKind] = useState<PlantKind>(site.plantKind ?? 'eigenverbrauch');
  const [lat, setLat] = useState<number | null>(site.latitude ?? null);
  const [lon, setLon] = useState<number | null>(site.longitude ?? null);
  const [maxFeedIn, setMaxFeedIn] = useState(premiumInputText(site.maxFeedInKw ?? null));
  const [gridLimit, setGridLimit] = useState(premiumInputText(gridLimitKw));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Review 1, Punkt 7c: zwei verschiedene Rechte für zwei verschiedene Felder dieses EINEN
  // Blatts (Bezug `grenze.eintragen`, Einspeisung `anlage.verwalten`) - jedes Feld bleibt mit dem
  // fehlenden Recht lesbar und gesperrt, nie ein stiller Halb-Speichern-Versuch.
  const darfBezug = nur !== 'netzanschluss' || rollen.darf('grenze.eintragen');
  const darfEinspeisung = nur !== 'netzanschluss' || rollen.darf('anlage.verwalten');

  async function save() {
    if (nur === 'netzanschluss') {
      // Punkt 7a: „Bezug höchstens" ist der Netzanschluss selbst, aber wer ihn noch nicht kennt,
      // muss trotzdem speichern können - leer bleibt „noch nicht hinterlegt" (kein Fehler).
      const gridLimitValue = darfBezug ? parseFeedInCapInput(gridLimit) : null;
      if (gridLimitValue === undefined) {
        setError('Bitte geben Sie den Bezug höchstens als Zahl in kW an, z. B. 30.');
        return;
      }
      const maxFeedInValue = darfEinspeisung ? parseFeedInCapInput(maxFeedIn) : null;
      if (maxFeedInValue === undefined) {
        setError('Bitte geben Sie die maximale Einspeisung als Zahl in kW an, z. B. 75.');
        return;
      }
      setBusy(true);
      setError(null);
      // Punkt 7b/7c: zuerst die Seite (das strengere Recht, `anlage.verwalten`) - scheitert sie,
      // ist noch NICHTS geändert. Der Bezug (das schwächere Recht, `grenze.eintragen`) speichert
      // danach EINZELN und fehlertolerant: scheitert er, zeigt die Zeile hinterher trotzdem den
      // wahren Stand (die Seite ist ja schon gespeichert), und das Blatt sagt genau, was fehlte -
      // nie denselben allgemeinen Satz für einen echten Teilerfolg.
      let siteSaved: Site | null = null;
      let einspeisungFehler: string | null = null;
      if (darfEinspeisung) {
        try {
          siteSaved = await api.updateSite(site.id, buildSitePayload(site, { maxFeedInKw: maxFeedInValue }));
        } catch (e) {
          einspeisungFehler =
            e instanceof ApiError && e.status === 400
              ? 'Einspeisung: ungültige Eingabe.'
              : 'Einspeisung konnte nicht gespeichert werden.';
        }
      }
      let bezugFehler: string | null = null;
      if (darfBezug && gridLimitValue != null && einspeisungFehler == null) {
        try {
          await api.saveCustomerChargingFrame(site.id, { gridLimitKw: gridLimitValue });
          onNetzanschlussSaved?.(gridLimitValue);
        } catch {
          bezugFehler = 'Bezug konnte nicht gespeichert werden.';
        }
      }
      setBusy(false);
      if (einspeisungFehler || bezugFehler) {
        setError([einspeisungFehler, bezugFehler].filter(Boolean).join(' ') + ' Bitte erneut versuchen.');
        return;
      }
      // Erfolg: entweder wurde die Seite gespeichert (`siteSaved`), oder es gab mit dem einen
      // vorhandenen Recht (`grenze.eintragen` ohne `anlage.verwalten`) nichts an ihr zu ändern -
      // dann schließt das Blatt mit der unveränderten Seite.
      onSaved(siteSaved ?? site);
      return;
    }
    if (!name.trim()) return;
    const maxFeedInValue = parseFeedInCapInput(maxFeedIn);
    if (maxFeedInValue === undefined) {
      setError('Bitte geben Sie die maximale Einspeisung als Zahl in kW an, z. B. 75.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateSite(
        site.id,
        buildSitePayload(site, {
          name: name.trim(),
          biddingZone,
          latitude: lat,
          longitude: lon,
          plantKind,
          maxFeedInKw: maxFeedInValue,
        }),
      );
      onSaved(updated);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 400
          ? 'Ungültige Eingabe. Bitte prüfen Sie Ihre Angaben.'
          : 'Die Änderungen konnten nicht gespeichert werden. Bitte versuchen Sie es erneut.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-tech-editform">
      <div className="vp-form-stack">
        {zeige('name') && <Input
          label={nur ? 'Name' : 'Name *'}
          value={name}
          autoFocus
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
        />}
        {zeige('standort') && <VpPicker
          id="edit-site-zone"
          label="Gebotszone"
          options={[
            { value: 'DE-LU', label: 'DE-LU (Deutschland/Luxemburg)' },
            { value: 'AT', label: 'AT (Österreich)' },
            { value: 'CH', label: 'CH (Schweiz)' },
          ]}
          value={biddingZone}
          onChange={setBiddingZone}
        />}
        {zeige('veraeusserung') && <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <VpPicker
            id="edit-site-plant-kind"
            label={VERAEUSSERUNGSFORM_LABEL}
            options={[
              { value: 'eigenverbrauch', label: 'Eigenverbrauch (Haushalt/Gewerbe)' },
              {
                value: 'direktvermarktung',
                label: 'Direktvermarktung (Einspeisung am Markt)',
              },
            ]}
            value={plantKind}
            onChange={(v) => setPlantKind(v as PlantKind)}
          />
          <p className="vp-note" style={{ margin: 0 }}>
            {VERAEUSSERUNGSFORM_FRAGE} {VERAEUSSERUNGSFORM_TIP}
          </p>
        </div>}
        {zeige('standort') && <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <label style={{ fontSize: '0.9rem', fontWeight: 600 }}>Standort auf der Karte</label>
          <LocationMap
            lat={lat}
            lon={lon}
            onChange={(la, lo) => {
              setLat(la);
              setLon(lo);
            }}
          />
          <p className="vp-note" style={{ margin: 0 }}>
            Verschieben Sie den Pin auf Ihren Standort - nötig für die Wettervorhersage. Optional.
          </p>
        </div>}
        {nur === 'netzanschluss' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
            {darfBezug ? (
              <Input
                label="Bezug höchstens (kW)"
                placeholder="z. B. 30"
                inputMode="decimal"
                value={gridLimit}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setGridLimit(e.target.value)}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Bezug höchstens (kW)</span>
                <span className="vp-einst-wert">
                  {gridLimitKw != null ? fmtNum(gridLimitKw, 'kW', 1) : 'noch nicht hinterlegt'}
                </span>
                <small>{TEXTE.recht_fehlt}</small>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {darfEinspeisung ? (
                <Input
                  label="Einspeisung höchstens (kW)"
                  placeholder="z. B. 75"
                  inputMode="decimal"
                  value={maxFeedIn}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxFeedIn(e.target.value)}
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Einspeisung höchstens (kW)</span>
                  <span className="vp-einst-wert">
                    {site.maxFeedInKw != null ? fmtNum(site.maxFeedInKw, 'kW', 1) : 'ohne Grenze'}
                  </span>
                  <small>{TEXTE.recht_fehlt}</small>
                </div>
              )}
              {/* Punkt 7e (§6.13): höchstens acht Wörter im ersten Blick - der Rest (optional,
                  wirkt als Obergrenze) steht unter „Details". */}
              <p className="vp-note" style={{ margin: 0 }}>Steht in Ihrer Netzanschluss-Zusage.</p>
            </div>
            {/* Punkt 7d: die echten, hergeleiteten Fakten DIESER Anlage statt drei allgemeiner
                Sätze - dieselbe Ableitung wie auf der Steuerung (`protectionItems`); fehlt ein
                Wert, steht lieber eine Zeile weniger als ein erfundener Satz. Portal-eigener
                Aufklapper (`Aufklapper`) statt des nackten Browser-Dreiecks. */}
            <Aufklapper titel="Details">
              <ul className="vp-note" style={{ margin: 0, paddingLeft: '1.1rem' }}>
                <li>
                  Einspeisung höchstens ist optional - angegeben, plant VoltPilot nie darüber hinaus.
                </li>
                {netzanschlussSchutz.map((p) => (
                  <li key={p.key}>{p.tip}</li>
                ))}
              </ul>
            </Aufklapper>
          </div>
        )}
      </div>
      {error && <div className="vp-alert vp-alert-err">{error}</div>}
      <div className="vp-tech-editactions">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Recht aktion="anlage.verwalten"><Button variant="primary" size="sm" onClick={save} disabled={busy || !name.trim()}>
          {busy ? 'Wird gespeichert…' : nur ? 'Speichern' : 'Änderungen speichern'}
        </Button></Recht>
      </div>
    </div>
  );
}

/**
 * Der Speicher im Blatt „Speicher": alle Werte auf einen Blick - Kapazität,
 * Leistungen, Wirkungsgrad, steuerndes Gerät - und „Speicher bearbeiten". Er ist
 * auch der einzige Ort, an dem eine Anlage OHNE Marktstammdaten ihren Speicher
 * pflegt. Ohne steuerndes Gerät steht die Warnung immer oben: der Fahrplan kann
 * dann nicht wirken.
 */
export function BatteryControlSection({
  siteId,
  battery,
  devices,
  onSaved,
  hideWarning = false,
  startEditing = false,
  onEditCancel,
}: {
  siteId: string;
  battery: SiteAsset | null;
  devices: Device[];
  onSaved: (assets: SiteAsset[]) => void;
  /** Die Seite zeigt die Warnung selbst schon an der Gruppe. */
  hideWarning?: boolean;
  /** Direkt im Formular beginnen („Speicher hinzufügen", „Gerät zuordnen"). */
  startEditing?: boolean;
  /** „Abbrechen" im Formular schließt die umgebende Fläche statt zur Lese-Ansicht zu wechseln. */
  onEditCancel?: () => void;
}) {
  const [editing, setEditing] = useState(startEditing);
  // Nur ein WECHSEL der Anlage beendet das Bearbeiten - nicht das erste Rendern.
  const ersteAnlage = useRef(siteId);
  useEffect(() => {
    if (ersteAnlage.current === siteId) return;
    ersteAnlage.current = siteId;
    setEditing(false);
  }, [siteId]);

  const controllingDevice = battery?.deviceId
    ? devices.find((d) => d.id === battery.deviceId)
    : null;
  const needsDevice = battery != null && battery.deviceId == null;

  if (editing) {
    return (
      <BatteryEditForm
        siteId={siteId}
        battery={battery}
        devices={devices}
        onCancel={onEditCancel ?? (() => setEditing(false))}
        onSaved={(a) => {
          setEditing(false);
          onSaved(a);
        }}
      />
    );
  }

  if (battery == null) {
    return (
      <>
        <p className="vp-muted" style={{ marginTop: 0 }}>
          Kein Speicher hinterlegt. Tragen Sie die Speicherdaten ein, damit der
          Fahrplan Ihren Speicher optimal lädt und entlädt.
        </p>
        <Recht aktion="geraet.einrichten"><Button
          variant="outline"
          iconLeft={<Icon name="battery" size={16} />}
          onClick={() => setEditing(true)}
        >
          Speicher hinzufügen
        </Button></Recht>
      </>
    );
  }

  return (
    <>
      {needsDevice && !hideWarning && (
        <div className="vp-alert vp-alert-warn" style={{ marginTop: 0 }}>
          {BATTERY_NO_DEVICE_WARNING}
        </div>
      )}
      <dl className="vp-kv">
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Kapazität</dt>
          <dd className="vp-kv-v">
            {battery.capacityKwh != null ? fmtNum(battery.capacityKwh, 'kWh', 1) : '-'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Lade-/Entladeleistung</dt>
          <dd className="vp-kv-v">
            {battery.maxChargeKw != null ? fmtNum(battery.maxChargeKw, 'kW', 2) : '-'}
            {' / '}
            {battery.maxDischargeKw != null ? fmtNum(battery.maxDischargeKw, 'kW', 2) : '-'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">
            Wirkungsgrad
            <InfoTip title="Wirkungsgrad">
              Round-Trip-Wirkungsgrad: der Anteil der eingespeicherten Energie, der beim Laden und
              Entladen erhalten bleibt. Der Rest geht als Verlust verloren. Standard 92 %.
            </InfoTip>
          </dt>
          <dd className="vp-kv-v">
            {battery.roundtripEfficiencyPct != null
              ? fmtNum(battery.roundtripEfficiencyPct, '%', 0)
              : 'Standard (92 %)'}
          </dd>
        </div>
        <div className="vp-kv-row">
          <dt className="vp-kv-k">Steuerndes Gerät</dt>
          <dd className="vp-kv-v">
            {controllingDevice ? (
              controllingDevice.name || controllingDevice.externalRef
            ) : (
              <span className="vp-muted">nicht zugeordnet</span>
            )}
          </dd>
        </div>
        {battery.registryUnitId && (
          <div className="vp-kv-row">
            <dt className="vp-kv-k">MaStR-Nummer Speicher</dt>
            <dd className="vp-kv-v vp-mono">{battery.registryUnitId}</dd>
          </div>
        )}
      </dl>
      <p className="vp-note">Ihr Wechselrichter steuert diesen Speicher - er führt den Fahrplan aus.</p>
      <Recht aktion="geraet.einrichten"><Button
        variant="outline"
        size="sm"
        iconLeft={<Icon name="pencil" size={16} />}
        onClick={() => setEditing(true)}
      >
        Speicher bearbeiten
      </Button></Recht>
    </>
  );
}

/**
 * Inline editor for the battery params + controlling device. Numbers accept
 * German comma decimals; the device select offers "Automatisch" (auto-link the
 * site's single device) plus every device at the site so a multi-device plant
 * can pick the inverter that controls the battery.
 */
function BatteryEditForm({
  siteId,
  battery,
  devices,
  onCancel,
  onSaved,
}: {
  siteId: string;
  battery: SiteAsset | null;
  devices: Device[];
  onCancel: () => void;
  onSaved: (assets: SiteAsset[]) => void;
}) {
  const [capacity, setCapacity] = useState(numText(battery?.capacityKwh));
  const [maxCharge, setMaxCharge] = useState(numText(battery?.maxChargeKw));
  const [maxDischarge, setMaxDischarge] = useState(numText(battery?.maxDischargeKw));
  const [efficiency, setEfficiency] = useState(numText(battery?.roundtripEfficiencyPct));
  const [deviceId, setDeviceId] = useState(battery?.deviceId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const cap = parseNum(capacity);
    const chg = parseNum(maxCharge);
    const dis = parseNum(maxDischarge);
    const eff = efficiency.trim() === '' ? null : parseNum(efficiency);
    if (cap == null || cap <= 0 || chg == null || chg <= 0 || dis == null || dis <= 0) {
      setError('Bitte geben Sie Kapazität, Lade- und Entladeleistung als positive Zahlen an.');
      return;
    }
    if (eff !== null && (eff == null || eff <= 0 || eff > 100)) {
      setError('Der Wirkungsgrad muss zwischen 1 und 100 % liegen.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const assets = await api.saveBattery(siteId, {
        capacityKwh: cap,
        maxChargeKw: chg,
        maxDischargeKw: dis,
        roundtripEfficiencyPct: eff,
        deviceId: deviceId || null,
        // Der „Umgang mit dem Speicher" hat seine eigene Zeile: ihn hier
        // wegzulassen behält den gespeicherten Wert - eine Parameter-Änderung
        // überschreibt nie die Wahl des Kunden.
      });
      onSaved(assets);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 400
          ? 'Ungültige Eingabe. Bitte prüfen Sie die Werte.'
          : 'Die Speicherdaten konnten nicht gespeichert werden. Bitte versuchen Sie es erneut.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-tech-editform">
      <div className="vp-form-stack">
        <Input
          label="Kapazität (kWh) *"
          placeholder="z. B. 10"
          inputMode="decimal"
          value={capacity}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCapacity(e.target.value)}
        />
        <Input
          label="Max. Ladeleistung (kW) *"
          placeholder="z. B. 5"
          inputMode="decimal"
          value={maxCharge}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxCharge(e.target.value)}
        />
        <Input
          label="Max. Entladeleistung (kW) *"
          placeholder="z. B. 5"
          inputMode="decimal"
          value={maxDischarge}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxDischarge(e.target.value)}
        />
        <Input
          label="Wirkungsgrad (%)"
          placeholder="Standard 92"
          inputMode="decimal"
          value={efficiency}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEfficiency(e.target.value)}
          hint="Round-Trip-Wirkungsgrad. Leer lassen für den Standardwert (92 %)."
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <VpPicker
            id="battery-device"
            label="Steuerndes Gerät"
            options={[
              { value: '', label: 'Automatisch (einziges Gerät der Anlage)' },
              ...devices.map((d) => ({ value: d.id, label: d.name || d.externalRef })),
            ]}
            value={deviceId}
            onChange={setDeviceId}
          />
          <p className="vp-note" style={{ margin: 0 }}>
            Der Wechselrichter, der den Speicher steuert und den Fahrplan ausführt.
            Bei nur einem Gerät genügt „Automatisch“.
          </p>
        </div>
      </div>
      {error && <div className="vp-alert vp-alert-err">{error}</div>}
      <div className="vp-tech-editactions">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Recht aktion="geraet.einrichten"><Button variant="primary" size="sm" onClick={save} disabled={busy}>
          {busy ? 'Wird gespeichert…' : 'Speicher speichern'}
        </Button></Recht>
      </div>
    </div>
  );
}

/** German decimal text for a form field (empty for null). */
function numText(value: number | null | undefined): string {
  return value == null ? '' : String(value).replace('.', ',');
}

/** Parse a German-or-plain decimal; null when not a finite number. */
function parseNum(text: string): number | null {
  const normalized = text.trim().replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}
