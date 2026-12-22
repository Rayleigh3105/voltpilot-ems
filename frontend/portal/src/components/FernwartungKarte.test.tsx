import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';

const fernwartung = vi.fn();
const fernwartungBox = vi.fn();
const fernwartungTechniker = vi.fn();
const fernwartungFensterSchliessen = vi.fn();
const fernwartungFensterOeffnen = vi.fn();
const fernwartungBoxSperren = vi.fn();
const fernwartungBoxEntsperren = vi.fn();

vi.mock('../admin/adminApi', () => ({
  adminApi: {
    fernwartung: () => fernwartung(),
    fernwartungBox: (ref: string) => fernwartungBox(ref),
    fernwartungTechniker: () => fernwartungTechniker(),
    fernwartungFensterSchliessen: (id: string) => fernwartungFensterSchliessen(id),
    fernwartungFensterOeffnen: (i: unknown) => fernwartungFensterOeffnen(i),
    fernwartungBoxSperren: (r: string) => fernwartungBoxSperren(r),
    fernwartungBoxEntsperren: (r: string) => fernwartungBoxEntsperren(r),
  },
}));

const { FernwartungKarte } = await import('./FernwartungKarte');

const uebersicht = {
  server: {
    endpunkt: 'wartung.voltpilot.de',
    port: 51820,
    publicKey: null,
    eingerichtet: false,
    boxNetz: '10.10.16.0/20',
    technikerNetz: '10.10.32.0/24',
    boxServerAdresse: '10.10.16.1',
    technikerServerAdresse: '10.10.32.1',
  },
  maxFensterMinuten: 1440,
  abrufe: [],
  boxenAktiv: 1,
  boxenGesperrt: 0,
  technikerAktiv: 1,
  technikerGesperrt: 0,
  fensterOffen: 1,
  fensterGeplant: 0,
  stand: new Date().toISOString(),
};

const offenesFenster = {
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
};

