import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Netzanschluss, type NetzVermarktung } from '../api';
import { api } from '../apiVoll';
import type { AnlageStandort } from '../anlageStandort';
import { iso } from '../bezugsPeriode';
import { setSelbstauskunft } from '../rollen';
import { buettner, buettnerNv, engelhardtNv, GERAET_BUETTNER, gore, GERAET_GORE, goreNv, SITE_BUETTNER, SITE_GORE } from '../test/anlagensteuerungFixtures';
import { rechteSeed } from '../test/rollenFixtures';
import { FIXTURE_IDS, werkAhrenberg } from '../test/standorteFixtures';
import { DirektvermarkterForm, EinheitForm, EinspeisemanagementForm, NetzbetreiberForm } from './NetzVermarktungFormen';

/**
 * Anlage › Einstellungen › „Strom & Geld“ (UEMS EZ-10 (3)): Direktvermarkter, Einspeisemanagement und je Einheit
 * Bezeichnung und MaStR-Nummer. Die Routen ersetzen alles - jedes Formular schickt das Übrige unverändert mit.
 */
afterEach(() => vi.restoreAllMocks());

/** Die Anlage „Werk Ahrenberg – Halle 1“ am Standort Werk Ahrenberg (ST-1, Europe/Berlin). */
const ANLAGE = FIXTURE_IDS.an1;
const ANLAGE_NAME = 'Werk Ahrenberg – Halle 1';
const ST1 = FIXTURE_IDS.st1;
const heute = () => iso(Date.now(), 'Europe/Berlin').slice(0, 10);

function amStandort(netzanschluss: AnlageStandort['zuordnung']['netzanschluss'] = null): AnlageStandort {
  const standort = werkAhrenberg();
  return { standort, zuordnung: { ...standort.anlagen[0], netzanschluss } };
}

function anschluss(over: Partial<Netzanschluss> = {}): Netzanschluss {
  return {
    id: 'na-1', kennzeichen: 'NA-1', name: 'Hauptanschluss Halle 1', standort: { id: ST1, kurzzeichen: 'ST-1' },
    malo: '47110000001', netzbetreiber: 'Netzgesellschaft Ahrental (fiktiv)', anschluss_kva: 630, vereinbart_kw: 550,
    messung: 'RLM', gueltig_ab: '2024-03-12', gueltig_bis: null, hinweise: [],
    anlagen: [{ id: 'b-1', anlage: { id: ANLAGE, name: ANLAGE_NAME }, gueltig_ab: '2024-03-12', gueltig_bis: null }],
    angelegt_am: '2026-10-01T08:00:00Z',
    ...over,
  };
}

function netzbetreiberBlatt(
  nv: NetzVermarktung,
  anlageStandort: AnlageStandort | null,
  onSaved = vi.fn(),
  standortStand: 'laedt' | 'geladen' | 'fehler' = 'geladen',
) {
  render(<NetzbetreiberForm siteId={ANLAGE} anlageName={ANLAGE_NAME} nv={nv} anlageStandort={anlageStandort}
    standortStand={standortStand} onCancel={() => {}} onSaved={onSaved} />);
  return onSaved;
}

