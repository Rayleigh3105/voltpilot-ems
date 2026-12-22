import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';

const fernwartung = vi.fn();
const fernwartungBoxen = vi.fn();
const fernwartungTechniker = vi.fn();
const fernwartungProtokoll = vi.fn();
const werkstattBoxen = vi.fn();
const fernwartungFensterOeffnen = vi.fn();
const fernwartungFensterSchliessen = vi.fn();
const fernwartungSchluessel = vi.fn();
const fernwartungBoxSperren = vi.fn();
const fernwartungTechnikerLoeschen = vi.fn();
const fernwartungTechnikerEntsperren = vi.fn();
const fernwartungTechnikerAnlegen = vi.fn();
const fernwartungTechnikerSshSetzen = vi.fn();
const fernwartungTechnikerSshEntfernen = vi.fn();

vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    fernwartung: () => fernwartung(),
    fernwartungBoxen: () => fernwartungBoxen(),
    fernwartungTechniker: () => fernwartungTechniker(),
    fernwartungProtokoll: (f: unknown) => fernwartungProtokoll(f),
    werkstattBoxen: () => werkstattBoxen(),
    fernwartungFensterOeffnen: (i: unknown) => fernwartungFensterOeffnen(i),
    fernwartungFensterSchliessen: (id: string) => fernwartungFensterSchliessen(id),
    fernwartungSchluessel: (ref: string, i: unknown) => fernwartungSchluessel(ref, i),
    fernwartungBoxSperren: (ref: string) => fernwartungBoxSperren(ref),
    fernwartungTechnikerLoeschen: (id: string) => fernwartungTechnikerLoeschen(id),
    fernwartungTechnikerEntsperren: (id: string) => fernwartungTechnikerEntsperren(id),
    fernwartungTechnikerAnlegen: (i: unknown) => fernwartungTechnikerAnlegen(i),
    fernwartungTechnikerSshSetzen: (id: string, k: string) => fernwartungTechnikerSshSetzen(id, k),
    fernwartungTechnikerSshEntfernen: (id: string) => fernwartungTechnikerSshEntfernen(id),
  },
}));

const { FernwartungPage } = await import('./FernwartungPage');

/** Eine Zugangs-Zeile öffnet ein Fenster mit den Handlungen; der Knopf liegt darin, nicht in der Zeile. */
async function zugangKnopf(zeile: HTMLElement, name: string): Promise<HTMLElement> {
  fireEvent.click(zeile);
  return within(await screen.findByTestId('fw-zugang')).getByRole('button', { name });
}

const server = {
  endpunkt: 'wartung.voltpilot.de',
  port: 51820,
  publicKey: 'LnLMuBG+dDEeaEKlQrdTlPifX2fk0hOaB/NFc/BudjE=',
  eingerichtet: true,
  boxNetz: '10.10.16.0/20',
  technikerNetz: '10.10.32.0/24',
  boxServerAdresse: '10.10.16.1',
  technikerServerAdresse: '10.10.32.1',
};

function uebersicht(over: Record<string, unknown> = {}) {
  return {
    server,
    maxFensterMinuten: 1440,
    abrufe: [{ dienst: 'voltpilot-tunnel-dienst', zuletztAm: new Date().toISOString(), peers: 3, fenster: 0 }],
    boxenAktiv: 2,
    boxenGesperrt: 0,
    technikerAktiv: 1,
    technikerGesperrt: 0,
    fensterOffen: 0,
    fensterGeplant: 0,
    stand: new Date().toISOString(),
    ...over,
  };
}

function box(over: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    edgeRef: 'edge-zay5sdd',
    publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=',
    publicKeyKurz: 'jUg9DePF…5HiEM=',
    adresse: '10.10.16.2',
    status: 'aktiv',
    notiz: null,
    angelegtAm: '2026-10-07T10:00:00Z',
    geaendertAm: '2026-10-07T10:00:00Z',
    siteId: 's1',
    siteName: 'Dirolf',
    tenantId: 'k1',
    tenantName: 'Familie Dirolf',
    laufendeFenster: [],
    ...over,
  };
}

const max = {
  id: 't1',
  name: 'Max (Laptop)',
  publicKey: 'FY4LLXFaOvh8LPZu/gA4AeS2WJjXkuOUPB4hlxBI8/Y=',
  publicKeyKurz: 'FY4LLXFa…BI8/Y=',
  adresse: '10.10.32.2',
  status: 'aktiv',
  notiz: null,
  angelegtAm: '2026-10-07T10:00:00Z',
  geaendertAm: '2026-10-07T10:00:00Z',
  sshPublicKey: null as string | null,
  sshFingerabdruck: null as string | null,
  sshBits: null as number | null,
};

/** Ein öffentlicher RSA-Schlüssel mit 2048 Bit aus Zahlen statt aus einem Schlüsselpaar. */
function rsaZeile(): string {
  const feld = (b: Buffer) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    return Buffer.concat([l, b]);
  };
  const n = Buffer.alloc(257);
  n[1] = 0x80;
  n[256] = 1;
  return `ssh-rsa ${Buffer.concat([feld(Buffer.from('ssh-rsa')), feld(Buffer.from([1, 0, 1])), feld(n)]).toString('base64')}`;
}

