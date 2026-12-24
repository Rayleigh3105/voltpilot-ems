import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { BiogasAbschnitt } from './BiogasAbschnitt';
import type { BiogasBefund } from '../biogasBefundApi';
import type { BiogasLage } from '../biogasLageApi';
import type { EinheitZeile } from '../anlagensteuerung';

/**
 * Die rote Motorzeile im Abschnitt Biogas (Fehlerbehebung: die Zeile blieb grau, wenn Befund und Zeile den Motor
 * verschieden nannten): der stehende Motor wird über seine TE-Nummer gefunden, nicht über den Namen. Der Name im Befund
 * kann kurz hinter der Zeile zurückliegen: ein umbenannter Motor heißt im offenen Befund erst nach dem nächsten Lauf
 * des Befund-Dienstes so wie in seiner Zeile.
 */
const LAGE: BiogasLage = {
  geraetId: 'g1', vorhanden: true, stand: 'aktuell', gemessenAm: '2026-12-23T11:59:30Z', h2sGrenzePpm: null, gas: null,
  behaelter: [], antriebe: [], motoren: [],
};
const zeile = (teNr: number, name: string, unter: string): EinheitZeile => ({
  teNr, name, unter, symbol: 'flame', istW: 0, sollW: 400_000, ist: '0,0 kW', soll: '400 kW',
  zustand: 'bereit', folgt: null, dv: null, veraltet: null, ohneDaten: false,
});
const stehtSeitDerUmbenennung: BiogasBefund = {
  art: 'motor_steht', einheitName: 'Motor 2', einheitNr: 2, seit: '2026-12-23T11:40:00Z', sollKw: 400, fuellstandPct: 62,
  vollInMin: null, motorSteht: false, verlustKwh: 133.3, druckMbar: null, fackelStunden: null, methanPct: null,
  sauerstoffPct: null, h2sPpm: null, h2sGrenzePpm: null, gruende: null,
};

afterEach(cleanup);

describe('BiogasAbschnitt', () => {
  it('färbt die Zeile des stehenden Motors nach seiner Nummer, auch wenn der Befund ihn noch beim alten Namen nennt', () => {
    render(
      <BiogasAbschnitt lage={LAGE} befunde={[stehtSeitDerUmbenennung]} motoren={[zeile(1, 'Motor 1', 'MAN E0836LE'), zeile(2, 'BHKW Nord', 'Motor 2 · MAN E0836LE')]}
        motorHref={() => null} jetzt={Date.parse('2026-12-23T12:00:00Z')} />,
    );
    const [eins, zwei] = within(screen.getByRole('list', { name: 'Motoren' })).getAllByRole('listitem');
    expect(zwei.textContent).toContain('BHKW Nord');
    expect(zwei.className).toBe('is-danger');
    expect(eins.className).toBe('is-ruhig');
  });
});
