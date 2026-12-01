import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BatteryControlSection } from './BatterieBearbeiten';
import type { Device, SiteAsset } from '../api';
import { api } from '../apiVoll';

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
 * Umgezogen von `pages/AnlageTechnik.test.tsx` (vp-anlage-konzept-n1 E3, Scheibe S5): dieselben
 * Fälle, byte-gleich - `BatteryControlSection`/`BatteryEditForm` zogen unverändert hierher, nur
 * ihr Aufrufer ist jetzt die Gerätezeite des Speichers statt die Einstellungen.
 */
describe('BatteryControlSection (battery <-> device control path)', () => {
  it('warns when the battery has no controlling device - and names the gap', () => {
    render(
      <BatteryControlSection
        siteId="s-1"
        battery={battery({ deviceId: null })}
        devices={[device()]}
        onSaved={() => {}}
      />,
    );
    // The no-device warning is a real failure - shown first.
    expect(screen.getByText(/keinem Gerät zugeordnet/)).toBeInTheDocument();
    // Seit E5 steht der Speicher in einem Blatt: alle Werte auf einen Blick.
    expect(screen.getByText(/nicht zugeordnet/)).toBeInTheDocument();
  });

  it('shows the controlling device and no warning when linked', () => {
    render(
      <BatteryControlSection
        siteId="s-1"
        battery={battery({ deviceId: 'd-1' })}
        devices={[device({ id: 'd-1', name: 'Wechselrichter Garage' })]}
        onSaved={() => {}}
      />,
    );
    expect(screen.queryByText(/keinem Gerät zugeordnet/)).not.toBeInTheDocument();
    expect(screen.getByText('Wechselrichter Garage')).toBeInTheDocument();
    expect(screen.getByText('Lade-/Entladeleistung')).toBeInTheDocument();
  });

  it('offers to add a battery when none exists yet', () => {
    render(<BatteryControlSection siteId="s-1" battery={null} devices={[]} onSaved={() => {}} />);
    expect(screen.getByRole('button', { name: /Speicher hinzufügen/ })).toBeInTheDocument();
  });

  it('beginnt auf Wunsch direkt im Formular („Speicher hinzufügen", „Gerät zuordnen")', () => {
    render(
      <BatteryControlSection siteId="s-1" battery={null} devices={[]} onSaved={() => {}} startEditing />,
    );
    expect(screen.getByLabelText('Kapazität (kWh) *')).toBeInTheDocument();
  });

  it('saves parsed params + the chosen controlling device, NEVER the Speicherschonung', async () => {
    const saveBattery = vi.spyOn(api, 'saveBattery').mockResolvedValue([]);
    const onSaved = vi.fn();
    render(
      <BatteryControlSection
        siteId="s-1"
        battery={battery({ deviceId: null })}
        devices={[device({ id: 'd-1', name: 'WR Nord' }), device({ id: 'd-2', name: 'WR Süd' })]}
        onSaved={onSaved}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Speicher bearbeiten/ }));
    // Der Umgang mit dem Speicher hat seine eigene Zeile - nicht hier.
    expect(screen.queryByRole('radio', { name: /Ausgewogen/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Kapazität (kWh) *'), { target: { value: '12,5' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Steuerndes Gerät' }));
    fireEvent.click(screen.getByRole('option', { name: 'WR Süd' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speicher speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    // No speicherschonung sent - a param edit keeps the customer's stored preset.
    expect(saveBattery).toHaveBeenCalledWith('s-1', {
      capacityKwh: 12.5,
      maxChargeKw: 5,
      maxDischargeKw: 5,
      roundtripEfficiencyPct: null,
      deviceId: 'd-2',
    });
    saveBattery.mockRestore();
  });

  it('no longer shows the Speicherschonung in the battery read view', () => {
    render(
      <BatteryControlSection
        siteId="s-1"
        battery={battery({ deviceId: 'd-1', speicherschonung: 'ausgewogen' })}
        devices={[device({ id: 'd-1' })]}
        onSaved={() => {}}
      />,
    );
    expect(screen.queryByText('Umgang mit dem Speicher')).toBeNull();
    expect(screen.getByText('Kapazität')).toBeInTheDocument();
  });
});