const FINGERABDRUCK = 'SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc';
const maxMitSsh = { ...max, sshPublicKey: rsaZeile(), sshFingerabdruck: FINGERABDRUCK, sshBits: 3072 };

function offenesFenster(over: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    edgeRef: 'edge-zay5sdd',
    technikerId: 't1',
    technikerName: 'Max (Laptop)',
    grund: 'Update auf Stufe 2',
    beginn: new Date(Date.now() - 60_000).toISOString(),
    ende: new Date(Date.now() + 3_600_000).toISOString(),
    wirksamesEnde: new Date(Date.now() + 3_600_000).toISOString(),
    zustand: 'offen',
    geoeffnetAm: new Date().toISOString(),
    geoeffnetVon: 'admin',
    geschlossenAm: null,
    geschlossenVon: null,
    ...over,
  };
}

describe('FernwartungPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '#/fernwartung';
    fernwartung.mockResolvedValue(uebersicht());
    fernwartungBoxen.mockResolvedValue([
      box(),
      box({ id: 'b2', edgeRef: 'edge-k7m2xq3', adresse: '10.10.16.3', status: 'gesperrt', siteName: null, tenantName: null }),
    ]);
    fernwartungTechniker.mockResolvedValue([max]);
    werkstattBoxen.mockResolvedValue([]);
    fernwartungProtokoll.mockResolvedValue([
      {
        id: 'p1',
        zeit: new Date().toISOString(),
        akteur: 'admin',
        aktion: 'fenster_geoeffnet',
        edgeRef: 'edge-zay5sdd',
        technikerId: 't1',
        technikerName: 'Max (Laptop)',
        fensterId: 'f1',
        details: { dauerMinuten: '60', grund: 'Update auf Stufe 2' },
      },
    ]);
    fernwartungFensterOeffnen.mockResolvedValue({});
  });

  it('trennt Soll, Abruf und Unbekanntes und nennt den Kunden-Bezug', async () => {
    render(<FernwartungPage />);
    await screen.findByTestId('fw-boxen');
    expect(screen.getByTestId('fw-server')).toHaveTextContent('wartung.voltpilot.de:51820');
    expect(screen.getByTestId('fw-dienst')).toHaveTextContent('Tunnel-Dienst holt ab');
    // Der Dienst holt ab, hat aber nie gemeldet: das steht da, statt „nicht verbunden".
    expect(screen.getByTestId('fw-rueckmeldung')).toHaveTextContent('Tunnel-Dienst meldet keinen Zustand');
    expect(screen.getByTestId('fw-rueckmeldung')).toHaveTextContent(/ist deshalb nicht bekannt/);
    expect(screen.getByText(/sieht die einzelnen Fenster nicht/)).toBeInTheDocument();

    // Die Box beim Kunden steht in der Tabelle mit Kunde und Anlage; die ohne Kunden gesperrt darunter.
    const boxen = screen.getByTestId('fw-boxen');
    expect(within(boxen).getByText('Familie Dirolf')).toBeInTheDocument();
    expect(within(boxen).getByText('Dirolf')).toBeInTheDocument();
    expect(within(boxen).queryByText('edge-k7m2xq3')).toBeNull();
    expect(within(screen.getByTestId('fw-rest')).getByText('Gesperrt')).toBeInTheDocument();
    expect(within(screen.getByTestId('fw-protokoll')).getByText('1 Stunde · Grund: Update auf Stufe 2')).toBeInTheDocument();
  });

  it('ein gestörter Wartungszugang steht oben als Warnung und seine Box zuerst', async () => {
    const seit = new Date(Date.now() - 20 * 3_600_000).toISOString();
    fernwartungBoxen.mockResolvedValue([
      box(),
      box({
        id: 'b3', edgeRef: 'edge-cyhchfr', adresse: '10.10.16.5', siteName: 'Seegmüller', tenantName: 'Kunde S',
        rueckmeldung: { gemeldetAm: new Date().toISOString(), verbundenSeit: seit, zuletztGefragtUm: seit },
        wartung: { zustand: 'gestoert', seit, seitMindestens: false, ursachen: ['fragt_nicht_mehr'], boxGrund: null, boxAntwortAm: null },
      }),
    ]);
    render(<FernwartungPage />);
    const boxen = await screen.findByTestId('fw-boxen');
    const lage = screen.getByTestId('fw-wartung-gestoert');
    expect(lage).toHaveClass('vp-fw-lage-warn');
    expect(lage).toHaveTextContent('Wartungszugang einer Box gestört');
    expect(lage).toHaveTextContent(/^Wartungszugang einer Box gestörtedge-cyhchfr seit /);
    // Die gestörte Box steht vor der gesunden, obwohl ihre Adresse größer ist.
    const zeilen = within(boxen).getAllByRole('row').slice(1);
    expect(zeilen.map((z) => z.getAttribute('data-fall'))).toEqual(['gestoert', 'unbekannt']);
    expect(zeilen[0]).toHaveTextContent(/Wartungszugang gestört/);
  });

  it('ohne gestörte Box gibt es keine Warnzeile', async () => {
    render(<FernwartungPage />);
    await screen.findByTestId('fw-boxen');
    expect(screen.queryByTestId('fw-wartung-gestoert')).not.toBeInTheDocument();
  });

  it('eine Zeile führt in die Geräteakte, Reiter Fernwartung, mit der Herkunft Fernwartung', async () => {
    render(<FernwartungPage />);
    const boxen = await screen.findByTestId('fw-boxen');
    fireEvent.click(within(boxen).getByText('edge-zay5sdd'));
    expect(window.location.hash).toBe('#/plattform/geraete/edge-zay5sdd/fernwartung?von=fernwartung');
  });

  it('die Zeile trägt nur „Schließen“: Fenster öffnen, Sperren und Protokoll der Box stehen in der Akte', async () => {
    fernwartungBoxen.mockResolvedValue([box({ laufendeFenster: [offenesFenster()] })]);
    render(<FernwartungPage />);
    const boxen = await screen.findByTestId('fw-boxen');
    expect(within(boxen).getByText('offen')).toBeInTheDocument();
    expect(within(boxen).queryByRole('button', { name: 'Fenster öffnen' })).toBeNull();
    expect(within(boxen).queryByRole('button', { name: 'Sperren' })).toBeNull();
    expect(within(boxen).queryByRole('button', { name: 'Protokoll' })).toBeNull();
    expect(within(boxen).queryByTestId('fw-anmeldung')).toBeNull();
  });

  it('„Schließen“ an einer Zeile mit offenem Fenster fragt erst nach und öffnet nicht die Akte', async () => {
    fernwartungBoxen.mockResolvedValue([box({ laufendeFenster: [offenesFenster({ id: 'f9' })] })]);
    fernwartungFensterSchliessen.mockResolvedValue({});
    window.location.hash = '#/fernwartung';
    render(<FernwartungPage />);
    const boxen = await screen.findByTestId('fw-boxen');
    fireEvent.click(within(boxen).getByRole('button', { name: 'Fenster von edge-zay5sdd schließen' }));
    const frage = await screen.findByRole('dialog');
    expect(frage).toHaveTextContent('Fenster jetzt schließen?');
    expect(fernwartungFensterSchliessen).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/fernwartung');
    fireEvent.click(within(frage).getAllByRole('button', { name: 'Schließen' }).at(-1)!);
    await waitFor(() => expect(fernwartungFensterSchliessen).toHaveBeenCalledWith('f9'));
  });

  it('offene Fenster stehen oben, auch vor einer gestörten Box', async () => {
    fernwartungBoxen.mockResolvedValue([
      box({ id: 'b1', edgeRef: 'edge-aaa1111', adresse: '10.10.16.2' }),
      box({ id: 'b2', edgeRef: 'edge-bbb2222', adresse: '10.10.16.9', laufendeFenster: [offenesFenster({ edgeRef: 'edge-bbb2222' })] }),
    ]);
    render(<FernwartungPage />);
    const boxen = await screen.findByTestId('fw-boxen');
    expect(within(boxen).getAllByRole('row').slice(1).map((r) => r.getAttribute('data-box'))).toEqual(['edge-bbb2222', 'edge-aaa1111']);
  });

  it('ein anderer Schlüssel verlangt die ausdrückliche Tausch-Markierung', async () => {
    fernwartungSchluessel
      .mockRejectedValueOnce(
        new ApiError(409, 'Für edge-zay5sdd ist bereits ein anderer Schlüssel hinterlegt (jUg9DePF…5HiEM=). Ein Tausch muss ausdrücklich als Schlüsseltausch markiert werden.'),
      )
      .mockResolvedValueOnce({ ergebnis: 'getauscht', box: box(), server });
    render(<FernwartungPage />);
    await screen.findByTestId('fw-boxen');
    fireEvent.click(screen.getByRole('button', { name: 'Tunnel-Schlüssel hinterlegen' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Box-Referenz/), { target: { value: 'EDGE-ZAY5SDD' } });
    fireEvent.change(within(dialog).getByLabelText(/Öffentlicher WireGuard-Schlüssel/), {
      target: { value: 'SBsk0U9z6BgB/U8nb+L9PdK/46p7mBvWRQe8I0Vg3C0=' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hinterlegen' }));
    expect(await within(dialog).findByTestId('fw-tausch')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Hinterlegen' })).toBeDisabled();

    fireEvent.click(within(dialog).getByLabelText(/Ja, Schlüssel tauschen/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hinterlegen' }));
    expect(await within(dialog).findByTestId('fw-schluessel-ergebnis')).toHaveTextContent('Schlüssel getauscht');
    expect(fernwartungSchluessel).toHaveBeenLastCalledWith('edge-zay5sdd', {
      publicKey: 'SBsk0U9z6BgB/U8nb+L9PdK/46p7mBvWRQe8I0Vg3C0=',
      schluesselTausch: true,
      notiz: null,
    });
    expect(within(dialog).getByText(/service-tunnel\.sh root@<box> 10\.10\.16\.2 51820/)).toBeInTheDocument();
  });

  describe('Techniker-Zugang löschen', () => {
    // Der Fall des Kapitäns: derselbe Name zweimal, der alte gesperrt.
    const alt = {
      ...max,
      id: 't0',
      publicKey: 'Pgf4aS+67rz4HdSHuy8KKgm5e/UP3xnrMWJskXaZB9c=',
      publicKeyKurz: 'Pgf4aS+6…ZB9c=',
      adresse: '10.10.32.3',
      status: 'gesperrt',
    };

    function zeile(tabelle: HTMLElement, adresse: string): HTMLElement {
      return within(tabelle).getByText(adresse).closest('tr') as HTMLElement;
    }

    beforeEach(() => {
      fernwartungTechniker.mockResolvedValue([max, alt]);
      fernwartungTechnikerLoeschen.mockResolvedValue(undefined);
    });

    it('bietet „Löschen" nur am gesperrten Zugang an', async () => {
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      expect(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'Löschen')).toBeEnabled();
      expect(within(screen.getByTestId('fw-zugang')).getByRole('button', { name: 'Entsperren' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
      await waitFor(() => expect(screen.queryByTestId('fw-zugang')).toBeNull());
      expect(await zugangKnopf(zeile(tabelle, '10.10.32.2'), 'Sperren')).toBeEnabled();
      expect(within(screen.getByTestId('fw-zugang')).queryByRole('button', { name: 'Löschen' })).toBeNull();
    });

    it('fragt mit einem Satz nach, löscht erst auf Bestätigung und lädt die Liste neu', async () => {
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'Löschen'));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Zugang löschen?')).toBeInTheDocument();
      expect(
        within(dialog).getByText(
          'Der gesperrte Zugang „Max (Laptop)“ (10.10.32.3, Pgf4aS+6…ZB9c=) verschwindet endgültig aus allen Listen und lässt sich nicht wiederherstellen.',
        ),
      ).toBeInTheDocument();
      expect(within(dialog).getByTestId('confirm-consequences')).toHaveTextContent(/bleiben vergeben/);
      expect(fernwartungTechnikerLoeschen).not.toHaveBeenCalled();

      // Die API liefert den gelöschten Zugang danach nicht mehr.
      fernwartungTechniker.mockResolvedValue([max]);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
      await waitFor(() => expect(fernwartungTechnikerLoeschen).toHaveBeenCalledWith('t0'));
      await waitFor(() => expect(within(screen.getByTestId('fw-techniker')).queryByText('10.10.32.3')).toBeNull());
      expect(within(screen.getByTestId('fw-techniker')).getByText('10.10.32.2')).toBeInTheDocument();
      expect(within(screen.getByTestId('fw-techniker')).getAllByText('Max (Laptop)')).toHaveLength(1);
    });

    it('Abbrechen löscht nichts', async () => {
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'Löschen'));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fernwartungTechnikerLoeschen).not.toHaveBeenCalled();
      expect(within(screen.getByTestId('fw-techniker')).getByText('10.10.32.3')).toBeInTheDocument();
    });

    it('zeigt die Ablehnung des Servers und lässt den Zugang stehen', async () => {
      fernwartungTechnikerLoeschen.mockRejectedValue(
        new ApiError(409, 'Der Zugang „Max (Laptop)" ist aktiv. Erst sperren, dann löschen.'),
      );
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'Löschen'));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Endgültig löschen' }));
      expect(await screen.findByText(/Erst sperren, dann löschen/)).toBeInTheDocument();
      expect(within(screen.getByTestId('fw-techniker')).getByText('10.10.32.3')).toBeInTheDocument();
    });

    it('das Protokoll nennt den gelöschten Zugang weiter beim Namen', async () => {
      fernwartungTechniker.mockResolvedValue([max]);
      fernwartungProtokoll.mockResolvedValue([
        {
          id: 'p9',
          zeit: new Date().toISOString(),
          akteur: 'admin',
          aktion: 'techniker_geloescht',
          edgeRef: null,
          technikerId: 't0',
          technikerName: 'Max (Laptop)',
          fensterId: null,
          details: { name: 'Max (Laptop)', adresse: '10.10.32.3', publicKey: 'Pgf4aS+6…ZB9c=' },
        },
      ]);
      render(<FernwartungPage />);
      const protokoll = await screen.findByTestId('fw-protokoll');
      expect(within(protokoll).getByText('Techniker-Zugang gelöscht')).toBeInTheDocument();
      expect(within(protokoll).getByText('Max (Laptop)')).toBeInTheDocument();
      expect(within(protokoll).getByText('10.10.32.3 · Pgf4aS+6…ZB9c= · bleiben vergeben')).toBeInTheDocument();
    });
  });

  describe('SSH-Schlüssel am Techniker-Zugang', () => {
    function zeile(tabelle: HTMLElement, adresse: string): HTMLElement {
      return within(tabelle).getByText(adresse).closest('tr') as HTMLElement;
    }
    const tablet = { ...max, id: 't2', name: 'Werkstatt-Tablet', adresse: '10.10.32.3' };

    beforeEach(() => {
      fernwartungTechniker.mockResolvedValue([maxMitSsh, tablet]);
    });

    it('zeigt den Fingerabdruck - oder ehrlich, dass der Zugang nur den Netzweg öffnet', async () => {
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      expect(within(zeile(tabelle, '10.10.32.2')).getByText(FINGERABDRUCK)).toBeInTheDocument();
      expect(within(zeile(tabelle, '10.10.32.2')).getByText('RSA 3072')).toBeInTheDocument();
      expect(within(zeile(tabelle, '10.10.32.3')).getByText('keiner')).toBeInTheDocument();
      expect(within(zeile(tabelle, '10.10.32.3')).getByText('Fenster öffnen nur den Netzweg')).toBeInTheDocument();
      // Die Seite verspricht nicht, dass jede Box den Schlüssel holt.
      expect(screen.getByTestId('fw-ssh-stand')).toHaveTextContent(/Das tun nur Boxen, deren Wartungstunnel mit dem aktuellen Skript/);
      expect(screen.getByTestId('fw-ssh-stand')).toHaveTextContent(/An jeder anderen Box gelingt die Anmeldung nur mit einem Schlüssel, der schon auf der Box liegt/);
      // Sichtbar ist nur, was passiert; die Bedingungen stehen eingeklappt darunter.
      expect(screen.getByTestId('fw-ssh-stand').querySelector('details')).not.toHaveAttribute('open');
      expect(screen.getByTestId('fw-ssh-stand').querySelector('p')).toHaveTextContent(/^Das Portal gibt den SSH-Schlüssel eines Zugangs an den Wartungsserver weiter\.$/);
    });

    it('hinterlegt einen Schlüssel am Zugang und zeigt den Fingerabdruck der API', async () => {
      fernwartungTechnikerSshSetzen.mockResolvedValue({ ...tablet, sshPublicKey: rsaZeile(), sshFingerabdruck: 'SHA256:neu', sshBits: 2048 });
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'SSH-Schlüssel'));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Zugang „Werkstatt-Tablet“ (10.10.32.3)')).toBeInTheDocument();
      expect(within(dialog).getByTestId('fw-ssh-aktuell')).toHaveTextContent('Kein SSH-Schlüssel hinterlegt');
      // Die Befehle zum Erzeugen stehen im Dialog, für Windows und Linux.
      const erzeugen = within(dialog).getByTestId('fw-ssh-erzeugen');
      // In diesem Dialog ist der Schlüssel die Aufgabe: die Befehle stehen offen, nicht eingeklappt.
      expect(erzeugen.closest('details')).toBeNull();
      expect(within(erzeugen).getByText('Windows (PowerShell)')).toBeInTheDocument();
      expect(within(erzeugen).getByText('ssh-keygen -t rsa -b 3072 -f ~/.ssh/id_rsa_voltpilot')).toBeInTheDocument();
      expect(
        within(erzeugen).getByText('ssh-keygen -t rsa -b 3072 -f $env:USERPROFILE\\.ssh\\id_rsa_voltpilot'),
      ).toBeInTheDocument();

      // Leer und Ed25519 gehen nicht raus; der Fehler nennt den Befehl.
      const feld = within(dialog).getByLabelText(/Öffentlicher SSH-Schlüssel/);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel hinterlegen' }));
      expect(await within(dialog).findByText('Der SSH-Schlüssel fehlt.')).toBeInTheDocument();
      expect(feld).toHaveFocus();
      fireEvent.change(feld, { target: { value: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA== max@laptop' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel hinterlegen' }));
      expect(await within(dialog).findByText(/Ed25519-Schlüssel.*nur RSA.*ssh-keygen -t rsa -b 3072/)).toBeInTheDocument();
      expect(fernwartungTechnikerSshSetzen).not.toHaveBeenCalled();

      fireEvent.change(feld, { target: { value: `${rsaZeile()} max@laptop\n` } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel hinterlegen' }));
      await waitFor(() => expect(fernwartungTechnikerSshSetzen).toHaveBeenCalledWith('t2', `${rsaZeile()} max@laptop`));
      expect(await within(dialog).findByTestId('fw-ssh-fingerabdruck')).toHaveTextContent('SHA256:neu (RSA 2048)');
      expect(within(dialog).getByText('ssh-keygen -lf ~/.ssh/id_rsa_voltpilot.pub')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Fertig' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('ein privater Schlüssel verlässt den Browser nicht', async () => {
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.3'), 'SSH-Schlüssel'));
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText(/Öffentlicher SSH-Schlüssel/), {
        target: { value: '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk=\n-----END OPENSSH PRIVATE KEY-----' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel hinterlegen' }));
      expect(await within(dialog).findByText(/Das ist ein privater Schlüssel/)).toBeInTheDocument();
      expect(fernwartungTechnikerSshSetzen).not.toHaveBeenCalled();
    });

    it('zeigt die Ablehnung der API und entfernt einen Schlüssel erst nach Rückfrage', async () => {
      fernwartungTechnikerSshSetzen.mockRejectedValue(new ApiError(400, 'Der SSH-Schlüssel ist beschädigt oder unvollständig.'));
      fernwartungTechnikerSshEntfernen.mockResolvedValue(max);
      render(<FernwartungPage />);
      const tabelle = await screen.findByTestId('fw-techniker');
      fireEvent.click(await zugangKnopf(zeile(tabelle, '10.10.32.2'), 'SSH-Schlüssel'));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByTestId('fw-ssh-aktuell')).toHaveTextContent(`${FINGERABDRUCK} (RSA 3072)`);
      fireEvent.change(within(dialog).getByLabelText(/Öffentlicher SSH-Schlüssel/), { target: { value: rsaZeile() } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel ersetzen' }));
      expect(await within(dialog).findByText('Der SSH-Schlüssel ist beschädigt oder unvollständig.')).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
      expect(within(dialog).getByTestId('fw-ssh-entfernen')).toHaveTextContent(/öffnen danach\s+nur noch den Netzweg/);
      expect(fernwartungTechnikerSshEntfernen).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));
      expect(within(dialog).queryByTestId('fw-ssh-entfernen')).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Schlüssel entfernen' }));
      await waitFor(() => expect(fernwartungTechnikerSshEntfernen).toHaveBeenCalledWith('t1'));
      expect(await within(dialog).findByText(/SSH-Schlüssel entfernt/)).toBeInTheDocument();
    });

    it('beim Anlegen ist der SSH-Schlüssel freiwillig, ein falscher hält das Anlegen aber auf', async () => {
      fernwartungTechnikerAnlegen.mockResolvedValue({ techniker: { ...tablet, id: 't3' }, server });
      render(<FernwartungPage />);
      await screen.findByTestId('fw-techniker');
      fireEvent.click(screen.getByRole('button', { name: 'Zugang anlegen' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByTestId('fw-ssh-erzeugen')).toBeInTheDocument();
      // Freiwillig heißt hier auch: die Anleitung steht eingeklappt, der Dialog bleibt kurz.
      expect(within(dialog).getByTestId('fw-ssh-erzeugen').closest('details')).not.toHaveAttribute('open');
      fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'Neu (Laptop)' } });
      fireEvent.change(within(dialog).getByLabelText(/Öffentlicher WireGuard-Schlüssel/), {
        target: { value: 'SBsk0U9z6BgB/U8nb+L9PdK/46p7mBvWRQe8I0Vg3C0=' },
      });
      const ssh = within(dialog).getByLabelText(/Öffentlicher SSH-Schlüssel/);
      fireEvent.change(ssh, { target: { value: 'kein schluessel' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Zugang anlegen' }));
      expect(await within(dialog).findByText(/kein öffentlicher SSH-Schlüssel/)).toBeInTheDocument();
      expect(ssh).toHaveFocus();
      expect(fernwartungTechnikerAnlegen).not.toHaveBeenCalled();

      fireEvent.change(ssh, { target: { value: '' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Zugang anlegen' }));
      await waitFor(() =>
        expect(fernwartungTechnikerAnlegen).toHaveBeenCalledWith({
          name: 'Neu (Laptop)',
          publicKey: 'SBsk0U9z6BgB/U8nb+L9PdK/46p7mBvWRQe8I0Vg3C0=',
          notiz: null,
          sshPublicKey: null,
        }),
      );
      expect(await within(dialog).findByTestId('fw-techniker-ohne-ssh')).toHaveTextContent('öffnen nur den Netzweg');
    });

    it('das Protokoll nennt gesetzte und entfernte SSH-Schlüssel mit Fingerabdruck', async () => {
      fernwartungProtokoll.mockResolvedValue([
        {
          id: 'p8',
          zeit: new Date().toISOString(),
          akteur: 'admin',
          aktion: 'techniker_ssh_schluessel_gesetzt',
          edgeRef: null,
          technikerId: 't1',
          technikerName: 'Max (Laptop)',
          fensterId: null,
          details: { name: 'Max (Laptop)', fingerabdruck: FINGERABDRUCK, bits: '3072' },
        },
      ]);
      render(<FernwartungPage />);
      const protokoll = await screen.findByTestId('fw-protokoll');
      expect(within(protokoll).getByText('SSH-Schlüssel gesetzt')).toBeInTheDocument();
      expect(within(protokoll).getByText(`${FINGERABDRUCK} · RSA 3072`)).toBeInTheDocument();
    });
  });

  describe('Rückmeldung des Tunnel-Dienstes an Box und Fenster', () => {
    const vor = (s: number) => new Date(Date.now() - s * 1000).toISOString();
    /** Eine Meldung, angenommen vor `alter` Sekunden. */
    const meldung = (alter: number, over: Record<string, unknown> = {}) => ({
      dienst: 'voltpilot-tunnel-dienst',
      zuletztAm: vor(alter),
      gestartetUm: vor(7200),
      schluesselausgabe: true,
      boxen: 2,
      fenster: 1,
      ...over,
    });
    const zelle = (boxen: HTMLElement, ref: string) => within(boxen).getByText(ref).closest('tr') as HTMLElement;

    beforeEach(() => {
      fernwartungTechniker.mockResolvedValue([maxMitSsh, { ...max, id: 't2', name: 'Werkstatt-Tablet', adresse: '10.10.32.3' }]);
    });

    it('verbunden und nicht verbunden stehen am Zustand der Zeile, mit dem Alter der Angabe an der Lage oben', async () => {
      const gemeldetAm = vor(20);
      fernwartung.mockResolvedValue(uebersicht({ rueckmeldungen: [meldung(20, { zuletztAm: gemeldetAm })] }));
      fernwartungBoxen.mockResolvedValue([
        box({
          rueckmeldung: { gemeldetAm, verbundenSeit: vor(3600), zuletztGefragtUm: vor(30) },
          laufendeFenster: [offenesFenster({ rueckmeldung: { gemeldetAm, schluesselAbgeholtUm: vor(50) } })],
        }),
        box({ id: 'b2', edgeRef: 'edge-k7m2xq3', adresse: '10.10.16.3', rueckmeldung: { gemeldetAm, verbundenSeit: null, zuletztGefragtUm: null } }),
      ]);
      render(<FernwartungPage />);
      const boxen = await screen.findByTestId('fw-boxen');
      expect(screen.getByTestId('fw-rueckmeldung')).toHaveTextContent('Tunnel-Dienst meldet seinen Zustand');
      expect(screen.getByTestId('fw-rueckmeldung')).toHaveTextContent(/Letzte Meldung vor \d+ s \(2 Boxen, 1 offene Fenster/);
      expect(zelle(boxen, 'edge-zay5sdd')).toHaveAttribute('data-fall', 'verbunden');
      expect(zelle(boxen, 'edge-zay5sdd')).toHaveTextContent('Box verbunden');
      expect(zelle(boxen, 'edge-k7m2xq3')).toHaveAttribute('data-fall', 'nicht_verbunden');
      expect(zelle(boxen, 'edge-k7m2xq3')).toHaveTextContent('Box nicht verbunden');
    });

    it('unbekannt ist kein „nicht verbunden": eine veraltete Meldung oder keine Rückmeldung zeigt, dass niemand es weiß', async () => {
      const gemeldetAm = vor(1200);
      fernwartung.mockResolvedValue(uebersicht({ abrufe: [], rueckmeldungen: [meldung(1200, { zuletztAm: gemeldetAm })] }));
      fernwartungBoxen.mockResolvedValue([
        box({ rueckmeldung: { gemeldetAm, verbundenSeit: null, zuletztGefragtUm: null }, laufendeFenster: [offenesFenster()] }),
      ]);
      const { unmount } = render(<FernwartungPage />);
      let boxen = await screen.findByTestId('fw-boxen');
      expect(screen.getByTestId('fw-rueckmeldung')).toHaveTextContent('Meldung des Tunnel-Dienstes veraltet');
      expect(zelle(boxen, 'edge-zay5sdd')).toHaveAttribute('data-fall', 'unbekannt');
      expect(zelle(boxen, 'edge-zay5sdd')).toHaveTextContent('Verbindung unbekannt');
      expect(within(boxen).queryByText('Box nicht verbunden')).toBeNull();
      unmount();

      // Eine API ohne Rückmeldung (kein Feld) bleibt „unbekannt".
      fernwartung.mockResolvedValue(uebersicht());
      fernwartungBoxen.mockResolvedValue([box({ laufendeFenster: [offenesFenster()] })]);
      render(<FernwartungPage />);
      boxen = await screen.findByTestId('fw-boxen');
      expect(zelle(boxen, 'edge-zay5sdd')).toHaveAttribute('data-fall', 'unbekannt');
    });
  });

  it('die Spalte „Letzter Handshake": gemeldet, noch nie, unbekannt - mit genauer Zeit im Hover', async () => {
    const jetzt = Date.now();
    const meldung = new Date(jetzt - 10_000).toISOString();
    fernwartung.mockResolvedValue(
      uebersicht({
        rueckmeldungen: [
          { dienst: 'voltpilot-tunnel-dienst', zuletztAm: meldung, gestartetUm: '2026-10-07T09:15:00Z', schluesselausgabe: true, boxen: 1, fenster: 0 },
        ],
      }),
    );
    fernwartungTechniker.mockResolvedValue([
      { ...max, id: 't1', name: 'Macbook Air', rueckmeldung: { gemeldetAm: meldung, letzterHandshakeUm: new Date(jetzt - 47_000).toISOString() } },
      { ...max, id: 't2', name: 'Max (ASUS)', rueckmeldung: { gemeldetAm: meldung, letzterHandshakeUm: null } },
      { ...max, id: 't3', name: 'Werkstatt-Dienst', rueckmeldung: null },
    ]);
    render(<FernwartungPage />);
    const tabelle = await screen.findByTestId('fw-techniker');
    expect(within(tabelle).getByRole('columnheader', { name: 'Letzter Handshake' })).toBeInTheDocument();
    const zeilen = Array.from(tabelle.querySelectorAll<HTMLElement>('[data-zugang]'));
    expect(zeilen.map((z) => z.getAttribute('data-fall'))).toEqual(['gemeldet', 'noch_nie', 'unbekannt']);
    expect(zeilen[0]).toHaveTextContent(/vor 4[6-9] s/);
    // Die genaue Zeit steht beim Darüberfahren; „noch nie“ warnt und nennt den Weg, den Schlüssel zu prüfen.
    expect(zeilen[0].querySelector('[title^="Letzter Handshake: "]')?.getAttribute('title')).toMatch(/^Letzter Handshake: \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}\./);
    expect(zeilen[1]).toHaveTextContent('Schlüssel prüfen');
    expect(zeilen[1].querySelector('em.warn')).not.toBeNull();
    fireEvent.click(zeilen[1]);
    expect(await screen.findByTestId('fw-zugang-handshake')).toHaveTextContent(/WireGuard-App/);
    expect(zeilen[1]).toHaveTextContent('noch nie');
    expect(zeilen[2]).toHaveTextContent('unbekannt');
    // Wie auf main: „unbekannt" ist grau (keine Warnung), die Erklärung steht beim Darüberfahren.
    expect(zeilen[2].querySelector('em.warn')).toBeNull();
    expect(zeilen[2].querySelector('[title*="nennt diesen Zugang nicht"]')?.getAttribute('title')).toMatch(/nennt diesen Zugang nicht/);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.click(zeilen[0]);
    // Der gemeldete Fall nennt „Letzter Handshake" genau einmal.
    const fenster = await screen.findByTestId('fw-zugang-handshake');
    expect(fenster.textContent?.match(/Letzter Handshake/g)).toHaveLength(1);
  });

  // VOE-191: die Liste nennt, wer beim Kunden ohne Tunnel steht und welche Läufe ein späterer ersetzt hat (Werkstatt-Register).
  it('gruppiert aus dem Werkstatt-Register: beim Kunden ohne Tunnel, abgebrochene Läufe - und zeigt das letzte Fenster', async () => {
    const reg = (edgeRef: string, over: Record<string, unknown>) => ({
      id: edgeRef, edgeRef, boxArt: 'edge-light', lanNetz: null, schritte: {}, notiz: null, angelegtAm: '2026-12-01T10:00:00Z',
      angelegtVon: 'moritz', geaendertAm: '2026-12-01T10:00:00Z', abnahmen: [], kunde: null, abgeloestDurch: null, ...over,
    });
    fernwartungBoxen.mockResolvedValue([
      box(),
      box({ id: 'b3', edgeRef: 'edge-awkky2d', adresse: '10.10.16.9', siteName: null, tenantName: null }),
      box({ id: 'b4', edgeRef: 'edge-m3qfzxg', adresse: '10.10.16.8', siteName: null, tenantName: null }),
    ]);
    werkstattBoxen.mockResolvedValue([
      reg('edge-zay5sdd', { kunde: { mandant: 'Familie Dirolf', anlage: 'Dirolf', seit: '2026-12-02T10:00:00Z' } }),
      reg('edge-awkky2d', { abgeloestDurch: 'edge-qdtaj8c' }),
      reg('edge-m3qfzxg', {}),
      reg('edge-45gz7da', { kunde: { mandant: 'Familie Beispiel', anlage: 'Haus', seit: '2026-12-01T10:00:00Z' } }),
    ]);
    fernwartungProtokoll.mockResolvedValue([
      { id: 'p1', zeit: '2026-12-20T08:00:00Z', akteur: 'moritz', aktion: 'fenster_geoeffnet', edgeRef: 'edge-zay5sdd', technikerId: null, technikerName: null, fensterId: 'f1', details: {} },
    ]);
    render(<FernwartungPage />);
    const tabelle = await screen.findByTestId('fw-boxen');
    expect(within(tabelle).getByText('zuletzt geöffnet')).toBeInTheDocument();
    const gruppe = (titel: RegExp) => screen.getByRole('button', { name: titel });
    // Aufgeklappt zeigt jede Gruppe genau ihre Boxen: der Lauf, den ein späterer ersetzt hat, steht nicht bei „Ohne Kunde".
    fireEvent.click(gruppe(/^Abgebrochene Läufe/));
    expect(screen.getByText('ersetzt durch edge-qdtaj8c')).toBeInTheDocument();
    fireEvent.click(gruppe(/^Ohne Kunde/));
    expect(screen.getAllByLabelText(/Geräteakte öffnen für edge-m3qfzxg/)).toHaveLength(1);
    expect(screen.queryAllByLabelText(/Geräteakte öffnen für edge-awkky2d/)).toHaveLength(1);
    fireEvent.click(gruppe(/^Beim Kunden, ohne Tunnel/));
    expect(screen.getByLabelText(/Geräteakte öffnen für edge-45gz7da/)).toBeInTheDocument();
  });

  it('warnt, wenn der Tunnel-Dienst nicht abholt', async () => {
    fernwartung.mockResolvedValue(uebersicht({ abrufe: [] }));
    render(<FernwartungPage />);
    expect(await screen.findByTestId('fw-dienst')).toHaveTextContent('noch nie abgeholt');
  });

  it('ein Ladefehler zeigt den Grund und einen Weg zurück', async () => {
    fernwartung.mockRejectedValue(new ApiError(500, 'Server-Fehler'));
    render(<FernwartungPage />);
    expect(await screen.findByText('Server-Fehler')).toBeInTheDocument();
  });
});
