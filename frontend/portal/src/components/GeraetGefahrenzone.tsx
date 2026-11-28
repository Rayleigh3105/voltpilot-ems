import { Recht } from './Recht';
import { useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { Modal } from '../../designsystem/components/shell/Modal';
import { ApiError } from '../api';
import { api } from '../apiVoll';
import { entitiesApi } from '../entitiesApi';
import { ADOPT_FORBIDDEN_MSG } from '../setupPath';
import {
  berichtsBelegAus,
  type BerichtsBeleg,
  type EntfernenFolge,
  type GefahrenzoneZustand,
} from '../geraetLoeschen';
import { hashForRoute, messstelleRoute } from '../nav';
import './GeraetGefahrenzone.css';

/**
 * Das ENTFERNEN eines Geräts (Konzept `vp-loeschen-konzept-l3`, E4) - seit den
 * Geräteseiten „Ein Blick, eine Antwort" (V7) kein roter Kasten am Seitenende
 * mehr, sondern ein Eintrag im Menü „⋯" mit DERSELBEN Rückfrage und DENSELBEN
 * Folgen.
 *
 * <p>Drei Formen, nie ein toter Knopf ({@link gefahrMenueLabel}):
 * <ul>
 *   <li>eine löschbare Kunden-Komponente → „Komponente entfernen …" mit
 *       ehrlicher Folgenliste (was bleibt / was geht) und Namen-Bestätigung;</li>
 *   <li>der geschützte {@code battery-hybrid} → „&lt;Name&gt; entfernen …" nach
 *       dem, was der Kunde angeklickt hat (vp-wr-loeschen-2: er sucht „den
 *       Wechselrichter löschen", nie „Batterie abmelden"). Dahinter steht
 *       weiter E1: Nennwerte, Entität und Live-Sicht gehen zusammen, der
 *       Optimierer hört auf, einen Phantom-Speicher zu planen;</li>
 *   <li>eine plattform-eigene Grundausstattung ohne Weg → KEIN Menü-Eintrag;
 *       ihr Grund steht in Technik › Einrichtung.</li>
 * </ul>
 *
 * <p>Lehnt der Server das Entfernen ab, weil freigegebene Berichtsstände die
 * Komponente zitieren (UEMS AP-12 IP-12, 409 {@code berichts_belege}), schließt
 * die Rückfrage und am Seitenende stehen Grund UND Weg: der Satz mit der Liste
 * der Stände und je zitierter Messstelle der Sprung dorthin, wo die Bindung
 * endet. Geschrieben ist in dem Fall nichts.
 *
 * <p>Die Rückfrage ist das {@code Modal} des Hauses - am Rechner zentriert, am
 * Telefon ist dasselbe Modal das Blatt von unten mit festem Fuß (Hauptknopf am
 * Daumen, „Abbrechen" leise darunter), wie bei jeder anderen Rückfrage
 * ({@code ConfirmDialog}). Die Folgen und der Zustand kommen als reine
 * Ableitung aus {@code geraetLoeschen.ts}; diese Fläche rendert nur.
 */
export function GeraetGefahrenzone({
  siteId,
  zustand,
  name,
  offen,
  onSchliessen,
  onDone,
}: {
  siteId: string;
  zustand: GefahrenzoneZustand;
  /** Der Anzeigename des Geräts - Titel der Rückfrage und das Wort zum Tippen. */
  name: string;
  /** Ob die Rückfrage offen ist - geöffnet wird sie über das Menü „⋯". */
  offen: boolean;
  onSchliessen: () => void;
  /** Neu laden, nachdem etwas entfernt wurde. */
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [beleg, setBeleg] = useState<BerichtsBeleg | null>(null);

  if (zustand == null || zustand.kind === 'geschuetzt') return null;

  async function entfernen() {
    if (zustand == null) return;
    setBusy(true);
    setFehler(null);
    try {
      if (zustand.kind === 'batterie') {
        await api.unregisterBattery(siteId);
      } else if (zustand.kind === 'entfernen') {
        await entitiesApi.removeComponent(siteId, zustand.entity.id);
      }
      setBusy(false);
      onDone();
    } catch (e) {
      const b = e instanceof ApiError ? berichtsBelegAus(e.status, e.body) : null;
      if (b) {
        // Ein Beleg: nichts ist geschrieben - die Rückfrage hat ihre Frage verloren.
        setBeleg(b);
        setBusy(false);
        onSchliessen();
        return;
      }
      setFehler(fehlerText(e));
      setBusy(false);
    }
  }

  const schliessen = () => {
    if (busy) return;
    setFehler(null);
    onSchliessen();
  };

  // Beleg freigegebener Berichtsstände: Grund UND Weg, kein Knopf mehr.
  if (beleg) {
    return (
      <section className="vp-gz" aria-label="Entfernen nicht möglich">
        <div className="vp-gz-blocked" data-testid="gz-berichts-belege">
          <Icon name="lock" size={16} aria-hidden />
          <div>
            <p>{beleg.satz}</p>
            {beleg.messstellen.length > 0 && (
              <ul className="vp-gz-belege">
                {beleg.messstellen.map((m) => (
                  <li key={m.id}>
                    <a href={hashForRoute(messstelleRoute(m.id))}>
                      Zur Messstelle {m.kennzeichen} {m.name}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    );
  }

  const istBatterie = zustand.kind === 'batterie';
  // EINE Handlung mit EINEM Namen (vp-wr-loeschen-2): Titel, Satz, Knopf und das Wort zum Tippen
  // tragen alle das angeklickte Gerät - was im Einzelnen bleibt und geht, sagt die Folgenliste.
  const titel = `„${name}“ entfernen?`;
  const intro = istBatterie
    ? `VoltPilot entfernt „${name}“ aus Ihrer Anlage - das lässt sich nicht rückgängig machen.`
    : 'VoltPilot hört auf, dieses Gerät zu lesen und zu steuern. Das lässt sich nicht '
      + 'rückgängig machen.';
  const bestaetigen = 'Endgültig entfernen';

  return (
    <GefahrBestaetigung
      open={offen}
      title={titel}
      intro={intro}
      folgen={zustand.folgen}
      confirmName={name}
      confirmLabel={bestaetigen}
      busy={busy}
      error={fehler}
      onConfirm={() => void entfernen()}
      onCancel={schliessen}
    />
  );
}

/**
 * Der Eintrag im Menü „⋯" - oder null, wenn es keinen Weg gibt (dann steht
 * der Grund in Technik › Einrichtung, nie ein Knopf ins Leere). Der
 * {@code battery-hybrid}-Eintrag heißt nach dem Gerät, dessen Seite der Kunde
 * ansieht (vp-wr-loeschen-2) - „Batterie abmelden" suchte dort niemand.
 */
export function gefahrMenueLabel(zustand: GefahrenzoneZustand | null | undefined,
    name: string): string | null {
  if (!zustand) return null;
  if (zustand.kind === 'batterie') return `${name} entfernen …`;
  if (zustand.kind === 'entfernen') return 'Komponente entfernen …';
  return null;
}

/** 401/403/404 = die Kundenroute fehlt (älteres Backend) → ehrlicher Hinweis. */
function fehlerText(e: unknown): string {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 401 || status === 403) return ADOPT_FORBIDDEN_MSG;
  return e instanceof ApiError && e.message
    ? e.message
    : 'Das ließ sich gerade nicht entfernen. Bitte versuchen Sie es erneut.';
}

/**
 * Die Rückfrage: das {@code Modal} des Hauses, das am Telefon selbst das Blatt
 * von unten ist - fester Fuß (Hauptknopf zuerst, am Daumen), scrollender Rumpf,
 * Safe-Area, wie jede andere Rückfrage ({@code ConfirmDialog}). Ein eigenes
 * Bottom-Sheet stand hier bis vp-wr-loeschen-2 und hatte den Fuß des Verlaufs
 * (jeder Knopf volle Breite, „Abbrechen" ÜBER dem roten Knopf) statt des
 * Rückfrage-Fußes. Der Bestätigungsknopf bleibt gesperrt, bis der Name exakt
 * getippt ist (Zwei-Stufen-Schutz für die destruktive Aktion).
 */
function GefahrBestaetigung({
  open,
  title,
  intro,
  folgen,
  confirmName,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  intro: string;
  folgen: EntfernenFolge[];
  confirmName: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [getippt, setGetippt] = useState('');
  const gesperrt = getippt.trim() !== confirmName.trim();

  const body = (
    <div className="vp-gz-confirm">
      <p className="vp-gz-intro">{intro}</p>
      <div className="vp-gz-folgen">
        <div className="vp-gz-folgen-h">Was passiert</div>
        <ul data-testid="gz-folgen">
          {folgen.map((f) => (
            <li key={f.text} className={`vp-gz-folge vp-gz-folge--${f.art}`}>
              <span className="vp-gz-marker" aria-hidden>
                {f.art === 'keep' ? '✓' : f.art === 'gone' ? '✕' : 'i'}
              </span>
              <span>{f.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="vp-gz-field">
        <Input
          label={`Zum Bestätigen den Namen tippen: „${confirmName}“`}
          placeholder={confirmName}
          value={getippt}
          autoComplete="off"
          spellCheck={false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setGetippt(e.target.value)}
        />
      </div>
      {error && (
        <div className="vp-alert vp-alert-err" role="alert" style={{ marginTop: 'var(--vp-space-3)' }}>
          {error}
        </div>
      )}
    </div>
  );

  const footer = (
    <>
      <Button variant="ghost" onClick={onCancel} disabled={busy}>
        Abbrechen
      </Button>
      <Recht aktion="komponente.loeschen"><Button
        variant="primary"
        className="vp-gz-danger-fill"
        onClick={onConfirm}
        disabled={busy || gesperrt}
      >
        {busy ? 'Wird entfernt…' : confirmLabel}
      </Button></Recht>
    </>
  );

  const kopfIcon: ReactNode = <Icon name="trash" size={20} />;

  // Beim Schließen den getippten Namen vergessen, damit die nächste Rückfrage
  // wieder sicher gesperrt startet.
  const abbrechen = () => {
    setGetippt('');
    onCancel();
  };

  return (
    <Modal open={open} onClose={abbrechen} title={title} icon={kopfIcon} footer={footer}>
      {body}
    </Modal>
  );
}
