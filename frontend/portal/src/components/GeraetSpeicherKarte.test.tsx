import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GeraetSpeicherKarte } from './GeraetSpeicherKarte';
import type { Device, Site, SiteAsset } from '../api';
import { api } from '../apiVoll';

const site: Site = {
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

function battery(over: Partial<SiteAsset> = {}): SiteAsset {
  return {
    id: 'a-batt',
    type: 'battery',
    deviceId: 'd-1',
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

/**
 * Umgezogen von `pages/AnlageTechnik.test.tsx` (vp-anlage-konzept-n1 E3, Scheibe S5): „Aus dem
 * Netz laden" und „So nutzt VoltPilot ihn" wirken weiter direkt, mit Folge und „Rückgängig" -
 * nur der Ort ist neu, der Baustein „Speicher" der Gerätezeite.
 */
describe('GeraetSpeicherKarte · Aus dem Netz laden', () => {
  it('die Bedingung steht VOR dem Umlegen an der Zeile', () => {
    render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    const schalter = screen.getByRole('checkbox', { name: 'Aus dem Netz laden' });
    expect(schalter).not.toBeChecked();
    expect(schalter.closest('li')).toHaveTextContent('nur ohne EEG-Vergütung');
  });

  it('speichert als Voll-Repräsentation, nennt die Folge und nimmt sie zurück', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockResolvedValue(site);
    const onSiteGeaendert = vi.fn();
    const { rerender } = render(
      <GeraetSpeicherKarte
        site={{ ...site, maxFeedInKw: 75 }}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={onSiteGeaendert}
        onBatteryGeaendert={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'Aus dem Netz laden' }));
    await waitFor(() => expect(onSiteGeaendert).toHaveBeenCalled());
    expect(updateSite).toHaveBeenLastCalledWith('s-1', expect.objectContaining({
      netzladenErlaubt: true,
      maxFeedInKw: 75,
    }));
    expect(await screen.findByText('Ab dem nächsten Fahrplan darf der Speicher aus dem Netz laden.')).toBeInTheDocument();

    // Die Schale reicht den gespeicherten Stand herein - „Rückgängig" baut
    // auf IHM auf, nicht auf dem Stand vor dem Klick.
    rerender(
      <GeraetSpeicherKarte
        site={{ ...site, maxFeedInKw: 80, netzladenErlaubt: true }}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={onSiteGeaendert}
        onBatteryGeaendert={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() =>
      expect(updateSite).toHaveBeenLastCalledWith(
        's-1',
        expect.objectContaining({ netzladenErlaubt: false, maxFeedInKw: 80 }),
      ),
    );
    expect(await screen.findByText('Ab dem nächsten Fahrplan lädt der Speicher nur aus Sonnenstrom.')).toBeInTheDocument();
    // Ein Rückgängig wird nicht selbst wieder rückgängig gemacht.
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
    updateSite.mockRestore();
  });

  // Review 2 auf PR #2069 (Scheibe S5, nach dem Mergen von Scheibe S3): derselbe Satz wie zuvor am
  // Netzladen-Schalter in den Einstellungen (`protectionItems`, Schlüssel `eeg`) - er behauptet nur,
  // was gilt, und steht hier mit Innenabstand in der Karte statt ohne am Kartenrand.
  it('nennt den EEG-Grund nur, solange das Netzladen gesperrt ist', () => {
    const { rerender } = render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    expect(screen.getByText(/Ihr Speicher wird ausschließlich mit eigenem Solarstrom geladen/)).toBeInTheDocument();

    rerender(
      <GeraetSpeicherKarte
        site={{ ...site, netzladenErlaubt: true }}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    expect(screen.queryByText(/ausschließlich mit eigenem Solarstrom/)).toBeNull();
  });

  it('eine Ablehnung steht als Satz an der Zeile, nie als Stille', async () => {
    const updateSite = vi.spyOn(api, 'updateSite').mockRejectedValue(new Error('down'));
    const onSiteGeaendert = vi.fn();
    render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={onSiteGeaendert}
        onBatteryGeaendert={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aus dem Netz laden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht gespeichert');
    expect(onSiteGeaendert).not.toHaveBeenCalled();
    updateSite.mockRestore();
  });
});

describe('GeraetSpeicherKarte · So nutzt VoltPilot ihn', () => {
  it('wirkt direkt über die volle Speicher-Repräsentation', async () => {
    const saveBattery = vi
      .spyOn(api, 'saveBattery')
      .mockResolvedValueOnce([battery({ speicherschonung: 'schonend' })])
      .mockResolvedValueOnce([battery({ speicherschonung: 'ausgewogen' })]);
    const onBatteryGeaendert = vi.fn();
    const { rerender } = render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={onBatteryGeaendert}
      />,
    );

    const gruppe = screen.getByRole('radiogroup', { name: 'So nutzt VoltPilot ihn' });
    expect(within(gruppe).getByRole('radio', { name: 'Ausgewogen' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(gruppe).getByRole('radio', { name: 'Schonend' }));

    await waitFor(() =>
      expect(saveBattery).toHaveBeenCalledWith('s-1', {
        capacityKwh: 10,
        maxChargeKw: 5,
        maxDischargeKw: 5,
        roundtripEfficiencyPct: null,
        deviceId: 'd-1',
        speicherschonung: 'schonend',
      }),
    );
    // Die Folge ist der Satz der Stufe - und der Weg zurück.
    expect(await screen.findByText(/längste Lebensdauer/)).toBeInTheDocument();
    expect(onBatteryGeaendert).toHaveBeenCalledWith([battery({ speicherschonung: 'schonend' })]);

    rerender(
      <GeraetSpeicherKarte
        site={site}
        battery={battery({ speicherschonung: 'schonend' })}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={onBatteryGeaendert}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await waitFor(() =>
      expect(saveBattery).toHaveBeenLastCalledWith('s-1', expect.objectContaining({ speicherschonung: 'ausgewogen' })),
    );
    saveBattery.mockRestore();
  });

  it('ohne Größe/Leistungen bleibt die Wahl gesperrt, mit einem ehrlichen Grund', () => {
    render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery({ capacityKwh: null })}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    const gruppe = screen.getByRole('radiogroup', { name: 'So nutzt VoltPilot ihn' });
    expect(within(gruppe).getByRole('radio', { name: 'Ausgewogen' })).toBeDisabled();
    expect(screen.getByText('Erst Größe eintragen')).toBeInTheDocument();
  });
});

describe('GeraetSpeicherKarte · Größe', () => {
  it('öffnet das Speicher-Blatt mit der aktuellen Kapazität', () => {
    render(
      <GeraetSpeicherKarte
        site={site}
        battery={battery()}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    expect(screen.getByText('10,0 kWh')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Größe/ }));
    const blatt = screen.getByRole('dialog', { name: 'Speicher' });
    expect(within(blatt).getByText('Kapazität')).toBeInTheDocument();
  });

  it('ohne Speicher beginnt das Blatt direkt im Formular', () => {
    render(
      <GeraetSpeicherKarte
        site={site}
        battery={null}
        devices={[device()]}
        onSiteGeaendert={() => {}}
        onBatteryGeaendert={() => {}}
      />,
    );
    expect(screen.getByText('nicht hinterlegt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Größe/ }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Kapazität (kWh) *')).toBeInTheDocument();
  });
});
