import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EdgeUpdates } from '../../adminEdgeUpdates';

const edgeUpdates = vi.fn();
const listDevices = vi.fn();
const listPendingEnrollments = vi.fn();
const werkstattBoxen = vi.fn();
const componentFleet = vi.fn();
const geraeteListe = vi.fn();
const anmeldungenAufraeumen = vi.fn();
const deletePendingEnrollment = vi.fn();
const deleteProvisionedDevice = vi.fn();
const werkstattBoxLoeschen = vi.fn();

vi.mock('../../admin/adminApi', () => ({
  adminApi: {
    edgeUpdates: (...a: unknown[]) => edgeUpdates(...a),
    listDevices: (...a: unknown[]) => listDevices(...a),
    listPendingEnrollments: (...a: unknown[]) => listPendingEnrollments(...a),
    werkstattBoxen: (...a: unknown[]) => werkstattBoxen(...a),
    componentFleet: (...a: unknown[]) => componentFleet(...a),
    geraeteListe: (...a: unknown[]) => geraeteListe(...a),
    anmeldungenAufraeumen: (...a: unknown[]) => anmeldungenAufraeumen(...a),
    deletePendingEnrollment: (...a: unknown[]) => deletePendingEnrollment(...a),
    deleteProvisionedDevice: (...a: unknown[]) => deleteProvisionedDevice(...a),
    werkstattBoxLoeschen: (...a: unknown[]) => werkstattBoxLoeschen(...a),
  },
}));

const { GeraeteListePage } = await import('./GeraeteListePage');
const { ApiError } = await import('../../api');

const leer = (): EdgeUpdates => ({ releases: [], journal: [], rollouts: [], fleet: [], kpi: null } as unknown as EdgeUpdates);
const boxRow = (over: Record<string, unknown> = {}) => ({
  deviceId: 'd1', label: 'edge-a1', externalRef: 'edge-a1', siteId: 's1', siteName: 'Hof',
  tenantId: 't1', tenantName: 'Muster Solar GmbH', ist: 'edge-2026.08.0', soll: 'edge-2026.08.0', sollSeq: 12,
  state: 'bestaetigt', reason: null, since: null, reportedAt: null, rolloutId: null,
  lastSeenAt: new Date().toISOString(), boxArt: 'docker', linie: 'docker', ...over,
});
const eintrag = (over: Record<string, unknown> = {}) => ({
  externalRef: 'edge-a1', lebensabschnitt: 'kunde', seit: null, deviceId: 'd1', siteId: 's1', tenantId: 't1',
  tenantName: 'Muster Solar GmbH', name: null, ausWerkstatt: true, benutzer: [], ...over,
});
const vor = (tage: number) => new Date(Date.now() - tage * 86400_000).toISOString();

