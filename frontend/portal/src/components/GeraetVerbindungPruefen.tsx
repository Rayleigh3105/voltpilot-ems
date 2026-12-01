import { useState } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { Button } from '../../designsystem/components/core/Button';
import { api } from '../apiVoll';
import { testErgebnis, type TestErgebnis } from '../komponentenAssistent';
import { boxSeiteHash } from '../nav';
import './GeraetVerbindungPruefen.css';

/** Was „Verbindung prüfen" für EIN Gerät braucht - dieselben Felder wie ihr gespeicherter Weg. */
export interface PruefbareKomponente {
  id: string;
  templateRef: string | null;
  templateVersion?: number | null;
  role?: string | null;
  connection?: Record<string, unknown> | null;
  communication?: string | null;
}

/** Zwei bis drei Handgriffe je Anschlussweg - nie eine Aussage, die das Portal nicht wissen kann. */
function tippsFuer(communication: string | null | undefined): string[] {
  if (communication === 'ocpp') {
    return [
      'Hat die Wallbox Strom?',
      'Ist sie mit dem Netzwerk verbunden (Kabel oder WLAN)?',
      'Stimmt die Adresse in der Wallbox?',
    ];
  }
  return [
    'Hat das Gerät Strom?',
    'Ist die Verbindung zur Box in Ordnung (Kabel, WLAN oder Funk)?',
    'Zeigt das Gerät selbst eine Störung an?',
  ];
}

/**
 * Der Störfall einer Geräteseite (vp-anlage-konzept-n1 §6.4, E-los/S0-Folge, Scheibe S5):
 * statt des Bildes stehen die Handgriffe, die wirklich helfen, und „Verbindung prüfen" -
 * derselbe Test wie bei der Einrichtung (`AnlegenFlow`), nur ohne den vollen Assistenten.
 *
 * Ist die VoltPilot-Box selbst offline, liegt die Ursache dort - die Seite behauptet dann
 * nichts über DIESES Gerät, sondern verweist auf die Box-Seite (ihr eigener Störfall, x2).
 */
export function GeraetVerbindungPruefen({
  siteId,
  geraetName,
  seitWann,
  boxOffline,
  boxRef,
  boxDeviceId,
  komponente,
  communication,
  onErneutGeladen,
}: {
  siteId: string;
  geraetName: string;
  /** „seit 14:02" o. ä. - schon formatiert vom Kopf-Zustand dieser Seite. */
  seitWann: string | null;
  boxOffline: boolean;
  /** Nur gebraucht, wenn `boxOffline` - der Weg zur Box-Seite (vp-anlage-konzept-n1 §6.5, x2). */
  boxRef?: string;
  boxDeviceId?: string;
  /** `null` = kein gespeicherter Verbindungsweg (z. B. eine OCPP-Wallbox) - der Knopf lädt dann nur neu. */
  komponente: PruefbareKomponente | null;
  /**
   * Der Anschlussweg für die Handgriffe - EIGENSTÄNDIG von `komponente`, weil eine Wallbox (OCPP) nie
   * eine `templateRef` hat und `komponente` darum schon null ist, ihre Handgriffe aber dennoch die
   * wallbox-eigenen sein sollen. Fehlt er, gilt `komponente?.communication`.
   */
  communication?: string | null;
  onErneutGeladen: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [ergebnis, setErgebnis] = useState<TestErgebnis | null>(null);

  if (boxOffline) {
    return (
      <div className="vp-verbindung-pruefen" data-testid="geraet-held-stoerung">
        <p className="vp-verbindung-satz">
          Ihre VoltPilot-Box ist offline. {geraetName} kann sich deshalb nicht melden.
        </p>
        <a className="vp-btn vp-btn--outline vp-btn--md" href={boxSeiteHash(siteId, boxRef ?? null)}>
          Zur Box <Icon name="chevron-right" size={15} />
        </a>
      </div>
    );
  }

  async function pruefen() {
    if (!komponente?.templateRef) {
      onErneutGeladen();
      return;
    }
    setBusy(true);
    try {
      const antwort = await api.testComponentConnection(siteId, {
        templateRef: komponente.templateRef,
        templateVersion: komponente.templateVersion ?? undefined,
        role: komponente.role ?? undefined,
        connection: komponente.connection ?? {},
        deviceId: boxDeviceId,
        entityId: komponente.id,
      });
      setErgebnis(testErgebnis(antwort));
    } catch {
      setErgebnis(testErgebnis(null));
    } finally {
      setBusy(false);
    }
  }

  const knopfText = komponente?.templateRef
    ? (busy ? 'Prüft …' : ergebnis ? 'Erneut prüfen' : 'Verbindung prüfen')
    : 'Erneut prüfen';

  return (
    <div className="vp-verbindung-pruefen" data-testid="geraet-held-stoerung">
      <p className="vp-verbindung-titel">Was Sie prüfen können</p>
      <ol className="vp-verbindung-tipps">
        {tippsFuer(communication ?? komponente?.communication).map((t, i) => (
          <li key={i}>
            <span className="n">{i + 1}</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      {seitWann && <p className="vp-verbindung-seit">Meldet sich nicht · {seitWann}</p>}
      <Button
        variant="outline"
        iconLeft={<Icon name="refresh-cw" size={15} />}
        onClick={() => void pruefen()}
        disabled={busy}
      >
        {knopfText}
      </Button>
      {ergebnis && (
        <p className={`vp-verbindung-ergebnis is-${ergebnis.zustand === 'bestanden' ? 'ok' : 'warn'}`} role="status">
          <Icon name={ergebnis.zustand === 'bestanden' ? 'check' : 'alert-triangle'} size={15} />
          <span>{ergebnis.text}</span>
        </p>
      )}
    </div>
  );
}
