import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../apiVoll';
import {
  engelhardtNv,
  engelhardtWerte,
  ENTITY_GORE,
  GERAET_GORE,
  goreGeraet,
  goreWerte,
  JETZT,
  SITE_GORE,
} from '../test/anlagensteuerungFixtures';
import { GeraetHerkunft } from './GeraetHerkunft';

/**
 * Geräteseite › „Gerät & Verbindung“ einer Anlagensteuerung (UEMS EZ-10 (2)): die Einheiten an der Karte „Gerät“
 * wie die Energiekarten an einer WAGO-Steuerung, mit Zustand aus den Werten; dazu Netzpunkt und Datenstand.
 */
afterEach(() => vi.restoreAllMocks());

function gore(werte = goreWerte()) {
  vi.spyOn(api, 'uemsGeraete').mockResolvedValue({ geraete: [goreGeraet()] });
  vi.spyOn(api, 'komponenteMesskanaele').mockResolvedValue({ messkanaele: [] } as never);
  vi.spyOn(api, 'geraetEinstellungen').mockResolvedValue({ gueltig: [], historie: [] } as never);
  const lesen = vi.spyOn(api, 'anlagensteuerungWerte').mockResolvedValue(werte);
  render(<GeraetHerkunft siteId={SITE_GORE} komponenten={[{ entityId: ENTITY_GORE, label: 'Anlagensteuerung Gore' }]} jetzt={JETZT} />);
  return lesen;
}

describe('AnlagensteuerungEinheiten', () => {
  it('die Wechselrichter stehen als Erzeugungseinheiten, nie als Energiekarten', async () => {
    const lesen = gore();
    const karte = await screen.findByTestId('geraet-karte');
    expect(within(karte).getByText('Erzeugungseinheiten')).toBeInTheDocument();
    expect(within(karte).queryByText('Energiekarten')).not.toBeInTheDocument();
    // Die Werte holt erst der Effekt, der nach dem Bild mit der Gerätekennung läuft - nicht derselbe Schritt.
    await waitFor(() => expect(lesen).toHaveBeenCalledWith(SITE_GORE, GERAET_GORE));
    const einheiten = within(karte).getByTestId('geraet-einheiten');
    expect(within(einheiten).getByText('Wechselrichter 1')).toBeInTheDocument();
    expect(within(einheiten).getByText('WR Dach Nord')).toBeInTheDocument();
    expect(await within(einheiten).findByText(/PV-Wechselrichter · Growatt MAX 125KTL3-X · 125.kW · läuft begrenzt/)).toBeInTheDocument();
  });

  it('Netzpunkt und Datenstand als Zeilen', async () => {
    gore();
    const anlage = await screen.findByTestId('geraet-anlagensteuerung');
    expect(await within(anlage).findByText(/speist 41,2.kW ein/)).toBeInTheDocument();
    expect(within(anlage).getByText(/gemessen · Messung 3.s alt/)).toBeInTheDocument();
    expect(within(anlage).getByText('Datenstand')).toBeInTheDocument();
  });
});

describe('AnlagensteuerungEinheiten — Vorrang an dieser Anlage (Konzept Engelhardt)', () => {
  it('meldet die Steuerung d_kanal 3, steht derselbe Block wie unter Steuerung mit den Namen der Anlage', async () => {
    const nv = vi.spyOn(api, 'netzVermarktung').mockResolvedValue(engelhardtNv());
    gore(engelhardtWerte('dv-unter-nb'));
    const block = await screen.findByTestId('erz-vorrang');
    expect(within(block).getByRole('heading', { name: 'Vorrang an dieser Anlage' })).toBeInTheDocument();
    expect(await within(block).findByText('luox energy · über die VoltPilot-Box')).toBeInTheDocument();
    expect(within(block).getAllByTestId('erz-vorrang-zeile').map((z) => z.dataset.status)).toEqual(['ruht', 'deckel', 'bindet', 'ruht']);
    expect(nv).toHaveBeenCalledWith(SITE_GORE);
  });

  it('ohne Weg 3 kein Block - und die Stammdaten werden dafür nicht abgefragt', async () => {
    const nv = vi.spyOn(api, 'netzVermarktung').mockResolvedValue(engelhardtNv());
    gore();
    await screen.findByTestId('geraet-anlagensteuerung');
    await waitFor(() => expect(screen.getByTestId('geraet-anlagensteuerung').textContent).toMatch(/speist/));
    expect(screen.queryByTestId('erz-vorrang')).not.toBeInTheDocument();
    expect(nv).not.toHaveBeenCalled();
  });
});

describe('AnlagensteuerungEinheiten — je Einheit auf ihre Seite (GE-3)', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('auf der Seite der Steuerung führt jede Einheit auf `as-<Entität>~te-<n>` unter derselben Box', async () => {
    window.location.hash = `#/anlage/${SITE_GORE}/geraet/edge-5mz8bdd/as-${ENTITY_GORE}`;
    gore();
    const einheiten = await screen.findByTestId('geraet-einheiten');
    const links = within(einheiten).getAllByTestId('geraet-einheit-link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([1, 2, 3].map(
      (n) => `#/anlage/${SITE_GORE}/geraet/edge-5mz8bdd/as-${ENTITY_GORE}~te-${n}`,
    ));
    expect(links[0].textContent).toContain('Wechselrichter 1');
  });
});
