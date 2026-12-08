import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { register, loginWithCredentials } = vi.hoisted(() => ({
  register: vi.fn(),
  loginWithCredentials: vi.fn(),
}));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  register,
}));
vi.mock('./auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./auth')>()),
  loginWithCredentials,
}));

import { RegisterForm } from './Registrierung';
import { passwortFehler } from './passwortRegel';

// AP-20 E12: mindestens 12 Zeichen, nicht der Benutzername (= E-Mail).
describe('Passwort-Vorgabe der Selbstregistrierung', () => {
  beforeEach(() => {
    register.mockReset().mockResolvedValue({});
    loginWithCredentials.mockReset().mockResolvedValue(undefined);
  });

  function ausfuellen(passwort: string, email = 'erika@example.com') {
    render(<RegisterForm onBack={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: /Für mein Zuhause/ }));
    fireEvent.change(screen.getByLabelText('Ihr Name'), { target: { value: 'Erika Kaiser' } });
    fireEvent.change(screen.getByLabelText('E-Mail-Adresse'), { target: { value: email } });
    const feld = screen.getByLabelText('Passwort');
    fireEvent.change(feld, { target: { value: passwort } });
    fireEvent.blur(feld);
    fireEvent.click(screen.getByRole('button', { name: /Konto erstellen|Registrieren/ }));
  }

  it('lehnt 11 Zeichen ab und schickt nichts an die API', async () => {
    ausfuellen('abcdefghijk');
    expect(await screen.findByText('Noch 1 Zeichen – mindestens 12 sind nötig.')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  it('nimmt 12 Zeichen an', async () => {
    ausfuellen('abcdefghijkl');
    await waitFor(() => expect(register).toHaveBeenCalledWith({
      name: 'Erika Kaiser', email: 'erika@example.com', password: 'abcdefghijkl', zweck: 'zuhause',
    }));
  });

  it('lehnt ein Passwort ab, das der E-Mail-Adresse (Benutzername) gleicht', async () => {
    ausfuellen('Erika@Example.com');
    expect(await screen.findByText('Das Passwort darf nicht Ihr Name oder Ihre E-Mail-Adresse sein.')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  // D2 (Anlage-Flow a1): die eine Frage wählt den Weg beim Anlegen - ohne Antwort geht nichts an die API.
  it('fragt „Für mein Zuhause“ / „Für einen Betrieb“ - ohne Wahl wird nichts gesendet', async () => {
    render(<RegisterForm onBack={() => {}} />);
    fireEvent.change(screen.getByLabelText('Ihr Name oder Firmenname'), { target: { value: 'Sonnenhof GmbH' } });
    fireEvent.change(screen.getByLabelText('E-Mail-Adresse'), { target: { value: 'info@sonnenhof.example' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'ein-langes-passwort' } });
    fireEvent.click(screen.getByRole('button', { name: /Konto erstellen/ }));
    expect(await screen.findByText('Bitte wählen Sie, wofür Sie VoltPilot nutzen.')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Für einen Betrieb/ }));
    expect(screen.getByLabelText('Name Ihres Unternehmens')).toHaveValue('Sonnenhof GmbH');
    fireEvent.click(screen.getByRole('button', { name: /Konto erstellen/ }));
    await waitFor(() => expect(register).toHaveBeenCalledWith(expect.objectContaining({ zweck: 'unternehmen' })));
  });

  // Konzept Anlagenarten S4 (AK-6 A): die Karten setzen keine PV-Anlage und keinen Speicher voraus - ein Hof oder eine
  // Biogasanlage findet sich in der zweiten Karte wieder.
  it('die beiden Karten sprechen allgemein, ohne PV und Speicher', () => {
    render(<RegisterForm onBack={() => {}} />);
    expect(screen.getByRole('radio', { name: /^Für mein Zuhause\s*Strom im Haus sehen und steuern$/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Für einen Betrieb\s*Gewerbe, Hof oder Erzeugeranlage$/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/PV|Speicher|Solar/);
  });

  it('nennt die Vorgabe im Hinweis mit 12 Zeichen', () => {
    render(<RegisterForm onBack={() => {}} />);
    expect(screen.getByText(/Mindestens 12 Zeichen/)).toBeInTheDocument();
  });

  it('lehnt auch den Namen als Passwort ab', () => {
    expect(passwortFehler('Erika Kaiser1', 'erika@example.com', 'erika kaiser1')).toBe(
      'Das Passwort darf nicht Ihr Name oder Ihre E-Mail-Adresse sein.',
    );
    expect(passwortFehler('', 'x')).toBe('Bitte wählen Sie ein Passwort mit mindestens 12 Zeichen.');
    expect(passwortFehler('abcdefghijkl', '', '')).toBeNull();
  });
});