async function waehle(feld: string, option: RegExp) {
  fireEvent.click(screen.getByRole('combobox', { name: feld }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

/**
 * Konzept Anlagenarten S1 (Prüffall Engelhardt: „Ich kann hier den Netzbetrieber nicht eintragen“): das Blatt war nur
 * gelesen und verwies auf einen Bereich, den die Anlage nicht hat. Jetzt: Vorschlag der Steuerung übernehmen oder
 * selbst eintragen; gespeichert am Netzanschluss des Standorts, ohne einen wird er angelegt und die Anlage gebunden.
 */
describe('Netzbetreiber eintragen (S1)', () => {
  it('ohne Netzanschluss: Vorschlag übernehmen, Messung wählen - Anschluss anlegen und die Anlage ab heute binden', async () => {
    vi.spyOn(api, 'netzanschluesse').mockResolvedValue({ standort: { id: ST1, kurzzeichen: 'ST-1' }, stichtag: null, kennzeichen_vorschlag: 'NA-1', netzanschluesse: [] });
    const neu = anschluss({ netzbetreiber: 'N-ERGIE Netz GmbH', name: `Netzanschluss ${ANLAGE_NAME}`, malo: null, anschluss_kva: null, vereinbart_kw: null, gueltig_ab: null, anlagen: [] });
    const anlegen = vi.spyOn(api, 'netzanschlussAnlegen').mockResolvedValue(neu);
    const binden = vi.spyOn(api, 'netzanschlussBinden').mockResolvedValue(neu);
    const frisch = { ...buettnerNv(), site_id: ANLAGE, netzbetreiber: 'N-ERGIE Netz GmbH', hinweise: [] };
    vi.spyOn(api, 'netzVermarktung').mockResolvedValue(frisch);
    const onSaved = netzbetreiberBlatt({ ...buettnerNv(), site_id: ANLAGE }, amStandort());

    expect(await screen.findByText(/Diese Anlage hat noch keinen Netzanschluss/)).toHaveTextContent(
      `Beim Speichern entsteht „Netzanschluss ${ANLAGE_NAME}“ am Standort Werk Ahrenberg, und die Anlage hängt ab heute daran.`);
    const feld = screen.getByLabelText('Netzbetreiber') as HTMLInputElement;
    expect(feld.value).toBe('');
    expect(screen.getByText('Die Steuerung meldet „N-ERGIE Netz GmbH“.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(feld.value).toBe('N-ERGIE Netz GmbH');

    // Die Messung kennt das Portal nicht - ohne sie wird nichts angelegt.
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Bitte wählen Sie, wie der Netzbetreiber den Anschluss misst.')).toBeInTheDocument();
    expect(anlegen).not.toHaveBeenCalled();

    await waehle('Wie misst der Netzbetreiber den Anschluss?', /^RLM/);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(frisch));
    expect(anlegen).toHaveBeenCalledWith(ST1, {
      kennzeichen: null, name: `Netzanschluss ${ANLAGE_NAME}`, malo: null, netzbetreiber: 'N-ERGIE Netz GmbH',
      anschluss_kva: null, vereinbart_kw: null, messung: 'RLM', gueltig_ab: null, gueltig_bis: null,
    });
    expect(binden).toHaveBeenCalledWith(ST1, 'na-1', { anlage_id: ANLAGE, gueltig_ab: heute(), grund: null });
  });

  it('scheitert die Bindung, legt der zweite Versuch keinen zweiten Anschluss an', async () => {
    vi.spyOn(api, 'netzanschluesse').mockResolvedValue({ standort: { id: ST1, kurzzeichen: 'ST-1' }, stichtag: null, kennzeichen_vorschlag: 'NA-1', netzanschluesse: [] });
    const neu = anschluss({ netzbetreiber: 'Bayernwerk Netz GmbH', anlagen: [] });
    const anlegen = vi.spyOn(api, 'netzanschlussAnlegen').mockResolvedValue(neu);
    const binden = vi.spyOn(api, 'netzanschlussBinden')
      .mockRejectedValueOnce(new ApiError(409, 'Konflikt', { message: 'Für diese Anlage besteht ab diesem Tag bereits eine Bindung.' }))
      .mockResolvedValueOnce(neu);
    vi.spyOn(api, 'netzVermarktung').mockResolvedValue({ ...goreNv(), site_id: ANLAGE });
    const onSaved = netzbetreiberBlatt({ ...goreNv(), site_id: ANLAGE, netzbetreiber: null, namen_aus_bild: null }, amStandort());
    fireEvent.change(await screen.findByLabelText('Netzbetreiber'), { target: { value: ' Bayernwerk Netz GmbH ' } });
    await waehle('Wie misst der Netzbetreiber den Anschluss?', /^SLP/);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('bereits eine Bindung');
    expect(screen.getByText(/Der Netzanschluss NA-1 ist angelegt/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(anlegen).toHaveBeenCalledTimes(1);
    expect(binden).toHaveBeenCalledTimes(2);
  });

  it('mit gebundenem Netzanschluss: nur der Netzbetreiber ändert sich, die übrige Menge reist unverändert mit (PUT)', async () => {
    const na1 = anschluss();
    vi.spyOn(api, 'netzanschluesse').mockResolvedValue({ standort: { id: ST1, kurzzeichen: 'ST-1' }, stichtag: null, kennzeichen_vorschlag: 'NA-2', netzanschluesse: [na1] });
    const put = vi.spyOn(api, 'netzanschlussBearbeiten').mockResolvedValue({ ...na1, netzbetreiber: 'N-ERGIE Netz GmbH' });
    const anlegen = vi.spyOn(api, 'netzanschlussAnlegen');
    vi.spyOn(api, 'netzVermarktung').mockResolvedValue({ ...buettnerNv(), site_id: ANLAGE, netzbetreiber: 'N-ERGIE Netz GmbH', hinweise: [] });
    const nv = { ...buettnerNv(), site_id: ANLAGE, netzbetreiber: 'Netzgesellschaft Ahrental (fiktiv)' };
    const onSaved = netzbetreiberBlatt(nv, amStandort({ id: 'na-1', kennzeichen: 'NA-1', gueltigAb: '2024-03-12', gueltigBis: null }));
    expect(await screen.findByText('Gespeichert am Netzanschluss NA-1 „Hauptanschluss Halle 1“ (Werk Ahrenberg).')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Wie misst der Netzbetreiber den Anschluss?' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(ST1, 'na-1', {
      kennzeichen: 'NA-1', name: 'Hauptanschluss Halle 1', malo: '47110000001', netzbetreiber: 'N-ERGIE Netz GmbH',
      anschluss_kva: 630, vereinbart_kw: 550, messung: 'RLM', gueltig_ab: '2024-03-12', gueltig_bis: null,
    });
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('ein leerer Eintrag wird nie geschickt', async () => {
    vi.spyOn(api, 'netzanschluesse').mockResolvedValue({ standort: { id: ST1, kurzzeichen: 'ST-1' }, stichtag: null, kennzeichen_vorschlag: 'NA-1', netzanschluesse: [] });
    const anlegen = vi.spyOn(api, 'netzanschlussAnlegen');
    netzbetreiberBlatt({ ...goreNv(), netzbetreiber: null, namen_aus_bild: null }, amStandort());
    const feld = await screen.findByLabelText('Netzbetreiber');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitte tragen Sie den Netzbetreiber ein.');
    expect(feld).toHaveFocus();
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('ohne Recht netzanschluss.verwalten am Standort (Leserin): kein Speichern, der Grund steht da', async () => {
    setSelbstauskunft(rechteSeed('CB').me);
    vi.spyOn(api, 'netzanschluesse').mockResolvedValue({ standort: { id: ST1, kurzzeichen: 'ST-1' }, stichtag: null, kennzeichen_vorschlag: 'NA-1', netzanschluesse: [] });
    netzbetreiberBlatt({ ...buettnerNv(), site_id: ANLAGE }, amStandort());
    expect(await screen.findByText(/Diese Anlage hat noch keinen Netzanschluss/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent(/Kundenadministrator/);
  });

  it('ohne Standort der Anlage: sagt, warum (noch) nichts einzutragen ist, und nennt den Namen aus der Steuerung', () => {
    const liste = vi.spyOn(api, 'netzanschluesse');
    netzbetreiberBlatt({ ...engelhardtNv(), netzbetreiber: null }, null);
    expect(screen.getByText('nicht eingetragen')).toBeInTheDocument();
    expect(screen.getByText(/Diese Anlage gehört noch zu keinem Standort/)).toBeInTheDocument();
    expect(screen.getByText('Die Steuerung meldet „N-ERGIE Netz GmbH“.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(liste).not.toHaveBeenCalled();
  });

  it('scheitert das Laden der Standorte, sagt das Blatt es - nie ein ewiges „wird geladen“, nie ein Anlegen', () => {
    const liste = vi.spyOn(api, 'netzanschluesse');
    netzbetreiberBlatt({ ...engelhardtNv(), netzbetreiber: null }, null, vi.fn(), 'fehler');
    expect(screen.getByText(/Der Standort der Anlage ließ sich gerade nicht laden/)).toBeInTheDocument();
    expect(screen.queryByText(/wird geladen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(liste).not.toHaveBeenCalled();
  });
});

describe('NetzVermarktungFormen', () => {
  it('Direktvermarkter: Freitext und Kanal; das Einspeisemanagement reist unverändert mit', async () => {
    const put = vi.spyOn(api, 'netzVermarktungAendern').mockResolvedValue({ ...buettnerNv(), direktvermarkter: 'WVV Würzburg', revision: 2 });
    const onSaved = vi.fn();
    render(<DirektvermarkterForm siteId={SITE_BUETTNER} nv={buettnerNv()} onCancel={() => {}} onSaved={onSaved} />);
    // Der Name im Bild ist ein Vorschlag (S2) - der eingetragene Name „WVV“ bleibt im Feld.
    expect((screen.getByLabelText('Direktvermarkter') as HTMLInputElement).value).toBe('WVV');
    expect(screen.getByText('Die Steuerung nennt „WVV (Stadtwerke Würzburg)“ – erst übernehmen, wenn er vereinbart ist.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Direktvermarkter'), { target: { value: ' WVV Würzburg ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(SITE_BUETTNER, {
      expected_revision: 1,
      direktvermarkter: 'WVV Würzburg',
      direktvermarkter_kanal: 'relais_ma',
      einspeisemanagement: 'stufen',
      einspeisemanagement_prozent: null,
    });
  });

  it('Direktvermarkter (S2): ohne Eintrag bleibt das Feld leer, „Übernehmen“ holt den Namen aus dem Bild erst ins Feld', async () => {
    const offen = { ...engelhardtNv(), direktvermarkter: null };
    const put = vi.spyOn(api, 'netzVermarktungAendern').mockResolvedValue(engelhardtNv());
    render(<DirektvermarkterForm siteId={offen.site_id} nv={offen} onCancel={() => {}} onSaved={() => {}} />);
    const feld = screen.getByLabelText('Direktvermarkter') as HTMLInputElement;
    expect(feld.value).toBe('');
    expect(feld.placeholder).toBe('z. B. Name des Direktvermarkters');
    expect(screen.getByText('Die Steuerung nennt „luox energy“ – erst übernehmen, wenn er vereinbart ist.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(feld.value).toBe('luox energy');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toMatchObject({ direktvermarkter: 'luox energy', direktvermarkter_kanal: 'box' });
  });

  it('Direktvermarkter: ein Konflikt (409) sagt, was zu tun ist', async () => {
    vi.spyOn(api, 'netzVermarktungAendern').mockRejectedValue(new ApiError(409, 'Konflikt'));
    render(<DirektvermarkterForm siteId={SITE_GORE} nv={goreNv()} onCancel={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('inzwischen geändert');
  });

  it('Einspeisemanagement: statisch mit deutscher Prozentangabe; falsche Zahl zeigt den Fehler am Feld', async () => {
    const put = vi.spyOn(api, 'netzVermarktungAendern').mockResolvedValue(goreNv());
    render(<EinspeisemanagementForm siteId={SITE_GORE} nv={{ ...goreNv(), einspeisemanagement: 'statisch', einspeisemanagement_prozent: 70 }} onCancel={() => {}} onSaved={() => {}} />);
    const feld = screen.getByLabelText('Grenze (%)');
    expect(feld).toHaveValue('70');
    fireEvent.change(feld, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('zwischen 0 und 100');
    expect(feld).toHaveFocus();
    expect(put).not.toHaveBeenCalled();
    fireEvent.change(feld, { target: { value: '60,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toEqual({
      expected_revision: 3,
      direktvermarkter: null,
      direktvermarkter_kanal: null,
      einspeisemanagement: 'statisch',
      einspeisemanagement_prozent: 60.5,
    });
  });

  it('Einheit: Umbenennen und MaStR-Nummer; Art, Typ und Nennleistung bleiben, eine falsche Nummer wird nie geschickt', async () => {
    const put = vi.spyOn(api, 'erzeugungseinheitAendern').mockResolvedValue(buettner().einheiten[0]);
    const onSaved = vi.fn();
    render(<EinheitForm geraetId={GERAET_BUETTNER} einheit={buettner().einheiten[0]} onCancel={() => {}} onSaved={onSaved} />);
    expect(screen.getByText(/Umbenennen ändert nur die Anzeige/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Motor groß' } });
    const see = screen.getByLabelText('MaStR-Nummer der Einheit');
    fireEvent.change(see, { target: { value: 'SEE123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('SEE und hat danach zwölf Ziffern');
    expect(see).toHaveFocus();
    expect(put).not.toHaveBeenCalled();
    fireEvent.change(see, { target: { value: 'see 912345678901' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(GERAET_BUETTNER, 1, {
      einheit_art: 'bhkw_motor',
      bezeichnung: 'Motor groß',
      typ: 'MAN E0836LE',
      nennleistung_kw: 66,
      registry_unit_id: 'SEE912345678901',
    });
  });

  it('Einheit: weicht der Typ vom Namen im Bild ab, steht der Hinweis im Blatt', () => {
    const wr2 = gore().einheiten.find((e) => e.te_nr === 2)!;
    render(<EinheitForm geraetId={GERAET_GORE} einheit={wr2} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Die Steuerung nennt „Growatt MAX 125KTL3 X“.')).toBeInTheDocument();
  });
});
