import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';
import { FEHLER_IM_BEREICH, Fehlergrenze } from '../../components/Fehlergrenze';
import { SCHRITTE, type GehaeuseAuftragAnsicht, type LaufStand, type WerkstattAnsicht, type WerkstattDienst, type WerkstattFreigabe, type WerkstattRegel } from '../../werkstattBank';

const werkstattBoxen = vi.fn();
const werkstattDienst = vi.fn();
const werkstattFreigaben = vi.fn();
const werkstattRegel = vi.fn();
const werkstattAnhalten = vi.fn();
const werkstattFortsetzen = vi.fn();
const fernwartungBox = vi.fn();
const fernwartung = vi.fn();
const werkstattBoxLoeschen = vi.fn();
const werkstattNochmal = vi.fn();
const werkstattZurSeite = vi.fn();
const werkstattGehaeuseErneut = vi.fn();
const edgeUpdates = vi.fn();
const werkstattErstesVerbinden = vi.fn();
const werkstattFernlaufZeile = vi.fn();

vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    werkstattBoxen: () => werkstattBoxen(),
    werkstattDienst: () => werkstattDienst(),
    werkstattFreigaben: () => werkstattFreigaben(),
    werkstattRegel: () => werkstattRegel(),
    werkstattAnhalten: (g: string | null) => werkstattAnhalten(g),
    werkstattFortsetzen: () => werkstattFortsetzen(),
    fernwartungBox: (r: string) => fernwartungBox(r),
    fernwartung: () => fernwartung(),
    werkstattBoxLoeschen: (r: string) => werkstattBoxLoeschen(r),
    werkstattNochmal: (l: string) => werkstattNochmal(l),
    werkstattZurSeite: (l: string) => werkstattZurSeite(l),
    werkstattGehaeuseErneut: (r: string) => werkstattGehaeuseErneut(r),
    edgeUpdates: () => edgeUpdates(),
    werkstattErstesVerbinden: (r: string) => werkstattErstesVerbinden(r),
    werkstattFernlaufZeile: (r: string) => werkstattFernlaufZeile(r),
  },
}));

const { WerkstattPage } = await import('./WerkstattPage');
const { BoxSeite } = await import('./werkstattBoxSeiteHarness');

/** Die Ansicht, wie Go sie schreibt (Vertrag werkstatt-ansicht-v1). */
const vektor: WerkstattAnsicht = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../docs/contracts/werkstatt-ansicht-v1.example.json'), 'utf8'),
);
const SHA = '0123456789abcdef'.repeat(4);

function freigabe(over: Partial<WerkstattFreigabe> = {}): WerkstattFreigabe {
  return {
    id: 'f1', kennung: '2026-11-mango-1', boxArt: 'mango', gueltigAb: '2026-11-02T08:00:00Z', gueltigBis: '2026-11-30T08:00:00Z',
    obergrenze: 20, openwrt: { fassung: '25.12.5', datei: 'openwrt-25.12.5-x-sysupgrade.bin', sha256: SHA, quelle: 'https://o.example/' },
    edgeLight: { fassung: 'edge-light-2026.11.1', quelle: 'https://e.example/', programmSha256: SHA, skripteSha256: SHA },
    notiz: null, erteiltAm: '2026-11-02T08:00:00Z', erteiltVon: 'Regel: neueste Fassung', beendetAm: null, beendetVon: null, zustand: 'laufend',
    grund: null, quelle: 'regel', edgeReleaseSeq: 12,
    ...over,
  };
}

/** Der Stand der Werkstatt, wie `/admin/werkstatt/regel` ihn liefert: läuft nach der Regel. */
function regel(over: Partial<WerkstattRegel> = {}): WerkstattRegel {
  return {
    zustand: 'laeuft', grund: null, neueste: 'edge-light-2026.11.1',
    openwrt: { fassung: '25.12.5', datei: 'openwrt-25.12.5-x-sysupgrade.bin', sha256: SHA, quelle: 'https://o.example/' },
    edgeLight: { fassung: 'edge-light-2026.11.1', quelle: 'https://e.example/', programmSha256: SHA, skripteSha256: SHA },
    releaseSeq: 12, freigabe: '2026-11-mango-1', vonHand: false, heute: 2, tagesgrenze: 40, angehalten: null, verlauf: [],
    ...over,
  };
}

function dienst(
  lauf: Partial<LaufStand> | null,
  over: Partial<WerkstattDienst> = {},
  gehaeuse?: GehaeuseAuftragAnsicht[],
): WerkstattDienst {
  const ansicht: WerkstattAnsicht = {
    ...vektor,
    lauf: lauf === null ? null : { ...(vektor.lauf as LaufStand), ...lauf },
    gehaeuse,
  };
  return { ansicht, gemeldetAm: new Date().toISOString(), dienstZeit: ansicht.zeit, alterSekunden: 4, aktuell: true, laeufe: [], ...over };
}

function box(edgeRef: string) {
  return {
    id: edgeRef, edgeRef, boxArt: 'edge-light', lanNetz: '10.213.0.1/24', schritte: {}, notiz: null,
    angelegtAm: '2026-11-02T09:00:00Z', angelegtVon: 'Dienst', geaendertAm: '2026-11-02T09:00:00Z',
    abnahmen: [{
      id: 'a1', edgeRef, hostSchluessel: 'SHA256:' + 'Q'.repeat(43), fassung: 'edge-light-2026.11.1', tunnelAdresse: '10.10.16.5',
      lanNetz: '10.213.0.1/24', pruefungen: [], notiz: null, erfasstAm: '2026-11-02T10:42:00Z', erfasstVon: 'werkstatt-dienst',
      probe: { fensterId: 'p1', technikerName: 'Werkstatt-Dienst', grund: 'Werkstatt-Probe', beginn: '2026-11-02T10:30:00Z', ende: '2026-11-02T11:00:00Z',
        geschlossenAm: '2026-11-02T10:35:00Z', geschlossenVon: 'werkstatt-dienst', schluesselAbgeholtUm: null, gemeldetAm: null },
      quelle: 'dienst', belege: { anmeldeprobe: 'Schritt probe: Anmeldung über den Tunnel', neustart: 'Schritt neustart: frischer Handshake' },
      freigabeId: 'f1', einloesungId: 'e1', passwortAge: '-----BEGIN AGE ENCRYPTED FILE-----\nYWdl\n-----END AGE ENCRYPTED FILE-----',
    }],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.location.hash = '#/werkstatt';
  werkstattBoxen.mockResolvedValue([box('edge-5t2dcy6')]);
  werkstattFreigaben.mockResolvedValue([freigabe()]);
  werkstattRegel.mockResolvedValue(regel());
  werkstattDienst.mockResolvedValue(dienst({}));
  fernwartungBox.mockRejectedValue(new ApiError(404, 'keine Box'));
  fernwartung.mockResolvedValue({ rueckmeldungen: [] });
  edgeUpdates.mockRejectedValue(new ApiError(503, 'nicht da'));
  werkstattErstesVerbinden.mockResolvedValue(undefined);
  werkstattFernlaufZeile.mockResolvedValue(undefined);
});

