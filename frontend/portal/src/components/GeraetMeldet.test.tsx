import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../apiVoll';
import {
  geraetMeldetSicht,
  zeitraumText,
  type GeraetMeldetAntwort,
  type GeraetMeldungZeile,
} from '../geraetMeldet';
import { GeraetMeldetInhalt, useGeraetMeldet } from './GeraetMeldet';

/**
 * Teil "geraet-stoerungen" des Konzepts PV-Monitoring: die Karte „Das Gerät meldet“ zeigt Klartext mit Zeitraum,
 * bei unbekanntem Code Herstellertext und Code, und sagt „keine Störung“ nur bei gutem, frischem Stand.
 * Die Antworten haben die Form von GeraeteMeldungenService.Antwort (Deye-Wechselrichter, lokale Zeit).
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WR = '2f6f6f6e-0000-4000-8000-000000000001';
const JETZT = new Date(2026, 5, 13, 13, 30, 0);
const lokal = (h: number, m: number) => new Date(2026, 5, 13, h, m, 0).toISOString();

function zeile(teil: Partial<GeraetMeldungZeile>): GeraetMeldungZeile {
  return {
    entityId: WR, familie: 'deye', wort: 'device-fault', wortAnzeige: 'Fehler', code: 63,
    titel: 'Wechselrichter zu heiß', ursache: 'Der Wechselrichter ist überhitzt, meist durch zu wenig Belüftung.',
    schritt: 'Lüftungswege freihalten und Kühlflächen reinigen; er läuft nach dem Abkühlen weiter.',
    lage: 'stoerung', herstellertext: 'Temperature is too high', herkunft: 'Deye-Registerbeschreibung',
    von: lokal(13, 2), bis: lokal(13, 9), ...teil,
  };
}

const antwort = (teil: Partial<GeraetMeldetAntwort>): GeraetMeldetAntwort => ({
  status: 'keine', gelesenAm: lokal(13, 29), aktuell: [], verlauf: [], ...teil,
});

describe('geraetMeldetSicht', () => {
  it('zeigt keine Karte, wenn die Box kein Wort liest', () => {
    expect(geraetMeldetSicht([antwort({ status: 'nicht_gelesen', gelesenAm: null })], JETZT)).toBeNull();
  });

  it('sagt „Keine Störung gemeldet“ nur bei gutem, frischem Stand', () => {
    expect(geraetMeldetSicht([antwort({})], JETZT)?.status).toBe('Keine Störung gemeldet');
  });

  it('sagt bei unbekanntem Stand nie „in Ordnung“', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'unbekannt', gelesenAm: lokal(9, 15) })], JETZT);
    expect(sicht?.ton).toBe('unbekannt');
    expect(sicht?.status).toBe('Stand unbekannt');
    expect(sicht?.satz).toContain('um 09:15 Uhr');
    expect(sicht?.status + sicht?.satz).not.toMatch(/Keine Störung/);
  });

  it('ein Wechselrichter mit gutem und ein zweiter mit unbekanntem Stand ist unbekannt, nicht in Ordnung', () => {
    const sicht = geraetMeldetSicht([antwort({}), antwort({ status: 'unbekannt' })], JETZT);
    expect(sicht?.ton).toBe('unbekannt');
  });

  it('eine Meldung der Lage Störung macht die Karte zur Störung, ein Hinweis allein nicht', () => {
    const stoerung = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [zeile({ bis: null })] })], JETZT);
    expect(stoerung?.ton).toBe('stoerung');
    const hinweis = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [zeile({ lage: 'hinweis', bis: null })] })], JETZT);
    expect(hinweis?.ton).toBe('warn');
    expect(hinweis?.status).toBe('Das Gerät meldet einen Hinweis');
  });
});

describe('Wörter im Plan, Box noch ohne Update (Teil geraet-stoerungen, Antwort des Betreibers auf die Frage F5)', () => {
  it('sagt in einem kleinen Satz, dass die Box die Meldungen mit ihrem nächsten Update liest, nie „Stand unbekannt“', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'wartet_auf_box', gelesenAm: null })], JETZT)!;
    expect(sicht.ton).toBe('wartet');
    expect(sicht.satz).toBe('Die Box liest die Meldungen des Wechselrichters mit ihrem nächsten Update.');
    expect(sicht.status).not.toMatch(/unbekannt|Keine Störung/);
  });

  it('mit einer weiteren Komponente, die schon liest, bleibt der Stand unbekannt statt in Ordnung', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'wartet_auf_box', gelesenAm: null }), antwort({})], JETZT)!;
    expect(sicht.ton).toBe('unbekannt');
  });
});

describe('zeitraumText', () => {
  it('nennt Tag und Uhrzeiten wie im Entwurf', () => {
    expect(zeitraumText({ von: lokal(13, 2), bis: lokal(13, 9) })).toBe('Sa 13.06. · 13:02 bis 13:09 Uhr');
  });

  it('sagt „seit“, solange die Meldung anliegt', () => {
    expect(zeitraumText({ von: lokal(13, 2), bis: null })).toBe('seit Sa 13.06. · 13:02 Uhr');
  });
});

describe('Karte „Das Gerät meldet“', () => {
  it('zeigt Klartext, Ursache, nächsten Schritt und den Herstellertext', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [zeile({ bis: null })] })], JETZT)!;
    render(<GeraetMeldetInhalt sicht={sicht} />);
    const karte = screen.getByTestId('geraet-meldet');
    expect(within(karte).getByText('Das Gerät meldet eine Störung')).toBeTruthy();
    expect(within(karte).getByRole('heading', { name: 'Wechselrichter zu heiß' })).toBeTruthy();
    expect(within(karte).getByText(/Lüftungswege freihalten/)).toBeTruthy();
    expect(within(karte).getByText('Meldung des Herstellers: Temperature is too high')).toBeTruthy();
    expect(within(karte).getByText('seit Sa 13.06. · 13:02 Uhr')).toBeTruthy();
  });

  it('zeigt bei einem Code ohne Tabelleneintrag Wort und Code statt eines geratenen Klartexts', () => {
    const huawei = zeile({
      familie: 'huawei', wort: 'alarm-1', wortAnzeige: 'Alarm 1', code: 5, titel: null, ursache: null, schritt: null,
      herstellertext: null, bis: null,
    });
    const sicht = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [huawei] })], JETZT)!;
    render(<GeraetMeldetInhalt sicht={sicht} />);
    expect(screen.getByRole('heading', { name: 'Meldung ohne Klartext' })).toBeTruthy();
    expect(screen.getByText('Meldung des Herstellers: Alarm 1, Code 5')).toBeTruthy();
  });

  it('listet frühere Meldungen mit Zeitraum unter „Zuletzt gemeldet“', () => {
    const sicht = geraetMeldetSicht([antwort({ verlauf: [zeile({})] })], JETZT)!;
    render(<GeraetMeldetInhalt sicht={sicht} />);
    expect(screen.getByText('Zuletzt gemeldet')).toBeTruthy();
    expect(screen.getByText('Sa 13.06. · 13:02 bis 13:09 Uhr')).toBeTruthy();
  });
});

describe('useGeraetMeldet', () => {
  function Probe({ jetzt, ids = [WR] }: { jetzt: Date; ids?: string[] }) {
    const sicht = useGeraetMeldet('box-1', ids, jetzt);
    return <p data-testid="p">{sicht === undefined ? 'lädt' : sicht === null ? 'keine Karte' : sicht.status}</p>;
  }

  it('zeigt keine Karte, wenn der Abruf scheitert - nie ein „in Ordnung“', async () => {
    vi.spyOn(api, 'geraetMeldet').mockRejectedValue(new Error('500'));
    render(<Probe jetzt={JETZT} />);
    await waitFor(() => expect(screen.getByTestId('p').textContent).toBe('keine Karte'));
  });

  it('fragt eine Komponente, die zwei Aspekte teilen (Hybrid-Wechselrichter), nur einmal und zeigt jede Meldung einmal', async () => {
    const spy = vi.spyOn(api, 'geraetMeldet').mockResolvedValue(antwort({ status: 'meldet', aktuell: [zeile({ bis: null })] }));
    function Liste() {
      const sicht = useGeraetMeldet('box-1', [WR, WR], JETZT);
      return <p data-testid="n">{sicht ? sicht.aktuell.length : 'lädt'}</p>;
    }
    render(<Liste />);
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('1'));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('liest die Antwort der Komponente', async () => {
    const spy = vi.spyOn(api, 'geraetMeldet').mockResolvedValue(antwort({}));
    render(<Probe jetzt={JETZT} />);
    await waitFor(() => expect(screen.getByTestId('p').textContent).toBe('Keine Störung gemeldet'));
    expect(spy).toHaveBeenCalledWith('box-1', WR);
  });
});

/**
 * Teil "bhkw-stoerungen": die Seite eines Motors zeigt nur die Meldungen ihrer Einheit, in der Sprache der
 * Motorsteuerung. Zeilen ohne bekannte Einheit gehören zu keiner Motorseite.
 */
