import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installiereNetz } from '../netz';
import { welt } from '../welten';
import { registriereBedienung } from './bedienung';

// Auftrag VOE-591: Das Ziel gibt es nur, wo VoltPilot den Speicher steuert; die Demo bietet es wie der Kundenbereich an.
const urspruenglich = window.fetch;
beforeAll(() => {
  installiereNetz();
  registriereBedienung(welt('viele'));
});
afterAll(() => { window.fetch = urspruenglich; });

const zielBand = async (id: string) => (await (await fetch(`/api/v1/sites/${id}/interventions`)).json()).zielBand;

describe('Speicher-Ziel in der Demo', () => {
  it('ein nur mitgelesener Speicher bekommt kein Ziel angeboten', async () => {
    expect(await zielBand('demo-quellenhang')).toBeNull();
    expect(await zielBand('demo-kiebitzgrund')).toEqual({ minSocPct: 15, maxSocPct: 95 });
  });
});