describe('FernwartungKarte (Box-Seite, nur Plattform-Schicht)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fernwartung.mockResolvedValue(uebersicht);
    fernwartungTechniker.mockResolvedValue([]);
  });

  it('ohne hinterlegten Schlüssel sagt sie das und bietet das Hinterlegen an', async () => {
    fernwartungBox.mockRejectedValue(new ApiError(404, 'Für edge-zay5sdd ist kein Tunnel-Schlüssel hinterlegt.'));
    render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
    expect(await screen.findByText(/kein Tunnel-Schlüssel hinterlegt/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tunnel-Schlüssel hinterlegen' })).toBeEnabled();
    expect(screen.getByRole('link', { name: /Zugänge aller Techniker/ })).toHaveAttribute('href', '#/fernwartung');
  });

  it('zeigt das offene Fenster, schließt es und nennt, warum kein neues geht', async () => {
    fernwartungBox.mockResolvedValue({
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
      laufendeFenster: [offenesFenster],
    });
    fernwartungFensterSchliessen.mockResolvedValue({});
    render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
    expect(await screen.findByText(/^bis .* · Max \(Laptop\)$/)).toBeInTheDocument();
    expect(screen.getByText('offen')).toBeInTheDocument();
    expect(screen.getByText('Tunnel 10.10.16.2')).toBeInTheDocument();
    // Kein aktiver Zugang: der Knopf bleibt sichtbar und nennt den Grund.
    expect(screen.getByRole('button', { name: 'Fenster öffnen' })).toBeDisabled();
    expect(screen.getByText(/keinen aktiven Techniker-Zugang/)).toBeInTheDocument();
    expect(screen.getByTestId('fw-karte-dienst')).toHaveTextContent('noch nie abgeholt');

    // Der Zugang steht nicht in der (leeren) Liste: die Karte behauptet nicht, er habe keinen Schlüssel.
    expect(screen.getByTestId('fw-anmeldung-unbekannt')).toHaveTextContent(/nicht bekannt/);
    expect(screen.getByText('ssh -i ~/.ssh/id_rsa_voltpilot -p 2222 root@10.10.16.2')).toBeInTheDocument();

    // Das Schließen beendet auch eine laufende Sitzung: erst die Frage, dann der Aufruf.
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    const frage = await screen.findByRole('dialog');
    expect(frage).toHaveTextContent('Fenster jetzt schließen?');
    expect(fernwartungFensterSchliessen).not.toHaveBeenCalled();
    fireEvent.click(within(frage).getAllByRole('button', { name: 'Schließen' }).at(-1)!);
    await waitFor(() => expect(fernwartungFensterSchliessen).toHaveBeenCalledWith('f1'));
  });

  describe('Tunnel sperren', () => {
    const gesperrtBox = (status: string) => ({
      id: 'b1', edgeRef: 'edge-zay5sdd', publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=', publicKeyKurz: 'jUg9DePF…5HiEM=',
      adresse: '10.10.16.2', status, notiz: null, angelegtAm: '2026-10-07T10:00:00Z', geaendertAm: '2026-10-07T10:00:00Z',
      siteId: null, siteName: null, tenantId: null, tenantName: null, laufendeFenster: [],
    });

    it('sperrt erst nach der Bestätigung, entsperrt ohne Frage', async () => {
      fernwartungBoxSperren.mockResolvedValue({}); fernwartungBoxEntsperren.mockResolvedValue({});
      fernwartungBox.mockResolvedValue(gesperrtBox('aktiv'));
      const { unmount } = render(<FernwartungKarte edgeRef="edge-zay5sdd" mitSperre />);
      fireEvent.click(await screen.findByRole('button', { name: 'Tunnel sperren' }));
      const frage = await screen.findByRole('dialog');
      expect(frage).toHaveTextContent('für die Fernwartung sperren?');
      expect(fernwartungBoxSperren).not.toHaveBeenCalled();
      fireEvent.click(within(frage).getByRole('button', { name: 'Sperren' }));
      await waitFor(() => expect(fernwartungBoxSperren).toHaveBeenCalledWith('edge-zay5sdd'));
      unmount();

      fernwartungBox.mockResolvedValue(gesperrtBox('gesperrt'));
      render(<FernwartungKarte edgeRef="edge-zay5sdd" mitSperre />);
      fireEvent.click(await screen.findByRole('button', { name: 'Tunnel entsperren' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(fernwartungBoxEntsperren).toHaveBeenCalledWith('edge-zay5sdd'));
      expect(fernwartungBoxSperren).toHaveBeenCalledTimes(1);
    });
  });

  it('zeigt am offenen Fenster die fertigen Befehle und den Fingerabdruck des Zugangs', async () => {
    fernwartungTechniker.mockResolvedValue([
      {
        id: 't1',
        name: 'Max (Laptop)',
        publicKey: 'FY4LLXFaOvh8LPZu/gA4AeS2WJjXkuOUPB4hlxBI8/Y=',
        publicKeyKurz: 'FY4LLXFa…BI8/Y=',
        adresse: '10.10.32.2',
        status: 'aktiv',
        notiz: null,
        angelegtAm: '2026-10-07T10:00:00Z',
        geaendertAm: '2026-10-07T10:00:00Z',
        sshPublicKey: 'ssh-rsa AAAAB3NzaC1yc2EA',
        sshFingerabdruck: 'SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc',
        sshBits: 3072,
      },
    ]);
    fernwartungBox.mockResolvedValue({
      id: 'b1',
      edgeRef: 'edge-zay5sdd',
      publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=',
      publicKeyKurz: 'jUg9DePF…5HiEM=',
      adresse: '10.10.16.2',
      status: 'aktiv',
      notiz: null,
      angelegtAm: '2026-10-07T10:00:00Z',
      geaendertAm: '2026-10-07T10:00:00Z',
      siteId: null,
      siteName: null,
      tenantId: null,
      tenantName: null,
      laufendeFenster: [offenesFenster],
    });
    render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
    const anmeldung = await screen.findByTestId('fw-anmeldung');
    expect(anmeldung).toHaveTextContent('ssh -i ~/.ssh/id_rsa_voltpilot -p 2222 -L 8484:127.0.0.1:8484 root@10.10.16.2');
    expect(screen.getByTestId('fw-anmeldung-vorhanden')).toHaveTextContent(
      '„Max (Laptop)“: Anmeldung mit dem SSH-Schlüssel SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc',
    );
    // Ohne Meldung des Tunnel-Dienstes: unbekannt, nicht „nicht verbunden".
    expect(screen.getByTestId('fw-karte-verbindung')).toHaveTextContent('Verbindung unbekannt');
    expect(screen.getByTestId('fw-karte-verbindung')).toHaveTextContent(/noch nie seinen Zustand gemeldet/);
    expect(screen.getByTestId('fw-anmeldung-vorhanden')).toHaveAttribute('data-fall', 'unbekannt');
  });

  it('zeigt, was der Tunnel-Dienst zuletzt zu Box und Fenster gemeldet hat', async () => {
    const gemeldetAm = new Date(Date.now() - 15_000).toISOString();
    fernwartung.mockResolvedValue({
      ...uebersicht,
      rueckmeldungen: [
        {
          dienst: 'voltpilot-tunnel-dienst',
          zuletztAm: gemeldetAm,
          gestartetUm: new Date(Date.now() - 7_200_000).toISOString(),
          schluesselausgabe: true,
          boxen: 1,
          fenster: 1,
        },
      ],
    });
    fernwartungTechniker.mockResolvedValue([
      {
        id: 't1',
        name: 'Max (Laptop)',
        publicKey: 'FY4LLXFaOvh8LPZu/gA4AeS2WJjXkuOUPB4hlxBI8/Y=',
        publicKeyKurz: 'FY4LLXFa…BI8/Y=',
        adresse: '10.10.32.2',
        status: 'aktiv',
        notiz: null,
        angelegtAm: '2026-10-07T10:00:00Z',
        geaendertAm: '2026-10-07T10:00:00Z',
        sshPublicKey: 'ssh-rsa AAAAB3NzaC1yc2EA',
        sshFingerabdruck: 'SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc',
        sshBits: 3072,
      },
    ]);
    const boxMit = (verbundenSeit: string | null, abgeholt: string | null) => ({
      id: 'b1',
      edgeRef: 'edge-zay5sdd',
      publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=',
      publicKeyKurz: 'jUg9DePF…5HiEM=',
      adresse: '10.10.16.2',
      status: 'aktiv',
      notiz: null,
      angelegtAm: '2026-10-07T10:00:00Z',
      geaendertAm: '2026-10-07T10:00:00Z',
      siteId: null,
      siteName: null,
      tenantId: null,
      tenantName: null,
      rueckmeldung: { gemeldetAm, verbundenSeit, zuletztGefragtUm: verbundenSeit },
      laufendeFenster: [{ ...offenesFenster, rueckmeldung: { gemeldetAm, schluesselAbgeholtUm: abgeholt } }],
    });

    fernwartungBox.mockResolvedValue(boxMit(null, null));
    const { unmount } = render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
    expect(await screen.findByTestId('fw-karte-verbindung')).toHaveTextContent('Box nicht verbunden');
    expect(screen.getByTestId('fw-anmeldung-vorhanden')).toHaveAttribute('data-fall', 'nicht_verbunden');
    unmount();

    fernwartungBox.mockResolvedValue(boxMit(new Date(Date.now() - 600_000).toISOString(), new Date(Date.now() - 30_000).toISOString()));
    render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
    expect(await screen.findByTestId('fw-karte-verbindung')).toHaveTextContent(/Box verbunden.*Stand: vor \d+ s\./);
    expect(screen.getByTestId('fw-anmeldung-vorhanden')).toHaveAttribute('data-fall', 'bereit');
    expect(screen.getByTestId('fw-anmeldung-vorhanden')).toHaveTextContent('Alles bereit');
  });

  describe('Fenster öffnen', () => {
    const FINGERABDRUCK = 'SHA256:TDOx3bpPNtPLIdd+juZoGcDMz3ZRCklaP5G6aBrp9Zc';
    const zugang = (id: string, name: string, adresse: string, mitSsh: boolean) => ({
      id, name, publicKey: 'FY4LLXFaOvh8LPZu/gA4AeS2WJjXkuOUPB4hlxBI8/Y=', publicKeyKurz: 'FY4LLXFa…BI8/Y=', adresse, status: 'aktiv', notiz: null,
      angelegtAm: '2026-10-07T10:00:00Z', geaendertAm: '2026-10-07T10:00:00Z',
      sshPublicKey: mitSsh ? 'ssh-rsa AAAAB3NzaC1yc2EA' : null, sshFingerabdruck: mitSsh ? FINGERABDRUCK : null, sshBits: mitSsh ? 3072 : null,
    });
    const box = {
      id: 'b1', edgeRef: 'edge-zay5sdd', publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=', publicKeyKurz: 'jUg9DePF…5HiEM=',
      adresse: '10.10.16.2', status: 'aktiv', notiz: null, angelegtAm: '2026-10-07T10:00:00Z', geaendertAm: '2026-10-07T10:00:00Z',
      siteId: null, siteName: null, tenantId: null, tenantName: null, laufendeFenster: [],
    };

    it('ein Fenster braucht einen Grund und geht dann mit Box, Techniker und Dauer raus', async () => {
      fernwartungTechniker.mockResolvedValue([zugang('t1', 'Max (Laptop)', '10.10.32.2', true)]);
      fernwartungBox.mockResolvedValue(box);
      fernwartungFensterOeffnen.mockResolvedValue({});
      render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Fenster öffnen' }));
      const dialog = await screen.findByRole('dialog');
      // Der einzige freie Zugang ist vorgewählt.
      expect(within(dialog).getByRole('combobox', { name: /Techniker-Zugang/ })).toHaveTextContent('Max (Laptop)');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Fenster öffnen' }));
      expect(await within(dialog).findByText(/Ein Grund ist Pflicht/)).toBeInTheDocument();
      expect(fernwartungFensterOeffnen).not.toHaveBeenCalled();
      fireEvent.change(within(dialog).getByPlaceholderText(/Update auf Stufe 2/), { target: { value: 'go-e prüfen' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Fenster öffnen' }));
      await waitFor(() => expect(fernwartungFensterOeffnen).toHaveBeenCalledWith({
        edgeRef: 'edge-zay5sdd', technikerId: 't1', grund: 'go-e prüfen', dauerMinuten: 60,
      }));
    });

    it('sagt beim Öffnen, dass ein Zugang ohne SSH-Schlüssel nur den Netzweg öffnet', async () => {
      fernwartungTechniker.mockResolvedValue([zugang('t1', 'Max (Laptop)', '10.10.32.2', true), zugang('t2', 'Werkstatt-Tablet', '10.10.32.3', false)]);
      fernwartungBox.mockResolvedValue(box);
      render(<FernwartungKarte edgeRef="edge-zay5sdd" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Fenster öffnen' }));
      const dialog = await screen.findByRole('dialog');
      // Zwei freie Zugänge: nichts ist vorgewählt, also auch kein Hinweis.
      expect(within(dialog).queryByTestId('fw-fenster-nur-netzweg')).toBeNull();
      fireEvent.click(within(dialog).getByRole('combobox', { name: /Techniker-Zugang/ }));
      fireEvent.click(await screen.findByRole('option', { name: /Werkstatt-Tablet/ }));
      expect(await within(dialog).findByTestId('fw-fenster-nur-netzweg')).toHaveTextContent(
        'Dieses Fenster öffnet nur den Netzweg. Der Zugang „Werkstatt-Tablet“ hat keinen SSH-Schlüssel',
      );
      fireEvent.click(within(dialog).getByRole('combobox', { name: /Techniker-Zugang/ }));
      fireEvent.click(await screen.findByRole('option', { name: /Max \(Laptop\)/ }));
      expect(await within(dialog).findByTestId('fw-fenster-ssh')).toHaveTextContent(`${FINGERABDRUCK} (RSA 3072)`);
      expect(within(dialog).queryByTestId('fw-fenster-nur-netzweg')).toBeNull();
    });
  });

  it('ein gestörter Wartungszugang ist nie „Tunnel …" in Grün, sondern eine Warnung mit Grund', async () => {
    fernwartungBox.mockResolvedValue({
      id: 'b1',
      edgeRef: 'edge-cyhchfr',
      publicKey: 'jUg9DePFPkIQ+KNIAXqSEuVTw2UNHwbUH/HPFK5HiEM=',
      publicKeyKurz: 'jUg9DePF…5HiEM=',
      adresse: '10.10.16.5',
      status: 'aktiv',
      notiz: null,
      angelegtAm: new Date().toISOString(),
      geaendertAm: new Date().toISOString(),
      siteId: null,
      siteName: null,
      tenantId: null,
      tenantName: null,
      laufendeFenster: [],
      rueckmeldung: null,
      wartung: {
        zustand: 'gestoert',
        seit: new Date(Date.now() - 20 * 60_000).toISOString(),
        seitMindestens: false,
        ursachen: ['keine_antwort'],
        boxGrund: 'Tunnel wg_wartung unten (keine Route zu 10.10.32.1 ueber den Tunnel)',
        boxAntwortAm: new Date(Date.now() - 20 * 60_000).toISOString(),
      },
    });
    render(<FernwartungKarte edgeRef="edge-cyhchfr" />);
    expect(await screen.findByText('Tunnel 10.10.16.5 gestört')).toBeInTheDocument();
    expect(screen.queryByText('Tunnel 10.10.16.5')).not.toBeInTheDocument();
    const zeile = screen.getByTestId('fw-karte-verbindung');
    expect(zeile).toHaveClass('vp-fw-lage-warn');
    expect(zeile).toHaveTextContent('Wartungszugang gestört');
    expect(zeile).toHaveTextContent(/Grund laut Box: „Tunnel wg_wartung unten/);
  });
});