describe('Werkstatt: Übersicht am Rechner', () => {
  it('zeigt den Stand der Werkstatt, Brücke, Boxen und nennt „Nicht versenden“', async () => {
    render(<WerkstattPage />);
    const stand = await screen.findByTestId('ws-werkstatt');
    expect(stand).toHaveAttribute('data-zustand', 'laeuft');
    expect(stand).toHaveTextContent('Werkstatt nimmt die neueste Fassung');
    expect(screen.getByTestId('ws-werkstatt-zeile')).toHaveTextContent('Edge Light 2026.11.1 · OpenWrt 25.12.5 · heute 2 von 40 Boxen');
    // Kein Formular mehr: nichts freizugeben, nur anhalten.
    expect(screen.queryByText(/Werkstatt freigeben/)).toBeNull();
    expect(screen.getByTestId('ws-anhalten')).toHaveTextContent('Werkstatt anhalten');
    // Details für Technik: Prüfsummen aus dem signierten Manifest, OpenWrt fest im Code, die Freigaben als Beleg.
    const technik = screen.getByTestId('ws-werkstatt-technik');
    expect(technik).toHaveTextContent('edge-light-2026.11.1 (Release 12)');
    expect(technik).toHaveTextContent('aus dem signierten Manifest');
    expect(technik).toHaveTextContent('fest im Code');
    expect(within(technik).getByTestId('ws-freigaben')).toHaveTextContent('2026-11-mango-1 · Regel · Edge Light 2026.11.1 · OpenWrt 25.12.5 · Release 12');
    expect(screen.getByTestId('ws-bruecke')).toHaveTextContent('bereit · Kabel am Werkstatt-Anschluss');
    // Stand und Brücke bilden eine Karte (ein Rahmen, zwei Abschnitte).
    expect(within(screen.getByTestId('ws-stand-bruecke')).getByTestId('ws-werkstatt')).toBeInTheDocument();
    expect(within(screen.getByTestId('ws-stand-bruecke')).getByTestId('ws-bruecke')).toBeInTheDocument();
    expect(screen.getByTestId('ws-versand-oben')).toHaveTextContent('Nicht versenden: Stufe 1');
    expect(within(screen.getByTestId('ws-boxen')).getByText('edge-5t2dcy6')).toBeInTheDocument();
    // Keine Handschritte mehr: kein Passwort-Generator, keine Probe-Knöpfe.
    expect(screen.queryByText(/Passwort erzeugen/)).toBeNull();
    expect(screen.queryByText(/Fenster öffnen/)).toBeNull();
  });

  it('meldet sich der Dienst nicht, sagt die Seite das statt einen alten Stand zu zeigen', async () => {
    werkstattDienst.mockResolvedValue(dienst({}, { aktuell: false, alterSekunden: 600 }));
    render(<WerkstattPage />);
    expect(await screen.findByTestId('ws-dienst-veraltet')).toHaveTextContent('vor 10 Minuten');
    expect(screen.getByTestId('ws-bruecke')).toHaveTextContent('kein aktueller Stand');
  });

  it('eine gewählte Box zeigt ihre Belege (Reiter Einrichtung der Akte)', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const detail = await screen.findByTestId('ws-detail');
    expect(detail).toHaveTextContent('edge-5t2dcy6');
    expect(within(detail).getByTestId('ws-belege')).toHaveTextContent('Schritt probe: Anmeldung über den Tunnel');
    expect(within(detail).getByTestId('ws-abnahme-protokoll')).toHaveTextContent('vom Werkstatt-Dienst');
    expect(within(detail).getByTestId('ws-abnahme-protokoll')).toHaveTextContent('nur mit dem age-Schlüssel');
  });

  it('Übergangsfrist: eine Abnahme ohne einrichtung_wlan_bereit zeigt den Hinweis „Dienst-Fassung vor Einrichtungs-WLAN“', async () => {
    const alt = box('edge-5t2dcy6');
    alt.abnahmen[0] = { ...alt.abnahmen[0], dienstFassungVorEinrichtungWlan: true };
    werkstattBoxen.mockResolvedValue([alt]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const detail = await screen.findByTestId('ws-detail');
    expect(within(detail).getByTestId('ws-abnahme-dienst-alt')).toHaveTextContent('Dienst-Fassung vor Einrichtungs-WLAN');
  });

  it('Werkstatt anhalten fragt nach, nimmt einen Grund mit und zeigt danach „Werkstatt fortsetzen“', async () => {
    const angehalten = regel({ zustand: 'angehalten', grund: 'Die Werkstatt ist angehalten.', freigabe: null,
      angehalten: { angehalten: true, grund: 'Falsches Kabel', am: '2026-11-16T12:02:00Z', von: 'Alex' },
      verlauf: [{ angehalten: true, grund: 'Falsches Kabel', am: '2026-11-16T12:02:00Z', von: 'Alex' }] });
    werkstattAnhalten.mockImplementation(async () => {
      werkstattRegel.mockResolvedValue(angehalten);
      return angehalten;
    });
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('ws-anhalten'));
    fireEvent.change(await screen.findByTestId('ws-anhalten-grund'), { target: { value: ' Falsches Kabel ' } });
    fireEvent.click(screen.getByTestId('ws-anhalten-bestaetigen'));
    await waitFor(() => expect(werkstattAnhalten).toHaveBeenCalledWith('Falsches Kabel'));
    await waitFor(() => expect(screen.getByTestId('ws-werkstatt')).toHaveAttribute('data-zustand', 'angehalten'));
    expect(screen.getByTestId('ws-werkstatt-zeile')).toHaveTextContent('von Alex');
    expect(screen.getByTestId('ws-werkstatt-zeile')).toHaveTextContent('„Falsches Kabel“');
    expect(screen.getByTestId('ws-werkstatt-verlauf')).toHaveTextContent('angehalten');

    werkstattFortsetzen.mockImplementation(async () => {
      werkstattRegel.mockResolvedValue(regel());
      return regel();
    });
    fireEvent.click(screen.getByTestId('ws-fortsetzen'));
    await waitFor(() => expect(werkstattFortsetzen).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('ws-werkstatt')).toHaveAttribute('data-zustand', 'laeuft'));
  });

  it('wartet die Werkstatt, steht der Grund da; im Übergang läuft sie mit der Freigabe von Hand', async () => {
    werkstattRegel.mockResolvedValue(regel({ zustand: 'wartet', edgeLight: null, releaseSeq: null, freigabe: null, neueste: 'edge-light-2026.11.3',
      grund: 'Die Fassung edge-light-2026.11.3 trägt ihren Skriptstand nicht im signierten Manifest.' }));
    render(<WerkstattPage />);
    expect(await screen.findByTestId('ws-werkstatt')).toHaveAttribute('data-zustand', 'wartet');
    expect(screen.getByTestId('ws-werkstatt-zeile')).toHaveTextContent('Skriptstand nicht im signierten Manifest');
    expect(screen.getByTestId('ws-werkstatt-technik')).toHaveTextContent('neueste: edge-light-2026.11.3 (passt nicht)');
    cleanup();

    werkstattFreigaben.mockResolvedValue([freigabe({ kennung: '2026-11-mango-3', quelle: 'formular', erteiltVon: 'Alex', edgeReleaseSeq: null,
      edgeLight: { fassung: 'edge-light-2026.11.10', quelle: 'https://e.example/', programmSha256: SHA, skripteSha256: SHA } })]);
    werkstattRegel.mockResolvedValue(regel({ vonHand: true, freigabe: '2026-11-mango-3', edgeLight: null, releaseSeq: null,
      grund: 'Die Fassung edge-light-2026.11.13 trägt ihren Skriptstand nicht im signierten Manifest.' }));
    render(<WerkstattPage />);
    expect(await screen.findByTestId('ws-werkstatt')).toHaveTextContent('Werkstatt noch mit 2026-11-mango-3');
    expect(screen.getByTestId('ws-werkstatt-zeile')).toHaveTextContent('Edge Light 2026.11.10 · OpenWrt 25.12.5 · bis 30.11. · heute 2 von 40 Boxen');
    expect(screen.getByTestId('ws-freigaben')).toHaveTextContent('2026-11-mango-3 · von Hand (Alex)');
  });
});