describe('geraetMeldetSicht an der Motorseite', () => {
  const motor = (einheit: number | null, teil: Partial<GeraetMeldungZeile> = {}) =>
    zeile({
      familie: 'easygen', wort: 'fehler1', wortAnzeige: 'Fehlercode der Motorsteuerung', code: 2112,
      titel: 'Motordrehzahl zu hoch (Grenzwert 1)', herstellertext: 'Overspeed 1', block: 1, einheit, bis: null, ...teil,
    });

  it('zeigt nur die Meldungen der eigenen Einheit und nennt die Motorsteuerung', () => {
    const a = antwort({ status: 'meldet', aktuell: [motor(2), motor(3, { code: 3325, titel: 'Motor startet nicht' })] });
    const sicht = geraetMeldetSicht([a], JETZT, { einheit: 2 });
    expect(sicht?.aktuell.map((z) => z.code)).toEqual([2112]);
    expect(sicht?.satz).toBe('Die Motorsteuerung meldet es selbst. Ursache und nächster Schritt stehen darunter.');
  });

  it('eine Meldung ohne frische Einheit bleibt an jeder Motorseite sichtbar, nie „keine Störung“', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [motor(null)] })], JETZT, { einheit: 2 });
    expect(sicht?.aktuell).toHaveLength(1);
    expect(sicht?.ton).toBe('stoerung');
    expect(sicht?.status).toBe('Das Gerät meldet eine Störung');
  });

  it('eine Meldung einer anderen Einheit lässt diesen Motor ohne Störung', () => {
    const sicht = geraetMeldetSicht([antwort({ status: 'meldet', aktuell: [motor(3)] })], JETZT, { einheit: 2 });
    expect(sicht?.aktuell).toEqual([]);
    expect(sicht?.satz).toBe('Die Motorsteuerung selbst sieht keinen Fehler.');
  });

  it('der Wechselrichter-Wortlaut bleibt ohne Motoransicht', () => {
    const sicht = geraetMeldetSicht([antwort({})], JETZT);
    expect(sicht?.satz).toBe('Der Wechselrichter selbst sieht keinen Fehler.');
  });
});
