import { Recht } from './Recht';
import { useState, type ReactNode } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { ApiError } from '../api';
import { api } from '../apiVoll';
import { entitiesApi } from '../entitiesApi';
import {
  berichtsBelegAus,
  type BerichtsBeleg,
  type EntfernenFolge,
  type GefahrenzoneZustand,
} from '../geraetLoeschen';
import { hashForRoute, messstelleRoute } from '../nav';
import './GeraetGefahrenzone.css';

/**
 * Das ENTFERNEN eines Geräts (vp-anlage-konzept-n1 E6, Scheibe S6; Vorgänger
 * Konzept `vp-loeschen-konzept-l3` E4). EIN Weg: der leise rote Textlink ganz
 * unten auf der Geräteseite (Leitsatz 4) öffnet dieselbe Rückfrage wie der
 * Aufbau-Zeilenmenü-Eintrag (PR #2057, {@link gefahrMenueLabel}) und die
 * Kurzblick-Zeile - EINE Rückfrage, nie eine zweite daneben. Kein Namen tippen
 * mehr (das bleibt der einzige Vorbehalt bei „Anlage löschen", weil dort
 * nichts zurückkommt).
 *
 * <p>Drei Formen, nie ein toter Knopf:
 * <ul>
 *   <li>eine löschbare Kunden-Komponente → ehrliche Folgenliste (was bleibt /
 *       was geht), ohne Rückfrage-Text davor;</li>
 *   <li>der geschützte {@code battery-hybrid} → dieselbe Rückfrage nach dem
 *       Gerät, dessen Seite der Kunde ansieht (vp-wr-loeschen-2: er sucht „den
 *       Wechselrichter löschen", nie „Batterie abmelden"). Dahinter steht
 *       weiter E1: Nennwerte, Entität und Live-Sicht gehen zusammen, der
 *       Optimierer hört auf, einen Phantom-Speicher zu planen;</li>
 *   <li>eine plattform-eigene Grundausstattung ohne Weg → KEIN Link, KEIN
 *       Menü-Eintrag; ihr Grund steht in Technik › Einrichtung.</li>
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
 * Daumen, „Abbrechen" leise darunter), wie bei jeder anderen Rückfrage. Die
 * Folgen und der Zustand kommen als reine Ableitung aus {@code
 * geraetLoeschen.ts}; diese Fläche rendert nur. {@link EntfernenRueckfrage}
 * ist dieselbe Rückfrage auch für die Ladesäule ({@code
 * LadesaeuleEntfernenDialog}) - EIN Dialog für jedes Gerät.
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
  /** Der Anzeigename des Geräts - der Titel der Rückfrage. */
  name: string;
  /** Ob die Rückfrage offen ist - geöffnet über den Textlink, das Zeilenmenü oder die Kurzblick-Zeile. */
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

  // EINE Handlung mit EINEM Namen (vp-wr-loeschen-2): Titel und Folgenliste tragen beide das
  // angeklickte Gerät - was im Einzelnen bleibt und geht, sagt die Folgenliste, kein Fließtext davor.
  const titel = `${name} entfernen?`;

  return (
    <EntfernenRueckfrage
      open={offen}
      title={titel}
      folgen={zustand.folgen}
      confirmLabel="Entfernen"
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
  if (status === 401 || status === 403) return 'Das Entfernen ist mit Ihrer Rolle nicht möglich. Wer Ihr Konto verwaltet, kann es für Sie tun.';
  return e instanceof ApiError && e.message
    ? e.message
    : 'Das ließ sich gerade nicht entfernen. Bitte versuchen Sie es erneut.';
}

/**
 * Die EINE Rückfrage für jedes Gerät (vp-anlage-konzept-n1 E6, Bildschirme e15/e16): das
 * {@code Modal} des Hauses, das am Telefon selbst das Blatt von unten ist - fester Fuß
 * (Hauptknopf zuerst, am Daumen), scrollender Rumpf, Safe-Area. Zwei bis vier Folgen mit
 * Zeichen (✓ bleibt, ✕ endet, i eine sachliche Folge), kein Fließtext davor, kein Name zum
 * Tippen - das bleibt „Anlage löschen" vorbehalten, weil dort nichts zurückkommt. Verwendet
 * auch von {@code LadesaeuleEntfernenDialog} (Wallbox), damit es nie zwei Implementierungen
 * derselben Rückfrage gibt.
 */
export function EntfernenRueckfrage({
  open,
  title,
  folgen,
  confirmLabel,
  recht = 'komponente.loeschen',
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  folgen: EntfernenFolge[];
  confirmLabel: string;
  /** Das Recht am Bestätigungsknopf - dasselbe wie am Server-Endpunkt. */
  recht?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const body = (
    <div className="vp-gz-confirm">
      <div className="vp-gz-folgen">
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
      <Recht aktion={recht}><Button
        variant="primary"
        className="vp-gz-danger-fill"
        onClick={onConfirm}
        disabled={busy}
      >
        {busy ? 'Wird entfernt…' : confirmLabel}
      </Button></Recht>
    </>
  );

  const kopfIcon: ReactNode = <Icon name="trash" size={20} />;

  return (
    <Modal open={open} onClose={onCancel} title={title} icon={kopfIcon} footer={footer}>
      {body}
    </Modal>
  );
}
