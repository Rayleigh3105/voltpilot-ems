import type { Phasenschutz } from '../phasenschutz';
import { describe, expect, it, vi } from 'vitest';
import { heuteBerlin } from '../preisGiltAb';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StammdatenEditForm, TechnikSection } from './AnlageTechnik';
import {
  ApiError,
  type Device,
  type EinheitGeraet,
  type Einspeiseverguetung,
  type MastrPreview,
  type RegisterEinheit,
  type RegisterEinheitHinweis,
  type Site,
  type SiteAsset,
  type StandortAmStichtag,
  type SupplyPrice,
} from '../api';
import { api } from '../apiVoll';
import { setSelbstauskunft } from '../rollen';
import { rechteSeed } from '../test/rollenFixtures';
import { buettner, buettnerNv } from '../test/anlagensteuerungFixtures';
import { ausstattungApi } from '../ausstattungApi';
import { netzspannungApi } from '../netzspannungApi';
import { ausstattungStand, mockAusstattung } from '../test/ausstattungFixtures';

// Leaflet (pulled in via LocationMap) needs real layout that jsdom lacks -
// mock it like LocationMap.test.tsx does; the map itself is not under test.
vi.mock('leaflet', () => {
  const map = {
    on: vi.fn(),
    setView: vi.fn(),
    removeLayer: vi.fn(),
    invalidateSize: vi.fn(),
    getZoom: () => 13,
    getBounds: () => ({ contains: () => true }),
    remove: vi.fn(),
  };
  const marker = {
    addTo: vi.fn(() => marker),
    on: vi.fn(),
    setLatLng: vi.fn(),
    getLatLng: vi.fn(() => ({ lat: 0, lng: 0 })),
  };
  const L = {
    map: vi.fn(() => map),
    tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    marker: vi.fn(() => marker),
    divIcon: vi.fn(() => ({})),
    latLng: vi.fn((a: number, b: number) => ({ lat: a, lng: b })),
  };
  return { default: L };
});

// Die Zeile „Direktvermarktung" (Strom & Geld) lädt ihren Stand beim Rendern jeder TechnikSection, egal welches
// Verhalten ein einzelner Test prüft - ein nicht gemockter echter Fetch würde in jsdom scheitern und nach dem
// Assert noch ein `act()`-Warnung auslösen. Ein stiller, nie beobachteter Stand genügt jedem anderen Test.
vi.spyOn(api, 'direktvermarktung').mockResolvedValue({
  aktuell: null, geplant: null, partner: null, geplanterPartner: null, stand: null, verlaufKurz: [], katalog: [],
  darf: true,
});

const eegSite: Site = {
  id: 's-1',
  name: 'Hof Sonnenfeld',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'eigenverbrauch',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: false,
  maxFeedInKw: null,
};

describe('StammdatenEditForm (Meine Anlage - Stammdaten + Netzanschluss)', () => {
  it('sends the Einspeisung höchstens (FK1, moved up in v3.1-M3, now part of Netzanschluss S3) and rejects garbage', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue({ ...eegSite, maxFeedInKw: 75.5 });
    const saveFrame = vi.spyOn(api, 'saveCustomerChargingFrame')
      .mockResolvedValue({ gridLimitKw: 30, priorityChargePointIds: [] });
    const onSaved = vi.fn();
    render(
      <StammdatenEditForm site={eegSite} nur="netzanschluss" gridLimitKw={30} onCancel={() => {}} onSaved={onSaved} />,
    );
    const field = screen.getByLabelText('Einspeisung höchstens (kW)');

    // Garbage blocks the submit with a German error, nothing is sent.
    fireEvent.change(field, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/maximale Einspeisung als Zahl in kW/)).toBeInTheDocument();
    expect(updateSite).not.toHaveBeenCalled();

    // A German-comma value is parsed and sent; the unrelated "Bezug höchstens" rides along unchanged.
    fireEvent.change(field, { target: { value: '75,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({ maxFeedInKw: 75.5 }));
    expect(saveFrame).toHaveBeenCalledWith('s-1', { gridLimitKw: 30 });
    updateSite.mockRestore();
    saveFrame.mockRestore();
  });

  it('Netzanschluss: „Bezug höchstens" bleibt leer lassbar - gespeichert wird nur die Einspeisung (Review 1, Punkt 7a)', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue(eegSite);
    const saveFrame = vi.spyOn(api, 'saveCustomerChargingFrame')
      .mockResolvedValue({ gridLimitKw: 30, priorityChargePointIds: [] });
    const onSaved = vi.fn();
    render(
      <StammdatenEditForm site={eegSite} nur="netzanschluss" gridLimitKw={30} onCancel={() => {}} onSaved={onSaved} />,
    );
    fireEvent.change(screen.getByLabelText('Bezug höchstens (kW)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveFrame).not.toHaveBeenCalled();
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({ maxFeedInKw: null }));
    updateSite.mockRestore();
    saveFrame.mockRestore();
  });

  it('Netzanschluss: ein ungültiger (nicht leerer) Bezug blockt vor jedem Speichern', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue(eegSite);
    const saveFrame = vi.spyOn(api, 'saveCustomerChargingFrame')
      .mockResolvedValue({ gridLimitKw: 30, priorityChargePointIds: [] });
    render(
      <StammdatenEditForm site={eegSite} nur="netzanschluss" gridLimitKw={30} onCancel={() => {}} onSaved={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText('Bezug höchstens (kW)'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Bezug höchstens als Zahl in kW/)).toBeInTheDocument();
    expect(saveFrame).not.toHaveBeenCalled();
    expect(updateSite).not.toHaveBeenCalled();
    updateSite.mockRestore();
    saveFrame.mockRestore();
  });

  // Nutzerwunsch: der Kunde entscheidet selbst, ob jede Phase geschützt wird; Vorgabe ist aus.
  describe('Netzanschluss: „Jede Phase schützen“', () => {
    const config = { gridLimitKw: 22, priorityChargePointIds: [], chargePoints: [{ chargePointId: 'lp1' }], phaseProtection: false, mainFuseA: null };
    const blattMit = (schutz: Phasenschutz, { onSaved = vi.fn(), misstNur = false, an = false, kann = ['phasenschutz'] } = {}) => {
      vi.spyOn(api, 'chargingConfig').mockResolvedValue(an ? { ...config, phaseProtection: true, mainFuseA: 35 } : config);
      vi.spyOn(api, 'edgeVersions').mockResolvedValue({
        eintraege: [{ deviceId: 'd-1', siteId: 's-1', coreVersion: 'edge-light-2026.12.4', paletteVersion: null, reportedAt: '2027-01-02T10:00:00Z', capabilities: kann }],
        teilansicht: { sichtbar: 1, gesamt: 1 },
      });
      vi.spyOn(api, 'phaseProtection').mockResolvedValue(schutz);
      vi.spyOn(api, 'siteEntities').mockResolvedValue({ registry: null, entities: [], staleOnDevice: [], localSetup: [] });
      vi.spyOn(api, 'siteChargers').mockResolvedValue({ budget: null, chargers: [] });
      vi.spyOn(api, 'updateSite').mockResolvedValue(eegSite);
      render(
        <StammdatenEditForm site={eegSite} nur="netzanschluss" gridLimitKw={22} misstNur={misstNur} onCancel={() => {}} onSaved={onSaved} />,
      );
      return onSaved;
    };
    const ohneWerte: Phasenschutz = { peak30d: { days: 0, importA: [null, null, null] }, boxes: [] };
    const gemessen: Phasenschutz = { peak30d: { days: 30, importA: [40, 18, 20] }, boxes: [] };
    afterEach(() => vi.restoreAllMocks());

    it('ist aus, hilft mit der Spitze, verlangt beim Einschalten die Sicherung und fragt nach', async () => {
      const save = vi.spyOn(api, 'saveCustomerChargingFrame')
        .mockResolvedValue({ ...config, phaseProtection: true, mainFuseA: 63, mainFuseHint: 'Passt das zusammen?' });
      const onSaved = blattMit(gemessen);
      const schalter = await screen.findByRole('checkbox', { name: 'Jede Phase schützen' });
      expect(schalter).not.toBeChecked();
      expect(screen.getByText(/Höchster Strom der letzten 30 Tage/)).toHaveTextContent('L1 mit 40 A');
      fireEvent.click(schalter);
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(await screen.findByText(/Tragen Sie die Hauptsicherung je Phase in A ein/)).toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText('Hauptsicherung je Phase (A)'), { target: { value: '63' } });
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(await screen.findByText('Passt das zusammen?')).toBeInTheDocument();
      // Nur der Schutz hat sich geändert: der Bezug wird nicht neu geschrieben.
      expect(save.mock.calls).toEqual([['s-1', { phaseProtection: true, mainFuseA: 63, vereinbartKw: 22 }]]);
      expect(onSaved).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Passt so' }));
      expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('steht ohne Messung je Phase als Satz statt als Schalter', async () => {
      blattMit(ohneWerte);
      expect(await screen.findByText(/Ihr Zähler misst nur die Summe/)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: 'Jede Phase schützen' })).not.toBeInTheDocument();
    });

    it('nennt bei einer älteren Box die Box-Version statt des Zählers und bietet keinen Schalter an', async () => {
      blattMit(ohneWerte, { kann: ['geraetesuche'] });
      expect(await screen.findByText('Der Schutz je Phase ist erst mit einer neuen Box-Version möglich.')).toBeInTheDocument();
      expect(screen.queryByText(/nur die Summe/)).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: 'Jede Phase schützen' })).not.toBeInTheDocument();
    });

    it('verspricht unter dem eingeschalteten Schalter nichts, was die ältere Box nicht kann', async () => {
      blattMit(ohneWerte, { an: true, kann: ['geraetesuche'] });
      expect(await screen.findByRole('checkbox', { name: 'Jede Phase schützen' })).toBeChecked();
      expect(screen.getByRole('status')).toHaveTextContent('Der Schutz je Phase ist erst mit einer neuen Box-Version möglich.');
      expect(screen.queryByText(/lädt langsamer|Wird beim nächsten Laden geprüft/)).not.toBeInTheDocument();
    });

    it('lässt eine begonnene Eingabe stehen, wenn die hinterlegte Grenze erst danach ankommt', () => {
      const blatt = (kw: number | null) =>
        <StammdatenEditForm site={eegSite} nur="netzanschluss" gridLimitKw={kw} misstNur onCancel={() => {}} onSaved={() => {}} />;
      const { rerender } = render(blatt(null));
      fireEvent.change(screen.getByLabelText('Bezug höchstens (kW)'), { target: { value: '30' } });
      rerender(blatt(22));
      expect(screen.getByLabelText('Bezug höchstens (kW)')).toHaveValue('30');
    });

    it('fehlt an einer reinen Messanlage', async () => {
      blattMit(gemessen, { misstNur: true });
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByText(/Phase schützen|nur die Summe/)).not.toBeInTheDocument();
      expect(api.phaseProtection).not.toHaveBeenCalled();
    });
  });

  it('a focused Technik save never blanks the fields the mode containers own', async () => {
    // A DV plant whose tariff/netzladen/anzulegender-Wert live in the mode
    // containers now: editing the name here must carry ALL of them through.
    const dvSite: Site = {
      ...eegSite,
      plantKind: 'direktvermarktung',
      anzulegenderWertCtKwh: 8.11,
      tarifArt: 'dynamisch',
      tarifParamCtKwh: 18,
      netzladenErlaubt: true,
    };
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue(dvSite);
    const onSaved = vi.fn();
    render(<StammdatenEditForm site={dvSite} onCancel={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Neuer Name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Änderungen speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    // The moved fields ride along unchanged - the full-representation guard.
    expect(updateSite).toHaveBeenCalledWith('s-1', {
      name: 'Neuer Name',
      biddingZone: 'DE-LU',
      latitude: null,
      longitude: null,
      plantKind: 'direktvermarktung',
      anzulegenderWertCtKwh: 8.11,
      tarifArt: 'dynamisch',
      tarifParamCtKwh: 18,
      netzladenErlaubt: true,
      maxFeedInKw: null,
    });
    updateSite.mockRestore();
  });
});

