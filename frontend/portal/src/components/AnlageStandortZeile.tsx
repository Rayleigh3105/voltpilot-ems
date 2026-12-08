import { useRollen } from '../rollen';
import { Icon } from '../../designsystem/components/core/Icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type StandorteAmStichtag, type Unternehmen } from '../api';
import {
  gehoertZuText,
  KNOPF_GEHOERT_ZU_AENDERN,
  STANDORT_OBJEKT_LABEL,
  standortDerAnlage,
  standortZeile,
  type AnlageStandort,
} from '../anlageStandort';
import { mehrereStandorte } from '../anlageOrtBerichtigen';
import { geplantZeile, tagPlus } from '../anlageUmziehen';
import { AnlageStandortDialog } from './AnlageStandortDialog';
import { StandortDialog } from './StandortDialog';

/**
 * Liest, zu welchem Standort die Anlage heute gehört (`GET /api/v1/standorte`).
 * Scheitert das Lesen oder hat die Anlage keinen, ist `anlageStandort` `null` —
 * und „Meine Anlage“ bleibt, wie sie war.
 */
export function useAnlageStandort(anlageId: string): {
  anlageStandort: AnlageStandort | null;
  antwort: StandorteAmStichtag | null;
  /** Der letzte Abruf scheiterte - `antwort` null heißt dann „unbekannt“, nicht „lädt noch“ (Konzept Anlagenarten S1). */
  fehlgeschlagen: boolean;
  neuLaden: () => void;
} {
  const [antwort, setAntwort] = useState<StandorteAmStichtag | null>(null);
  const [fehlgeschlagen, setFehlgeschlagen] = useState(false);
  const [runde, setRunde] = useState(0);
  useEffect(() => {
    let aktiv = true;
    api
      .standorte()
      .then((a) => {
        if (!aktiv) return;
        setAntwort(a);
        setFehlgeschlagen(false);
      })
      .catch(() => {
        if (!aktiv) return;
        setAntwort(null);
        setFehlgeschlagen(true);
      });
    return () => {
      aktiv = false;
    };
  }, [anlageId, runde]);
  const neuLaden = useCallback(() => setRunde((r) => r + 1), []);
  return { anlageStandort: standortDerAnlage(antwort, anlageId), antwort, fehlgeschlagen, neuLaden };
}

/**
 * Wohin die Anlage nach dem Ende ihrer heutigen Zuordnung gehört (`GET /api/v1/standorte?stichtag=`
 * am Tag danach) — gelesen NUR, wenn die heutige ein Ende hat; sonst kein Aufruf.
 */
function useDanach(a: AnlageStandort): AnlageStandort | null {
  const bis = a.zuordnung.gueltigBis;
  const anlageId = a.zuordnung.id;
  const [danach, setDanach] = useState<AnlageStandort | null>(null);
  useEffect(() => {
    if (!bis) {
      setDanach(null);
      return;
    }
    let aktiv = true;
    api
      .standorte(tagPlus(bis, 1))
      .then((antwort) => {
        if (aktiv) setDanach(standortDerAnlage(antwort, anlageId));
      })
      .catch(() => {
        if (aktiv) setDanach(null);
      });
    return () => {
      aktiv = false;
    };
  }, [anlageId, bis]);
  return danach;
}

/**
 * Die Zeile „Standort“ in Anlage › Einstellungen › „Meine Anlage“ (UEMS AP-02 IP-8, Mockup T6a)
 * für einen UNVOLLSTÄNDIGEN Standort (Entwurf, automatisch angelegt, E10) - ein vollständiger
 * Standort (Adresse UND Lage) bekommt stattdessen {@link AnlageOrtZeile}.
 *
 * Review 1 zu PR #2074 (§6.8-Nachbarbefund): dieselbe Zeilen-Form wie {@link AnlageOrtZeile} und
 * ihre übrigen Nachbarn (`vp-einst-zeile`, eigenes `<li>`, kein `vp-kv`) - ein Symbol links, ein
 * Pfeil rechts, die ganze Zeile tippbar (öffnet den Standort-Dialog in der Fassung
 * „vervollständigen“). „Gehört zu … · Ändern“ (nur ab zwei Standorten, `mehrereStandorte`) bleibt
 * als eigener, kleiner Verweis UNTER der Zeile - sie öffnet einen eigenen Dialog, keine Variante
 * desselben Felds.
 */