describe('Werkstatt: die Liste (nur, was noch in der Werkstatt steht)', () => {
  const MIT = ['der Tunnel-Schlüssel (Adresse 10.10.16.3)'];
  const kunde = { mandant: 'Muster GmbH', anlage: 'Halle 1', seit: '2026-11-10T09:00:00Z' };
  /** Der echte Fall: eine Box in der Werkstatt, eine beim Kunden, drei abgebrochene Läufe, die dasselbe Gerät wie die beim Kunden hatten. */
  function register() {
    const abgebrochen = (ref: string) => ({ ...box(ref), abnahmen: [], inGebrauch: [] as string[], loeschtMit: MIT, kunde: null, abgeloestDurch: 'edge-qdtaj8c' });
    return [
      { ...box('edge-m3qfzxg'), kunde: null, abgeloestDurch: null },
      { ...box('edge-qdtaj8c'), kunde, inGebrauch: ['ein Kunde hat sie eingerichtet (Gerät)'], abgeloestDurch: null },
      abgebrochen('edge-awkky2d'), abgebrochen('edge-t6e7jny'), abgebrochen('edge-d3azz6j'),
    ];
  }

  it('die Tabelle zeigt nur die Box ohne Kunden, die kein späterer Lauf ersetzt hat; die anderen stehen eingeklappt darunter', async () => {
    werkstattBoxen.mockResolvedValue(register());
    render(<WerkstattPage />);
    const tabelle = await screen.findByTestId('ws-boxen');
    expect(within(tabelle).getAllByRole('row').slice(1)).toHaveLength(1);
    expect(within(tabelle).getByText('edge-m3qfzxg')).toBeInTheDocument();
    expect(within(tabelle).queryByText('edge-qdtaj8c')).toBeNull();
    expect(within(tabelle).queryByText('edge-awkky2d')).toBeNull();
    const rest = screen.getByTestId('ws-rest');
    expect(within(rest).getByText('Beim Kunden')).toBeInTheDocument();
    expect(within(rest).getByText('Abgebrochene Läufe')).toBeInTheDocument();
    expect(within(rest).queryByText('edge-qdtaj8c')).toBeNull();
    fireEvent.click(within(rest).getByRole('button', { name: /Beim Kunden/ }));
    expect(within(rest).getByText('edge-qdtaj8c')).toBeInTheDocument();
  });

  it('eine Zeile führt in die Geräteakte, Reiter Einrichtung, mit der Herkunft Werkstatt', async () => {
    werkstattBoxen.mockResolvedValue(register());
    render(<WerkstattPage />);
    const tabelle = await screen.findByTestId('ws-boxen');
    fireEvent.click(within(tabelle).getByText('edge-m3qfzxg'));
    expect(window.location.hash).toBe('#/plattform/geraete/edge-m3qfzxg/einrichtung?von=werkstatt');
  });

  it('„Alle 3 löschen“ in der Gruppe fragt nach, löscht genau die drei abgebrochenen Läufe und lädt neu', async () => {
    werkstattBoxen.mockResolvedValueOnce(register()).mockResolvedValue(register().slice(0, 2));
    werkstattBoxLoeschen.mockResolvedValue(undefined);
    render(<WerkstattPage />);
    const rest = await screen.findByTestId('ws-rest');
    fireEvent.click(within(rest).getByRole('button', { name: /Abgebrochene Läufe/ }));
    fireEvent.click(within(rest).getByRole('button', { name: 'Alle 3 löschen' }));
    const dialog = await screen.findByRole('dialog');
    expect(werkstattBoxLoeschen).not.toHaveBeenCalled();
    expect(dialog).toHaveTextContent('Alle 3 abgebrochenen Läufe löschen?');
    expect(dialog).toHaveTextContent('der Tunnel-Schlüssel (Adresse 10.10.16.3)');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Alle 3 löschen' }));
    await waitFor(() => expect(werkstattBoxLoeschen).toHaveBeenCalledTimes(3));
    expect(werkstattBoxLoeschen.mock.calls.map((c) => c[0]).sort()).toEqual(['edge-awkky2d', 'edge-d3azz6j', 'edge-t6e7jny']);
    await waitFor(() => expect(screen.queryByText('Abgebrochene Läufe')).toBeNull());
  });

  it('nach einem Teilfehler sendet „Alle löschen“ beim zweiten Druck nur noch, was blieb', async () => {
    werkstattBoxen.mockResolvedValue(register());
    werkstattBoxLoeschen.mockImplementation(async (ref: string) => { if (ref === 'edge-t6e7jny') throw new Error('gesperrt'); });
    render(<WerkstattPage />);
    const rest = await screen.findByTestId('ws-rest');
    fireEvent.click(within(rest).getByRole('button', { name: /Abgebrochene Läufe/ }));
    fireEvent.click(within(rest).getByRole('button', { name: 'Alle 3 löschen' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Alle 3 löschen' }));
    await waitFor(() => expect(werkstattBoxLoeschen).toHaveBeenCalledTimes(3));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Alle 1 abgebrochenen Läufe löschen?');
    werkstattBoxLoeschen.mockClear();
    fireEvent.click(within(dialog).getByRole('button', { name: /löschen/ }));
    await waitFor(() => expect(werkstattBoxLoeschen).toHaveBeenCalledTimes(1));
    expect(werkstattBoxLoeschen).toHaveBeenCalledWith('edge-t6e7jny');
  });

  it('ein abgebrochener Lauf, den der Server nicht löschen darf, bleibt: kein Knopf für ihn', async () => {
    const r = register();
    r[2] = { ...r[2], inGebrauch: ['für sie ist ein Zertifikat ausgestellt (Kopplung)'] };
    werkstattBoxen.mockResolvedValue(r);
    render(<WerkstattPage />);
    const rest = await screen.findByTestId('ws-rest');
    fireEvent.click(within(rest).getByRole('button', { name: /Abgebrochene Läufe/ }));
    expect(within(rest).getByRole('button', { name: 'Alle 2 löschen' })).toBeInTheDocument();
  });
});

describe('Werkstatt: Einrichtungs-Detailseite einer Box', () => {
  const fwBox = {
    id: 'b1', edgeRef: 'edge-5t2dcy6', publicKey: 'k', publicKeyKurz: 'AbCd…xyz=', adresse: '10.10.16.5', status: 'aktiv', notiz: null,
    angelegtAm: '2026-11-02T10:00:00Z', geaendertAm: '2026-11-02T10:00:00Z', siteId: null, siteName: null, tenantId: null, tenantName: null,
    laufendeFenster: [], rueckmeldung: null,
  };

  it('die Seite der Box trägt keinen eigenen Kopf: Stand der Werkstatt in einer Zeile, früheres Gerät nur aufklappbar', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const seite = await screen.findByTestId('ws-detail');
    expect(within(seite).getByTestId('ws-stand')).toHaveTextContent('abgenommen');
    expect(within(seite).queryByTestId('ws-zurueck')).toBeNull();
    expect(within(seite).queryByRole('heading', { level: 2 })).toBeNull();
    expect(within(seite).queryByTestId('ws-fruehere-laeufe')).toBeNull();
  });

  it('zeigt Hardware, Fassungen, Netz und Schlüssel aus Register, Abnahme und Freigabe', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const e = await screen.findByTestId('ws-einrichtung');
    expect(within(e).getByTestId('ws-zeile-hardware')).toHaveTextContent('GL.iNet GL-MT300N-V2');
    expect(within(e).getByTestId('ws-zeile-edge-light')).toHaveTextContent('edge-light-2026.11.1');
    expect(within(e).getByTestId('ws-zeile-openwrt')).toHaveTextContent('25.12.5');
    expect(within(e).getByTestId('ws-zeile-freigabe')).toHaveTextContent('2026-11-mango-1');
    expect(within(e).getByTestId('ws-zeile-lan')).toHaveTextContent('10.213.0.1/24');
    expect(within(e).getByTestId('ws-zeile-tunnel')).toHaveTextContent('10.10.16.5');
    expect(within(e).getByTestId('ws-zeile-host')).toHaveTextContent('SHA256:' + 'Q'.repeat(43));
    // Das Root-Passwort steht nur verschlüsselt da, nie als Klartext.
    expect(screen.getByTestId('ws-passwort-age')).toHaveTextContent('nur mit dem age-Schlüssel');
    expect(screen.getByTestId('ws-detail')).not.toHaveTextContent(/Passwort:/);
  });

  it('Bindung: ohne Tunnel-Schlüssel steht das ehrlich da, nicht „verbunden“', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const b = await screen.findByTestId('ws-bindung');
    await waitFor(() => expect(b).toHaveTextContent('noch kein Tunnel-Schlüssel hinterlegt'));
    expect(within(b).getByTestId('ws-zeile-tunnel-schluessel')).toHaveTextContent('nicht hinterlegt');
    expect(within(b).queryByTestId('ws-verbindung')).toBeNull();
    expect(within(b).getByRole('link', { name: 'Fernwartung dieser Box' })).toHaveAttribute('href', '#/plattform/geraete/edge-5t2dcy6/fernwartung');
  });

  it('Erstverbindung S3: „Beim ersten Verbinden“ vor dem Kunden, „Beim Kunden“ mit Fassung und Zeit danach', async () => {
    werkstattErstesVerbinden.mockResolvedValue({ stand: 'vorher', release: 'edge-light-2026.11.13', am: null, grund: null });
    const { unmount } = render(<BoxSeite box="edge-5t2dcy6" />);
    const e = await screen.findByTestId('ws-einrichtung');
    expect(await within(e).findByTestId('ws-zeile-erstes-verbinden')).toHaveTextContent('holt sich die neueste Fassung selbst (heute 2026.11.13)');
    expect(werkstattErstesVerbinden).toHaveBeenCalledWith('edge-5t2dcy6');
    unmount();

    werkstattErstesVerbinden.mockResolvedValue({ stand: 'fertig', release: 'edge-light-2026.11.13', am: '2026-11-16T09:46:00Z', grund: null });
    render(<BoxSeite box="edge-5t2dcy6" />);
    const nach = await screen.findByTestId('ws-einrichtung');
    expect(await within(nach).findByTestId('ws-zeile-beim-kunden'))
      .toHaveTextContent('✓ 16.11., 10:46 auf 2026.11.13 · automatisch beim ersten Verbinden');
    expect(within(nach).queryByTestId('ws-zeile-erstes-verbinden')).toBeNull();
  });

  it('Fernlauf S3 (§4.6): „Nach der Werkstatt" zeigt den letzten Fernlauf durch den Tunnel, keine Zeile ohne einen', async () => {
    const { unmount } = render(<BoxSeite box="edge-5t2dcy6" />);
    const ohne = await screen.findByTestId('ws-einrichtung');
    await waitFor(() => expect(werkstattFernlaufZeile).toHaveBeenCalledWith('edge-5t2dcy6'));
    expect(within(ohne).queryByTestId('ws-zeile-fernlauf')).toBeNull();
    unmount();

    werkstattFernlaufZeile.mockResolvedValue({
      id: 'f1', art: 'aufspielen', zustand: 'fertig', fassungVorher: 'edge-light-2026.11.5',
      fassungZiel: 'edge-light-2026.11.15', akteurName: 'Moritz', erteiltAm: '2026-11-18T16:00:00Z',
      begonnenAm: '2026-11-18T16:00:30Z', schritt: 'fenster_zu', schrittSeit: '2026-11-18T16:05:00Z',
      schritte: [], fensterEnde: '2026-11-18T16:30:00Z',
      ergebnis: {
        ergebnis: 'fertig', grund: null, schritt: 'fenster_zu', fassungNachher: 'edge-light-2026.11.15',
        belege: {}, quelle: 'dienst', erfasstAm: '2026-11-18T16:09:00Z',
      },
    });
    render(<BoxSeite box="edge-5t2dcy6" />);
    const e = await screen.findByTestId('ws-einrichtung');
    expect(await within(e).findByTestId('ws-zeile-fernlauf'))
      .toHaveTextContent('Über den Tunnel auf 2026.11.15 · fertig · Moritz · 18.11., 17:09');
  });

  it('Bindung: Kunde, Zugang und Verbindung kommen aus der Fernwartung; ohne Meldung des Tunnel-Dienstes „unbekannt“', async () => {
    fernwartungBox.mockResolvedValue({ ...fwBox, siteName: 'Halle 1', tenantName: 'Muster GmbH' });
    render(<BoxSeite box="edge-5t2dcy6" />);
    const b = await screen.findByTestId('ws-bindung');
    await waitFor(() => expect(within(b).getByTestId('ws-zeile-ort')).toHaveTextContent('Halle 1 · Muster GmbH'));
    expect(within(b).getByTestId('ws-zeile-zugang')).toHaveTextContent('aktiv');
    expect(within(b).getByTestId('ws-zeile-tunnel-schluessel')).toHaveTextContent('AbCd…xyz=');
    expect(within(b).getByTestId('ws-verbindung')).toHaveTextContent('Verbindung unbekannt');
  });

  it('Bindung: ein Fehler der API steht da, ohne die Seite zu kippen', async () => {
    fernwartungBox.mockRejectedValue(new ApiError(500, 'Datenbank nicht erreichbar'));
    render(<BoxSeite box="edge-5t2dcy6" />);
    expect(await within(await screen.findByTestId('ws-bindung')).findByText('Datenbank nicht erreichbar')).toBeInTheDocument();
    expect(screen.getByTestId('ws-einrichtung')).toBeInTheDocument();
  });

  it('3MF: eine abgenommene Box ohne Datei im Portal und ohne Auftrag der Ansicht: wird automatisch erstellt (kein Handgriff)', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const g = await screen.findByTestId('ws-gehaeuse');
    expect(within(g).getByTestId('ws-gehaeuse-baut')).toHaveTextContent('Druckdatei wird erstellt');
    expect(within(g).queryByRole('button')).toBeNull();
    // Oben: die Druckdatei ist die erste Karte der Seite, vor der Einrichtung.
    expect(g.compareDocumentPosition(screen.getByTestId('ws-einrichtung')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('3MF: mit einem offenen Auftrag der Ansicht (wartet/baut) zeigt die Karte seit wann', async () => {
    werkstattDienst.mockResolvedValue(dienst({}, {}, [
      { referenz: 'edge-5t2dcy6', zustand: 'baut', bestellt: new Date(Date.now() - 60_000).toISOString() },
    ]));
    render(<BoxSeite box="edge-5t2dcy6" />);
    const g = await screen.findByTestId('ws-gehaeuse');
    const baut = within(g).getByTestId('ws-gehaeuse-baut');
    expect(baut).toHaveTextContent('Druckdatei wird erstellt');
    expect(within(baut).getByTestId('ws-gehaeuse-seit')).toHaveTextContent('seit');
  });

  it('3MF: ein echter Fehler zeigt einen ruhigen Satz mit Grund und „Erneut erstellen“ - kein endloser Nachbau', async () => {
    werkstattDienst.mockResolvedValue(dienst({}, {}, [
      { referenz: 'edge-5t2dcy6', zustand: 'fehler', grund: 'Ruhezone 2,1 Module (mindestens 3)', bestellt: '2026-11-09T09:00:00Z' },
    ]));
    werkstattGehaeuseErneut.mockResolvedValue({ id: 'a1', art: 'gehaeuse', lauf: 'edge-5t2dcy6', erteiltAm: '2026-11-09T09:05:00Z' });
    render(<BoxSeite box="edge-5t2dcy6" />);
    const g = await screen.findByTestId('ws-gehaeuse');
    expect(within(g).getByTestId('ws-gehaeuse-hinweis')).toHaveTextContent('Ruhezone 2,1 Module');
    const knopf = within(g).getByRole('button', { name: 'Erneut erstellen' });
    fireEvent.click(knopf);
    await waitFor(() => expect(werkstattGehaeuseErneut).toHaveBeenCalledWith('edge-5t2dcy6'));
    expect(await within(g).findByTestId('ws-gehaeuse-erneut-angelegt')).toHaveTextContent('Eingereiht');
  });

  it('3MF: ohne Abnahme (noch kein Werkstatt-Lauf) sagt die Karte ehrlich, dass sie noch gebaut wird', async () => {
    werkstattBoxen.mockResolvedValue([{ ...box('edge-5t2dcy6'), abnahmen: [] }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const g = await screen.findByTestId('ws-gehaeuse');
    expect(within(g).getByTestId('ws-gehaeuse-hinweis')).toHaveTextContent('wird nach einem Werkstatt-Lauf ohne Fehler hier abgelegt');
    expect(within(g).queryByRole('button')).toBeNull();
  });

  it('3MF: mit hochgeladener Datei bietet die Karte GENAU sie zum Download an, mit Stand und Größe', async () => {
    werkstattBoxen.mockResolvedValue([{
      ...box('edge-5t2dcy6'),
      gehaeuse: { name: 'gehaeuse-edge-5t2dcy6.3mf', sha256: '0'.repeat(64), bytes: 4_700_000, hochgeladenAm: '2026-11-05T08:00:00Z' },
    }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const g = await screen.findByTestId('ws-gehaeuse');
    expect(within(g).queryByTestId('ws-gehaeuse-hinweis')).toBeNull();
    expect(within(g).getByRole('button', { name: 'Box-Druckdatei (3MF) laden' })).toBeInTheDocument();
    expect(within(g).getByTestId('ws-gehaeuse-stand')).toHaveTextContent('gehaeuse-edge-5t2dcy6.3mf');
    expect(within(g).getByTestId('ws-gehaeuse-stand')).toHaveTextContent('4,7');
  });

  it('Kunde: noch nicht eingerichtet zeigt den Link des QR-Codes zum Kopieren und den QR-Code', async () => {
    werkstattBoxen.mockResolvedValue([{ ...box('edge-5t2dcy6'), kunde: null }]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<BoxSeite box="edge-5t2dcy6" />);
    const k = await screen.findByTestId('ws-kunde');
    expect(k).toHaveTextContent('Noch nicht vom Kunden eingerichtet');
    expect(k).toHaveTextContent('privaten Fenster');
    expect(within(k).getByTestId('ws-kunde-link')).toHaveTextContent('https://portal.voltpilot.de/k/edge-5t2dcy6');
    expect(within(k).getByTestId('ws-kunde-qr')).toHaveAttribute('aria-label', 'QR-Code: https://portal.voltpilot.de/k/edge-5t2dcy6');
    expect(within(k).queryByRole('link')).toBeNull();
    fireEvent.click(within(k).getByRole('button', { name: 'Link kopieren' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://portal.voltpilot.de/k/edge-5t2dcy6'));
    expect(await within(k).findByText('Kopiert')).toBeInTheDocument();
  });

  it('Kunde: eingerichtet nennt Mandant und Anlage, ohne Knopf', async () => {
    werkstattBoxen.mockResolvedValue([{ ...box('edge-5t2dcy6'), kunde: { mandant: 'Familie Probe', anlage: 'Dach Süd', seit: '2026-11-03T08:00:00Z' } }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const k = await screen.findByTestId('ws-kunde');
    expect(k).toHaveTextContent('Vom Kunden eingerichtet: Familie Probe, Anlage Dach Süd');
    expect(screen.queryByTestId('ws-kunde-link')).toBeNull();
  });

  it('Kunde: ohne Angabe der API unbekannt, nie „nicht eingerichtet“', async () => {
    render(<BoxSeite box="edge-5t2dcy6" />);
    const k = await screen.findByTestId('ws-kunde');
    expect(k).toHaveTextContent('nicht bekannt');
    expect(screen.queryByTestId('ws-kunde-link')).toBeNull();
  });

  it('eine Box ohne Abnahme sagt, was fehlt, statt Werte zu erfinden', async () => {
    const b = box('edge-5t2dcy6');
    werkstattBoxen.mockResolvedValue([{ ...b, abnahmen: [] }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const e = await screen.findByTestId('ws-einrichtung');
    expect(within(e).getByTestId('ws-zeile-edge-light')).toHaveTextContent('–');
    expect(within(e).getByTestId('ws-zeile-host')).toHaveTextContent('–');
    expect(e).toHaveTextContent('Ohne Abnahme gibt es keinen geprüften Stand');
    expect(screen.getByTestId('ws-abnahme')).toHaveTextContent('Noch keine Abnahme.');
  });

  it('frühere Abnahmen stehen aufklappbar unter der neuesten', async () => {
    const b = box('edge-5t2dcy6');
    werkstattBoxen.mockResolvedValue([{ ...b, abnahmen: [b.abnahmen[0], { ...b.abnahmen[0], id: 'a0', fassung: 'edge-light-2026.10.6', quelle: 'hand' }] }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const f = await screen.findByTestId('ws-fruehere');
    expect(f).toHaveTextContent('Frühere Abnahmen (1)');
    expect(f).toHaveTextContent('edge-light-2026.10.6');
  });

  it('die Docker-Box hat keine Beschriftung und keine Druckdatei', async () => {
    const b = box('edge-5t2dcy6');
    werkstattBoxen.mockResolvedValue([{ ...b, boxArt: 'edge-app', abnahmen: [] }]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    expect(await screen.findByTestId('ws-einrichtung')).toHaveTextContent('Docker-Box');
    expect(screen.queryByTestId('ws-gehaeuse')).toBeNull();
    expect(screen.queryByTestId('ws-beschriftung')).toBeNull();
  });

  it('frühere Läufe desselben Geräts stehen aufklappbar auf der Seite der neuesten Kennung', async () => {
    werkstattBoxen.mockResolvedValue([
      box('edge-5t2dcy6'),
      { ...box('edge-alt0001'), abnahmen: [], abgeloestDurch: 'edge-5t2dcy6' },
      { ...box('edge-alt0002'), abnahmen: [], abgeloestDurch: 'edge-5t2dcy6' },
    ]);
    render(<BoxSeite box="edge-5t2dcy6" />);
    const frueher = await screen.findByTestId('ws-fruehere-laeufe');
    expect(frueher).toHaveTextContent('Frühere Läufe desselben Geräts (2)');
    expect(frueher).toHaveTextContent('edge-alt0001');
    expect(frueher).toHaveTextContent('edge-alt0002');
  });
});

describe('Werkstatt: eine Box löschen (Fehlversuch)', () => {
  const REF = 'edge-pmzasg2';
  const MIT = ['der Tunnel-Schlüssel (Adresse 10.10.16.3)', '1 Code des Werkstatt-Dienstes', 'der festgehaltene Geräteschlüssel'];
  const fehlversuch = () => ({ ...box(REF), lanNetz: null, abnahmen: [], inGebrauch: [] as string[], loeschtMit: MIT });
  const angehalten = () => ({ kennung: 'l1', freigabe: '2026-11-mango-1', boxArt: 'mango', zustand: 'angehalten' as const, schritt: 'probe',
    titel: 'Probe', grund: 'box_weg', beginn: '2026-11-04T16:00:00Z', ende: '2026-11-04T16:20:00Z', aktualisiertAm: '2026-11-04T16:20:00Z',
    stand: { ...(vektor.lauf as LaufStand), box: REF } });

  it('angehaltener Fehlversuch: „Löschen“, die Rückfrage nennt Referenz und was mitgeht, danach die Liste ohne die Box', async () => {
    werkstattBoxen.mockResolvedValueOnce([box('edge-5t2dcy6'), fehlversuch()]).mockResolvedValue([box('edge-5t2dcy6')]);
    werkstattDienst.mockResolvedValue(dienst({}, { laeufe: [angehalten()] as unknown as WerkstattDienst['laeufe'] }));
    werkstattBoxLoeschen.mockResolvedValue(undefined);
    render(<BoxSeite box={REF} />);
    const karte = await screen.findByTestId('ws-loeschen');
    expect(within(karte).getByRole('heading')).toHaveTextContent('Löschen');
    expect(within(karte).getByTestId('ws-loeschen-start')).toHaveTextContent(/^Löschen$/);
    expect(screen.queryByText(/Aus dem Register entfernen/)).toBeNull();
    expect(within(karte).queryByTestId('ws-loeschen-frage')).toBeNull();
    fireEvent.click(within(karte).getByTestId('ws-loeschen-start'));
    const frage = within(karte).getByTestId('ws-loeschen-frage');
    expect(frage).toHaveTextContent(`${REF} wirklich löschen?`);
    const mit = within(frage).getByTestId('ws-loeschen-mit');
    expect(within(mit).getAllByRole('listitem').map((li) => li.textContent)).toEqual(MIT);
    expect(frage).toHaveTextContent('Läufe und Einlösungen bleiben als Verlauf');
    expect(frage).toHaveTextContent('erst zurücksetzen');
    expect(frage).not.toHaveTextContent('arbeitet gerade mit ihr');
    expect(within(frage).getByTestId('ws-loeschen-ja')).toHaveTextContent(`${REF} löschen`);
    expect(werkstattBoxLoeschen).not.toHaveBeenCalled();
    fireEvent.click(within(frage).getByTestId('ws-loeschen-ja'));
    await waitFor(() => expect(werkstattBoxLoeschen).toHaveBeenCalledWith(REF));
    expect(await screen.findByTestId('box-geloescht')).toHaveTextContent(REF);
    expect(screen.queryByTestId('ws-detail')).toBeNull();
  });

  it('nur im Register: die Rückfrage sagt, dass nur der Eintrag geht; ein laufender Lauf wird genannt', async () => {
    werkstattBoxen.mockResolvedValue([{ ...fehlversuch(), loeschtMit: [] }]);
    werkstattDienst.mockResolvedValue(dienst({}, { laeufe: [{ ...angehalten(), zustand: 'laeuft', ende: null }] as unknown as WerkstattDienst['laeufe'] }));
    render(<BoxSeite box={REF} />);
    fireEvent.click(await screen.findByTestId('ws-loeschen-start'));
    const frage = screen.getByTestId('ws-loeschen-frage');
    expect(within(frage).getByTestId('ws-loeschen-mit')).toHaveTextContent('Mit ihr geht nur der Eintrag im Register.');
    expect(frage).toHaveTextContent('arbeitet gerade mit ihr');
    expect(frage).not.toHaveTextContent('erst zurücksetzen');
  });

  it('Abbrechen ruft nichts auf; ein 409 der API steht in der Rückfrage, die Seite bleibt', async () => {
    werkstattBoxen.mockResolvedValue([fehlversuch()]);
    werkstattBoxLoeschen.mockRejectedValue(new ApiError(409, `${REF} lässt sich nicht löschen: ein Kunde hat sie eingerichtet (Gerät).`));
    render(<BoxSeite box={REF} />);
    fireEvent.click(await screen.findByTestId('ws-loeschen-start'));
    fireEvent.click(screen.getByTestId('ws-loeschen-nein'));
    expect(screen.queryByTestId('ws-loeschen-frage')).toBeNull();
    expect(werkstattBoxLoeschen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ws-loeschen-start'));
    fireEvent.click(screen.getByTestId('ws-loeschen-ja'));
    expect(await screen.findByTestId('ws-loeschen-fehler')).toHaveTextContent('ein Kunde hat sie eingerichtet');
    expect(screen.getByTestId('ws-detail')).toBeInTheDocument();
  });

  it('keine Aktion, sobald die Box abgenommen oder gekoppelt ist oder die API nichts dazu sagt', async () => {
    const faelle = [
      { ...fehlversuch(), inGebrauch: ['für sie ist ein Zertifikat ausgestellt (Kopplung)'] },
      { ...fehlversuch(), inGebrauch: ['ein Kunde hat sie eingerichtet (Gerät)'] },
      { ...fehlversuch(), inGebrauch: undefined },
      { ...box(REF), inGebrauch: [], loeschtMit: [] },
    ];
    for (const b of faelle) {
      werkstattBoxen.mockResolvedValue([b]);
      const { unmount } = render(<BoxSeite box={REF} />);
      await screen.findByTestId('ws-detail');
      expect(screen.queryByTestId('ws-loeschen')).toBeNull();
      unmount();
    }
  });
});

describe('Werkstatt: Bildschirme an der Werkbank', () => {
  it('Start → Mango → Läuft: Jetzt-Karte, sechs Phasen mit Belegen, Software; kein „Weiter“-Knopf', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    render(<WerkstattPage />);
    expect(await screen.findByTestId('wsb')).toHaveAttribute('data-bildschirm', 'start');
    fireEvent.click(screen.getByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'laeuft');
    expect(screen.getByTestId('wsb-restzeit')).toHaveTextContent(/Noch ca\. \d+ Minuten/);
    const schritte = screen.getByTestId('wsb-schritte');
    expect(schritte.querySelectorAll('[data-phase]')).toHaveLength(6);
    // E3: jeder erledigte Schritt mit einer Zeile Beleg und seiner Dauer
    const erkennen = schritte.querySelector('[data-schritt="erkennen"]')!;
    expect(erkennen).toHaveAttribute('data-zustand', 'ok');
    expect(erkennen).toHaveTextContent('GL.iNet GL-MT300N-V2 · OpenWrt 25.12.5 ramips/mt76x8 · root-Passwort: leer');
    expect(erkennen).toHaveTextContent('0:12');
    expect(schritte.querySelector('[data-schritt="programm"]')).toHaveAttribute('data-zustand', 'lauf');
    const jetzt = screen.getByTestId('wsb-jetzt');
    expect(jetzt).toHaveTextContent('Edge Light einspielen');
    expect(jetzt).toHaveTextContent(/Schritt \d+ von 18/);
    expect(jetzt).toHaveTextContent('Frist 10 Min');
    expect(jetzt).toHaveTextContent('Danach: Einrichtungs-WLAN vorbereiten');
    // Software: Freigabe, OpenWrt mit Prüfsumme, Edge Light, vorher
    const sw = screen.getByTestId('wsb-software');
    expect(sw).toHaveTextContent('Freigabe 2026-11-mango-1');
    expect(within(sw).getByTestId('wsb-soft-openwrt')).toHaveTextContent('OpenWrt 25.12.5');
    expect(within(sw).getByTestId('wsb-soft-openwrt')).toHaveTextContent('sha256 0123…cdef');
    expect(within(sw).getByTestId('wsb-soft-openwrt')).toHaveTextContent('vorher: OpenWrt 25.12.5');
    expect(within(sw).getByTestId('wsb-soft-edge-light')).toHaveTextContent('Edge Light 2026.11.1');
    expect(within(sw).getByTestId('wsb-soft-edge-light')).toHaveTextContent('wird eingespielt');
    expect(within(sw).getByTestId('wsb-soft-edge-light')).toHaveTextContent('vorher: kein VoltPilot');
    expect(screen.queryByRole('button', { name: /Weiter/ })).toBeNull();
  });

  it('Fertig zeigt Referenz und QR-Code; „Nächste Box“ führt zum Anschließen', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(dienst({ zustand: 'fertig' }));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb-ref')).toHaveTextContent('EDGE-K7M2XQ3');
    expect(screen.getByTestId('wsb-qr')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wsb-naechste'));
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'anschliessen');
    expect(within(screen.getByTestId('wsb-warten')).getByText('Kabel steckt').closest('li')).toHaveAttribute('data-zustand', 'ok');
  });

  it('Problem sagt, was passiert ist und was zu tun ist; Technik nur eingeklappt', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(dienst({ zustand: 'angehalten', schritt: 'probe', grund: 'kein Handshake an wg_wartung' }));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    // Ein älterer Dienst ohne fall: die Seite bleibt bei „Hier hat etwas nicht geklappt“ und bietet kein „Nochmal“.
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-fall', 'schritt_gescheitert');
    expect(screen.getByTestId('wsb-fall-titel')).toHaveTextContent('Hier hat etwas nicht geklappt.');
    expect(screen.queryByTestId('wsb-knopf-nochmal')).toBeNull();
    expect(screen.getByTestId('wsb-knopf-zur-seite')).toBeInTheDocument();
    const details = screen.getByTestId('wsb-details');
    expect(details.tagName).toBe('DETAILS');
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('kein Handshake an wg_wartung');
  });

  it('der Startlader ist der eine Handgriff (M4)', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(dienst({ zustand: 'angehalten', schritt: 'openwrt', handgriff: 'Startlader (Handgriff M4): Mango vom Strom …' }));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'fall');
    expect(screen.getByTestId('wsb-bild')).toHaveAttribute('data-bild', 'startlader');
    expect(screen.getByTestId('wsb-knopf-abbild')).toHaveAttribute('href', 'https://downloads.openwrt.org/releases/25.12.5/targets/ramips/mt76x8/openwrt-25.12.5-ramips-mt76x8-glinet_gl-mt300n-v2-squashfs-sysupgrade.bin');
  });

  it('ohne Meldung des Dienstes: kein alter Stand, sondern was zu tun ist', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(dienst({}, { aktuell: false, alterSekunden: 300 }));
    render(<WerkstattPage />);
    expect(await screen.findByTestId('wsb-kein-dienst')).toBeInTheDocument();
    expect(screen.queryByTestId('wsb-mango')).toBeNull();
  });
});

/**
 * Die Ansicht, wie der Dienst sie am 04.11.2026 um 10:28–10:29Z meldete:
 * `TestAnsichtZustaende` (services/werkstatt-dienst/internal/dienst) erzeugt
 * sie aus dem Dienst selbst. Ein Lauf ohne erledigten Schritt kam dabei mit
 * `erledigt: null` an und brachte die Werkbank in die Fehlergrenze.
 */
const zustaende: Record<string, WerkstattAnsicht> = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../docs/contracts/werkstatt-ansicht-v1.zustaende.json'), 'utf8'),
);

/**
 * Die API hält je Lauf seinen letzten Stand (`DienstAnsichtService`): `laeufe` nennt die Zustände, deren Lauf zu dem
 * Zeitpunkt in der Liste stand (neueste zuerst).
 */
function ausZustand(name: string, laeufeAus: readonly string[]): WerkstattDienst {
  const ansicht = zustaende[name];
  const laeufe = laeufeAus.map((n) => {
    const s = zustaende[n].lauf as LaufStand;
    return {
      kennung: s.kennung, freigabe: s.freigabe, boxArt: s.box_art, zustand: s.zustand, schritt: s.schritt ?? null, titel: s.titel ?? null,
      grund: s.grund ?? null, beginn: s.beginn, ende: s.ende ?? null, aktualisiertAm: ansicht.zeit, stand: s,
    };
  });
  return { ansicht, gemeldetAm: new Date().toISOString(), dienstZeit: ansicht.zeit, alterSekunden: 2, aktuell: true, laeufe };
}

/** Welcher Bildschirm an der Werkbank zu welchem Zustand gehört. */
function erwarteterBildschirm(name: string): string {
  if (name.startsWith('laeuft_')) return 'laeuft';
  if (name.startsWith('wartet_')) return 'du';
  if (name.startsWith('angehalten_') || name === 'startet' || name === 'unterspannung') return 'fall';
  if (name === 'fertig') return 'fertig';
  return 'anschliessen';
}

/** Die Läufe, die zu dem Zustand in der Liste der API stehen: sein eigener und der angehaltene von 10:28:08Z. */
function laeufeZu(name: string): string[] {
  if (!zustaende[name].lauf) return [];
  return name === 'angehalten_beim_erkennen' ? [name] : [name, 'angehalten_beim_erkennen'];
}

describe('Werkstatt: Ansichten des Dienstes vom 04.11.2026', () => {
  const ABLAUF = Object.keys(zustaende).sort().map((n): [string, string[], string] => [n, laeufeZu(n), erwarteterBildschirm(n)]);

  it('die Datei trägt jeden Zustand eines Laufs', () => {
    expect(ABLAUF.map(([n]) => n)).toEqual(expect.arrayContaining([
      'ohne_kabel', 'mit_kabel', 'angehalten_beim_erkennen', 'laeuft_erkennen', 'laeuft_wiedererkennen', 'wartet_tunnel_adresse',
      'wartet_probe', 'angehalten_beim_neustart', 'angehalten_startlader', 'fertig',
      'startet', 'unterspannung', 'angehalten_gl_passwort', 'angehalten_halb_eigene', 'angehalten_passwort_fremd', 'angehalten_ssh_zu',
    ]));
    // jeder Schritt des echten Laufs ab Werk; ohne Portal-API kommt die Tunnel-Adresse aus dem Portal statt einloesen
    expect(ABLAUF.filter(([n]) => n.startsWith('laeuft_')).map(([n]) => n.slice('laeuft_'.length)).sort())
      .toEqual(SCHRITTE.filter((s) => s !== 'einloesen').slice().sort());
  });

  it.each(ABLAUF)('An der Werkbank: %s (Läufe %j) zeichnet den Bildschirm %s', async (name, laeufe, art) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(ausZustand(name, laeufe));
    const fehler = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.queryByText(FEHLER_IM_BEREICH)).toBeNull();
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', art);
    expect(fehler).not.toHaveBeenCalled();
    fehler.mockRestore();
  });

  it.each([
    ['angehalten_gl_passwort', 'Diese Mango hat schon jemand eingerichtet.', 'Reset-Knopf der Mango'],
    ['angehalten_halb_eigene', 'Diese Mango ist nur halb eingerichtet.', 'Reset-Knopf der Mango'],
    ['angehalten_passwort_fremd', 'Diese Mango gehört nicht zur Werkstatt.', 'Nicht zurücksetzen.'],
    ['angehalten_beim_erkennen', 'Die Brücke der Werkbank war kurz weg - nicht die Mango.', 'Raspberry Pi'],
    ['angehalten_ssh_zu', 'Die Mango lässt den Dienst nicht hinein.', 'aus der LAN-Buchse der Mango ziehen'],
  ])('Lösung aus dem Dienst: %s zeigt „%s“', async (name, titel, schritt) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(ausZustand(name, laeufeZu(name)));
    render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByText(titel)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(schritt)).length).toBeGreaterThan(0);
  });

  it('Startlader: Bild, Schritte und „Details für Technik“ sagen dasselbe - der Rechner statt des orangen Kabels in LAN, danach zurück', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(ausZustand('angehalten_ssh_zu', laeufeZu('angehalten_ssh_zu')));
    render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb-bild')).toHaveTextContent('Rechner in LAN statt orangem Kabel');
    const seite = screen.getByTestId('wsb');
    expect(seite).toHaveTextContent('Das orange Kabel aus der LAN-Buchse der Mango ziehen. Dort den Rechner per Kabel anstecken.');
    expect(seite).toHaveTextContent('Danach das orange Kabel wieder in die LAN-Buchse der Mango stecken.');
    expect(seite).not.toHaveTextContent('Das orange Kabel bleibt stecken.');
    expect(screen.getByTestId('wsb-details')).toHaveTextContent('aus der LAN-Buchse der Mango ziehen und dort den Rechner per Kabel anstecken');
    expect(screen.getByTestId('wsb-details')).toHaveTextContent('Danach das orange Kabel wieder in die LAN-Buchse');
  });

  it.each([
    ['startet', 'Die Mango startet noch.'],
    ['unterspannung', 'Die Brücke hat zu wenig Strom.'],
  ])('Fall am Anschluss: %s zeigt „%s“', async (name, titel) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(ausZustand(name, laeufeZu(name)));
    render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb-fall-titel')).toHaveTextContent(titel);
  });

  it('Läuft-Anzeige „Brücke hat zu wenig Strom“: der wiederholte Check läuft sichtbar, statt leer offen zu stehen, und zählt sein Lebenszeichen mit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(zustaende.unterspannung.werkbank.status_zeit!));
      window.location.hash = '#/werkstatt?werkbank=1';
      werkstattDienst.mockResolvedValue(ausZustand('unterspannung', laeufeZu('unterspannung')));
      render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
      fireEvent.click(await screen.findByTestId('wsb-mango'));
      expect(screen.getByTestId('wsb-fall-banner')).toHaveTextContent('Einmal kurz du.');
      expect(screen.getByTestId('wsb-fall-banner')).toHaveTextContent('Danach macht der Dienst weiter.');

      const live = screen.getByTestId('wsb-live');
      const zeilen = within(live).getAllByRole('listitem');
      expect(zeilen).toHaveLength(2);
      expect(zeilen[0]).toHaveTextContent('Brücke antwortet');
      expect(zeilen[0]).toHaveAttribute('data-zustand', 'ok');
      // der frühere leere graue Kreis ist jetzt ein laufender Punkt mit Satz und Lebenszeichen - kein technischer Begriff.
      expect(zeilen[1]).toHaveAttribute('data-zustand', 'lauf');
      expect(zeilen[1]).toHaveTextContent('Der Dienst fragt alle 10 Sekunden wieder');
      expect(zeilen[1]).toHaveTextContent(/Strom/);
      expect(zeilen[1].textContent).not.toMatch(/bruecke_unterspannung/);
      const seit1 = within(zeilen[1]).getByTestId('wsb-live-seit').textContent;
      expect(seit1).toMatch(/^zuletzt geprüft vor \d+(:\d\d)? s?$/);

      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      const seit2 = within(screen.getByTestId('wsb-live')).getAllByRole('listitem')[1].querySelector('[data-testid="wsb-live-seit"]')!.textContent;
      expect(seit2).not.toBe(seit1);
    } finally {
      vi.useRealTimers();
    }
  });

  /** So meldete der Dienst bis 724ebdde9 einen Lauf ohne erledigten Schritt; die API hält solche Stände je Lauf fest. */
  function mitNull(name: string, laeufe: string[]): WerkstattDienst {
    const d = ausZustand(name, laeufe);
    const ohne = (s: LaufStand): LaufStand => (s.erledigt.length === 0 ? ({ ...s, erledigt: null } as unknown as LaufStand) : s);
    return { ...d, ansicht: d.ansicht && { ...d.ansicht, lauf: d.ansicht.lauf && ohne(d.ansicht.lauf) }, laeufe: d.laeufe.map((l) => ({ ...l, stand: ohne(l.stand) })) };
  }

  it.each([
    ['angehalten_beim_erkennen', 'fall'],
    ['laeuft_erkennen', 'laeuft'],
  ])('ein gespeicherter Stand mit erledigt: null (Dienst bis 724ebdde9): %s zeichnet %s', async (name, art) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(mitNull(name, laeufeZu(name)));
    const fehler = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Fehlergrenze><WerkstattPage /></Fehlergrenze>);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.queryByText(FEHLER_IM_BEREICH)).toBeNull();
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', art);
    expect(fehler).not.toHaveBeenCalled();
    fehler.mockRestore();
  });

  it.each(ABLAUF)('Übersicht am Rechner mit gewählter Box: %s (Läufe %j)', async (name, laeufe) => {
    werkstattDienst.mockResolvedValue(ausZustand(name, laeufe));
    const fehler = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Fehlergrenze><BoxSeite box="edge-5t2dcy6" /></Fehlergrenze>);
    expect(await screen.findByTestId('ws-detail')).toBeInTheDocument();
    expect(screen.queryByText(FEHLER_IM_BEREICH)).toBeNull();
    expect(fehler).not.toHaveBeenCalled();
    fehler.mockRestore();
  });
});