function battery(over: Partial<SiteAsset> = {}): SiteAsset {
  return {
    id: 'a-batt',
    type: 'battery',
    deviceId: null,
    capacityKwh: 10,
    maxChargeKw: 5,
    maxDischargeKw: 5,
    roundtripEfficiencyPct: null,
    speicherschonung: 'ausgewogen',
    pvCapacityKwp: null,
    moduleCount: null,
    azimuthDeg: null,
    tiltDeg: null,
    commissionedOn: null,
    registry: null,
    registryUnitId: null,
    registryFetchedAt: null,
    ...over,
  };
}

function pv(over: Partial<SiteAsset> = {}): SiteAsset {
  return {
    id: 'a-pv',
    type: 'pv',
    deviceId: null,
    capacityKwh: null,
    maxChargeKw: null,
    maxDischargeKw: null,
    roundtripEfficiencyPct: null,
    speicherschonung: null,
    pvCapacityKwp: 8.4,
    moduleCount: 20,
    azimuthDeg: 180,
    tiltDeg: 30,
    commissionedOn: '2014-06-01',
    registry: 'mastr',
    registryUnitId: 'SEE123456789012',
    registryFetchedAt: null,
    ...over,
  };
}

function registerEinheit(over: Partial<RegisterEinheit> = {}): RegisterEinheit {
  return {
    id: 'e-1',
    art: 'pv',
    registry: 'mastr',
    registryUnitId: 'SEE123456789012',
    bezeichnung: null,
    inbetriebnahme: '2014-06-01',
    leistungKwp: 8.4,
    speicherKwh: null,
    speicherKw: null,
    bestaetigtAm: '2026-11-12T10:00:00Z',
    registryFetchedAt: null,
    abweichungVonRegister: false,
    flaechen: [{ richtungGrad: 180, neigungGrad: 30, anteilKwp: 8.4, module: 20, quelle: 'register' }],
    ...over,
  };
}

function device(over: Partial<Device> = {}): Device {
  return {
    id: 'd-1',
    siteId: 's-1',
    externalRef: 'edge-abcdefj',
    kind: 'inverter',
    name: null,
    status: 'claimed',
    lastSeenAt: null,
    createdAt: null,
    ...over,
  };
}

// `BatteryControlSection` zog nach `components/BatterieBearbeiten.tsx` um (vp-anlage-konzept-n1
// E3, Scheibe S5) - ihre Fälle stehen seitdem in `components/BatterieBearbeiten.test.tsx`.

// ---------------------------------------------------------------------------
// Die Seite (E5 = A): eine kurze, sortierte Liste - Werte an der Zeile,
// Bearbeiten im Blatt, einfache Schalter direkt mit „Rückgängig".
// ---------------------------------------------------------------------------

/** Der Stand der Karte „Einspeisevergütung", wie der Server ihn liefert (EEG 2025, § 51a). */
function verguetungStand(over: Partial<Einspeiseverguetung> = {}): Einspeiseverguetung {
  return {
    zustand: 'eeg',
    wirksamCtKwh: 7.94,
    angegebenCtKwh: null,
    inbetriebnahmeAbSolarspitzengesetz: null,
    hergeleitetCtKwh: 7.94,
    hergeleitetGenaehert: false,
    inbetriebnahme: '2025-06-01',
    leistungKwp: 9.8,
    eegEndeAm: '2045-12-31',
    ohneVerguetungBeiNegativpreis: true,
    anzulegenderWertCtKwh: null,
    einheiten: [],
    ...over,
  };
}

/** Der Standort einer Anlage (Anlage-Flow a1: jede Anlage hat seit jeher einen) - vollständig. */
function standortFixture(siteId: string, siteName: string, over: Partial<StandortAmStichtag> = {}): StandortAmStichtag {
  return {
    id: 'st-1',
    kurzzeichen: 'ST-1',
    name: siteName,
    adresse: { strasse: 'Lindenweg 54', plz: '91710', ort: 'Treuchtlingen', land: 'DE' },
    zeitzone: 'Europe/Berlin',
    zustand: 'aktiv',
    esFehlt: [],
    bestand: 'vorhanden',
    bestandText: null,
    anlagen: [{ id: siteId, name: siteName, gueltigAb: '2026-01-01', gueltigBis: null }],
    anlagenZahl: 1,
    gebaeudeZahl: 0,
    bereichZahl: 0,
    flaecheM2: null,
    flaecheQuelle: null,
    lage: { breitengrad: 48.95, laengengrad: 10.92 },
    ...over,
  };
}

/** Rendert die ganze Einstellungs-Seite einer gewöhnlichen PV+Speicher-Anlage. */
async function renderEinstellungen(
  over: Partial<Site> = {},
  batteryOver: Partial<SiteAsset> | null = {},
  supplySheet: SupplyPrice | null = null,
  plan: unknown = null,
  devices: Device[] = [device({ id: 'd-1' })],
  verguetung: Einspeiseverguetung | Error = verguetungStand(),
  gridLimitKw: number | null = null,
  pvOver: Partial<SiteAsset> | null = null,
  registerEinheitenOver: RegisterEinheit[] = [],
  registerHinweisOver: RegisterEinheitHinweis = {
    moeglicherweiseFehlendeEinheit: false, gemessenePeakKw: null, summeKwp: null, messwerteViertelstunden: 0,
  },
  einheitGeraetOver: EinheitGeraet = { zuordnungen: [], freieGeraete: [] },
  /** `null`: kein Standort-Objekt für diese Anlage (Randfall - sonst immer die volle Fixture). */
  standortOver: Partial<StandortAmStichtag> | null = {},
) {
  const s: Site = { ...eegSite, ...over };
  const assets = vi
    .spyOn(api, 'siteAssets')
    .mockResolvedValue([
      ...(batteryOver == null ? [] : [battery({ deviceId: 'd-1', ...batteryOver })]),
      ...(pvOver == null ? [] : [pv(pvOver)]),
    ]);
  const registerEinheiten = vi.spyOn(api, 'registerEinheiten').mockResolvedValue(registerEinheitenOver);
  const registerHinweis = vi.spyOn(api, 'registerEinheitenHinweis').mockResolvedValue(registerHinweisOver);
  const einheitGeraet = vi.spyOn(api, 'einheitGeraet').mockResolvedValue(einheitGeraetOver);
  const verguetungAbruf =
    verguetung instanceof Error
      ? vi.spyOn(api, 'einspeiseverguetung').mockRejectedValue(verguetung)
      : vi.spyOn(api, 'einspeiseverguetung').mockResolvedValue(verguetung);
  const preview = vi.spyOn(api, 'siteDeletionPreview').mockRejectedValue(new Error('n/a'));
  const supply = vi.spyOn(api, 'supplyPrice').mockResolvedValue(supplySheet as never);
  // Die Zeile „Anschlussgrenze" (E5 = A, Scheibe 4) holt ihren Anzeigewert selbst.
  const chargingConfig = vi.spyOn(api, 'chargingConfig').mockResolvedValue({
    gridLimitKw, priorityChargePointIds: [], chargePoints: [],
  } as never);
  const schedule =
    plan == null
      ? vi.spyOn(api, 'schedule').mockRejectedValue(new Error('kein Plan'))
      : vi.spyOn(api, 'schedule').mockResolvedValue(plan as never);
  const standorte = vi.spyOn(api, 'standorte').mockResolvedValue(
    standortOver === null
      ? { stichtag: '2026-01-01', standorte: [], nichtGezeigt: [], nochNichtZugeordnet: null }
      : {
          stichtag: '2026-01-01',
          standorte: [standortFixture(s.id, s.name, standortOver)],
          nichtGezeigt: [],
          nochNichtZugeordnet: null,
        },
  );
  const onSiteSaved = vi.fn();
  const view = render(
    <TechnikSection
      site={s}
      devices={devices}
      sites={[s]}
      onReload={() => {}}
      onSiteSaved={onSiteSaved}
      onSiteDeleted={() => {}}
    />,
  );
  // Auf den Asset-Abruf warten (vp-anlage-konzept-n1 E3, Scheibe S5: die Speicher-Gruppe
  // zeigt seitdem nur noch `vpSpeicher`-Zeilen und kann bei einer Anlage ohne solche ganz
  // fehlen - „Registrierung (MaStR)" der Solaranlage-Gruppe hängt an denselben Abrufen und
  // steht immer).
  await waitFor(() => {
    expect(screen.queryAllByText('wird geladen …')).toHaveLength(0);
  });
  return {
    onSiteSaved,
    rerender: (next: Site) =>
      view.rerender(
        <TechnikSection
          site={next}
          devices={devices}
          sites={[next]}
          onReload={() => {}}
          onSiteSaved={onSiteSaved}
          onSiteDeleted={() => {}}
        />,
      ),
    verguetungAbruf,
    restore: () =>
      [assets, registerEinheiten, registerHinweis, einheitGeraet, preview, supply, schedule, verguetungAbruf, chargingConfig, standorte].forEach((m) =>
        m.mockRestore(),
      ),
  };
}

