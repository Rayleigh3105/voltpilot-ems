import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ExternerEmpfaengerAbbestellenScreen, ExternerEmpfaengerBestaetigenScreen } from './ExternerEmpfaengerScreen';

/**
 * Die Links aus den Mails an einen externen Empfänger einer Überwachung (Entscheid 11B): ohne Anmeldung, und erst auf
 * den Knopf. Die Bestätigungs-Mail verspricht, dass beim Ignorieren nichts passiert - ein Link-Prüfer, der die Seite
 * nur lädt, darf weder bestätigen noch abbestellen.
 */
describe('ExternerEmpfaengerBestaetigenScreen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bestätigt erst auf den Knopf - per GET mit dem Token aus der Mail, ohne Anmeldung', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200 } as Response));
    vi.stubGlobal('fetch', fetchMock);
    render(<ExternerEmpfaengerBestaetigenScreen token="Vr3xQ9kTz2mLp8sW" />);

    expect(screen.getByText('Meldungen per E-Mail erhalten?')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Ja, Meldungen erhalten' }));
    await waitFor(() => expect(screen.getByText('Bestätigt')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(url).toContain('/api/v1/meldungen/externe-empfaenger/bestaetigen?token=Vr3xQ9kTz2mLp8sW');
    expect(init?.headers).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Ja, Meldungen erhalten' })).toBeNull();
  });

  it('sagt bei 410, dass der Link nicht mehr gilt und was zu tun ist', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 410 } as Response)));
    render(<ExternerEmpfaengerBestaetigenScreen token="laengst-verbraucht" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, Meldungen erhalten' }));

    await waitFor(() => expect(screen.getByText('Link nicht mehr gültig')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('Haben Sie schon bestätigt, ist nichts weiter zu tun.');
  });

  it('bietet bei einem Serverfehler „Erneut versuchen", und der zweite Versuch kann gelingen', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response);
    vi.stubGlobal('fetch', fetchMock);
    render(<ExternerEmpfaengerBestaetigenScreen token="abc" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, Meldungen erhalten' }));

    await waitFor(() => expect(screen.getByText('Das hat gerade nicht geklappt')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.getByText('Bestätigt')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('ExternerEmpfaengerAbbestellenScreen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bestellt erst auf den Knopf ab - per GET mit dem Token aus der Mail, ohne Anmeldung', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200 } as Response));
    vi.stubGlobal('fetch', fetchMock);
    render(<ExternerEmpfaengerAbbestellenScreen token="Hn4pW8qZc2xLm7sD" />);

    expect(screen.getByText('Meldungen abbestellen?')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Abbestellen' }));
    await waitFor(() => expect(screen.getByText('Abbestellt')).toBeInTheDocument());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(url).toContain('/api/v1/meldungen/externe-empfaenger/abbestellen?token=Hn4pW8qZc2xLm7sD');
    expect(init?.headers).toBeUndefined();
  });

  it('bietet bei einem Serverfehler „Erneut versuchen"', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 500 } as Response)));
    render(<ExternerEmpfaengerAbbestellenScreen token="abc" />);
    fireEvent.click(screen.getByRole('button', { name: 'Abbestellen' }));

    await waitFor(() => expect(screen.getByText('Das hat gerade nicht geklappt')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
  });
});
