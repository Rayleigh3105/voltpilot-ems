import { useEffect, useState } from 'react';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { IconTile } from '../../designsystem/components/core/IconTile';
import { Modal } from '../../designsystem/components/shell/Modal';
import { type Netzanschluss } from '../api';
import { api } from '../apiVoll';
import {
  datum,
  hochlastzeitenApi,
  zeitZeilen,
  type AnlageWahl,
  type Netzbetreiber,
  type Veroeffentlichung,
} from '../hochlastzeiten';
import { NETZEBENEN } from '../netzebene';
import { VpPicker } from './VpPicker';
import './Hochlastzeiten.css';

/**
 * Netzbetreiber und Netzebene einer Anlage, daneben die Messung ihres Netzanschlusses. Ein am Netzanschluss als Text
 * eingetragener Netzbetreiber wird genannt, aber nie vorausgewählt: er muss nicht der der Liste sein.
 */
export function NetzbetreiberDialog({ siteId, anlage, anschluss, standortId, wahl, onClose, onGespeichert }: {
  siteId: string;
  anlage: string;
  anschluss: Netzanschluss;
  standortId: string;
  wahl: AnlageWahl;
  onClose: () => void;
  onGespeichert: (wahl: AnlageWahl, anschluss: Netzanschluss | null) => void;
}) {
  const [liste, setListe] = useState<Netzbetreiber[] | null>(null);
  const [betreiber, setBetreiber] = useState(wahl.netzbetreiberId);
  const [ebene, setEbene] = useState(wahl.netzebene);
  const [messung, setMessung] = useState(anschluss.messung);
  const [zeiten, setZeiten] = useState<{ jahr: number; hochlastzeiten: Veroeffentlichung | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    hochlastzeitenApi.netzbetreiber().then(
      (l) => aktiv && setListe(l),
      () => aktiv && setFehler('Die Netzbetreiber sind gerade nicht abrufbar.'),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  useEffect(() => {
    setZeiten(null);
    if (!betreiber || !ebene) return;
    let aktiv = true;
    hochlastzeitenApi.vorschau(betreiber, ebene).then((z) => aktiv && setZeiten(z), () => {});
    return () => {
      aktiv = false;
    };
  }, [betreiber, ebene]);

  const speichern = async () => {
    if (busy) return;
    setBusy(true);
    setFehler(null);
    try {
      let geaendert: Netzanschluss | null = null;
      if (messung !== anschluss.messung) {
        const { kennzeichen, name, malo, netzbetreiber, anschluss_kva, vereinbart_kw, gueltig_ab, gueltig_bis } = anschluss;
        geaendert = await api.netzanschlussBearbeiten(standortId, anschluss.id, {
          kennzeichen, name, malo, netzbetreiber, anschluss_kva, vereinbart_kw, messung, gueltig_ab, gueltig_bis,
        });
      }
      onGespeichert(await hochlastzeitenApi.waehlen(siteId, { netzbetreiberId: betreiber, netzebene: ebene }), geaendert);
    } catch {
      setFehler('Das Speichern hat nicht geklappt. Bitte versuchen Sie es erneut.');
      setBusy(false);
    }
  };

  const z = zeiten?.hochlastzeiten;
  return (
    <Modal
      open
      title={<span className="vp-hlz-titel">Netzanschluss<small>{anlage}</small></span>}
      aria-label="Netzbetreiber und Netzebene"
      icon={<IconTile category="primary" size={40}><Icon name="plug" size={20} /></IconTile>}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>Abbrechen</Button>
          <Button disabled={busy || !liste} onClick={() => void speichern()}>
            {busy ? 'Wird gespeichert …' : 'Speichern'}
          </Button>
        </>
      }
    >
      <div className="vp-hlz">
        <VpPicker
          label="Netzbetreiber"
          value={betreiber}
          options={(liste ?? []).map((b) => ({ value: b.id, label: b.name }))}
          placeholder={liste ? 'Netzbetreiber wählen …' : 'Wird geladen …'}
          search="immer"
          disabled={busy}
          hint={
            betreiber
              ? undefined
              : [
                  anschluss.netzbetreiber ? `Am Netzanschluss eingetragen: ${anschluss.netzbetreiber}.` : '',
                  'Fehlt Ihr Netzbetreiber in der Liste, trägt VoltPilot ihn nach.',
                ].join(' ').trim()
          }
          onChange={setBetreiber}
        />
        <VpPicker
          label="Netzebene laut Stromrechnung"
          value={ebene}
          options={NETZEBENEN.map((n) => ({ value: n.wert, label: n.name }))}
          placeholder="Netzebene wählen …"
          disabled={busy}
          onChange={setEbene}
        />
        <VpPicker
          label="Messung"
          value={messung}
          options={[
            { value: 'RLM', label: 'Leistungsmessung (RLM)' },
            { value: 'SLP', label: 'Ohne Leistungsmessung (SLP)' },
          ]}
          disabled={busy}
          onChange={(v) => setMessung(v as 'RLM' | 'SLP')}
        />
        {zeiten && (
          <>
            <div className="vp-hlz-kopf">
              <h3>Hochlastzeiten {zeiten.jahr}</h3>
              {z && <Badge variant="ok" dot>automatisch gefunden</Badge>}
            </div>
            {z ? (
              <>
                <ul className="vp-hlz-zeilen">
                  {zeitZeilen(z.zeiten).filter((zeile) => zeile.zeit).map((zeile) => (
                    <li key={zeile.jahreszeiten}><span>{zeile.jahreszeiten}</span><b>{zeile.zeit}</b></li>
                  ))}
                </ul>
                <p className="vp-hlz-leise">
                  Geprüft von VoltPilot am {datum(z.geprueftAm)}.{' '}
                  <a href={z.quelleUrl} target="_blank" rel="noreferrer">Quelle ansehen</a>
                </p>
              </>
            ) : (
              <p className="vp-hlz-leise">Noch nicht eingetragen. VoltPilot trägt die Uhrzeiten nach.</p>
            )}
          </>
        )}
        {fehler && <p role="alert">{fehler}</p>}
      </div>
    </Modal>
  );
}
