import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MeldungenPage } from './MeldungenPage';
import { meldungenApi } from '../meldungen';
import { benachrichtigungenApi } from '../benachrichtigungenApi';
import { ueberwachungApi } from '../ueberwachungApi';
import { api } from '../api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MeldungenPage · Ladefehler', () => {
  it('zeigt einen Fehlerzustand mit „Erneut versuchen“ - nicht zugleich „Wird geladen …“', async () => {
    window.location.hash = '#/meldungen';
    const jetzt = vi.spyOn(meldungenApi, 'jetzt').mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([]);
    render(<MeldungenPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Meldungen konnten nicht geladen werden.');
    expect(screen.queryByText('Wird geladen …')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Erneut versuchen/ }));
    await waitFor(() => expect(jetzt).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('MeldungenPage · Text der Meldung (Kunden-Alarmierung P1)', () => {
  const box = (id: string, kennzeichen: string, ort: string) => ({
    id,
    kennzeichen,
    wertart: 'box.erreichbar',
    schwere: 'warnung' as const,
    anlageId: null,
    anlageName: ort,
    standortId: null,
    ausgeloestAm: '2026-11-13T11:33:00Z',
    zustand: 'aktiv' as const,
    wiederNormalAm: null,
    gesehenVon: null,
    gesehenAm: null,
    erledigtAm: null,
    bezugKennung: null,
    text: {
      wertart: 'box.erreichbar',
      herkunft: 'ab_werk',
      regelName: 'Box erreichbar',
      schwere: 'warnung',
      bezugArt: 'anlage',
      ort,
      bedingung: { art: 'zustand', ziel: ['nicht_erreichbar'], dauer_s: 900, erholen_s: 300 },
      wert: { zahl: null, einheit: null, zustand: 'nicht_erreichbar', satz: null },
      beginn: '2026-11-13T11:18:00Z',
      ende: null,
    },
  });

  it('zeigt Titel als Aussage und die Sätze - keinen Schlüssel, keinen Rohwert', async () => {
    window.location.hash = '#/meldungen';
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([box('a1', 'AL-2026-000002', 'Hof Lindenberg')]);
    render(<MeldungenPage />);
    // P3: die Karte nennt den Titel als Aussage und die Anlage in einer eigenen Zeile.
    expect(await screen.findByTestId('meldung-titel')).toHaveTextContent('Box meldet sich nicht');
    expect(screen.getByText('Hof Lindenberg')).toBeInTheDocument();
    const text = screen.getByTestId('meldung-text');
    expect(text).toHaveTextContent('Meist ist das Internet oder der Strom an der Box unterbrochen.');
    expect(text.textContent).not.toMatch(/nicht_erreichbar|box\.erreichbar|\d{4}-\d{2}-\d{2}T/);
  });

  // Vorgabe des Auftraggebers: das Portal nennt als Beginn den letzten Kontakt der Wallbox, nicht die Auslösezeit.
  it('Wallbox: „seit“ ist der letzte Kontakt, nicht die Auslösezeit', async () => {
    window.location.hash = '#/meldungen';
    const b = box('w1', 'AL-2026-000004', 'Hof Lindenberg');
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([
      { ...b, wertart: 'ladepunkt.wallbox_meldet_sich_nicht', ausgeloestAm: '2026-12-31T15:20:05Z',
        text: { ...b.text, wertart: 'ladepunkt.wallbox_meldet_sich_nicht', beginn: '2026-12-02T14:01:00Z' } },
    ]);
    render(<MeldungenPage />);
    expect(await screen.findByText(/^seit 0?2\.12\./)).toBeInTheDocument();
    expect(screen.queryByText(/^seit 31\.12\./)).toBeNull();
  });

  it('?meldung= hebt die gemeinte Meldung hervor und stellt sie nach vorn', async () => {
    window.location.hash = '#/meldungen?meldung=AL-2026-000009';
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([
      box('a1', 'AL-2026-000002', 'Hof Lindenberg'),
      box('a2', 'AL-2026-000009', 'Werk Lindach'),
    ]);
    render(<MeldungenPage />);
    const gemeint = await screen.findByTestId('meldung-gemeint');
    expect(gemeint).toHaveTextContent('Box meldet sich nicht');
    expect(gemeint).toHaveTextContent('Werk Lindach');
    expect(screen.getAllByTestId('meldung-titel')[0].closest('li')).toBe(gemeint);
  });

  it('?meldung= sucht eine nicht mehr offene Meldung im Verlauf', async () => {
    window.location.hash = '#/meldungen?meldung=a7';
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([]);
    const verlauf = vi.spyOn(meldungenApi, 'verlauf').mockResolvedValue([
      { ...box('a7', 'AL-2026-000007', 'Hof Lindenberg'), zustand: 'erledigt', wiederNormalAm: '2026-11-13T12:05:00Z',
        erledigtAm: '2026-11-13T12:05:00Z',
        text: { ...box('a7', '', 'Hof Lindenberg').text, ende: '2026-11-13T12:00:00Z' } },
    ]);
    render(<MeldungenPage />);
    await waitFor(() => expect(verlauf).toHaveBeenCalled());
    expect(await screen.findByTestId('meldung-entwarnung')).toHaveTextContent(
      'Die Unterbrechung dauerte 42 Minuten.',
    );
  });
});

describe('MeldungenPage · ein Ort (Kunden-Alarmierung P3)', () => {
  const meldung = (id: string, schwere: 'hinweis' | 'warnung' | 'dringend', extra: Record<string, unknown> = {}) => ({
    id,
    kennzeichen: `AL-2026-00000${id.length}`,
    wertart: schwere === 'hinweis' ? 'anlage.preis.jetzt' : 'box.erreichbar',
    schwere,
    anlageId: 'anl-1',
    anlageName: 'Zuhause',
    standortId: null,
    ausgeloestAm: '2026-11-13T11:18:00Z',
    zustand: 'aktiv' as const,
    wiederNormalAm: null,
    gesehenVon: null,
    gesehenAm: null,
    erledigtAm: null,
    bezugKennung: 'anlage:anl-1',
    ueberwachungId: `regel-${id}`,
    text: null,
    ...extra,
  });

  function ohneWeg() {
    vi.spyOn(benachrichtigungenApi, 'emailZustand').mockResolvedValue({
      ziel: 'sommer@voltpilot.local', bestaetigt: true, aktiv: true, abSchwere: 'warnung',
      zusammenfassungAktiv: false, zusammenfassungUhrzeit: '07:00:00',
    });
    vi.spyOn(benachrichtigungenApi, 'pushAbos').mockResolvedValue([]);
  }

  it('Hinweise stehen unter „Leise“, nicht als Karte; Öffnen gilt als gesehen, ohne Knopf „Gesehen“', async () => {
    window.location.hash = '#/meldungen';
    ohneWeg();
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([meldung('w1', 'warnung'), meldung('h1', 'hinweis')]);
    const gesehen = vi.spyOn(meldungenApi, 'gesehen').mockImplementation(async (id: string) => ({
      ...meldung(id, id === 'h1' ? 'hinweis' : 'warnung'), gesehenVon: 'Sommer', gesehenAm: '2026-11-13T11:20:00Z',
    }));
    render(<MeldungenPage />);
    expect(await screen.findAllByTestId('meldung-karte')).toHaveLength(1);
    expect(screen.getByTestId('meldungen-leise')).toHaveTextContent('Leise');
    await waitFor(() => expect(gesehen).toHaveBeenCalledWith('w1'));
    expect(screen.queryByRole('button', { name: 'Gesehen' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Zur Anlage' })).toHaveAttribute('href', '#/anlage/anl-1');
  });

  it('„Alles ruhig“ zeigt ohne Push-Gerät die E-Mail-Zeile und „Push … einschalten“', async () => {
    window.location.hash = '#/meldungen';
    ohneWeg();
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([]);
    render(<MeldungenPage />);
    expect(await screen.findByText('Alles ruhig')).toBeInTheDocument();
    expect(await screen.findByTestId('erste-einrichtung-email')).toHaveTextContent('E-Mail an sommer@voltpilot.local');
  });

  it('mit Push-Gerät steht keine Einrichtung unter „Alles ruhig“', async () => {
    window.location.hash = '#/meldungen';
    vi.spyOn(benachrichtigungenApi, 'emailZustand').mockResolvedValue(undefined);
    vi.spyOn(benachrichtigungenApi, 'pushAbos').mockResolvedValue([
      { id: 'p1', geraet: 'iPhone', aktiv: true, abSchwere: 'warnung', erstelltAm: null, endpoint: null },
    ]);
    const jetzt = vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([]);
    render(<MeldungenPage />);
    expect(await screen.findByText('Alles ruhig')).toBeInTheDocument();
    await waitFor(() => expect(jetzt).toHaveBeenCalled());
    expect(screen.queryByTestId('erste-einrichtung')).toBeNull();
  });

  it('der Verlauf nennt Ende und Dauer statt „seit“', async () => {
    window.location.hash = '#/meldungen?reiter=verlauf';
    ohneWeg();
    vi.spyOn(meldungenApi, 'verlauf').mockResolvedValue([
      meldung('v1', 'warnung', { zustand: 'erledigt', erledigtAm: '2026-11-13T12:00:00Z' }),
    ]);
    render(<MeldungenPage />);
    expect(await screen.findByTestId('meldung-dauer')).toHaveTextContent('42 Min.');
  });

  it('„Einstellen“ zeigt „Das melden wir“ als Schalter; ein Tipp zeigt Wartezeit und Empfänger; Schalten ruft die Route', async () => {
    window.location.hash = '#/meldungen?reiter=einstellen';
    ohneWeg();
    vi.spyOn(benachrichtigungenApi, 'webhookZiele').mockResolvedValue([]);
    vi.spyOn(benachrichtigungenApi, 'telegramStatus').mockResolvedValue({ verfuegbar: false, ziele: [] });
    vi.spyOn(benachrichtigungenApi, 'ruhezeit').mockResolvedValue({
      regeln: '{"werktags":{"von":"22:00","bis":"07:00"},"wochenende":{"von":"22:00","bis":"07:00"}}',
      zeitzone: 'Europe/Berlin', dringendDurch: true, vorgabe: true,
    });
    vi.spyOn(benachrichtigungenApi, 'emailZustand').mockResolvedValue({
      ziel: 'sommer@voltpilot.local', bestaetigt: true, aktiv: true, abSchwere: 'warnung', herkunft: 'anmeldung',
      zusammenfassungAktiv: false, zusammenfassungUhrzeit: '07:00:00',
    });
    vi.spyOn(benachrichtigungenApi, 'ruhezeitProbe').mockResolvedValue(null);
    vi.spyOn(api, 'listSites').mockResolvedValue({ eintraege: [{ id: 'anl-1', name: 'Zuhause' }], teilansicht: { sichtbar: 1 } } as never);
    const box = {
      id: 'r1', name: null, wertart: 'box.erreichbar', schwere: 'warnung' as const, herkunft: 'ab_werk', aktiv: true,
      probelaufBis: null, bezugJson: '{"anlage":"anl-1"}', standortId: null,
      bedingung: { art: 'zustand', ziel: ['nicht_erreichbar'], dauer_s: 900 },
      empfaenger: [{ person: null, rolle: 'kundenadministrator', name: null }], fassung: 1,
    };
    vi.spyOn(meldungenApi, 'regeln').mockResolvedValue([box]);
    const schalten = vi.spyOn(ueberwachungApi, 'schalten').mockResolvedValue({ ...box, aktiv: false });
    render(<MeldungenPage />);
    const zeile = await screen.findByTestId('melden-wir-zeile');
    expect(zeile).toHaveTextContent('Box meldet sich nicht');
    expect(zeile).toHaveTextContent('nach 15 Minuten');
    fireEvent.click(screen.getByRole('button', { name: /Box meldet sich nicht/ }));
    expect(screen.getByTestId('melden-wir-details')).toHaveTextContent('an Kundenadministratoren');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Box meldet sich nicht' }));
    await waitFor(() => expect(schalten).toHaveBeenCalledWith('r1', false));
    const wege = await screen.findByTestId('so-erreichen-wir-sie');
    // P2: die Anmelde-Adresse ist ab Werk der E-Mail-Weg, die Ruhezeit ist die Vorgabe der Kundenart.
    expect(wege).toHaveTextContent('Ihre Anmelde-Adresse - ab Werk eingeschaltet');
    expect(wege).toHaveTextContent('Vorgabe - gilt, bis Sie etwas ändern');
  });

  // VOE-598 Kriterium 4: eine nicht ausgewertete Regel sagt einmal, warum - auch aufgeklappt
  it('eine aufgeklappte, nicht verfügbare Meldung nennt den Grund nur einmal und keine Wartezeit', async () => {
    window.location.hash = '#/meldungen?reiter=einstellen';
    ohneWeg();
    vi.spyOn(benachrichtigungenApi, 'webhookZiele').mockResolvedValue([]);
    vi.spyOn(benachrichtigungenApi, 'telegramStatus').mockResolvedValue({ verfuegbar: false, ziele: [] });
    vi.spyOn(benachrichtigungenApi, 'ruhezeit').mockResolvedValue(undefined as never);
    vi.spyOn(benachrichtigungenApi, 'ruhezeitProbe').mockResolvedValue(null);
    vi.spyOn(api, 'listSites').mockResolvedValue({ eintraege: [], teilansicht: { sichtbar: 0 } } as never);
    vi.spyOn(meldungenApi, 'regeln').mockResolvedValue([{
      id: 'r2', name: 'Gerät meldet Störung', wertart: 'geraet.meldet_stoerung', schwere: 'warnung', herkunft: 'eigen',
      aktiv: true, probelaufBis: null, bezugJson: '{"anlage":"anl-1"}', standortId: null,
      bedingung: { art: 'zustand', ziel: ['stoerung'], dauer_s: 900 }, empfaenger: [], fassung: 1,
      nichtVerfuegbar: 'Die Prüfung dafür läuft noch nicht.',
    }]);
    render(<MeldungenPage />);
    const zeile = await screen.findByTestId('melden-wir-zeile');
    fireEvent.click(screen.getByRole('button', { name: /Gerät meldet Störung/ }));
    expect(zeile.textContent?.split('Die Prüfung dafür läuft noch nicht.')).toHaveLength(2);
    expect(screen.getByTestId('melden-wir-details')).not.toHaveTextContent('Meldet');
  });

  const oeffneEinstellen = () => {
    window.location.hash = '#/meldungen?reiter=einstellen';
    ohneWeg();
    vi.spyOn(benachrichtigungenApi, 'webhookZiele').mockResolvedValue([]);
    vi.spyOn(benachrichtigungenApi, 'telegramStatus').mockResolvedValue({ verfuegbar: false, ziele: [] });
    vi.spyOn(benachrichtigungenApi, 'ruhezeit').mockResolvedValue(undefined as never);
    vi.spyOn(benachrichtigungenApi, 'ruhezeitProbe').mockResolvedValue(null);
    vi.spyOn(api, 'listSites').mockResolvedValue({ eintraege: [], teilansicht: { sichtbar: 0 } } as never);
  };
  // Nur `regeln()` füllt diese Felder; jede Antwort auf eine Änderung trägt sie leer.
  const ohneListenfelder = { ereignisName: null, dingName: null, nichtVerfuegbar: null };

  // VOE-598: die Schalter sagen die Wahrheit - auch nach dem Schalten
  it('eine geschaltete Zählerzeile behält ihr Ereignis und ihren Zähler', async () => {
    oeffneEinstellen();
    const zaehler = {
      id: 'r3', name: 'Beobachtung der Messstelle', wertart: 'messstelle.beobachtung', schwere: 'warnung' as const,
      herkunft: 'ab_werk', aktiv: true, probelaufBis: null, bezugJson: '{"messstelle":"m1"}', standortId: null,
      bedingung: { art: 'zustand', dauer_s: 3600 }, empfaenger: [], fassung: 1,
      ereignisName: 'Liefert keine Daten', dingName: 'Halle',
    };
    vi.spyOn(meldungenApi, 'regeln').mockResolvedValue([zaehler]);
    const schalten = vi.spyOn(ueberwachungApi, 'schalten')
      .mockResolvedValue({ ...zaehler, ...ohneListenfelder, aktiv: false });
    render(<MeldungenPage />);
    const zeile = await screen.findByTestId('melden-wir-zeile');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Liefert keine Daten, Halle' }));
    await waitFor(() => expect(schalten).toHaveBeenCalledWith('r3', false));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Liefert keine Daten, Halle' })).toBeEnabled());
    expect(zeile).toHaveTextContent('Liefert keine Daten');
    expect(zeile).toHaveTextContent('Halle');
  });

  it('eine geänderte, nicht verfügbare Regel bleibt ohne Schalter', async () => {
    oeffneEinstellen();
    const eigene = {
      id: 'r4', name: 'Gerät meldet Störung', wertart: 'geraet.meldet_stoerung', schwere: 'warnung' as const,
      herkunft: 'eigen', aktiv: true, probelaufBis: null, bezugJson: '{"anlage":"anl-1"}', standortId: null,
      bedingung: { art: 'zustand', ziel: ['stoerung'], dauer_s: 900, erholen_s: 300 }, empfaenger: [], fassung: 1,
      nichtVerfuegbar: 'Die Prüfung dafür läuft noch nicht.',
    };
    vi.spyOn(meldungenApi, 'regeln').mockResolvedValue([eigene]);
    const aendern = vi.spyOn(ueberwachungApi, 'aendern')
      .mockResolvedValue({ ...eigene, ...ohneListenfelder, fassung: 2 });
    render(<MeldungenPage />);
    const zeile = await screen.findByTestId('melden-wir-zeile');
    fireEvent.click(screen.getByRole('button', { name: /Gerät meldet Störung/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ändern' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(aendern).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull());
    expect(zeile).toHaveTextContent('Die Prüfung dafür läuft noch nicht.');
    expect(screen.queryByRole('checkbox', { name: 'Gerät meldet Störung' })).toBeNull();
  });
});

describe('MeldungenPage · Zustellstand und Ausfall (Kunden-Alarmierung P4)', () => {
  const meldung = (id: string) => ({
    id,
    kennzeichen: 'AL-2026-000002',
    wertart: 'box.erreichbar',
    schwere: 'warnung' as const,
    anlageId: 'anl-1',
    anlageName: 'Hof Lindenberg',
    standortId: null,
    ausgeloestAm: '2026-11-13T11:18:00Z',
    zustand: 'aktiv' as const,
    wiederNormalAm: null,
    gesehenVon: 'Eva',
    gesehenAm: '2026-11-13T11:20:00Z',
    erledigtAm: null,
    bezugKennung: 'anlage:anl-1',
    ueberwachungId: 'regel-1',
    text: null,
  });

  it('jede Karte nennt, wie sie ankam; ein ausgefallener Weg steht als Karte darüber', async () => {
    window.location.hash = '#/meldungen';
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([meldung('a1')]);
    vi.spyOn(benachrichtigungenApi, 'emailZustand').mockResolvedValue(undefined);
    vi.spyOn(benachrichtigungenApi, 'pushAbos').mockResolvedValue([]);
    const zustellung = vi.spyOn(benachrichtigungenApi, 'zustellung').mockResolvedValue([
      {
        meldungId: 'a1',
        still: null,
        stillDurch: null,
        wege: [
          { weg: 'email', anlass: 'ausgeloest', zustand: 'gesendet', grund: null, am: '2026-11-13T11:34:00Z', versuche: 1 },
          { weg: 'webpush', anlass: 'ausgeloest', zustand: 'gesendet', grund: null, am: '2026-11-13T11:34:00Z', versuche: 1 },
        ],
      },
    ]);
    vi.spyOn(benachrichtigungenApi, 'ausfaelle').mockResolvedValue([
      { weg: 'webpush', id: 'p1', name: 'Evas iPhone', seit: '2026-11-13T10:00:00Z' },
    ]);
    render(<MeldungenPage />);
    expect(await screen.findByTestId('meldung-zustellung')).toHaveTextContent(/^Gemeldet: E-Mail .*12:34 · Push .*12:34$/);
    expect(zustellung).toHaveBeenCalledWith(['a1']);
    const ausfall = await screen.findByTestId('weg-ausfall');
    expect(ausfall).toHaveTextContent('Push auf „Evas iPhone“ ist abgemeldet');
    fireEvent.click(screen.getByRole('button', { name: 'Wege einstellen' }));
    expect(await screen.findByTestId('meldungen-einstellen')).toBeInTheDocument();
  });

  it('ohne Antwort zum Zustellstand bleibt die Karte, wie sie ist - kein Fehler', async () => {
    window.location.hash = '#/meldungen';
    vi.spyOn(meldungenApi, 'jetzt').mockResolvedValue([meldung('a1')]);
    vi.spyOn(benachrichtigungenApi, 'emailZustand').mockResolvedValue(undefined);
    vi.spyOn(benachrichtigungenApi, 'pushAbos').mockResolvedValue([]);
    vi.spyOn(benachrichtigungenApi, 'zustellung').mockRejectedValue(new Error('down'));
    vi.spyOn(benachrichtigungenApi, 'ausfaelle').mockRejectedValue(new Error('down'));
    render(<MeldungenPage />);
    expect(await screen.findByTestId('meldung-karte')).toBeInTheDocument();
    expect(screen.queryByTestId('meldung-zustellung')).toBeNull();
    expect(screen.queryByTestId('weg-ausfall')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