export function AnlageStandortZeile({
  anlageStandort,
  antwort,
  onGeaendert,
}: {
  anlageStandort: AnlageStandort;
  antwort: StandorteAmStichtag;
  onGeaendert: () => void;
}) {
  const [dialog, setDialog] = useState<{ unternehmen: Unternehmen | null } | null>(null);
  const [gehoertZuOffen, setGehoertZuOffen] = useState(false);
  const ausloeser = useRef<HTMLButtonElement>(null);
  const gehoertZuAusloeser = useRef<HTMLButtonElement>(null);
  const z = standortZeile(anlageStandort);
  const { standort, zuordnung } = anlageStandort;
  const geplant = geplantZeile(anlageStandort, useDanach(anlageStandort));
  const mehrere = mehrereStandorte(antwort);
  // Review 1 zu PR #2074 (§6.8-Nachbarbefund, wie `Zeile` in AnlageTechnik.tsx): Symbol und
  // Beschriftung bleiben IMMER stehen - ein fehlendes Recht ersetzt nie die ganze Zeile. Review 2
  // zu PR #2074 (Nachricht 026 Punkt 1): kein eigener Grund mehr an der Zeile selbst - EIN Satz
  // unter der ganzen Angaben-Karte (`TechnikSection`) erklärt alle gesperrten Zeilen zusammen.
  const rollen = useRollen();
  const ohneRecht = !rollen.darf('anlage.zuordnen');

  async function oeffne() {
    const unternehmen = await api.unternehmen().catch(() => null);
    setDialog({ unternehmen });
  }

  function schliesse() {
    setDialog(null);
    requestAnimationFrame(() => {
      if (ausloeser.current?.isConnected) ausloeser.current.focus();
    });
  }

  function schliesseGehoertZu() {
    setGehoertZuOffen(false);
    requestAnimationFrame(() => {
      if (gehoertZuAusloeser.current?.isConnected) gehoertZuAusloeser.current.focus();
    });
  }

  // Bestandsschutz (AnlageStandortDialog.test.tsx): `geplant` bleibt eine EIGENE Zeile, exakt
  // auffindbar - nie mit `z.zeile`/`z.fehlt` zu einem Satz verschmolzen.
  const sub = [z.zeile, z.fehlt].filter(Boolean).join(' · ');
  const ariaSub = [z.zeile, geplant, z.fehlt].filter(Boolean).join(' · ');

  return (
    <li>
      {ohneRecht ? (
        <div className="vp-einst-zeile is-statisch">
          <span className="vp-einst-tile is-navy" aria-hidden="true">
            <Icon name="map-pin" size={16} />
          </span>
          <span className="vp-einst-lab">
            <b>{STANDORT_OBJEKT_LABEL}</b>
            <span className="vp-einst-wert">{z.name}</span>
            {sub && <small className="is-warn">{sub}</small>}
            {geplant && <small>{geplant}</small>}
          </span>
          <span />
        </div>
      ) : (
        <button
          ref={ausloeser}
          type="button"
          className="vp-einst-zeile"
          aria-label={`${STANDORT_OBJEKT_LABEL} ${z.name}${ariaSub ? ` ${ariaSub}` : ''} vervollständigen`}
          aria-haspopup="dialog"
          onClick={() => void oeffne()}
        >
          <span className="vp-einst-tile is-navy" aria-hidden="true">
            <Icon name="map-pin" size={16} />
          </span>
          <span className="vp-einst-lab">
            <b>{STANDORT_OBJEKT_LABEL}</b>
            <span className="vp-einst-wert">{z.name}</span>
            {sub && <small className="is-warn">{sub}</small>}
            {geplant && <small>{geplant}</small>}
          </span>
          <span className="vp-einst-ende">
            <Icon name="chevron-right" size={18} />
          </span>
        </button>
      )}
      {mehrere && (
        <p className="vp-einst-nach">
          {gehoertZuText(standort)}
          {/* Review 2 zu PR #2074 (Nachricht 026 Punkt 1): kein eigener Grund mehr hier - ohne
              Recht bleibt der Name des Standorts stehen, nur die Handlung „Ändern" verschwindet. */}
          {!ohneRecht && (
            <>
              {' '}
              ·{' '}
              <button
                ref={gehoertZuAusloeser}
                type="button"
                className="vp-linklike"
                aria-label={`${KNOPF_GEHOERT_ZU_AENDERN}: ${zuordnung.name}`}
                onClick={() => setGehoertZuOffen(true)}
              >
                {KNOPF_GEHOERT_ZU_AENDERN}
              </button>
            </>
          )}
        </p>
      )}
      {dialog && (
        <StandortDialog
          open
          standort={standort}
          unternehmen={dialog.unternehmen}
          standorte={antwort.standorte}
          heute={antwort.stichtag}
          onClose={schliesse}
          onGespeichert={() => {
            schliesse();
            onGeaendert();
          }}
        />
      )}
      {gehoertZuOffen && (
        <AnlageStandortDialog
          open
          anlageId={zuordnung.id}
          anlageName={zuordnung.name}
          standorte={antwort}
          gueltigAbVorgabe={zuordnung.gueltigAb}
          onClose={schliesseGehoertZu}
          onStandorteNeuLaden={onGeaendert}
          onGespeichert={() => {
            schliesseGehoertZu();
            onGeaendert();
          }}
        />
      )}
    </li>
  );
}