/**
 * Die Fälle aus dem Vertrag (docs/contracts/werkstatt-ansicht-v1.md, „Fälle“): je Code eine Seite mit Titel und
 * Schritten aus `loesung`, der Art (warten / einmal kurz du / zur Seite) und genau den Knöpfen des Konzepts. Kein
 * Knopf löscht etwas an einer Box; den Reset nennt die Seite nur bei gl_passwort und halb_eigene.
 */
const vertrag = readFileSync(resolve(__dirname, '../../../../../docs/contracts/werkstatt-ansicht-v1.md'), 'utf8');
function vertragsFaelle(ueberschrift: string): { code: string; selbst: boolean; zurSeite: boolean }[] {
  const teil = vertrag.slice(vertrag.indexOf(ueberschrift));
  const tabelle = teil.slice(teil.indexOf('| Code'), teil.indexOf('\n\n', teil.indexOf('| Code')));
  return tabelle.split('\n').filter((z) => z.startsWith('| `')).map((z) => {
    const sp = z.split('|').map((x) => x.trim());
    const code = sp[1].replace(/`/g, '');
    return ueberschrift.startsWith('**Fälle am')
      ? { code, selbst: sp[3] === 'ja', zurSeite: false }
      : { code, selbst: sp[4] === 'ja', zurSeite: sp[5] === 'ja' };
  });
}
const AM_ANSCHLUSS = vertragsFaelle('**Fälle am Anschluss**');
const IM_LAUF = vertragsFaelle('**Fälle eines Laufs**');
/** Die Fälle, für die der Dienst „Nochmal“ anbietet (services/werkstatt-dienst/internal/faelle, Nochmal). */
const NOCHMAL = new Set(['kein_internet', 'uebertragung', 'bruecke_weg', 'box_weg', 'zwei_geraete', 'dienst_neu_gestartet', 'schritt_gescheitert', 'nicht_nachweisbar']);
const LAUF_KNOEPFE: Record<string, string[]> = {
  gl_passwort: ['zur-seite'], halb_eigene: ['zur-seite'],
  ssh_zu: ['abbild', 'zur-seite'], abbild_abgelehnt: ['abbild', 'zur-seite'], openwrt_fassung: ['abbild', 'zur-seite'],
  passwort_fremd: ['zur-seite'], falsches_geraet: ['zur-seite'], schon_edge_light: ['zur-seite'], nicht_update_bereit: ['zur-seite'],
  box_in_gebrauch: ['zur-seite', 'box-oeffnen'], fassung_nicht_bereit: ['freigabe-ansehen', 'zur-seite'],
  einloesen_abgewiesen: ['freigabe-ansehen', 'zur-seite'], nicht_nachweisbar: ['nochmal', 'zur-seite'],
};
const ANSCHLUSS_KNOEPFE: Record<string, string[]> = { nicht_freigegeben: ['werkstatt'], eingerichtet: ['register'] };

function knoepfeAufDerSeite(): string[] {
  const k = screen.queryByTestId('wsb-knoepfe');
  return k ? [...k.querySelectorAll('[data-testid^="wsb-knopf-"]')].map((e) => e.getAttribute('data-testid')!.replace('wsb-knopf-', '')) : [];
}

describe('Werkstatt: eine Seite je Fall-Code', () => {
  it('der Vertrag nennt 29 Fälle (zwei_geraete an beiden Stellen)', () => {
    expect(AM_ANSCHLUSS.length + IM_LAUF.length).toBe(29);
  });

  it.each(IM_LAUF)('Lauf hält mit $code: Titel, Schritte, Art und Knöpfe', async ({ code, selbst, zurSeite }) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    const loesung = { titel: `Titel ${code}.`, schritte: [`Erster Handgriff ${code}.`, `Zweiter Handgriff ${code}.`], selbst, zur_seite: zurSeite };
    werkstattDienst.mockResolvedValue(dienst({ zustand: 'angehalten', schritt: 'erkennen', erledigt: [], fall: code, loesung,
      grund: `Grund ${code}`, nochmal_moeglich: NOCHMAL.has(code) }));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-fall', code);
    expect(screen.getByTestId('wsb-fall-titel')).toHaveTextContent(`Titel ${code}.`);
    expect(screen.getByTestId('wsb-fall-was').textContent!.length).toBeGreaterThan(20);
    expect(screen.getByTestId('wsb-loesung')).toHaveTextContent(`Erster Handgriff ${code}.`);
    expect(screen.getByTestId('wsb-loesung')).toHaveTextContent(`Zweiter Handgriff ${code}.`);
    expect(screen.getByTestId('wsb-fall-banner')).toHaveAttribute('data-art', zurSeite ? 'seite' : 'hand');
    expect(screen.getByTestId('wsb-selbst')).toHaveAttribute('data-selbst', selbst ? 'ja' : 'nein');
    expect(screen.getByTestId('wsb-fall-code')).toHaveTextContent(code);
    expect(knoepfeAufDerSeite()).toEqual(LAUF_KNOEPFE[code] ?? ['nochmal', 'zur-seite']);
    const bild = screen.queryByTestId('wsb-bild')?.getAttribute('data-bild') ?? null;
    expect(bild === 'reset').toBe(code === 'gl_passwort' || code === 'halb_eigene');
    expect(screen.getByTestId('wsb-knoepfe')).not.toHaveTextContent(/lösch|zurücksetz|Reset/i);
  });

  it.each(AM_ANSCHLUSS)('am Anschluss $code: Titel, Schritte, Art und Knöpfe', async ({ code, selbst }) => {
    window.location.hash = '#/werkstatt?werkbank=1';
    const loesung = { titel: `Titel ${code}.`, schritte: [`Handgriff ${code}.`], selbst, zur_seite: false };
    werkstattDienst.mockResolvedValue({ ...dienst(null), ansicht: { ...vektor, lauf: null, anschluss_fall: code, anschluss_loesung: loesung } });
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    if (code === 'kein_kabel' || code === 'keine_box') {
      // Diese beiden zeigt „Mango anschließen“ mit seiner Liste und dem Bild.
      expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'anschliessen');
      return;
    }
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-fall', code);
    if (code === 'nicht_freigegeben') {
      // Den Text eines älteren Dienstes („Ein Admin gibt die Werkstatt frei“) ersetzt das Portal: es gibt nichts freizugeben.
      expect(screen.getByTestId('wsb-fall-titel')).toHaveTextContent('Die Werkstatt richtet gerade keine Box ein.');
      expect(screen.getByTestId('wsb-loesung')).toHaveTextContent('angehalten, keine passende Fassung oder die Tagesgrenze');
      expect(screen.getByTestId('wsb-loesung')).not.toHaveTextContent(/frei/);
    } else {
      expect(screen.getByTestId('wsb-fall-titel')).toHaveTextContent(`Titel ${code}.`);
      expect(screen.getByTestId('wsb-loesung')).toHaveTextContent(`Handgriff ${code}.`);
    }
    expect(screen.getByTestId('wsb-fall-banner')).toHaveAttribute('data-art', code === 'startet' ? 'warten' : code === 'eingerichtet' ? 'seite' : 'hand');
    expect(knoepfeAufDerSeite()).toEqual(ANSCHLUSS_KNOEPFE[code] ?? []);
    expect(screen.queryByTestId('wsb-bild')?.getAttribute('data-bild') ?? null).not.toBe('reset');
  });
});

describe('Werkstatt: Nochmal versuchen und zur Seite legen', () => {
  const angehalten = () => dienst({ zustand: 'angehalten', schritt: 'openwrt', erledigt: ['erkennen', 'fassungen'], fall: 'box_weg',
    loesung: { titel: 'Die Mango war während des Laufs weg.', schritte: ['Strom und Kabel der Mango prüfen.'], selbst: true, zur_seite: false },
    nochmal_moeglich: true, grund: 'dial tcp 192.168.1.1:22: i/o timeout' });

  it('„Nochmal versuchen“ sendet den Auftrag für genau diesen Lauf und sagt, wann der Dienst ihn abholt', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(angehalten());
    werkstattNochmal.mockResolvedValue({ id: 'a1', art: 'nochmal', lauf: vektor.lauf!.kennung, erteiltAm: vektor.zeit });
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    fireEvent.click(screen.getByTestId('wsb-knopf-nochmal'));
    expect(await screen.findByTestId('wsb-nochmal-gesendet')).toHaveTextContent('nächsten Meldung');
    expect(werkstattNochmal).toHaveBeenCalledWith(vektor.lauf!.kennung);
  });

  it('nimmt der Dienst den Auftrag an (nochmal_seit), steht das da statt des Knopfs; ein 409 steht an den Knöpfen', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(angehalten());
    werkstattNochmal.mockRejectedValue(new ApiError(409, 'Dieser Lauf ist nicht mehr der letzte des Dienstes.'));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    fireEvent.click(screen.getByTestId('wsb-knopf-nochmal'));
    expect(await screen.findByTestId('wsb-knopf-fehler')).toHaveTextContent('nicht mehr der letzte');
    const d = angehalten();
    werkstattDienst.mockResolvedValue({ ...d, ansicht: { ...d.ansicht!, lauf: { ...d.ansicht!.lauf!, nochmal_seit: vektor.zeit } } });
    cleanup();
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb-nochmal-laeuft')).toHaveTextContent('Der Dienst versucht es noch einmal.');
    expect(screen.queryByTestId('wsb-knopf-nochmal')).toBeNull();
  });

  it('„Box zur Seite legen“ speichert in der API; die Übersicht listet die Box mit Fall, Lösung und Grund', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue({ ...angehalten(), zurSeite: [] });
    werkstattZurSeite.mockResolvedValue({});
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    fireEvent.click(screen.getByTestId('wsb-knopf-zur-seite'));
    await waitFor(() => expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'anschliessen'));
    expect(werkstattZurSeite).toHaveBeenCalledWith(vektor.lauf!.kennung);

    cleanup();
    window.location.hash = '#/werkstatt';
    werkstattDienst.mockResolvedValue({ ...dienst({}), zurSeite: [{ id: 'z1', lauf: 'l1', box: 'edge-k7m2xq3', fall: 'box_weg',
      loesungTitel: 'Die Mango war während des Laufs weg.', schritt: 'openwrt', grund: 'i/o timeout', gelegtAm: vektor.zeit, gelegtVon: 'alex' }] });
    render(<WerkstattPage />);
    const liste = await screen.findByTestId('ws-zur-seite');
    expect(liste).toHaveTextContent('edge-k7m2xq3');
    expect(liste).toHaveTextContent('Die Mango war während des Laufs weg.');
    expect(liste).toHaveTextContent('box_weg');
    expect(liste).toHaveTextContent('i/o timeout');
    // Klartext vorn: der Schritt mit seinem Namen; die Rohwörter stehen eingeklappt „für die Technik“.
    expect(liste).toHaveTextContent('Beim Schritt „OpenWrt aufspielen“');
    expect(within(liste).getByText('box_weg').closest('details')).not.toHaveAttribute('open');
  });

  it('eine API vor der Lauf-Seite (kein zurSeite): keine Liste; scheitert das Speichern, liegt die Box trotzdem weg', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(angehalten());
    werkstattZurSeite.mockRejectedValue(new ApiError(404, 'Not Found'));
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    fireEvent.click(screen.getByTestId('wsb-knopf-zur-seite'));
    expect(await screen.findByTestId('wsb-hinweis')).toHaveTextContent('nicht gespeichert');
    expect(screen.getByTestId('wsb')).toHaveAttribute('data-bildschirm', 'anschliessen');
    cleanup();
    window.location.hash = '#/werkstatt';
    render(<WerkstattPage />);
    await screen.findByTestId('ws-bruecke');
    expect(screen.queryByTestId('ws-zur-seite')).toBeNull();
  });

  it('Fertig nennt zwölf Prüfungen und zeigt, was jetzt auf der Box ist; ein neueres Release nur als Hinweis', async () => {
    window.location.hash = '#/werkstatt?werkbank=1';
    werkstattDienst.mockResolvedValue(dienst({ zustand: 'fertig', ende: '2026-11-02T10:22:00Z' }));
    // Die Box-Art ist das Wort der API (EdgeUpdatesDto.ReleaseDto.boxArt: docker | light).
    edgeUpdates.mockResolvedValue({ releases: [{ releaseSeq: 9, version: '2026.11.3', signed: true, boxArt: 'light' },
      { releaseSeq: 10, version: '2026.12.0', signed: false, boxArt: 'light' }] });
    render(<WerkstattPage />);
    fireEvent.click(await screen.findByTestId('wsb-mango'));
    expect(screen.getByTestId('wsb-fertig')).toHaveTextContent('Alle zwölf Prüfungen bestanden · 17 Min');
    const sw = screen.getByTestId('wsb-software');
    expect(sw).toHaveTextContent('Auf dieser Box');
    expect(within(sw).getByTestId('wsb-soft-edge-light')).toHaveTextContent('✓ update-bereit');
    expect(await within(sw).findByTestId('wsb-soft-neuer')).toHaveTextContent('Neuer erschienen: Edge Light 2026.11.3');
  });
});

/** UI-Runde Admin: die Spalte „Seit“ nennt den Tag, sobald es nicht heute ist. */
describe('Werkstatt-Boxen: „Seit“ mit Tag', () => {
  it('zeigt heute die Uhrzeit und für einen früheren Tag Tag und Uhrzeit', async () => {
    const { zeitpunkt } = await import('../../adminFernwartung');
    const jetzt = new Date('2026-11-06T00:30:00+01:00');
    expect(zeitpunkt('2026-11-06T00:10:00+01:00', jetzt)).toBe('00:10');
    expect(zeitpunkt('2026-11-05T05:06:00+01:00', jetzt)).toBe('05.11., 05:06');
  });
});