describe('GeraeteListePage: Boxen beim Kunden oben, der Rest eingeklappt darunter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
    edgeUpdates.mockResolvedValue(leer());
    listDevices.mockResolvedValue([]);
    listPendingEnrollments.mockResolvedValue([]);
    werkstattBoxen.mockResolvedValue([]);
    componentFleet.mockResolvedValue([]);
    geraeteListe.mockResolvedValue({ geraete: [] });
  });

  it('zeigt die leere Lage ehrlich', async () => {
    render(<GeraeteListePage onOpen={vi.fn()} />);
    expect(await screen.findByText('Noch kein Gerät')).toBeInTheDocument();
  });

  it('zeigt Kunde, Benutzer mit „+ N", Gerät und führt per Klick in die Akte', async () => {
    edgeUpdates.mockResolvedValue({ ...leer(), fleet: [boxRow()] });
    geraeteListe.mockResolvedValue({ geraete: [eintrag({ benutzer: [
      { name: 'Carla Chefin', email: null }, { name: 'Volker', email: null }, { name: 'Ina', email: null }] })] });
    const onOpen = vi.fn();
    render(<GeraeteListePage onOpen={onOpen} />);
    const zeile = (await screen.findByText('Muster Solar GmbH')).closest('tr')!;
    expect(within(zeile).getByText('Carla Chefin')).toBeInTheDocument();
    expect(within(zeile).getByText('+ 2')).toBeInTheDocument();
    expect(within(zeile).getAllByText('Docker-Box').length).toBeGreaterThan(0);
    fireEvent.click(zeile);
    expect(onOpen).toHaveBeenCalledWith('edge-a1');
  });

  it('eine Kundenbox ohne Werkstatt-Eintrag steht nicht oben, sondern in der gezählten Gruppe darunter', async () => {
    edgeUpdates.mockResolvedValue({ ...leer(), fleet: [boxRow()] });
    geraeteListe.mockResolvedValue({ geraete: [eintrag({ ausWerkstatt: false })] });
    render(<GeraeteListePage onOpen={vi.fn()} />);
    await screen.findByText('Beim Kunden, ohne Werkstatt-Eintrag');
    expect(screen.queryByTestId('geraete-liste')).toBeNull();
    expect(screen.getByText('Noch keine Box beim Kunden')).toBeInTheDocument();
  });

  it('„Alle löschen" fragt nach, schickt nur löschbare Kennungen und meldet nichts ohne Bestätigung', async () => {
    listPendingEnrollments.mockResolvedValue([
      { externalRef: 'edge-lose-1', deviceInfo: null, csrUpdatedAt: vor(15), everIssued: false, issuedAt: null },
      { externalRef: 'edge-lose-2', deviceInfo: null, csrUpdatedAt: vor(16), everIssued: false, issuedAt: null },
      { externalRef: 'edge-zert', deviceInfo: null, csrUpdatedAt: vor(20), everIssued: true, issuedAt: vor(20) },
    ]);
    anmeldungenAufraeumen.mockResolvedValue({ geloescht: ['edge-lose-1', 'edge-lose-2'], behalten: [] });
    render(<GeraeteListePage onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Unbekannte Anmeldungen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Alle 2 löschen' }));
    expect(await screen.findByRole('heading', { name: 'Alle 2 unbekannten Anmeldungen löschen?' })).toBeInTheDocument();
    expect(anmeldungenAufraeumen).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Alle 2 löschen' }).at(-1)!);
    await waitFor(() => expect(anmeldungenAufraeumen).toHaveBeenCalledWith(['edge-lose-1', 'edge-lose-2']));
  });

  it('eine Anmeldung mit je ausgestelltem Zertifikat bekommt kein Löschen-Menü', async () => {
    listPendingEnrollments.mockResolvedValue([
      { externalRef: 'edge-zert', deviceInfo: null, csrUpdatedAt: vor(20), everIssued: true, issuedAt: vor(20) },
    ]);
    render(<GeraeteListePage onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Unbekannte Anmeldungen/ }));
    expect(screen.queryByRole('button', { name: /^Aktionen für/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Alle \d+ löschen$/ })).toBeNull();
  });

  it('der alte Link ?filter=werkstatt klappt „In der Werkstatt" auf; ?werkzeug trägt das Werkzeug in die Akte', async () => {
    window.location.hash = '#/plattform/geraete?filter=werkstatt&werkzeug=plan';
    werkstattBoxen.mockResolvedValue([{
      id: 'w1', edgeRef: 'edge-werkstatt', boxArt: 'edge-light', lanNetz: null, schritte: {}, notiz: null,
      angelegtAm: vor(1), angelegtVon: 'admin', geaendertAm: vor(1), abnahmen: [], inGebrauch: [],
    }]);
    const onOpen = vi.fn();
    render(<GeraeteListePage onOpen={onOpen} />);
    expect(await screen.findByTestId('geraete-liste-werkzeug')).toHaveTextContent('Plan erklären');
    fireEvent.click(await screen.findByRole('button', { name: 'Geräteakte öffnen für edge-werkstatt' }));
    expect(onOpen).toHaveBeenCalledWith('edge-werkstatt', 'plan');
  });

  it('die erste gescheiterte Abfrage zeigt den Fehler, ohne Liste', async () => {
    edgeUpdates.mockRejectedValue(new Error('netz weg'));
    listDevices.mockRejectedValue(new Error('netz weg'));
    render(<GeraeteListePage onOpen={vi.fn()} />);
    expect(await screen.findByText(/nicht abrufbar/)).toBeInTheDocument();
  });

  it('eine spätere gescheiterte Abfrage lässt die gezeigten Zeilen stehen und meldet es in der Stand-Zeile', async () => {
    edgeUpdates.mockResolvedValue({ ...leer(), fleet: [boxRow()] });
    geraeteListe.mockResolvedValue({ geraete: [eintrag()] });
    render(<GeraeteListePage onOpen={vi.fn()} />);
    await screen.findByText('Muster Solar GmbH');
    expect(screen.getByTestId('geraete-liste-stand')).toHaveTextContent('alle 30 s');
    edgeUpdates.mockRejectedValue(new Error('netz weg'));
    listDevices.mockRejectedValue(new Error('netz weg'));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.getByTestId('geraete-liste-stand')).not.toHaveTextContent('alle 30 s'));
    expect(screen.getByText('Muster Solar GmbH')).toBeInTheDocument();
    expect(screen.queryByText(/nicht abrufbar/)).toBeNull();
  });

  describe('Einzeln löschen (nur ohne Bindung an einen Kunden)', () => {
    it('löscht eine gedruckte Aufkleber-ID nach Rückfrage, mit Grund im Fehlerfall', async () => {
      listDevices.mockResolvedValue([{
        deviceId: null, externalRef: 'VP-0001', label: null, siteId: null, siteName: null, tenantId: null,
        tenantName: null, kind: 'inverter', ist: null, soll: null, sollSeq: null, state: null, reason: null,
        blocker: null, lastSeenAt: null, reportedAt: null, provisioned: true, note: null, provisionedAt: vor(2),
      }]);
      render(<GeraeteListePage onOpen={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: /Vorab registriert/ }));
      fireEvent.click(screen.getByRole('button', { name: /Aktionen für VP-0001/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Box löschen' }));
      expect(await screen.findByRole('heading', { name: 'VP-0001 löschen?' })).toBeInTheDocument();
      deleteProvisionedDevice.mockRejectedValueOnce(new Error('netz weg'));
      fireEvent.click(screen.getByRole('button', { name: 'Box löschen' }));
      await waitFor(() => expect(deleteProvisionedDevice).toHaveBeenCalledWith('VP-0001'));
      expect(await screen.findByText(/ließ sich nicht löschen/)).toBeInTheDocument();
      deleteProvisionedDevice.mockResolvedValueOnce(undefined);
      listDevices.mockResolvedValue([]);
      fireEvent.click(screen.getByRole('button', { name: 'Box löschen' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'VP-0001 löschen?' })).toBeNull());
    });

    it('zeigt bei einer wartenden Anmeldung die Ablehnung des Servers (409) im Wortlaut', async () => {
      listPendingEnrollments.mockResolvedValue([
        { externalRef: 'edge-typo-1', deviceInfo: null, csrUpdatedAt: vor(1), everIssued: false, issuedAt: null },
      ]);
      deletePendingEnrollment.mockRejectedValueOnce(new ApiError(409, 'Die Box gehört inzwischen einem Kunden.'));
      render(<GeraeteListePage onOpen={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: /Unbekannte Anmeldungen/ }));
      fireEvent.click(screen.getByRole('button', { name: /Aktionen für edge-typo-1/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Box löschen' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Box löschen' }));
      await waitFor(() => expect(deletePendingEnrollment).toHaveBeenCalledWith('edge-typo-1'));
      expect(await screen.findByText('Die Box gehört inzwischen einem Kunden.')).toBeInTheDocument();
    });

    it('löscht eine löschbare Werkstatt-Box über ihren eigenen Lösch-Weg', async () => {
      werkstattBoxen.mockResolvedValue([{
        id: 'w1', edgeRef: 'edge-werkstatt', boxArt: 'edge-light', lanNetz: null, schritte: {},
        notiz: null, angelegtAm: vor(1), angelegtVon: 'admin', geaendertAm: vor(1), abnahmen: [], inGebrauch: [],
        loeschtMit: ['Nur der Eintrag im Register.'],
      }]);
      werkstattBoxLoeschen.mockResolvedValue(undefined);
      render(<GeraeteListePage onOpen={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: /In der Werkstatt/ }));
      fireEvent.click(screen.getByRole('button', { name: /Aktionen für edge-werkstatt/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Box löschen' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Box löschen' }));
      await waitFor(() => expect(werkstattBoxLoeschen).toHaveBeenCalledWith('edge-werkstatt'));
    });
  });

  it('eine als Aufkleber vorab registrierte Anmeldung zählt nicht in „Alle löschen" (der Server behält sie)', async () => {
    listPendingEnrollments.mockResolvedValue([
      { externalRef: 'edge-lose-1', deviceInfo: null, csrUpdatedAt: vor(15), everIssued: false, issuedAt: null },
      { externalRef: 'VP-5566-ZQTF', deviceInfo: null, csrUpdatedAt: vor(3), everIssued: false, issuedAt: null },
    ]);
    listDevices.mockResolvedValue([{
      deviceId: null, externalRef: 'VP-5566-ZQTF', label: null, siteId: null, siteName: null, tenantId: null,
      tenantName: null, kind: 'inverter', ist: null, soll: null, sollSeq: null, state: null, reason: null,
      blocker: null, lastSeenAt: null, reportedAt: null, provisioned: true, note: null, provisionedAt: vor(9),
    }]);
    render(<GeraeteListePage onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Unbekannte Anmeldungen/ }));
    expect(screen.getByRole('button', { name: 'Alle 1 löschen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Aktionen für VP-5566-ZQTF/ })).toBeInTheDocument();
  });

  it('nennt nach „Alle löschen" die Kennungen, die der Server behalten hat', async () => {
    listPendingEnrollments.mockResolvedValue([
      { externalRef: 'edge-lose-1', deviceInfo: null, csrUpdatedAt: vor(15), everIssued: false, issuedAt: null },
      { externalRef: 'edge-lose-2', deviceInfo: null, csrUpdatedAt: vor(16), everIssued: false, issuedAt: null },
    ]);
    anmeldungenAufraeumen.mockResolvedValue({ geloescht: ['edge-lose-1'], behalten: ['edge-lose-2'] });
    render(<GeraeteListePage onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Unbekannte Anmeldungen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Alle 2 löschen' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Alle 2 löschen' }).at(-1)!);
    expect(await screen.findByTestId('geraete-aufraeumen-hinweis')).toHaveTextContent('1 von 2 blieben');
    expect(screen.getByTestId('geraete-aufraeumen-hinweis')).toHaveTextContent('edge-lose-2');
  });
});
