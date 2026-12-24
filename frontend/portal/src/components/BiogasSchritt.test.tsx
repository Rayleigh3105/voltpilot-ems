import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BiogasSchritt } from './BiogasSchritt';
import { biogasLageApi, type BiogasLage, type BiogasWert } from '../biogasLageApi';

/**
 * Schritt Biogas des Assistenten (VOE-293 Teil biogas-portal): was das Bild enthält, die Namen, die Schwefelwasserstoff-
 * Grenze des Motors, die Probewoche als Hinweis. Zahlen der Anlage Engelhardt aus der Vorschau.
 */
const w = (wert: number | null): BiogasWert => ({ wert, gemessenAm: wert == null ? null : '2026-12-23T11:59:30Z', aktuell: wert != null });
const BILD: BiogasLage = {
  geraetId: 'g1', vorhanden: true, stand: 'aktuell', gemessenAm: '2026-12-23T11:59:30Z', h2sGrenzePpm: null,
  gas: { methan: w(52), co2: w(46), sauerstoff: w(0.4), schwefelwasserstoff: w(120), analyseAlterS: w(0), fackel: w(0),
    fackelStunden: w(null), fackelStarts: w(null), gasBits: w(null), speicherdruck: w(null), gasspeicher: w(90) },
  behaelter: [{ nr: 1, art: 1, name: null, temperatur: w(41.8), sollTemperatur: w(null), fuellstand: w(82), volumen: w(2000), bits: w(null), ueblich: null }],
  antriebe: [], motoren: [],
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('BiogasSchritt', () => {
  it('zeigt, was im Bild gefunden wurde, und schickt Namen und Motorgrenze', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue(BILD);
    const einrichten = vi.spyOn(biogasLageApi, 'einrichten').mockResolvedValue({ ...BILD, h2sGrenzePpm: 200 });
    render(<BiogasSchritt siteId="s1" geraetId="g1" />);
    await screen.findByText('Gasanalyse');
    expect(screen.getByText('Gasspeicher')).toBeTruthy();
    expect(screen.getByText('1 Behälter')).toBeTruthy();
    expect(screen.getByText(/Probewoche: Die ersten 7 Tage/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Behälter 1'), { target: { value: 'Fermenter Nord' } });
    fireEvent.change(screen.getByLabelText('Schwefelwasserstoff höchstens (ppm)'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Biogas speichern' }));
    await screen.findByText(/Die Angaben zu Biogas sind gespeichert/);
    expect(einrichten).toHaveBeenCalledWith('g1', { h2sGrenzePpm: 200, namen: { b: { '1': 'Fermenter Nord' }, a: {}, m: {} } });
  });

  it('lehnt eine unlesbare Grenze ab, ohne zu senden', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue(BILD);
    const einrichten = vi.spyOn(biogasLageApi, 'einrichten');
    render(<BiogasSchritt siteId="s1" geraetId="g1" />);
    await screen.findByText('Gasanalyse');
    fireEvent.change(screen.getByLabelText('Schwefelwasserstoff höchstens (ppm)'), { target: { value: 'viel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Biogas speichern' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(einrichten).not.toHaveBeenCalled();
  });

  it('sagt ehrlich, dass noch nichts gelesen wurde, statt Werte zu erfinden', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue({ ...BILD, vorhanden: false, stand: 'keine_daten', gas: null, behaelter: [] });
    render(<BiogasSchritt siteId="s1" geraetId="g1" />);
    await screen.findByText(/Die Box liest das Biogas-Bild der Steuerung gerade zum ersten Mal/);
    expect(screen.queryByText('Gasanalyse')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Biogas speichern' })).toBeNull();
  });

  it('speichert beim Verlassen, was getippt ist, und lässt den Dialog nur bei Erfolg zugehen', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue(BILD);
    const einrichten = vi.spyOn(biogasLageApi, 'einrichten').mockResolvedValue(BILD);
    const verlassen: { current: (() => Promise<boolean>) | null } = { current: null };
    render(<BiogasSchritt siteId="s1" geraetId="g1" beimVerlassen={verlassen} />);
    await screen.findByText('Gasanalyse');
    expect(verlassen.current, 'ohne Eingabe gibt es nichts zu speichern').toBeNull();
    fireEvent.change(screen.getByLabelText('Behälter 1'), { target: { value: 'Fermenter Nord' } });
    await waitFor(() => expect(verlassen.current).not.toBeNull());
    expect(await verlassen.current!()).toBe(true);
    expect(einrichten).toHaveBeenCalledWith('g1', { h2sGrenzePpm: null, namen: { b: { '1': 'Fermenter Nord' }, a: {}, m: {} } });
    fireEvent.change(screen.getByLabelText('Schwefelwasserstoff höchstens (ppm)'), { target: { value: 'viel' } });
    await waitFor(() => expect(verlassen.current).not.toBeNull());
    expect(await verlassen.current!(), 'eine unlesbare Grenze hält den Dialog offen').toBe(false);
    expect(einrichten).toHaveBeenCalledTimes(1);
  });

  it('zeigt das Bild einer anderen Steuerung der Anlage nicht als eigenes und schreibt nichts dorthin', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue({ ...BILD, geraetId: 'andere' });
    const einrichten = vi.spyOn(biogasLageApi, 'einrichten');
    render(<BiogasSchritt siteId="s1" geraetId="g1" />);
    await screen.findByText(/bisher von einer anderen Anlagensteuerung/);
    expect(screen.queryByText('Gasanalyse')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Biogas speichern' })).toBeNull();
    expect(einrichten).not.toHaveBeenCalled();
  });

  it('lässt den Dialog nach einem Speicherfehler beim nächsten Druck zugehen, statt ihn für immer zu sperren', async () => {
    vi.spyOn(biogasLageApi, 'lage').mockResolvedValue(BILD);
    const einrichten = vi.spyOn(biogasLageApi, 'einrichten').mockRejectedValue(new Error('Server nicht erreichbar'));
    const verlassen: { current: (() => Promise<boolean>) | null } = { current: null };
    render(<BiogasSchritt siteId="s1" geraetId="g1" beimVerlassen={verlassen} />);
    await screen.findByText('Gasanalyse');
    fireEvent.change(screen.getByLabelText('Behälter 1'), { target: { value: 'Fermenter Nord' } });
    await waitFor(() => expect(verlassen.current).not.toBeNull());
    expect(await verlassen.current!(), 'erster Druck: Eingabe ist nicht gespeichert, der Fehler steht da').toBe(false);
    await screen.findByText('Server nicht erreichbar');
    expect(await verlassen.current!(), 'zweiter Druck: der Fehler ist gesehen').toBe(true);
    expect(einrichten).toHaveBeenCalledTimes(1);
  });
});
