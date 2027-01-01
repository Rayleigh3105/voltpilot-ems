import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installiereNetz } from '../netz';
import { welt } from '../welten';
import { registriereWerte } from './werte';

// Absicht (Bauplan der Demo: Wind ohne Eurobetrag): wie der Server nennt die Demo eine Anlage ohne Solar in den
// Erlösen, ohne Betrag. Behobener Fehler: das Cockpit des Windparks zeigte sonst den Betrag der zuvor offenen Anlage.
const urspruenglich = window.fetch;
beforeAll(() => {
  installiereNetz();
  registriereWerte(welt('erzeuger'));
});
afterAll(() => { window.fetch = urspruenglich; });

const lies = async (pfad: string) => (await fetch(`/api/v1${pfad}`)).json();

describe('Erlöse der Demo ohne Solaranlage', () => {
  it('Windpark und Biogas stehen mit Grund und ohne Betrag da', async () => {
    const leer = { reason: 'missing_channels', gesamtertragEur: null, nettoErgebnisEur: null, savedEur: null };
    for (const id of ['demo-eulenkamm', 'demo-amselhof']) {
      expect(await lies(`/sites/${id}/earnings?range=day`)).toMatchObject({ ...leer, series: [] });
    }
    const { sites } = await lies('/earnings?range=day');
    expect(sites.map((s: { id: string }) => s.id)).toEqual(['demo-amselhof', 'demo-distelfeld', 'demo-eulenkamm']);
    expect(sites[2]).toMatchObject(leer);
  });
});
