import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UeberwachungsRegel } from '../meldungenApi';
import { ueberwachungApi } from '../ueberwachungApi';
import { MeldekettePlan } from './MeldekettePlan';

const regel: UeberwachungsRegel = {
  id: 'r1',
  name: 'Netzbezug',
  wertart: 'anlage.netzbezug',
  schwere: 'dringend',
  herkunft: 'eigene',
  aktiv: true,
  probelaufBis: null,
  bezugJson: null,
  vertretung: [],
  vertretungNachS: 1800,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Meldekette einstellen (Meldungen verlässlich)', () => {
  it('zeigt die Vertretung nur, wenn die Person nichts verwalten darf - ohne Aufruf der Installateure', () => {
    const inst = vi.spyOn(ueberwachungApi, 'installateure');
    render(<MeldekettePlan regel={regel} darfAendern={false} onRegel={() => {}} />);
    expect(screen.getByTestId('vertretung-satz').textContent).toBe('Keine Vertretung');
    expect(screen.queryByRole('button', { name: 'Vertretung einstellen' })).toBeNull();
    expect(inst).not.toHaveBeenCalled();
  });

  it('wählt einen Installateur der Anlage als Empfänger und zeigt, dass er erst bestätigen muss', async () => {
    vi.spyOn(ueberwachungApi, 'installateure').mockResolvedValue([{ id: 'sub-huber', name: 'Solartechnik Huber' }]);
    vi.spyOn(ueberwachungApi, 'externeEmpfaenger').mockResolvedValue([]);
    const wahl = vi.spyOn(ueberwachungApi, 'installateurWaehlen').mockResolvedValue({
      id: 'e1',
      email: 'huber@example.invalid',
      bestaetigt: false,
      aktiv: true,
      bezeichnung: 'Solartechnik Huber',
      installateur: true,
    });
    render(<MeldekettePlan regel={regel} darfAendern onRegel={() => {}} />);
    const block = await screen.findByTestId('installateure');
    expect(block.textContent).toContain('Installateur der Anlage');
    fireEvent.click(screen.getByRole('combobox', { name: 'Installateur wählen' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Solartechnik Huber' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await waitFor(() => expect(wahl).toHaveBeenCalledWith('r1', 'sub-huber'));
    expect((await screen.findByTestId('installateure')).textContent).toContain('wartet auf Bestätigung per E-Mail');
    expect(block.textContent).not.toContain('example.invalid');
  });

  it('speichert Vertretung und Frist mit der gewählten Rolle und gibt die neue Regel zurück', async () => {
    vi.spyOn(ueberwachungApi, 'installateure').mockResolvedValue([]);
    vi.spyOn(ueberwachungApi, 'externeEmpfaenger').mockResolvedValue([]);
    const neu: UeberwachungsRegel = {
      ...regel,
      vertretung: [{ person: null, rolle: 'energiemanager', name: null }],
      vertretungNachS: 3600,
    };
    const setzen = vi.spyOn(ueberwachungApi, 'vertretungSetzen').mockResolvedValue(neu);
    const zurueck = vi.fn();
    render(<MeldekettePlan regel={regel} darfAendern onRegel={zurueck} />);
    fireEvent.click(screen.getByRole('button', { name: 'Vertretung einstellen' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Vertretung' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Energiemanager' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Frist bis zur Vertretung' }));
    fireEvent.click(await screen.findByRole('option', { name: '1 Stunde' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setzen).toHaveBeenCalledWith('r1', [{ rolle: 'energiemanager' }], 3600));
    await waitFor(() => expect(zurueck).toHaveBeenCalledWith(neu));
  });
});
