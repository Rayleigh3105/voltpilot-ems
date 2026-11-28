import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrognosePage } from './PrognosePage';
import type { ForecastQuality, Site } from '../api';

const forecastQuality = vi.fn();
const siteForecastModels = vi.fn();

vi.mock('../apiVoll', () => ({
  api: {
    forecastQuality: (...a: unknown[]) => forecastQuality(...a),
    siteForecastModels: (...a: unknown[]) => siteForecastModels(...a),
    promoteSiteForecastModel: vi.fn(),
  },
}));

const SITE: Site = {
  id: 'site-1',
  name: 'Haus Dachau',
  biddingZone: 'DE-LU',
  latitude: null,
  longitude: null,
  plantKind: 'eigenverbrauch',
} as Site;

function quality(): ForecastQuality {
  return { activeLoadModel: 'baseline', activePvModel: 'baseline', models: [], accuracy: [], planAccuracy: [] };
}

beforeEach(() => {
  forecastQuality.mockReset();
  forecastQuality.mockResolvedValue(quality());
  siteForecastModels.mockReset();
  siteForecastModels.mockResolvedValue(null);
  window.location.hash = '#/anlage/site-1/prognosemodelle';
});

// Befund B20: der Reiter „Prognosen" (`prognosemodelle`, nur VoltPilot) schrieb sein Zeitfenster
// fest unter dem Sub-Namen „prognose" in die Adresse - das ist die KUNDENSEITE
// (`PrognoseSeite.tsx`). Ein Neuladen landete dort statt beim Admin-Reiter.
describe('PrognosePage (B20)', () => {
  it('schreibt das Zeitfenster unter der eigenen Adresse "prognosemodelle", nie unter "prognose"', async () => {
    render(<PrognosePage sites={[SITE]} selectedSite={SITE.id} onSelectSite={() => {}} embedded />);
    await waitFor(() => expect(forecastQuality).toHaveBeenCalled());
    await waitFor(() => expect(window.location.hash).toContain('z='));
    expect(window.location.hash).toContain('/anlage/site-1/prognosemodelle');
    expect(window.location.hash).not.toMatch(/\/anlage\/site-1\/prognose\?/);
  });
});
