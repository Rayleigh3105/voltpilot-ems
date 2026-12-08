import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RegisterHolen } from './RegisterHolen';
import type { MastrPreview, Site, SiteAsset } from '../api';
import { api } from '../apiVoll';
import { ausstattungFaehigkeiten, type AnlageAusstattung, type AusstattungArtId } from '../ausstattung';
import { ausstattungApi } from '../ausstattungApi';

/**
 * Konzept Anlagenarten P6: „Aus dem Register holen“ nimmt jede Einheit an, die das Register kennt. Ein BHKW
 * (Energieträger Biomasse) wird nie als PV-Anlage gezeigt oder übernommen; seine Art füllt die Angabe der Anlage.
 */

const site: Site = {
  id: 's-1',
  name: 'Biogas Engelhardt',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'direktvermarktung',
  anzulegenderWertCtKwh: null,
  tarifArt: 'ohne',
  tarifParamCtKwh: null,
  netzladenErlaubt: false,
  maxFeedInKw: null,
};

function biogas(over: Partial<MastrPreview> = {}): MastrPreview {
  return {
    mastrNummer: 'SEE912345678901',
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
    plz: '91710',
    ort: 'Gunzenhausen',
    linkedUnitNumber: null,
    warnings: [],
    ...over,
  };
}

function antwort(arten: AusstattungArtId[] | null): AnlageAusstattung {
  return {
    arten,
    quelle: arten ? 'angabe' : 'unbekannt',
    angabe: arten ? { arten, angegebenAm: '2026-12-08T13:00:00Z' } : null,
    abgeleitet: [],
    faehigkeiten: ausstattungFaehigkeiten(arten),
  };
}

const lesen = ausstattungApi.ausstattung;
const schreiben = ausstattungApi.angeben;
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(ausstattungApi, { ausstattung: lesen, angeben: schreiben });
});

async function suchen(preview: MastrPreview) {
  vi.spyOn(api, 'mastrLookup').mockResolvedValue(preview);
  const onUebernommen = vi.fn();
  render(<RegisterHolen site={site} plz="91710" ort="Gunzenhausen" onUebernommen={onUebernommen} onZurueck={() => {}} />);
  fireEvent.change(screen.getByLabelText('MaStR-Nummer der Anlage'), { target: { value: preview.mastrNummer } });
  fireEvent.click(screen.getByRole('button', { name: /Im Register suchen/ }));
  expect(await screen.findByText('Im Register gefunden')).toBeInTheDocument();
  return onUebernommen;
}

describe('RegisterHolen · andere Erzeugungseinheiten (Anlagenarten P6)', () => {
  it('zeigt ein BHKW als „BHKW / Biogas“ mit Energieträger - nie als PV-Anlage, ohne kWp und Module', async () => {
    await suchen(biogas());
    expect(screen.getByText('BHKW / Biogas')).toBeInTheDocument();
    expect(screen.queryByText('PV-Anlage')).toBeNull();
    expect(screen.getByText('Biomasse')).toBeInTheDocument();
    expect(screen.getByText(/^250,0\skW$/)).toBeInTheDocument();
    expect(screen.queryByText('Module')).toBeNull();
    expect(screen.getByText(/Übernommen wird „BHKW \/ Biogas“ in die Ausstattung/)).toBeInTheDocument();
  });

  it('übernimmt kein Stammdatum, füllt aber die Angabe über die Route und meldet sie', async () => {
    const apply = vi.spyOn(api, 'mastrApply');
    const assets = vi.spyOn(api, 'siteAssets').mockResolvedValue([] as SiteAsset[]);
    const angeben = vi.fn(async (_id: string, arten: AusstattungArtId[] | null) => antwort(arten));
    Object.assign(ausstattungApi, { ausstattung: async () => antwort(null), angeben });
    const onUebernommen = await suchen(biogas());

    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));

    await waitFor(() => expect(onUebernommen).toHaveBeenCalled());
    expect(apply).not.toHaveBeenCalled();
    expect(assets).toHaveBeenCalledWith('s-1');
    expect(angeben).toHaveBeenCalledWith('s-1', ['bhkw']);
    expect(onUebernommen.mock.calls[0][1]?.arten).toEqual(['bhkw']);
  });

  it('ein Energieträger ohne Art (Erdgas) bleibt ehrlich ohne - nichts wird in die Angabe geschrieben', async () => {
    vi.spyOn(api, 'siteAssets').mockResolvedValue([] as SiteAsset[]);
    const angeben = vi.fn();
    Object.assign(ausstattungApi, { ausstattung: async () => antwort(null), angeben });
    const onUebernommen = await suchen(biogas({ art: null, plantType: 'Erdgas', name: null }));
    expect(screen.getByText(/„Erdgas“ gehört zu keiner Art der Ausstattung/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));

    await waitFor(() => expect(onUebernommen).toHaveBeenCalled());
    expect(angeben).not.toHaveBeenCalled();
  });
});