/** Die Zeile mit diesem Namen - sie ist der Knopf, der ihr Blatt öffnet. */
function zeile(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${name}`) });
}

async function blatt(name: string): Promise<HTMLElement> {
  fireEvent.click(zeile(name));
  return screen.findByRole('dialog');
}

describe('Einstellungen · die kurze Liste (E5)', () => {
  it('ordnet alles in zwei Gruppen - jede Zeile trägt ihren Wert; "Anlage löschen" ist ein roter Text-Knopf, keine eigene Gruppe mehr', async () => {
    const { restore } = await renderEinstellungen({ maxFeedInKw: 30, tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    for (const [id, titel] of [
      ['technik-anlage', 'Angaben'],
      ['technik-geld', 'Strom & Geld'],
    ]) {
      const grp = document.getElementById(id) as HTMLElement;
      expect(within(grp).getByRole('heading', { name: titel })).toBeInTheDocument();
    }
    // vp-anlage-konzept-n1 E3 (Scheibe S5): ohne von-VoltPilot-eingerichtete Speicher-Zeilen
    // (`vpSpeicher`) zeigt sich die Gruppe „Speicher" gar nicht mehr - Größe, Umgang und
    // Netzladen stehen seitdem auf der Gerätezeite des Speichers.
    expect(document.getElementById('technik-speicher')).toBeNull();
    expect(document.getElementById('technik-weiteres')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Weiteres' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Anlage löschen' })).toBeInTheDocument();
    expect(zeile('Name')).toHaveTextContent('Hof Sonnenfeld');
    expect(zeile('Netzanschluss')).toHaveTextContent('Bezug noch nicht hinterlegt');
    expect(zeile('Netzanschluss')).toHaveTextContent('Einspeisung 30,0');
    expect(zeile('Strompreis')).toHaveTextContent('Fest: 32,5 ct/kWh');
    // vp-standort-konzept §6.2: eine Zeile mit Adresse statt Kurzzeichen/„seit".
    expect(zeile('Standort')).toHaveTextContent('Lindenweg 54, Treuchtlingen');
    restore();
  });

  it('die fünf Angaben stehen in EINER festen Reihenfolge (Review 1: "Einspeisung" ersetzt Veräußerungsform)', async () => {
    const { restore } = await renderEinstellungen({ tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const angaben = document.getElementById('technik-anlage')!;
    const zeilen = within(angaben).getAllByRole('button').map((b) => b.textContent ?? '');
    const reihenfolge = ['Strompreis', 'Einspeisung', 'Netzanschluss', 'Standort', 'Name'];
    const indizes = reihenfolge.map((label) => zeilen.findIndex((t) => t.startsWith(label)));
    expect(indizes.every((i) => i >= 0)).toBe(true);
    expect(indizes).toEqual([...indizes].sort((a, b) => a - b));
    expect(within(angaben).queryByText('Veräußerungsform')).toBeNull();
    restore();
  });

  it('„Profil" gibt es auf der ganzen Seite nicht mehr (E3: entfällt als Kundenzeile)', async () => {
    const { restore } = await renderEinstellungen({ profil: 'privat' });
    expect(screen.queryByRole('button', { name: /^Profil/ })).toBeNull();
    expect(screen.queryByText('Profil ändern')).toBeNull();
    restore();
  });

  // „Ein Ort fürs Laden" Scheibe 4 (E5 = A) brachte die Anschlussgrenze schon neben die
  // Einspeisegrenze; Scheibe S3 macht aus beiden EINE Zeile "Netzanschluss" mit einem Blatt.
  it('zeigt "Netzanschluss" mit Bezug UND Einspeisung zusammen und speichert über beide Wege', async () => {
    vi.spyOn(api, 'siteVerbraucher').mockResolvedValue({
      verbraucher: [], rangliste: [],
      ladepunkte: { standard: null, standardFolger: 0, gesamt: 0, rahmen: null },
    } as never);
    vi.spyOn(api, 'siteDetail').mockRejectedValue(new Error('n/a'));
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue({ ...eegSite, maxFeedInKw: 50 });
    const saveFrame = vi.spyOn(api, 'saveCustomerChargingFrame')
      .mockResolvedValue({ gridLimitKw: 99, priorityChargePointIds: [] });
    const { restore } = await renderEinstellungen({ maxFeedInKw: 50 }, {}, null, null, undefined, undefined, 77);
    await waitFor(() => expect(zeile('Netzanschluss')).toHaveTextContent('Bezug 77,0'));
    expect(zeile('Netzanschluss')).toHaveTextContent('Einspeisung 50,0');

    const b = await blatt('Netzanschluss');
    expect(b).toHaveAccessibleName('Netzanschluss');
    expect(within(b).getByLabelText('Bezug höchstens (kW)')).toHaveValue('77');
    expect(within(b).getByLabelText('Einspeisung höchstens (kW)')).toHaveValue('50');

    fireEvent.change(within(b).getByLabelText('Bezug höchstens (kW)'), { target: { value: '99' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(saveFrame).toHaveBeenCalledWith('s-1', { gridLimitKw: 99 }));
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({ maxFeedInKw: 50 }));
    updateSite.mockRestore();
    saveFrame.mockRestore();
    restore();
  });

  it('hat keine Suche, keine Legende ①②③ und keine Abschnitts-Navigation mehr', async () => {
    const { restore } = await renderEinstellungen();
    expect(screen.queryByLabelText('Einstellung suchen')).toBeNull();
    expect(document.querySelector('.vp-set-legend')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Abschnitte' })).toBeNull();
    // Die Box und die App-Einrichtung sind umgezogen.
    expect(document.getElementById('technik-geraet')).toBeNull();
    expect(document.getElementById('technik-app')).toBeNull();
    // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 6): der Satz "Geräte und VoltPilot-Boxen
    // richten Sie im Aufbau ein." verlinkte seit der Seiten-Verschmelzung (E1 = A) nur noch auf
    // sich selbst - er ist entfallen.
    expect(screen.queryByRole('link', { name: 'Aufbau' })).toBeNull();
    restore();
  });

  it('DER Befund bleibt geschlossen: eine Eigenverbrauchs-Anlage erreicht alle Werte', async () => {
    const { restore } = await renderEinstellungen();
    expect(zeile('Strompreis')).toBeInTheDocument();
    // Die Sichtbarkeitsregel bleibt: der anzulegende Wert ist ein DV-Fakt.
    expect(screen.queryByText('Anzulegender Wert')).toBeNull();
    restore();
  });

  it('zeigt den anzulegenden Wert auf einer Direktvermarktungs-Anlage', async () => {
    const { restore } = await renderEinstellungen({
      plantKind: 'direktvermarktung',
      anzulegenderWertCtKwh: 8.11,
    });
    expect(zeile('Anzulegender Wert')).toHaveTextContent('8,11');
    restore();
  });

  // Review 1 zu PR #2067, Punkt 1 (Bericht §6.6): "Einspeisung" ersetzt die frühere Zeile
  // "Veräußerungsform" - EINE Frage mit drei Antworten statt einer eigenen Zeile.
  it('Punkt 1: "Einspeisung" ersetzt "Veräußerungsform" - eine Frage mit drei Antworten im selben Blatt', async () => {
    const { restore } = await renderEinstellungen();
    const anlage = document.getElementById('technik-anlage') as HTMLElement;
    expect(within(anlage).queryByText('Veräußerungsform')).toBeNull();
    const b = await blatt('Einspeisung');
    expect(b).toHaveAccessibleName('Einspeisung');
    expect(within(b).getByText('Feste Vergütung')).toBeInTheDocument();
    expect(within(b).getByText('Eigener Satz')).toBeInTheDocument();
    expect(within(b).getByText('Direktvermarktung ›')).toBeInTheDocument();
    restore();
  });

  it('jede Zeile öffnet nur IHR Feld - gespeichert wird trotzdem die ganze Anlage', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue({ ...eegSite, name: 'Hof Neu' });
    const { restore } = await renderEinstellungen({ maxFeedInKw: 30 });
    const b = await blatt('Name');
    expect(b).toHaveAccessibleName('Name');
    expect(within(b).getByLabelText('Name')).toHaveValue('Hof Sonnenfeld');
    // Keine Einspeisegrenze, keine Veräußerungsform im Namens-Blatt.
    expect(within(b).queryByLabelText(/Maximale Einspeiseleistung/)).toBeNull();
    expect(within(b).queryByText(/Wie wird Ihr Strom vergütet/)).toBeNull();
    fireEvent.change(within(b).getByLabelText('Name'), { target: { value: 'Hof Neu' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(updateSite).toHaveBeenCalled());
    // Die Felder, die das Blatt nicht zeigt, reisen unverändert mit.
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({ name: 'Hof Neu', maxFeedInKw: 30 }));
    updateSite.mockRestore();
    restore();
  });

  it('Netzanschluss und Standort öffnen ihr eigenes Feld', async () => {
    const { restore } = await renderEinstellungen({ maxFeedInKw: 30 });
    const netzanschluss = await blatt('Netzanschluss');
    expect(netzanschluss).toHaveAccessibleName('Netzanschluss');
    expect(within(netzanschluss).getByLabelText('Bezug höchstens (kW)')).toBeInTheDocument();
    expect(within(netzanschluss).getByLabelText('Einspeisung höchstens (kW)')).toBeInTheDocument();
    expect(within(netzanschluss).queryByLabelText('Name')).toBeNull();
    fireEvent.click(within(netzanschluss).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const ort = await blatt('Standort');
    expect(ort).toHaveAccessibleName('Standort');
    expect(within(ort).getByLabelText('Adresse')).toHaveValue('Lindenweg 54, 91710 Treuchtlingen');
    expect(within(ort).queryByLabelText(/Einspeisung höchstens/)).toBeNull();
    restore();
  });

  it('der Direktlink aus dem Modus-Container landet auf der Gruppe (kein toter Link)', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=geld';
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      value: scrollIntoView,
      configurable: true,
      writable: true,
    });
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(document.getElementById('technik-geld')).not.toBeNull();
    window.location.hash = '';
    restore();
  });

  it('führt den alten Direktlink auf „Mein Gerät" in den Aufbau', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=geraet';
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(window.location.hash).toBe('#/anlage/s-1/modell'));
    window.location.hash = '';
    restore();
  });

  // vp-anlage-konzept-n1 E3 (Scheibe S5): „Größe"/„So nutzt VoltPilot ihn"/„Aus dem Netz
  // laden" wohnen jetzt auf der Gerätezeite des Speichers - der alte Direktlink springt dorthin.
  it('führt den alten Direktlink auf „Speicher" auf die Gerätezeite des Wechselrichters', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=speicher';
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(window.location.hash).toBe('#/anlage/s-1/geraet/edge-abcdefj/inverter'));
    window.location.hash = '';
    restore();
  });

  // Review 1 Punkt 10 (§6.13): eine EINZELNE Angabe öffnet seit dieser Scheibe ihr Blatt direkt -
  // die Gruppe "anlage" ist fünf Zeilen breit, sie bloß anzuspringen träfe nicht mehr genau genug.
  it('ein Direktlink auf eine einzelne Angabe öffnet ihr Blatt, nicht nur die Gruppe', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=stromtarif';
    const { restore } = await renderEinstellungen({ tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const tarif = await screen.findByRole('dialog', { name: 'Strompreis' });
    expect(tarif).toBeInTheDocument();
    fireEvent.click(within(tarif).getByRole('button', { name: 'Abbrechen' }));
    window.location.hash = '';
    restore();
  });

  it('… dasselbe für "Einspeisung"', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=einspeiseverguetung';
    const { restore } = await renderEinstellungen();
    const sheet = await screen.findByRole('dialog', { name: 'Einspeisung' });
    expect(sheet).toBeInTheDocument();
    window.location.hash = '';
    restore();
  });

  it('… und für "Netzanschluss", mit der hinterlegten Grenze in "Bezug höchstens"', async () => {
    window.location.hash = '#/anlage/s-1/technik?abschnitt=netzanschluss';
    const { restore } = await renderEinstellungen({}, {}, null, null, undefined, undefined, 22);
    const sheet = await screen.findByRole('dialog', { name: 'Netzanschluss' });
    await waitFor(() => expect(within(sheet).getByLabelText('Bezug höchstens (kW)')).toHaveValue('22'));
    window.location.hash = '';
    restore();
  });
});

describe('Einstellungen · Stromtarif im Blatt', () => {
  // Review 2 zu PR #2067, Punkt 3 (§6.13): die Chips "Wirkt auf: …" und die lebende
  // Bezugspreis-Vorschau (`BezugspreisPreview`, jetzt gelöscht - ohne diesen EINEN Aufrufer tot)
  // gehören nicht in den ersten Blick dieses Blatts; siehe `AnlageTechnik.tsx`.

  // Review 1 Punkt 3 (§6.2/§6.6): "Was zahlen Sie je kWh?" statt "Arbeitspreis (all-in, brutto)",
  // die Schnell/Genau-Wahl steht im ersten Blick nicht als zwei Karten, sondern als EIN Link.
  // "Genauer" gilt nur für die strukturierte Wahl (dynamisch/ohne, `showSupplyPriceFields`) - bei
  // "Fest" zeigt das Blatt die Bezugspreis-Komponenten ohnehin ohne eigene Schnell/Genau-Wahl.
  it('zeigt "Genauer: Preisblatt eingeben" statt der Schnell/Genau-Karten - derselbe Wechsel dahinter', async () => {
    const { restore } = await renderEinstellungen({ tarifArt: 'dynamisch', tarifParamCtKwh: 18 });
    const b = await blatt('Strompreis');
    const link = await within(b).findByRole('button', { name: 'Genauer: Preisblatt eingeben' });
    expect(within(b).queryByRole('radio', { name: /Genau/ })).toBeNull();
    fireEvent.click(link);
    expect(within(b).getByRole('radio', { name: /Genau/ })).toBeInTheDocument();
    expect(within(b).queryByRole('button', { name: 'Genauer: Preisblatt eingeben' })).toBeNull();
    restore();
  });

  it('bei "Fest" zeigt das Blatt "Was zahlen Sie je kWh?" - ohne eigene Schnell/Genau-Wahl', async () => {
    const { restore } = await renderEinstellungen({ tarifArt: 'fest', tarifParamCtKwh: 30 });
    const b = await blatt('Strompreis');
    expect(within(b).getByLabelText('Was zahlen Sie je kWh?')).toBeInTheDocument();
    expect(within(b).getByText('Steht auf Ihrer Stromrechnung.')).toBeInTheDocument();
    expect(within(b).queryByRole('button', { name: 'Genauer: Preisblatt eingeben' })).toBeNull();
    restore();
  });

  it('„Gilt ab …“: vorbelegt mit heute, nur ab dem ZWEITEN Wert (vp-tarif-ab-tag/vp-anlage-s4)', async () => {
    const { restore } = await renderEinstellungen({ maxFeedInKw: 75 });
    const b = await blatt('Strompreis');
    // Ein Tarif „Ohne Angabe“ (der erste Wert) fragt nichts - keine Zeile.
    expect(within(b).queryByTestId('preis-gilt-ab')).toBeNull();
    restore();
  });

  it('„Gilt ab …“: eine Zeile, „ändern“ öffnet drei Antworten, „Schon immer“ berichtigt von Anfang an', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const { onSiteSaved, restore } = await renderEinstellungen({
      tarifArt: 'fest', tarifParamCtKwh: 30, maxFeedInKw: 75,
    });

    const b = await blatt('Strompreis');
    const feld = within(b).getByTestId('preis-gilt-ab');
    expect(feld.querySelector('.vp-giltab-zeile')?.textContent).toBe('Gilt ab heuteändern');
    expect(within(b).getByText('Bisher 30,0 ct/kWh.')).toBeInTheDocument();
    expect(within(feld).getByText('Ab heute. Die Erlöse der Tage davor bleiben, wie sie waren.')).toBeInTheDocument();
    fireEvent.click(within(feld).getByRole('button', { name: 'ändern' }));
    fireEvent.change(within(b).getByLabelText('Was zahlen Sie je kWh?'), { target: { value: '32,5' } });
    fireEvent.click(within(feld).getByRole('radio', { name: /Schon immer/ }));
    expect(
      within(feld).getByText('Alle bisherigen Erlöse werden mit dem neuen Wert neu berechnet.'),
    ).toBeInTheDocument();
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({
      tarifArt: 'fest',
      tarifParamCtKwh: 32.5,
      tarifGueltigAb: 'beginn',
    }));
    updateSite.mockRestore();
    restore();
  });

  it('„Gilt ab …“: „Ab einem Tag“ nimmt auch einen künftigen Tag an', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const { onSiteSaved, restore } = await renderEinstellungen({
      tarifArt: 'fest', tarifParamCtKwh: 30, maxFeedInKw: 75,
    });

    const b = await blatt('Strompreis');
    const feld = within(b).getByTestId('preis-gilt-ab');
    fireEvent.click(within(feld).getByRole('button', { name: 'ändern' }));
    fireEvent.click(within(feld).getByRole('radio', { name: /Ab einem Tag/ }));
    expect(within(feld).getByText(/Bis dahin gilt der bisherige Wert\./)).toBeInTheDocument();
    fireEvent.change(within(b).getByLabelText('Was zahlen Sie je kWh?'), { target: { value: '32,5' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({
      tarifArt: 'fest',
      tarifParamCtKwh: 32.5,
      tarifGueltigAb: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    }));
    const tag = updateSite.mock.calls[0][1].tarifGueltigAb as string;
    expect(tag > new Date().toISOString().slice(0, 10)).toBe(true);
    updateSite.mockRestore();
    restore();
  });

  it('speichert den Stromtarif als VOLL-Repräsentation (blankt kein Nachbarfeld)', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const { onSiteSaved, restore } = await renderEinstellungen({ maxFeedInKw: 75 });

    const b = await blatt('Strompreis');
    fireEvent.click(within(b).getByRole('button', { name: 'Fester Preis' }));
    fireEvent.change(within(b).getByLabelText('Was zahlen Sie je kWh?'), { target: { value: '32,5' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSite).toHaveBeenCalledWith('s-1', {
      name: 'Hof Sonnenfeld',
      biddingZone: 'DE-LU',
      latitude: null,
      longitude: null,
      plantKind: 'eigenverbrauch',
      anzulegenderWertCtKwh: null,
      tarifArt: 'fest',
      tarifParamCtKwh: 32.5,
      netzladenErlaubt: false,
      maxFeedInKw: 75,
      // „Ab wann?“ ist mit heute vorbelegt (vp-tarif-ab-tag).
      tarifGueltigAb: heuteBerlin(),
    });
    // Gespeichert schließt das Blatt.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    updateSite.mockRestore();
    restore();
  });

  it('E2: der Tarifart-Wechsel deutet die Zahl nie um - und speichert die richtige', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'fest', tarifParamCtKwh: 32.5 });
    const { onSiteSaved, restore } = await renderEinstellungen({ tarifArt: 'dynamisch', tarifParamCtKwh: 18 });

    const b = await blatt('Strompreis');
    expect(within(b).getByLabelText('Aufschlag auf den Börsenpreis (gesamt, ct/kWh)')).toHaveValue('18');
    fireEvent.click(within(b).getByRole('button', { name: 'Fester Preis' }));
    expect(within(b).getByLabelText('Was zahlen Sie je kWh?')).toHaveValue('');
    expect(within(b).getByRole('status').textContent).toContain('Andere Bedeutung');

    fireEvent.change(within(b).getByLabelText('Was zahlen Sie je kWh?'), {
      target: { value: '32,5' },
    });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSite).toHaveBeenCalledWith(
      's-1',
      expect.objectContaining({ tarifArt: 'fest', tarifParamCtKwh: 32.5 }),
    );
    updateSite.mockRestore();
    restore();
  });

  const maintained: SupplyPrice = {
    present: true,
    hasComponents: true,
    netzentgeltArbeitspreisCt: 7.6,
    stromsteuerCt: 2.05,
    konzessionsabgabeCt: 1.59,
    umlagenCt: 2.946,
    vertriebsaufschlagCt: 1.5,
    ustPct: 19,
    komponentenStand: null,
    updatedAt: null,
  };

  it('E2/D3: „Schnell" statt „Genau" ENTFERNT das Preisblatt - angekündigt, dann getan', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'dynamisch', tarifParamCtKwh: 18 });
    const updateSupply = vi
      .spyOn(api, 'updateSupplyPrice')
      .mockResolvedValue({ ...maintained, hasComponents: false } as never);
    const { onSiteSaved, restore } = await renderEinstellungen(
      { tarifArt: 'dynamisch', tarifParamCtKwh: 18 },
      {},
      maintained,
    );

    const b = await blatt('Strompreis');
    await within(b).findByText('Bezugspreis-Komponenten');
    expect(within(b).queryByLabelText('Aufschlag auf den Börsenpreis (gesamt, ct/kWh)')).toBeNull();
    fireEvent.click(within(b).getByRole('radio', { name: /Schnell/ }));
    expect(within(b).getByText(/Bezugspreis-Komponenten entfernt/)).toBeInTheDocument();
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSupply).toHaveBeenCalledWith('s-1', {
      komponentenStand: null,
      netzentgeltArbeitspreisCt: null,
      stromsteuerCt: null,
      konzessionsabgabeCt: null,
      umlagenCt: null,
      vertriebsaufschlagCt: null,
      gueltigAb: heuteBerlin(),
    });
    updateSite.mockRestore();
    updateSupply.mockRestore();
    restore();
  });

  it('E2/D3: ohne Wechsel bleibt „Genau" gepflegt - nichts wird still entwertet', async () => {
    const updateSite = vi
      .spyOn(api, 'updateSite')
      .mockResolvedValue({ ...eegSite, tarifArt: 'dynamisch', tarifParamCtKwh: 18 });
    const updateSupply = vi.spyOn(api, 'updateSupplyPrice').mockResolvedValue(maintained as never);
    const { onSiteSaved, restore } = await renderEinstellungen(
      { tarifArt: 'dynamisch', tarifParamCtKwh: 18 },
      {},
      maintained,
    );

    const b = await blatt('Strompreis');
    await within(b).findByText('Bezugspreis-Komponenten');
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(onSiteSaved).toHaveBeenCalled());
    expect(updateSupply).toHaveBeenCalledWith(
      's-1',
      expect.objectContaining({ netzentgeltArbeitspreisCt: 7.6, vertriebsaufschlagCt: 1.5 }),
    );
    updateSite.mockRestore();
    updateSupply.mockRestore();
    restore();
  });
});

describe('Einstellungen · "Einspeisung" unter den fünf Angaben (Review 1, Punkt 1)', () => {
  it('zeigt den wirksamen Satz MIT Herkunft - direkt unter dem Stromtarif', async () => {
    const { restore } = await renderEinstellungen({ tarifArt: 'fest', tarifParamCtKwh: 30 });
    const z = await waitFor(() => {
      const el = zeile('Einspeisung');
      expect(el).toHaveTextContent('7,94 ct/kWh');
      return el;
    });
    expect(z).toHaveTextContent('hergeleitet aus EEG, Inbetriebnahme 01.06.2025');
    // Die Gegenrichtung des Stromtarifs steht gleich darunter - beide stehen seit Scheibe S3 bei
    // den fünf Angaben (Gruppe "anlage"), nicht mehr bei "Strom & Geld".
    const angaben = document.getElementById('technik-anlage')!;
    const zeilen = within(angaben).getAllByRole('button').map((b) => b.textContent ?? '');
    expect(zeilen.findIndex((t) => t.startsWith('Einspeisung'))).toBe(
      zeilen.findIndex((t) => t.startsWith('Strompreis')) + 1,
    );
    restore();
  });

  it('eigener Satz: wirkt nach dem Speichern, sagt die Folge und nimmt sie zurück', async () => {
    const setzen = vi
      .spyOn(api, 'setEinspeiseverguetung')
      .mockImplementation(async (_id, satz) =>
        satz == null
          ? verguetungStand()
          : verguetungStand({ zustand: 'angegeben', wirksamCtKwh: satz, angegebenCtKwh: satz }),
      );
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));

    const b = await blatt('Einspeisung');
    expect(b).toHaveAccessibleName('Einspeisung');
    expect(within(b).getByTestId('verguetung-jetzt')).toHaveTextContent('7,94 ct/kWh');
    expect(within(b).getByText(/§ 51a EEG/)).toBeInTheDocument();
    expect(within(b).getByRole('radio', { name: /Feste Vergütung/ })).toBeChecked();

    fireEvent.click(within(b).getByRole('radio', { name: /Eigener Satz/ }));
    fireEvent.change(within(b).getByLabelText('Ihr Satz (ct/kWh)'), { target: { value: '12,5' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));

    // Mit Inbetriebnahmedatum entscheidet das Datum - keine Antwort reist mit.
    await waitFor(() => expect(setzen).toHaveBeenCalledWith('s-1', 12.5, null, heuteBerlin()));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('12,50 ct/kWh'));
    expect(zeile('Einspeisung')).toHaveTextContent('von Ihnen angegeben');
    expect(
      await screen.findByText('Ab dem nächsten Fahrplan gilt Ihr Satz - Ihre Erlöse sind schon damit bewertet.'),
    ).toBeInTheDocument();

    // „Rückgängig" stellt den vorigen Stand wieder her - hier: die Herleitung, ab demselben Tag.
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(setzen).toHaveBeenLastCalledWith('s-1', null, null, heuteBerlin()));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94 ct/kWh'));
    expect(await screen.findByText('Ab dem nächsten Fahrplan gilt wieder der Satz aus dem EEG.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
    setzen.mockRestore();
    restore();
  });

  it('zurücksetzen IST die Wahl „herleiten" - gespeichert wird null', async () => {
    const setzen = vi.spyOn(api, 'setEinspeiseverguetung').mockResolvedValue(verguetungStand());
    const { restore } = await renderEinstellungen(
      {},
      {},
      null,
      null,
      undefined,
      verguetungStand({ zustand: 'angegeben', wirksamCtKwh: 12.5, angegebenCtKwh: 12.5 }),
    );
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('von Ihnen angegeben'));
    const b = await blatt('Einspeisung');
    expect(within(b).getByRole('radio', { name: /Eigener Satz/ })).toBeChecked();
    expect(within(b).getByLabelText('Ihr Satz (ct/kWh)')).toHaveValue('12,5');
    // Die Herleitung steht daneben - man sieht, worauf Zurücksetzen führt.
    expect(within(b).getByRole('radio', { name: /Feste Vergütung/ })).toHaveAccessibleName(
      /7,94\sct\/kWh · Inbetriebnahme 01\.06\.2025/,
    );
    fireEvent.click(within(b).getByRole('radio', { name: /Feste Vergütung/ }));
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setzen).toHaveBeenCalledWith('s-1', null, null, heuteBerlin()));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('hergeleitet aus EEG'));
    setzen.mockRestore();
    restore();
  });

  it('ein ungültiger Satz wird nicht gesendet - der Fehler steht am Feld, der Fokus auch', async () => {
    const setzen = vi.spyOn(api, 'setEinspeiseverguetung');
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const b = await blatt('Einspeisung');
    fireEvent.click(within(b).getByRole('radio', { name: /Eigener Satz/ }));
    const feld = within(b).getByLabelText('Ihr Satz (ct/kWh)');
    fireEvent.change(feld, { target: { value: '120' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    expect(await within(b).findByText(/zwischen 0 und 100/)).toBeInTheDocument();
    expect(feld).toHaveFocus();
    expect(setzen).not.toHaveBeenCalled();
    setzen.mockRestore();
    restore();
  });

  // Review 1 Punkt 3 (§6.2): fehlende Angabe heißt an der Zeile "Bitte angeben" (orange), nicht
  // "Ohne Angabe" - nie eine erfundene Null.
  it('ohne Grundlage: „Bitte angeben" statt einer Null - und beide Wege dorthin', async () => {
    const { restore } = await renderEinstellungen(
      {},
      {},
      null,
      null,
      undefined,
      verguetungStand({
        zustand: 'ohne_angabe',
        wirksamCtKwh: null,
        hergeleitetCtKwh: null,
        inbetriebnahme: null,
        leistungKwp: null,
        eegEndeAm: null,
        ohneVerguetungBeiNegativpreis: false,
      }),
    );
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('Bitte angeben'));
    // Review 2 zu PR #2067, Punkt 2 (§6.2): nur "Bitte angeben" - keine zweite Zeile.
    expect(zeile('Einspeisung')).not.toHaveTextContent('Vergütung nicht hinterlegt');
    expect(zeile('Einspeisung')).not.toHaveTextContent(/0,00/);
    const b = await blatt('Einspeisung');
    expect(within(b).getByRole('button', { name: /Anlage verknüpfen/ })).toBeInTheDocument();
    expect(within(b).getByLabelText('Inbetriebnahme')).toBeInTheDocument();
    expect(within(b).getByRole('radio', { name: /Eigener Satz/ })).toBeInTheDocument();
    restore();
  });

  it('ohne Datum fragt der eigene Satz nach dem 25.02.2025 - Pflicht, damit die Nullstunden stimmen', async () => {
    const ohneDatum = verguetungStand({
      zustand: 'ohne_angabe',
      wirksamCtKwh: null,
      hergeleitetCtKwh: null,
      inbetriebnahme: null,
      leistungKwp: null,
      eegEndeAm: null,
      ohneVerguetungBeiNegativpreis: false,
    });
    const setzen = vi.spyOn(api, 'setEinspeiseverguetung').mockResolvedValue({
      ...ohneDatum,
      zustand: 'angegeben',
      wirksamCtKwh: 6,
      angegebenCtKwh: 6,
      inbetriebnahmeAbSolarspitzengesetz: true,
      ohneVerguetungBeiNegativpreis: true,
    });
    const { restore } = await renderEinstellungen({}, {}, null, null, undefined, ohneDatum);
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('Bitte angeben'));
    const b = await blatt('Einspeisung');
    // Bei „herleiten" gibt es nichts zu fragen - es gilt ohnehin der Börsenpreis.
    expect(within(b).queryByRole('group', { name: 'Wann ging Ihre Anlage in Betrieb?' })).toBeNull();
    fireEvent.click(within(b).getByRole('radio', { name: /Eigener Satz/ }));
    const frage = within(b).getByRole('group', { name: 'Wann ging Ihre Anlage in Betrieb?' });
    fireEvent.change(within(b).getByLabelText('Ihr Satz (ct/kWh)'), { target: { value: '6' } });

    // Ohne Antwort wird nichts gesendet: der Grund steht da, der Fokus auf der ersten Wahl.
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    expect(await within(frage).findByRole('alert')).toHaveTextContent(/negativem Börsenpreis/);
    expect(within(frage).getByRole('radio', { name: /vor dem 25\.02\.2025/ })).toHaveFocus();
    expect(setzen).not.toHaveBeenCalled();

    fireEvent.click(within(frage).getByRole('radio', { name: /am 25\.02\.2025 oder später/ }));
    expect(within(frage).queryByRole('alert')).toBeNull();
    fireEvent.click(within(b).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setzen).toHaveBeenCalledWith('s-1', 6, true, heuteBerlin()));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('von Ihnen angegeben'));
    setzen.mockRestore();
    restore();
  });

  it('mit Datum steht die Lage nach § 51a da - und wird nicht gefragt', async () => {
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const b = await blatt('Einspeisung');
    fireEvent.click(within(b).getByRole('radio', { name: /Eigener Satz/ }));
    expect(within(b).queryByRole('group', { name: 'Wann ging Ihre Anlage in Betrieb?' })).toBeNull();
    expect(within(b).getByText(/keine Vergütung \(§ 51a EEG\)/)).toBeInTheDocument();
    restore();
  });

  // Review 1 Punkt 1: Direktvermarktung ist seit dieser Scheibe die DRITTE, normale Antwort
  // derselben Frage - die Zeile öffnet jetzt ein Blatt statt nichts anzunehmen.
  it('Direktvermarktung: eine normale, dritte Antwort - vorgewählt, erklärt, führt in die bestehende Seite', async () => {
    const setzen = vi.spyOn(api, 'setEinspeiseverguetung');
    const updateSite = vi.spyOn(api, 'updateSite');
    const { restore } = await renderEinstellungen(
      { plantKind: 'direktvermarktung', anzulegenderWertCtKwh: 8.11 },
      {},
      null,
      null,
      undefined,
      verguetungStand({ zustand: 'direktvermarktung', wirksamCtKwh: null, anzulegenderWertCtKwh: 8.11 }),
    );
    const anlage = document.getElementById('technik-verguetung') as HTMLElement;
    await waitFor(() => expect(anlage).toHaveTextContent('Börsenpreis + Marktprämie'));
    const b = await blatt('Einspeisung');
    expect(within(b).getByRole('radio', { name: /Direktvermarktung/ })).toBeChecked();
    expect(within(b).getByText(/Marktprämie aus Ihrem anzulegenden Wert/)).toHaveTextContent('8,11 ct/kWh');
    const weiter = within(b).getByRole('button', { name: /Weiter zur Direktvermarktung/ });
    expect(within(b).queryByRole('button', { name: 'Speichern' })).toBeNull();
    fireEvent.click(weiter);
    // Die Veräußerungsform ist schon "direktvermarktung" - nichts zu speichern, nur der Wechsel.
    expect(updateSite).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.hash).toBe('#/anlage/s-1/direktvermarktung'));
    expect(setzen).not.toHaveBeenCalled();
    window.location.hash = '';
    setzen.mockRestore();
    updateSite.mockRestore();
    restore();
  });

  it('Direktvermarktung gewählt (von "herleiten" aus): setzt die Veräußerungsform, dann der Wechsel', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue({ ...eegSite, plantKind: 'direktvermarktung' });
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const b = await blatt('Einspeisung');
    fireEvent.click(within(b).getByRole('radio', { name: /^Direktvermarktung/ }));
    fireEvent.click(within(b).getByRole('button', { name: /Weiter zur Direktvermarktung/ }));
    await waitFor(() => expect(updateSite).toHaveBeenCalledWith('s-1', expect.objectContaining({ plantKind: 'direktvermarktung' })));
    await waitFor(() => expect(window.location.hash).toBe('#/anlage/s-1/direktvermarktung'));
    window.location.hash = '';
    updateSite.mockRestore();
    restore();
  });

  it('Netzladen: Börsenpreis mit Grund - eine Angabe ruht und wird genannt', async () => {
    const { restore } = await renderEinstellungen(
      { netzladenErlaubt: true },
      {},
      null,
      null,
      undefined,
      verguetungStand({ zustand: 'netzladen', wirksamCtKwh: null, angegebenCtKwh: 12.5 }),
    );
    const z = document.getElementById('technik-verguetung') as HTMLElement;
    await waitFor(() => expect(z).toHaveTextContent('solange Netzladen erlaubt ist'));
    expect(within(z).getByText(/Ausschließlichkeitsprinzip/)).toHaveTextContent(
      'Ihr Satz von 12,50 ct/kWh gilt wieder, sobald Netzladen aus ist.',
    );
    expect(within(z).queryByRole('button')).toBeNull();
    restore();
  });

  it('liest nach einem Netzladen-Wechsel neu - der Zustand folgt dem Schalter', async () => {
    const { rerender, verguetungAbruf, restore } = await renderEinstellungen();
    await waitFor(() => expect(verguetungAbruf).toHaveBeenCalledTimes(1));
    verguetungAbruf.mockResolvedValue(verguetungStand({ zustand: 'netzladen', wirksamCtKwh: null }));
    rerender({ ...eegSite, netzladenErlaubt: true });
    await waitFor(() => expect(document.getElementById('technik-verguetung')).toHaveTextContent('Börsenpreis'));
    expect(verguetungAbruf).toHaveBeenCalledTimes(2);
    restore();
  });

  it('„nicht geladen" ist nicht „Ohne Angabe" - und ein Tippen versucht es erneut', async () => {
    const { verguetungAbruf, restore } = await renderEinstellungen({}, {}, null, null, undefined, new Error('down'));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('nicht geladen'));
    expect(zeile('Einspeisung')).not.toHaveTextContent('Ohne Angabe');
    verguetungAbruf.mockResolvedValue(verguetungStand());
    fireEvent.click(zeile('Einspeisung'));
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94 ct/kWh'));
    expect(screen.queryByRole('dialog')).toBeNull();
    restore();
  });
});

// „Netzladen"/„Umgang mit dem Speicher" zogen auf die Gerätezeite des Speichers um
// (vp-anlage-konzept-n1 E3, Scheibe S5) - ihre Fälle stehen seitdem in
// `components/GeraetSpeicherKarte.test.tsx`.

// Scheibe S3 (vp-anlage-konzept-n1, E3 = A): "Profil" entfällt als Kundenzeile - die Registrierung
// fragt "Zuhause oder Unternehmen" schon, und der Dialog (`ProfilDialog`) ist ersatzlos entfernt.
// Siehe stattdessen den Beweis seiner Abwesenheit unten ("Einstellungen · die kurze Liste (E5)").

/** Eine Anlage MIT eingerichteter Lastspitzenkappung (die Stufe-②-Werte). */
const peakSite: Partial<Site> = {
  leistungspreisEurKw: 128.5,
  abrechnungLeistung: 'jahr',
  peakReserveSocPct: 25,
};

describe('Einstellungen · von VoltPilot eingerichtet (Schloss)', () => {
  it('Leistungspreis und Abrechnungsperiode stehen nicht als gesperrte Zeilen da (VOE-165: kein Weg dorthin)', async () => {
    const { restore } = await renderEinstellungen(peakSite);
    expect(screen.queryByRole('button', { name: /^Leistungspreis/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Abrechnungsperiode/ })).toBeNull();
    const reserve = zeile('Lastspitzen-Reserve');
    expect(document.getElementById('technik-speicher')?.contains(reserve)).toBe(true);
    restore();
  });

  it('erfindet auf einer Hausanlage ohne Lastspitzenkappung keine Schloss-Zeile', async () => {
    const { restore } = await renderEinstellungen();
    expect(screen.queryByText('Leistungspreis')).toBeNull();
    expect(screen.queryByText('Lastspitzen-Reserve')).toBeNull();
    expect(screen.queryByText('Von VoltPilot eingerichtet')).toBeNull();
    restore();
  });

  // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 6): die frühere Schutz-Fußzeile der ganzen
  // Seite (`.vp-set-schutz`) ist entfallen - §14a-Schutz (ggf. Negativpreis-Abregelung) steht im
  // Netzanschluss-Blatt unter „Details" (Punkt 7d). „EEG: nur Solarladen" zog mit dem
  // Netzladen-Schalter auf die Gerätezeite des Speichers um (Scheibe S5, siehe
  // `components/GeraetSpeicherKarte.test.tsx`), dieselbe Ableitung (`protectionItems`) wie bisher.
  it('§14a im Netzanschluss-Blatt - und behauptet nur, was gilt', async () => {
    const { restore } = await renderEinstellungen();
    expect(document.querySelector('.vp-set-schutz')).toBeNull();
    const dialog = await blatt('Netzanschluss');
    fireEvent.click(within(dialog).getByText('Details'));
    expect(within(dialog).getByText(/§ 14a EnWG/)).toBeInTheDocument();
    // N4: feste Vergütung (eigenverbrauch, kein Netzladen) regelt nie wegen
    // des Preises ab - das Blatt behauptet das dann auch nicht.
    expect(within(dialog).queryByText(/an der Börse/)).toBeNull();
    restore();
  });

  it('… und nennt die Börse, sobald das Netzladen erlaubt ist - dann regelt die Anlage auch bei Negativpreis ab', async () => {
    const { restore } = await renderEinstellungen({ netzladenErlaubt: true });
    const dialog = await blatt('Netzanschluss');
    fireEvent.click(within(dialog).getByText('Details'));
    expect(within(dialog).getByText(/§ 14a EnWG/)).toBeInTheDocument();
    expect(within(dialog).getByText(/an der Börse/)).toBeInTheDocument();
    restore();
  });
});

// „Speicher hinzufügen"/„Gerät zuordnen" zogen auf die Gerätezeite des Speichers um
// (vp-anlage-konzept-n1 E3, Scheibe S5) - ihre Fälle stehen seitdem in
// `components/BatterieBearbeiten.test.tsx`/`components/GeraetSpeicherKarte.test.tsx`.
describe('Einstellungen · Speicher, Registrierung, Löschen', () => {
  // Review 1 zu PR #2067, Punkt 1: "Registrierung (MaStR)" ist keine eigene Kundenzeile mehr - die
  // MaStR-Verknüpfung bleibt im Blatt "Einspeisung" erreichbar ("Anlage verknüpfen ›" bzw.
  // "Einheiten verwalten ›" mit schon bestätigten Einheiten).
  it('öffnet ohne Verknüpfung über "Einspeisung" direkt die Verknüpfung mit dem Marktstammdatenregister', async () => {
    const { restore } = await renderEinstellungen(
      {},
      {},
      null,
      null,
      undefined,
      verguetungStand({
        zustand: 'ohne_angabe',
        wirksamCtKwh: null,
        hergeleitetCtKwh: null,
        inbetriebnahme: null,
        leistungKwp: null,
        eegEndeAm: null,
        ohneVerguetungBeiNegativpreis: false,
      }),
    );
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('Bitte angeben'));
    const b = await blatt('Einspeisung');
    fireEvent.click(within(b).getByRole('button', { name: /Anlage verknüpfen/ }));
    expect(await screen.findByRole('dialog', { name: 'Anlage verknüpfen' })).toBeInTheDocument();
    restore();
  });

  it('zeigt Ausrichtung als Himmelsrichtung statt Gradzahl und ohne doppelten Punkt (N3/N4)', async () => {
    const vorZweiStunden = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const { restore } = await renderEinstellungen({}, null, null, null, undefined, undefined, null, {
      registryFetchedAt: vorZweiStunden,
    });
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const sheet = await blatt('Einspeisung');
    // Schon ein verknüpftes Asset: derselbe Link heißt jetzt "Einheiten verwalten" und öffnet
    // "Registrierung (MaStR)" direkt (`mastrVerwaltung`) - Beschriftung und Ziel bleiben eins.
    fireEvent.click(within(sheet).getByRole('button', { name: /Einheiten verwalten/ }));
    const b = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    // N4: "Süd · 30 °", nicht "180 ° / 30 °".
    expect(within(b).getByText('Ausrichtung / Neigung').nextElementSibling).toHaveTextContent('Süd · 30 °');
    // N3: fmtRelative liefert die Abkürzung schon mit Punkt - kein zweiter.
    expect(within(b).queryByText(/Std\.\./)).toBeNull();
    restore();
  });

  it('öffnet mit schon bestätigten Einheiten "Einheiten verwalten" statt "Anlage verknüpfen" (E1=B)', async () => {
    const alt = registerEinheit({ id: 'e-alt', registryUnitId: 'SEE111111111111', leistungKwp: 8.4, inbetriebnahme: '2014-06-01' });
    const neu = registerEinheit({
      id: 'e-neu',
      registryUnitId: 'SEE222222222222',
      leistungKwp: 6.3,
      inbetriebnahme: '2024-06-01',
      flaechen: [{ richtungGrad: 90, neigungGrad: 12.5, anteilKwp: 6.3, module: 15, quelle: 'register' }],
    });
    const { restore } = await renderEinstellungen({}, null, null, null, undefined, undefined, null, null, [alt, neu]);

    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const sheet = await blatt('Einspeisung');
    const link = within(sheet).getByRole('button', { name: /Einheiten verwalten/ });
    fireEvent.click(link);
    const b = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    expect(within(b).getByText(/SEE111111111111/)).toBeInTheDocument();
    expect(within(b).getByText(/SEE222222222222/)).toBeInTheDocument();
    restore();
  });

  it('zeigt eine unbestätigte Vorschlags-Einheit (E5) als Hinweis an den Angaben, nicht in der Summe', async () => {
    const bestaetigt = registerEinheit({ leistungKwp: 8.4 });
    const vorschlag = registerEinheit({
      id: 'e-vorschlag',
      registryUnitId: 'SEE333333333333',
      bestaetigtAm: null,
      flaechen: [],
    });
    const { restore } = await renderEinstellungen({}, null, null, null, undefined, undefined, null, null, [
      bestaetigt,
      vorschlag,
    ]);

    // Nur die bestätigte Einheit zählt - "Einheiten verwalten" im Blatt, nicht "2 Einheiten".
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const sheet = await blatt('Einspeisung');
    expect(within(sheet).getByRole('button', { name: /Einheiten verwalten/ })).toBeInTheDocument();
    expect(screen.getByText(/weitere Einheit an Ihrem Anschluss gefunden/)).toBeInTheDocument();
    restore();
  });

  it('meldet eine noch zugeordnete Box selbst ab, statt den Weg zu sperren (E6)', async () => {
    const del = vi.spyOn(api, 'deleteSite').mockResolvedValue(undefined as never);
    // Default-Geräteliste trägt eine Box (d-1) - früher sperrte das die Zeile ohne Blatt.
    const { restore } = await renderEinstellungen();
    const b = await blatt('Anlage löschen');
    fireEvent.click(within(b).getByRole('button', { name: 'Anlage löschen' }));
    expect(within(b).getByText(/Alle Werte, Preise und Geräte der Anlage „Hof Sonnenfeld" werden gelöscht\./))
      .toBeInTheDocument();
    expect(within(b).getByText(/Ihr Konto bleibt\./)).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();
    fireEvent.change(within(b).getByLabelText(/Zur Bestätigung/), { target: { value: 'Hof Sonnenfeld' } });
    fireEvent.click(within(b).getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('s-1'));
    del.mockRestore();
    restore();
  });

  it('löscht erst, wenn der Anlagenname getippt ist - nur hier, weil nichts zurückkommt', async () => {
    const del = vi.spyOn(api, 'deleteSite').mockResolvedValue(undefined as never);
    const { restore } = await renderEinstellungen({}, {}, null, null, []);
    const b = await blatt('Anlage löschen');
    fireEvent.click(within(b).getByRole('button', { name: 'Anlage löschen' }));
    const bestaetigen = within(b).getByRole('button', { name: 'Endgültig löschen' });
    expect(bestaetigen).toBeDisabled();
    fireEvent.change(within(b).getByLabelText(/Zur Bestätigung/), { target: { value: 'Hof Sonnenfeld' } });
    expect(bestaetigen).toBeEnabled();
    fireEvent.click(bestaetigen);
    await waitFor(() => expect(del).toHaveBeenCalledWith('s-1'));
    del.mockRestore();
    restore();
  });
});

describe('AP-15 IP-23 · Karte „Gemeinsame Steuerung“ auf der Einstellungs-Seite', () => {
  /** Rendert die Einstellungen einer steuernden Anlage mit `boxen` Boxen. */
  async function renderMitBoxen(boxen: number, teilnahme: 'aktiv' | 'kein_objekt') {
    const spies = [
      vi.spyOn(api, 'siteAssets').mockResolvedValue([battery({ deviceId: 'd-1' })]),
      vi.spyOn(api, 'siteDeletionPreview').mockRejectedValue(new Error('n/a')),
      vi.spyOn(api, 'supplyPrice').mockResolvedValue(null as never),
      vi.spyOn(api, 'schedule').mockRejectedValue(new Error('kein Plan')),
      vi.spyOn(api, 'funktionen').mockResolvedValue({
        standorte: [{ id: 'st-1', steuern: { anlagen: [{ id: 's-1', teilnahme: { zustand: teilnahme } }] } }],
      } as never),
      vi.spyOn(api, 'gemeinsameSteuerung').mockResolvedValue({ eingerichtet: false, zustand: 'nicht_eingerichtet', mitglieder: [], fehlt: [] }),
    ];
    const devices = Array.from({ length: boxen }, (_, i) => device({ id: `d-${i + 1}`, kind: 'edge', name: `Box ${i + 1}` }));
    render(
      <TechnikSection site={eegSite} devices={devices} sites={[eegSite]} onReload={() => {}} onSiteSaved={() => {}} onSiteDeleted={() => {}} />,
    );
    await waitFor(() => expect(screen.queryAllByText('wird geladen …')).toHaveLength(0));
    await waitFor(() => expect(api.gemeinsameSteuerung).toHaveBeenCalled());
    return () => spies.forEach((m) => m.mockRestore());
  }

  // Seit „Anlage – neu gedacht“ (E5) gibt es keine Abschnitts-Navigation mehr: die Karte ist
  // eine eigene Gruppe mit Überschrift unter den übrigen, `?abschnitt=gemeinsam` springt sie an.
  it('steuernd mit zwei Boxen: die Gruppe mit Karte erscheint', async () => {
    const restore = await renderMitBoxen(2, 'aktiv');
    const karte = await screen.findByTestId('gemeinsame-steuerung');
    const gruppe = karte.closest('#technik-gemeinsam') as HTMLElement | null;
    expect(gruppe).not.toBeNull();
    expect(within(gruppe!).getByRole('heading', { name: 'Gemeinsame Steuerung' })).toBeInTheDocument();
    restore();
  });

  it('eine Box oder nur messend: keine Gruppe', async () => {
    for (const [boxen, teilnahme] of [[1, 'aktiv'], [2, 'kein_objekt']] as const) {
      const restore = await renderMitBoxen(boxen, teilnahme);
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(document.getElementById('technik-gemeinsam')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Gemeinsame Steuerung' })).toBeNull();
      restore();
      cleanup();
    }
  });
});

describe('AP-03 IP-12 · Rechte an der kurzen Liste', () => {
  it('ohne „anlage.verwalten“: Werte bleiben lesbar, die Zeilen öffnen nichts, der Grund steht EINMAL unter der Karte (Review 2 zu PR #2074, Nachricht 026 Punkt 1)', async () => {
    const me = rechteSeed('JW').me;
    const ohne = (rechte: readonly string[]) => rechte.filter((r) => r !== 'anlage.verwalten');
    setSelbstauskunft({
      ...me,
      unternehmen_rechte: ohne(me.unternehmen_rechte),
      standorte: me.standorte.map((s) => ({ ...s, rechte: ohne(s.rechte) })),
    });
    const spies = [
      vi.spyOn(api, 'siteAssets').mockResolvedValue([]),
      vi.spyOn(api, 'siteDeletionPreview').mockRejectedValue(new Error('n/a')),
      vi.spyOn(api, 'supplyPrice').mockResolvedValue(null as never),
      vi.spyOn(api, 'schedule').mockRejectedValue(new Error('kein Plan')),
    ];
    render(
      <TechnikSection site={eegSite} devices={[]} sites={[eegSite]} onReload={() => {}} onSiteSaved={() => {}} onSiteDeleted={() => {}} />,
    );
    const gruppe = document.getElementById('technik-anlage')!;
    expect(within(gruppe).getByText(eegSite.name)).toBeInTheDocument();
    expect(within(gruppe).queryByRole('button', { name: /Name/ })).toBeNull();
    // Nachricht 026 Punkt 1: keine Zeile der Karte trägt mehr ihren eigenen Grund - EIN Satz
    // direkt unter der ganzen Karte erklärt sie zusammen.
    expect(within(gruppe).queryAllByRole('note')).toHaveLength(0);
    expect(screen.getByText(/^Ändern kann das /)).toBeInTheDocument();
    // Netzanschluss braucht "grenze.eintragen" - ein eigenes Recht, das diese Person behält.
    expect(within(gruppe).getByRole('button', { name: /Netzanschluss/ })).toBeInTheDocument();
    // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 7c): das Blatt selbst trägt ZWEI Felder mit
    // ZWEI verschiedenen Rechten - "Bezug höchstens" (`grenze.eintragen`, bleibt bedienbar) und
    // "Einspeisung höchstens" (`anlage.verwalten`, fehlt hier) sind deshalb einzeln zu bewerten.
    const dialog = await blatt('Netzanschluss');
    expect(within(dialog).getByLabelText('Bezug höchstens (kW)')).toBeEnabled();
    expect(within(dialog).queryByLabelText('Einspeisung höchstens (kW)')).toBeNull();
    expect(within(dialog).getAllByText('Dafür fehlt Ihnen das Recht.').length).toBeGreaterThan(0);
    spies.forEach((m) => m.mockRestore());
  });
});

describe('Einstellungen · Strom & Geld an einer Erzeugeranlage (UEMS EZ-10)', () => {
  it('ohne Anlagensteuerung keine neuen Zeilen', async () => {
    const ohne = vi.spyOn(api, 'anlagensteuerungen').mockResolvedValue(null);
    const nv = vi.spyOn(api, 'netzVermarktung').mockResolvedValue(buettnerNv());
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(ohne).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /^Direktvermarkter/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Netzbetreiber/ })).toBeNull();
    restore();
    [ohne, nv].forEach((m) => m.mockRestore());
  });

  it('Netzbetreiber, Direktvermarkter, Einspeisemanagement und je Einheit die MaStR-Nummer; das Blatt speichert', async () => {
    const liste = vi.spyOn(api, 'anlagensteuerungen').mockResolvedValue({
      einrichtung: { moeglich: true, grund: null, boxen: [] },
      steuerungen: [buettner()],
    });
    const nv = vi.spyOn(api, 'netzVermarktung').mockResolvedValue(buettnerNv());
    const put = vi.spyOn(api, 'netzVermarktungAendern').mockResolvedValue({ ...buettnerNv(), direktvermarkter_kanal: 'modbus', revision: 2 });
    const { restore } = await renderEinstellungen();
    const gruppe = document.getElementById('technik-geld')!;
    expect(await within(gruppe).findByRole('button', { name: /^Direktvermarkter/ })).toHaveTextContent('WVV · über Relais und 4–20 mA');
    expect(within(gruppe).getByRole('button', { name: /^Direktvermarkter/ })).toHaveTextContent('angezeigt wird Ihr Name');
    expect(within(gruppe).getByRole('button', { name: /^Netzbetreiber/ })).toHaveTextContent('nicht eingetragen');
    expect(within(gruppe).getByRole('button', { name: /^Einspeisemanagement/ })).toHaveTextContent('Stufen (Rundsteuerempfänger)');
    expect(within(gruppe).getByRole('button', { name: /^Motor 1/ })).toHaveTextContent('MaStR-Nummer nicht erfasst');
    const dialog = await blatt('Direktvermarkter');
    expect(within(dialog).getByLabelText('Direktvermarkter')).toHaveValue('WVV');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(eegSite.id, expect.objectContaining({ expected_revision: 1, direktvermarkter: 'WVV' })));
    await waitFor(() => expect(within(gruppe).getByRole('button', { name: /^Direktvermarkter/ })).toHaveTextContent('WVV · über Modbus'));
    restore();
    [liste, nv, put].forEach((m) => m.mockRestore());
  });
});

describe('Solaranlage · S5 (Zuordnung zu Wechselrichtern, "fehlt eine Einheit?")', () => {
  // Review 1 Punkt 1: ohne die frühere eigene Gruppe "Solaranlage" steht der Hinweis jetzt an den
  // Angaben selbst (`Gruppe`-Prop `vorne` der Gruppe "anlage") - er betrifft ja die Angabe
  // "Einspeisung", die ihn ausgelöst hat.
  it('zeigt den Hinweis "fehlt eine Einheit?" nur, wenn das Flag gesetzt ist', async () => {
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
      { moeglicherweiseFehlendeEinheit: true, gemessenePeakKw: 12.5, summeKwp: 8.4, messwerteViertelstunden: 200 },
    );
    const gruppe = document.querySelector('section#technik-anlage')!;
    expect(await within(gruppe).findByText(/fehlt eine weitere Einheit/)).toBeInTheDocument();
    restore();
  });

  it('ohne das Flag bleibt die Gruppe ohne diesen Hinweis', async () => {
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
    );
    await waitFor(() => expect(zeile('Einspeisung')).toHaveTextContent('7,94'));
    const gruppe = document.querySelector('section#technik-anlage')!;
    expect(within(gruppe).queryByText(/fehlt eine weitere Einheit/)).toBeNull();
    restore();
  });

  it('ordnet ein freies Gerät einer Einheit zu und zeigt es danach als zugeordnet', async () => {
    const zuordnen = vi.spyOn(api, 'einheitGeraetZuordnen').mockResolvedValue({
      zuordnungen: [{ id: 'link-1', einheitId: 'e-1', geraetId: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach' }],
      freieGeraete: [],
    });
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
      undefined,
      { zuordnungen: [], freieGeraete: [{ id: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach', nennleistungKw: 8.4 }] },
    );
    const openSheet = await blatt('Einspeisung');
    fireEvent.click(within(openSheet).getByRole('button', { name: /Einheiten verwalten/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    expect(within(dialog).getByText('Kein Gerät zugeordnet')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Gerät zuordnen' }));
    const zuordnenDialog = await screen.findByRole('dialog', { name: 'Gerät zuordnen' });
    fireEvent.click(within(zuordnenDialog).getByRole('combobox', { name: /Welches Gerät/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Wechselrichter Dach/ }));
    fireEvent.click(within(zuordnenDialog).getByRole('button', { name: 'Zuordnen' }));
    await waitFor(() => expect(zuordnen).toHaveBeenCalledWith(eegSite.id, 'e-1', 'mp-1', 'messpunkt'));
    expect(await within(dialog).findByText('Wechselrichter Dach')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Wechselrichter Dach nicht mehr zuordnen' })).toBeInTheDocument();
    restore();
    zuordnen.mockRestore();
  });

  it('entfernt eine bestehende Zuordnung', async () => {
    const entfernen = vi.spyOn(api, 'einheitGeraetEntfernen').mockResolvedValue({
      zuordnungen: [],
      freieGeraete: [{ id: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach', nennleistungKw: 8.4 }],
    });
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
      undefined,
      {
        zuordnungen: [{ id: 'link-1', einheitId: 'e-1', geraetId: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach' }],
        freieGeraete: [],
      },
    );
    const openSheet = await blatt('Einspeisung');
    fireEvent.click(within(openSheet).getByRole('button', { name: /Einheiten verwalten/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Wechselrichter Dach nicht mehr zuordnen' }));
    await waitFor(() => expect(entfernen).toHaveBeenCalledWith(eegSite.id, 'e-1', 'link-1'));
    expect(await within(dialog).findByText('Kein Gerät zugeordnet')).toBeInTheDocument();
    restore();
    entfernen.mockRestore();
  });

  it('eine fehlgeschlagene Zuordnung bleibt nicht stumm, sondern zeigt einen Satz', async () => {
    const zuordnen = vi.spyOn(api, 'einheitGeraetZuordnen').mockRejectedValue(new Error('down'));
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
      undefined,
      { zuordnungen: [], freieGeraete: [{ id: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach', nennleistungKw: 8.4 }] },
    );
    const openSheet = await blatt('Einspeisung');
    fireEvent.click(within(openSheet).getByRole('button', { name: /Einheiten verwalten/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Gerät zuordnen' }));
    const zuordnenDialog = await screen.findByRole('dialog', { name: 'Gerät zuordnen' });
    fireEvent.click(within(zuordnenDialog).getByRole('combobox', { name: /Welches Gerät/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Wechselrichter Dach/ }));
    fireEvent.click(within(zuordnenDialog).getByRole('button', { name: 'Zuordnen' }));
    expect(await within(zuordnenDialog).findByRole('alert')).toHaveTextContent('nicht zugeordnet werden');
    // Der Dialog bleibt offen - kein stilles Verschwinden ohne Ergebnis.
    expect(screen.getByRole('dialog', { name: 'Gerät zuordnen' })).toBeInTheDocument();
    restore();
    zuordnen.mockRestore();
  });

  it('eine fehlgeschlagene Entfernung bleibt nicht stumm, sondern zeigt einen Satz', async () => {
    const entfernen = vi.spyOn(api, 'einheitGeraetEntfernen').mockRejectedValue(new Error('down'));
    const { restore } = await renderEinstellungen(
      {}, {}, null, null, [device({ id: 'd-1' })], verguetungStand(), null, null,
      [registerEinheit()],
      undefined,
      {
        zuordnungen: [{ id: 'link-1', einheitId: 'e-1', geraetId: 'mp-1', art: 'messpunkt', bezeichnung: 'Wechselrichter Dach' }],
        freieGeraete: [],
      },
    );
    const openSheet = await blatt('Einspeisung');
    fireEvent.click(within(openSheet).getByRole('button', { name: /Einheiten verwalten/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Registrierung (MaStR)' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Wechselrichter Dach nicht mehr zuordnen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('nicht entfernt werden');
    // Die Zuordnung steht unverändert weiter - nichts ist klammheimlich verschwunden.
    expect(within(dialog).getByText('Wechselrichter Dach')).toBeInTheDocument();
    restore();
    entfernen.mockRestore();
  });
});

describe('Einstellungen · Ausstattung (Konzept Anlagenarten P5)', () => {
  it('ohne Angabe: die Zeile sagt „Noch nicht angegeben“ - keine Annahme, kein Solar (Bestandsanlage ohne Angabe)', async () => {
    const m = mockAusstattung();
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Noch nicht angegeben'));
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('abgeleitet: die Zeile nennt die Arten und woher; das Blatt wählt sie vor', async () => {
    const m = mockAusstattung(ausstattungStand(null, [{ art: 'solar', belege: ['asset'] }, { art: 'batteriespeicher', belege: ['geraet'] }]));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Solar · Batteriespeicher'));
    expect(zeile('Ausstattung')).toHaveTextContent('Aus Ihren Geräten und Anlagen-Daten übernommen');
    const dialog = await blatt('Ausstattung');
    expect(within(dialog).getByRole('heading', { name: 'Was gehört zu Ihrer Anlage?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Solar/ })).toHaveAttribute('aria-pressed', 'true');
    // Der Speicher ist ein Gerät der Anlage (Befund) - das steht an seinem Knopf.
    expect(within(dialog).getByRole('button', { name: /^Batteriespeicher/ })).toHaveTextContent('Gerät der Anlage');
    expect(within(dialog).getByRole('button', { name: /^Wallbox/ })).toHaveAttribute('aria-pressed', 'false');
    // Ohne Angabe gibt es nichts zurückzunehmen.
    expect(within(dialog).queryByRole('button', { name: 'Angabe zurücknehmen' })).toBeNull();
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('Prüffall Engelhardt: Solar → BHKW zeigt vor dem Speichern, was wegfällt und was erscheint; gespeichert wird die Angabe', async () => {
    const m = mockAusstattung(ausstattungStand(null, [{ art: 'solar', belege: ['asset'] }]));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Solar'));
    const dialog = await blatt('Ausstattung');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Solar/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^BHKW/ }));
    const folgen = within(dialog).getByRole('status');
    expect(folgen).toHaveTextContent('Sonnenprognose');
    expect(folgen).toHaveTextContent('„Anlagensteuerung“ unter „Gerät hinzufügen“');
    expect(folgen).toHaveTextContent('Für BHKW / Biogas rechnet VoltPilot noch keine Prognose.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(m.angeben).toHaveBeenCalledWith('s-1', ['bhkw']));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(zeile('Ausstattung')).toHaveTextContent('BHKW / Biogas');
    expect(screen.getByText('Gespeichert: BHKW / Biogas.')).toBeInTheDocument();
    // „Rückgängig“ stellt den vorigen Stand her - hier: keine Angabe (die Ableitung gilt wieder).
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(m.angeben).toHaveBeenLastCalledWith('s-1', null));
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Aus Ihren Geräten und Anlagen-Daten übernommen'));
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('„Nur Verbrauch“ steht allein - die Route würde es auch ablehnen; leer ist keine Angabe', async () => {
    const m = mockAusstattung(ausstattungStand(['wallbox']));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Wallbox'));
    const dialog = await blatt('Ausstattung');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Wallbox/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bitte wählen Sie');
    expect(m.angeben).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nichts davon – hier wird nur verbraucht' }));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('button', { name: /^Wallbox/ })).toHaveAttribute('aria-pressed', 'false');
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('Angabe zurücknehmen schickt `arten: null` und sagt vorher, was danach gilt', async () => {
    const m = mockAusstattung(ausstattungStand(['waermepumpe', 'wallbox']));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Wallbox · Wärmepumpe'));
    const dialog = await blatt('Ausstattung');
    expect(within(dialog).getByText(/danach ist die Ausstattung wieder unbekannt/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Angabe zurücknehmen' }));
    await waitFor(() => expect(m.angeben).toHaveBeenCalledWith('s-1', null));
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Noch nicht angegeben'));
    expect(screen.getByText('Angabe zurückgenommen. Die Ausstattung ist wieder unbekannt.')).toBeInTheDocument();
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('ein 400 mit `grund` steht an der Auswahl, nicht als allgemeiner Fehler', async () => {
    const m = mockAusstattung(ausstattungStand(['solar']));
    m.angeben.mockRejectedValueOnce(new ApiError(400, 'ungültig', { grund: 'nicht_allein', message: '…' }));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Solar'));
    const dialog = await blatt('Ausstattung');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Wallbox/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('„Nur Verbrauch“ steht allein.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('nicht lesbar ist nicht „nicht angegeben“: ein Fehler der Route zeigt sich als Fehler mit „Erneut laden“', async () => {
    const lesen = vi.spyOn(ausstattungApi, 'ausstattung').mockRejectedValueOnce(new Error('weg')).mockResolvedValue(ausstattungStand(['bhkw']));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(screen.getByText('Gerade nicht lesbar')).toBeInTheDocument());
    expect(screen.queryByText('Noch nicht angegeben')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }));
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('BHKW / Biogas'));
    restore();
    lesen.mockRestore();
  });

  it('Anlagenarten P6: nach „Anlage verknüpfen“ mit einem BHKW steht es in der Zeile - ohne Neuladen der Seite', async () => {
    const m = mockAusstattung();
    const bhkw: MastrPreview = {
      mastrNummer: 'SEE944444444444',
      kind: 'erzeuger',
      art: 'bhkw',
      name: 'BHKW Engelhardt',
      status: 'In Betrieb',
      plantType: 'Biomasse',
      powerKw: 250,
      inverterPowerKw: null,
      moduleCount: null,
      azimuthLabel: null,
      azimuthDeg: null,
      tiltLabel: null,
      tiltDeg: null,
      commissionedOn: '2011-05-01',
      storageCapacityKwh: null,
      chargePowerKw: null,
      batteryTechnology: null,
      plz: null,
      ort: null,
      linkedUnitNumber: null,
      warnings: [],
    };
    const lookup = vi.spyOn(api, 'mastrLokationLookup').mockResolvedValue({
      lokationMastrNummer: 'SEL1',
      einheiten: [{ vorschau: bhkw, vorausgewaehlt: true, grund: null }],
    });
    const { restore } = await renderEinstellungen(
      {},
      {},
      null,
      null,
      undefined,
      verguetungStand({
        zustand: 'ohne_angabe',
        wirksamCtKwh: null,
        hergeleitetCtKwh: null,
        inbetriebnahme: null,
        leistungKwp: null,
        eegEndeAm: null,
        ohneVerguetungBeiNegativpreis: false,
      }),
    );
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('Noch nicht angegeben'));
    const b = await blatt('Einspeisung');
    fireEvent.click(within(b).getByRole('button', { name: /Anlage verknüpfen/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Anlage verknüpfen' });
    fireEvent.change(within(drawer).getByLabelText('MaStR-Nummer Ihrer Anlage'), { target: { value: 'SEE944444444444' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Im Register nachschlagen' }));
    await within(drawer).findByText(/Im Register gefunden/);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(m.angeben).toHaveBeenCalledWith('s-1', ['bhkw']));
    await waitFor(() => expect(zeile('Ausstattung')).toHaveTextContent('BHKW / Biogas'));
    restore();
    lookup.mockRestore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });

  it('ohne „anlage.verwalten“: der Wert bleibt lesbar, die Zeile öffnet nichts (Rechte wie die Route)', async () => {
    const me = rechteSeed('JW').me;
    const ohne = (rechte: readonly string[]) => rechte.filter((r) => r !== 'anlage.verwalten');
    setSelbstauskunft({
      ...me,
      unternehmen_rechte: ohne(me.unternehmen_rechte),
      standorte: me.standorte.map((s) => ({ ...s, rechte: ohne(s.rechte) })),
    });
    const m = mockAusstattung(ausstattungStand(['solar', 'batteriespeicher', 'wallbox']));
    const { restore } = await renderEinstellungen();
    const gruppe = document.getElementById('technik-anlage')!;
    await waitFor(() => expect(within(gruppe).getByText('Solar · Batteriespeicher · Wallbox')).toBeInTheDocument());
    expect(within(gruppe).queryByRole('button', { name: /^Ausstattung/ })).toBeNull();
    restore();
    m.ausstattung.mockRestore();
    m.angeben.mockRestore();
  });
});

/** Absicht aus dem Auftrag: Zeile unter „Angaben“ mit Blatt; ohne passendes Gerät keine Zeile; der Solar-Satz nur bei Solar. */
describe('Netzspannung unter Angaben', () => {
  const messung = () => {
    const zeit = new Date(Date.now() - 25_000).toISOString();
    return {
      quelle: 'netzzaehler' as const,
      phasen: [238, 247, 240].map((volt, i) => ({
        phase: (['L1', 'L2', 'L3'] as const)[i], volt, zeit, stufe: volt > 242 ? ('hoch' as const) : ('normal' as const),
      })),
      tag: [{ zeit, volt: 247 }],
    };
  };

  it('steht nach „Netzanschluss“ und öffnet das Blatt mit Ampel, Quelle und Solar-Satz', async () => {
    const m = vi.spyOn(netzspannungApi, 'netzspannung').mockResolvedValue(messung());
    const a = mockAusstattung(ausstattungStand(['solar']));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Netzspannung')).toHaveTextContent('238 · 247 · 240 V'));
    expect(zeile('Netzspannung')).toHaveTextContent('L2 ist hoch');
    expect(zeile('Netzanschluss').compareDocumentPosition(zeile('Netzspannung')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const dialog = await blatt('Netzspannung');
    expect(dialog).toHaveTextContent('am Hausanschluss');
    expect(dialog).toHaveTextContent('Mittags hebt Solarstrom oft die Spannung im Ortsnetz.');
    expect(within(dialog).getByText('Höchste Phase heute')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/steuer|optimier/i);
    restore();
    m.mockRestore();
    a.ausstattung.mockRestore();
    a.angeben.mockRestore();
  });

  it('ohne Solar kein Solar-Satz', async () => {
    const m = vi.spyOn(netzspannungApi, 'netzspannung').mockResolvedValue(messung());
    const a = mockAusstattung(ausstattungStand(['nur_verbrauch']));
    const { restore } = await renderEinstellungen();
    await waitFor(() => expect(zeile('Netzspannung')).toBeInTheDocument());
    await waitFor(() => expect(zeile('Ausstattung')).toBeInTheDocument());
    const dialog = await blatt('Netzspannung');
    expect(dialog).not.toHaveTextContent('Solarstrom');
    restore();
    m.mockRestore();
    a.ausstattung.mockRestore();
    a.angeben.mockRestore();
  });

  it('ohne Messwerte oder bei gescheitertem Abruf gibt es keine Zeile', async () => {
    for (const antwort of [() => Promise.resolve({ quelle: null, phasen: [], tag: [] }), () => Promise.reject(new Error('weg'))]) {
      const m = vi.spyOn(netzspannungApi, 'netzspannung').mockImplementation(antwort);
      const { restore } = await renderEinstellungen();
      expect(m).toHaveBeenCalled();
      expect(screen.queryByText('Netzspannung')).toBeNull();
      restore();
      cleanup();
      m.mockRestore();
    }
  });
});
