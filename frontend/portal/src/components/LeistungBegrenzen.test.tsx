import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { grenzeBild, subjekt, type Messung } from '../leistungBegrenzen';
import type { Leistungsgrenze } from '../leistungBegrenzenApi';
import { GrenzeBalken, GrenzeMarke, LeistungBegrenzen } from './LeistungBegrenzen';

const { api, darf } = vi.hoisted(() => ({
  api: { lesen: vi.fn(), setzen: vi.fn(), aufheben: vi.fn(), betriebsgrenzen: vi.fn() },
  darf: { wert: true },
}));
vi.mock('../leistungBegrenzenApi', () => ({ leistungBegrenzenApi: api }));
vi.mock('../rollen', async (echt) => ({
  ...(await echt<typeof import('../rollen')>()),
  useRollen: () => ({ selbst: { standorte: [] }, standort: null, darf: () => darf.wert, grund: 'Das darf Ihr Kundenadministrator.' }),
}));

const NOW = new Date(2026, 11, 14, 13, 10);
const bis = new Date(2026, 11, 14, 17, 10).toISOString();
const MOTOR = subjekt(true, 1);
const M: Messung = { istKw: 80.5, netzKw: null, netzSeit: null, quelle: 0, wirksamKw: null };
const FREI: Leistungsgrenze = {
  moeglich: true, grund: null, freigegeben: true,
  regler: { voll_kw: 100, unten_kw: 40, aus_erlaubt: true, motor: true, mindestlast_kw: 40, abstellen_bestaetigt: true },
  sperre: { gesperrt: false, grund: null }, grenze: null, wird_aufgehoben: false,
  box: { erreichbar: true, zuletzt: NOW.toISOString() },
};
const MIT: Leistungsgrenze = {
  ...FREI,
  grenze: { id: 'g', wert_kw: 60, gesetzt_at: NOW.toISOString(), gesetzt_von: 'Alex Beispiel', gilt_bis: bis,
    gesendet_at: NOW.toISOString(), box_haelt_bis: bis, antwort: 'angenommen', urteil: null },
};
const GESPERRT: Leistungsgrenze = { ...FREI, sperre: { gesperrt: true, grund: 'netzbetreiber' } };
const setze = vi.fn();
const neuLaden = vi.fn();

function Karte({ lg, m = M, onTest }: { lg: Leistungsgrenze; m?: Messung; onTest?: () => void }) {
  const bild = grenzeBild(lg, m, MOTOR, 'vor 5 Sek.', NOW);
  return (
    <>
      <GrenzeMarke marke={bild.marke} />
      <LeistungBegrenzen siteId="site" geraetId="geraet" einheit="MAN Motor" lg={lg} messung={m} subjekt={MOTOR}
        bild={bild} now={NOW} setze={setze} neuLaden={neuLaden} onTest={onTest}>
        <GrenzeBalken balken={bild.balken} />
      </LeistungBegrenzen>
    </>
  );
}
const knopf = (name: string | RegExp) => screen.getByRole('button', { name });

async function oeffnen(lg = FREI, name = 'Leistung begrenzen') {
  const r = render(<Karte lg={lg} />);
  fireEvent.click(knopf(name));
  const blatt = await screen.findByRole('dialog', { name: /Leistung begrenzen/ });
  return { ...r, blatt: within(blatt) };
}

// Das Blatt lädt erst beim Öffnen; hier ist es schon da, damit kein Test an der Ladezeit hängt.
beforeAll(async () => { await import('./LeistungBegrenzenBlatt'); }, 60_000);
beforeEach(() => {
  vi.clearAllMocks();
  darf.wert = true;
});

