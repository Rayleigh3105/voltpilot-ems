import { describe, expect, it } from 'vitest';
import { haeltGrenzeNicht, wallboxBefunde, type SiteCharging } from './ladepunkte';

// Auftrag „Wallbox nach Marke“: hält eine Wallbox die Ladegrenze dauerhaft nicht ein, sagt das Portal das.
describe('nicht gehaltene Ladegrenze', () => {
  const charging = (limitIgnored: boolean, connected = true) => ({
    budget: { controlEnabled: true },
    chargers: [
      {
        deviceId: 'box', chargePointId: 'CP-GARAGE', label: 'Garage', priority: false, connected, ready: true,
        connectors: [{ connectorId: 1, status: 'Charging', charging: true, powerKw: 10.8, allocatedKw: 4.1, limitIgnored }],
      },
    ],
  }) as unknown as SiteCharging;

  it('nennt die Wallbox im Zustand der Anlage', () => {
    expect(wallboxBefunde(charging(true))).toEqual([
      { chargePointId: 'CP-GARAGE', name: 'Garage', state: 'warn', detail: 'hält die Ladegrenze nicht ein' },
    ]);
    expect(wallboxBefunde(charging(false))).toEqual([]);
  });

  it('behauptet ohne Verbindung nichts', () => {
    expect(haeltGrenzeNicht(charging(true, false).chargers![0])).toBe(false);
  });
});
