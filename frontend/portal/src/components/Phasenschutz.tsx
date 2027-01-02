import { useEffect, useRef, useState } from 'react';
import { Input } from '../../designsystem/components/forms/Input';
import { Switch } from '../../designsystem/components/forms/Switch';
import { api } from '../apiVoll';
import { deviceName } from '../entityLabel';
import type { ChargingConfig } from '../ladepunkte';
import type { SiteEntities } from '../api';
import { boxFaehig } from '../boxFaehigkeit';
import {
  BOX_ZU_ALT_SATZ, FAEHIGKEIT_PHASENSCHUTZ, NUR_SUMME_SATZ, boxZuAlt, nurSumme, spitze, zustand,
  type Phasenschutz, type Zustand,
} from '../phasenschutz';
import { LIVE_POLL_MS } from '../pollCadence';
import { TEXTE } from '../rechteTexte';
import { useFreshnessPoll } from '../useFreshnessPoll';
import './Phasenschutz.css';

/** Der Name des Zählers am Netzanschluss, wie die Box ihn meldet; der Wechselrichter misst dort mit, wo keiner steht. */
export function zaehlerName(entities: SiteEntities | null): string {
  const quellen = entities?.localSetup ?? [];
  const q = quellen.find((s) => s.role === 'grid-meter') ?? quellen.find((s) => s.kind === 'inverter');
  return (q && deviceName({ edgeLabel: q.label, brand: q.brand, model: q.model })) || 'Ihr Zähler';
}

/** Stand und Schalter für die Kachel „Laden“; nur wo es Ladepunkte gibt, im Takt der Ladepunkte. */
export function useLadeSchutz(siteId: string, ladepunkte: boolean) {
  const [gelesen, setGelesen] = useState<{ siteId: string; stand: Phasenschutz; config: ChargingConfig } | null>(null);
  const aktuell = useRef(siteId);
  aktuell.current = siteId;
  const lies = () => {
    const id = siteId;
    Promise.all([api.phaseProtection(id), api.chargingConfig(id)]).then(
      ([stand, config]) => id === aktuell.current && setGelesen({ siteId: id, stand, config }),
      () => {},
    );
  };
  useEffect(() => {
    if (ladepunkte) lies();
  }, [siteId, ladepunkte]);
  useFreshnessPoll(lies, LIVE_POLL_MS, ladepunkte);
  return gelesen?.siteId === siteId ? gelesen : null;
}

interface Stand {
  config: ChargingConfig;
  schutz: Phasenschutz;
  entities: SiteEntities | null;
  ladepunkte: boolean;
  zuAlt: boolean;
}

/**
 * „Jede Phase schützen“ im Blatt Netzanschluss. Der Aufrufer speichert mit:
 * `pruefe` vor allem anderen, `speichere` danach. Ohne Wallbox, an reinen
 * Messanlagen und solange der Stand nicht gelesen ist, gibt es nichts zu zeigen.
 */