describe('Leistung begrenzen', () => {
  it('setzt 60 kW für vier Stunden und übernimmt die Antwort des Servers', async () => {
    api.setzen.mockResolvedValue(MIT);
    const { blatt } = await oeffnen();
    expect(blatt.getByText('MAN Motor · läuft mit 80,5 kW', { collapseWhitespace: true })).toBeInTheDocument();
    fireEvent.change(blatt.getByRole('slider'), { target: { value: '60' } });
    expect(blatt.getByText(/Der Motor fährt in etwa einer Minute von 80,5 auf 60/)).toBeInTheDocument();
    expect(blatt.getByRole('button', { name: '4 Std' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(blatt.getByRole('button', { name: /^Auf 60.kW begrenzen$/ }));
    await waitFor(() => expect(setze).toHaveBeenCalledWith(MIT));
    expect(api.setzen).toHaveBeenCalledWith('site', 'geraet', { wert_kw: 60, dauer_min: 240 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('„Bis ich sie aufhebe“ schickt kein Ende', async () => {
    api.setzen.mockResolvedValue(MIT);
    const { blatt } = await oeffnen();
    fireEvent.click(blatt.getByRole('button', { name: /Bis ich sie aufhebe/ }));
    fireEvent.click(blatt.getByRole('button', { name: /^Auf 75.kW begrenzen$/ }));
    await waitFor(() => expect(api.setzen).toHaveBeenCalledWith('site', 'geraet', { wert_kw: 75, ohne_ende: true }));
  });

  it('greift der Netzbetreiber ein, während das Blatt offen ist, sperrt es sich', async () => {
    const { blatt, rerender } = await oeffnen();
    expect(blatt.getByRole('button', { name: /^Auf 75.kW begrenzen$/ })).toBeEnabled();
    rerender(<Karte lg={GESPERRT} m={{ ...M, istKw: 29.7, netzKw: 30, quelle: 1 }} />);
    expect(blatt.getByText('Der Netzbetreiber begrenzt gerade. Setzen geht erst wieder, wenn er freigibt.')).toBeInTheDocument();
    expect(blatt.getByRole('button', { name: 'Gerade gesperrt' })).toBeDisabled();
    rerender(<Karte lg={FREI} />);
    expect(blatt.getByRole('button', { name: /^Auf 75.kW begrenzen$/ })).toBeEnabled();
  });

  it('lehnt der Server ab, steht sein Satz im Blatt und der Stand wird neu geladen', async () => {
    api.setzen.mockRejectedValue(new ApiError(409, 'Der Netzbetreiber begrenzt gerade.', {}));
    const { blatt } = await oeffnen();
    fireEvent.click(blatt.getByRole('button', { name: /^Auf 75.kW begrenzen$/ }));
    expect(await blatt.findByRole('alert')).toHaveTextContent('Der Netzbetreiber begrenzt gerade.');
    expect(neuLaden).toHaveBeenCalled();
    expect(setze).not.toHaveBeenCalled();
  });

  it('0 kW fragt vorher nach und warnt, dass der Motor von selbst startet', async () => {
    api.setzen.mockResolvedValue(MIT);
    const { blatt } = await oeffnen();
    fireEvent.click(blatt.getByRole('button', { name: 'Aus' }));
    fireEvent.click(blatt.getByRole('button', { name: 'Weiter' }));
    expect(api.setzen).not.toHaveBeenCalled();
    const frage = within(await screen.findByRole('dialog', { name: /Motor abstellen/ }));
    expect(frage.getByText('Der Motor startet von selbst wieder.')).toBeInTheDocument();
    fireEvent.click(frage.getByRole('button', { name: 'Motor abstellen' }));
    await waitFor(() => expect(api.setzen).toHaveBeenCalledWith('site', 'geraet', { wert_kw: 0, dauer_min: 240 }));
  });

  it('100 % hebt eine laufende Grenze auf', async () => {
    api.aufheben.mockResolvedValue(FREI);
    const { blatt } = await oeffnen(MIT, 'Ändern');
    fireEvent.click(blatt.getByRole('button', { name: /^100.%$/ }));
    fireEvent.click(blatt.getByRole('button', { name: 'Ohne Grenze laufen' }));
    await waitFor(() => expect(api.aufheben).toHaveBeenCalledWith('site', 'geraet'));
    expect(api.setzen).not.toHaveBeenCalled();
  });

  it('aufheben geht auch unter der Sperre, setzen nicht', async () => {
    api.aufheben.mockResolvedValue(GESPERRT);
    render(<Karte lg={{ ...MIT, sperre: GESPERRT.sperre }} m={{ ...M, istKw: 29.7, netzKw: 30, quelle: 1 }} />);
    expect(screen.queryByRole('button', { name: 'Ändern' })).toBeNull();
    await act(async () => { fireEvent.click(knopf('Grenze aufheben')); });
    expect(setze).toHaveBeenCalledWith(GESPERRT);
  });

  it('gesperrt ist der Knopf grau', () => {
    render(<Karte lg={GESPERRT} m={{ ...M, istKw: 29.7, netzKw: 30, quelle: 1 }} />);
    expect(knopf('Leistung begrenzen')).toBeDisabled();
    expect(screen.getByTestId('grenze-marke')).toHaveTextContent('Netzbetreiber');
  });

  it('ohne das Recht steht statt der Knöpfe, wer es darf', () => {
    darf.wert = false;
    render(<Karte lg={MIT} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('Kundenadministrator');
  });

  it('ohne Freigabe führt der Knopf zum Schalt-Test', () => {
    const onTest = vi.fn();
    render(<Karte lg={{ ...FREI, moeglich: false, grund: 'nicht_freigegeben', freigegeben: false, regler: null }} onTest={onTest} />);
    fireEvent.click(knopf('Schalt-Test und Freigabe'));
    expect(onTest).toHaveBeenCalled();
  });
});