export function usePhasenschutz(siteId: string, aktiv: boolean, darf: boolean) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [an, setAn] = useState(false);
  const [sicherung, setSicherung] = useState('');
  const [nachfrage, setNachfrage] = useState<string | null>(null);
  const feld = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aktiv) return;
    let weg = false;
    Promise.all([
      api.chargingConfig(siteId),
      api.phaseProtection(siteId),
      api.siteEntities(siteId).catch(() => null),
      api.siteChargers(siteId).catch(() => null),
      api.edgeVersions().then((antwort) => antwort.eintraege).catch(() => null),
    ]).then(
      ([config, schutz, entities, charging, versionen]) => {
        if (weg) return;
        const ladepunkte = Boolean(
          charging?.chargers.length || config.wallboxes?.length || config.chargePoints?.length,
        );
        const zuAlt = boxZuAlt(schutz, boxFaehig(versionen, siteId, FAEHIGKEIT_PHASENSCHUTZ));
        setStand({ config, schutz, entities, ladepunkte, zuAlt });
        setAn(config.phaseProtection === true);
        setSicherung(config.mainFuseA != null ? String(config.mainFuseA) : '');
      },
      () => {},
    );
    return () => {
      weg = true;
    };
  }, [siteId, aktiv]);

  const sichtbar = stand != null && (stand.ladepunkte || stand.config.phaseProtection === true);
  const warAn = stand?.config.phaseProtection === true;
  const zahlText = sicherung.trim();
  const wert = /^\d+$/.test(zahlText) ? Number(zahlText) : null;
  const geaendert = sichtbar && darf && (an !== warAn || (an && wert !== (stand.config.mainFuseA ?? null)));

  function pruefe(): string | null {
    if (!geaendert || !an || (wert != null && wert > 0)) return null;
    feld.current?.querySelector('input')?.focus();
    return 'Tragen Sie die Hauptsicherung je Phase in A ein, z. B. 35.';
  }

  /** Speichert nur eine Änderung. `true`: die Antwort fragt nach, das Blatt bleibt offen. */
  async function speichere(vereinbartKw: number | null): Promise<boolean> {
    if (!geaendert) return false;
    const config = await api.saveCustomerChargingFrame(siteId, {
      phaseProtection: an,
      ...(an && wert != null ? { mainFuseA: wert } : {}),
      ...(vereinbartKw != null ? { vereinbartKw } : {}),
    });
    setStand((s) => (s ? { ...s, config } : s));
    const hinweis = an ? config.mainFuseHint ?? null : null;
    setNachfrage(hinweis);
    return hinweis != null;
  }

  const hinweis = nachfrage ?? (an && wert === stand?.config.mainFuseA ? stand?.config.mainFuseHint : null);
  const feldBlock = !sichtbar ? null : !warAn && (stand.zuAlt || nurSumme(stand.schutz)) ? (
    <div className="vp-phasen">
      <p className="vp-note">{stand.zuAlt ? BOX_ZU_ALT_SATZ : NUR_SUMME_SATZ}</p>
    </div>
  ) : (
    <div className="vp-phasen">
      <div>
        <Switch
          checked={an}
          disabled={!darf}
          onChange={(e) => {
            setAn(e.target.checked);
            setNachfrage(null);
          }}
          label="Jede Phase schützen"
        />
        {stand.zuAlt ? (
          <ZustandZeile ton="warn" text={BOX_ZU_ALT_SATZ} />
        ) : (
          <p className="vp-note">Das Auto lädt langsamer, bevor eine Phase voll ist.</p>
        )}
        {!darf && <small>{TEXTE.recht_fehlt}</small>}
      </div>
      {!an && <Spitze schutz={stand.schutz} />}
      {an && (
        <div ref={feld}>
          <Input
            label="Hauptsicherung je Phase (A)"
            placeholder="z. B. 35"
            inputMode="numeric"
            disabled={!darf}
            value={sicherung}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setSicherung(e.target.value);
              setNachfrage(null);
            }}
          />
          <p className="vp-note">Steht auf dem Hauptschalter im Zählerschrank.</p>
          {hinweis && (
            <p className="vp-phasen-nachfrage" role="status">
              {hinweis}
            </p>
          )}
          {warAn && !stand.zuAlt && <ZustandZeile {...zustand(stand.schutz, zaehlerName(stand.entities))} />}
        </div>
      )}
    </div>
  );

  return { feldBlock, sichtbar, pruefe, speichere, geaendert, nachfrage };
}

function Spitze({ schutz }: { schutz: Phasenschutz }) {
  const s = spitze(schutz);
  if (!s) return null;
  return (
    <div className="vp-phasen-spitze">
      <p>
        {s.davor}: <b>{s.wert}</b>
      </p>
      <p className="vp-note">Liegt Ihre Hauptsicherung darunter, hilft der Schutz.</p>
    </div>
  );
}

function ZustandZeile({ ton, text }: Zustand) {
  return (
    <p className={`vp-phasen-zustand ${ton}`} role="status">
      <span aria-hidden="true" />
      {text}
    </p>
  );
}
