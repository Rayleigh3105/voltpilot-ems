/**
 * Die Boxen der Software-Seite als Liste im Stil der Geräteliste: je Box eine Zeile mit der Version, die sie meldet.
 * Oben, was Aufmerksamkeit braucht oder nicht aktuell ist; eingeklappt darunter die Boxen auf dem neuesten Stand, nach
 * Linie. Eine Zeile führt in die Geräteakte, Reiter Software - dort stehen Vertrauen, Verlauf und der Auftrag der Box.
 */
import { useMemo, useState } from 'react';
import { boxZeilen, filterBoxen, gruppen, type BoxZeile, type StatusFilter } from '../../geraeteUpdates';
import type { EdgeUpdates } from '../../adminEdgeUpdates';
import {
  ListenGruppen, ListenGruppenKopf, ListenKompaktZeile, ListenSteuerung, ListenTabelle, ListenZeile,
  type ListenKachel, type ListenStatus,
} from '../../components/ListenBausteine';
import './GeraeteListe.css';

const TON: Record<BoxZeile['verbindung']['zustand'], ListenStatus['ton']> = {
  online: 'online', verzoegert: 'verzoegert', offline: 'offline', nie: 'neutral', unbekannt: 'neutral',
};

const KACHELN: { id: StatusFilter; wort: string; ton: ListenKachel<StatusFilter>['ton'] }[] = [
  { id: 'braucht', wort: 'Braucht dich', ton: 'warnung' },
  { id: 'lauf', wort: 'Update läuft', ton: 'neutral' },
  { id: 'aelter', wort: 'Älter', ton: 'neutral' },
  { id: 'offline', wort: 'Offline', ton: 'offline' },
];

/** Eine Box ist „aktuell", wenn nichts an ihr zu tun ist: sie steht in der eingeklappten Gruppe ihrer Linie. */
const aktuell = (z: BoxZeile) => !z.brauchtDich && !z.aelter && !z.offline && !z.laeuftUpdate;

export function SoftwareListe({ daten, jetzt, onOeffne }: {
  daten: Pick<EdgeUpdates, 'fleet'>;
  jetzt: Date;
  onOeffne: (ref: string) => void;
}) {
  const [kachel, setKachel] = useState<StatusFilter | null>(null);
  const [suche, setSuche] = useState('');
  const [offen, setOffen] = useState<ReadonlySet<string>>(new Set());

  const alle = useMemo(() => boxZeilen(daten, jetzt), [daten, jetzt]);
  if (alle.length === 0) return null;

  const filter = { linie: 'alle' as const, status: kachel, suche };
  const sichtbar = filterBoxen(alle, filter);
  const zuTun = sichtbar.filter((z) => !aktuell(z));
  const imGriff = gruppen(sichtbar.filter(aktuell));
  const kacheln: ListenKachel<StatusFilter>[] = KACHELN.map((k) => ({
    id: k.id, wort: k.wort, ton: k.ton, von: alle.length,
    zahl: filterBoxen(alle, { linie: 'alle', status: k.id, suche: '' }).length,
  }));
  const umschalten = (id: string) => setOffen((alt) => { const neu = new Set(alt); if (neu.has(id)) neu.delete(id); else neu.add(id); return neu; });

  return (
    <section className="vp-gl" data-testid="software-liste" aria-label="Boxen und ihre Version">
      <ListenSteuerung kacheln={kacheln} aktiv={kachel} onWahl={setKachel} label="Boxen nach Stand filtern"
        suche={suche} onSuche={setSuche} suchLabel="Box suchen" platzhalter="Box, Ort oder Version suchen" />
      {zuTun.length > 0 && (
        <ListenTabelle kopf={['Verbindung', 'Box', 'Gerät', 'Läuft', 'Stand']}
          spalten="184px minmax(0,1.4fr) minmax(0,1.1fr) minmax(0,1.2fr) minmax(0,1.2fr)" testId="software-boxen">
          {zuTun.map((z) => (
            <ListenZeile key={z.deviceId} onOpen={() => onOeffne(z.ref)} ariaLabel={`Geräteakte öffnen für ${z.name}`}
              status={{ ton: TON[z.verbindung.zustand], wort: z.verbindung.text, seit: z.verbindung.gesehen }}
              haupt={{ titel: z.name, sub: z.ort }}
              zweite={{ titel: z.geraet, sub: z.linieText }}
              dritte={{ titel: z.laeuft ?? 'nichts gemeldet' }}
              vierte={{ titel: z.urteil?.text ?? z.updateBadge?.text ?? '', warnt: z.brauchtDich }}
              daten={{ 'data-box': z.ref }} />
          ))}
        </ListenTabelle>
      )}
      {imGriff.length > 0 && (
        <ListenGruppen titel="Auf dem neuesten Stand" testId="software-rest">
          {imGriff.map((g) => {
            const id = g.linie ?? 'unbekannt';
            return (
              <div key={id} className="vp-gl-gruppe" data-gruppe={id}>
                <ListenGruppenKopf titel={g.titel} satz="Nichts zu tun" anzahl={g.zeilen.length}
                  offen={offen.has(id)} onToggle={() => umschalten(id)} />
                {offen.has(id) && (
                  <ul className="vp-gl-liste">
                    {g.zeilen.map((z) => (
                      <ListenKompaktZeile key={z.deviceId} onOpen={() => onOeffne(z.ref)} ariaLabel={`Geräteakte öffnen für ${z.name}`}
                        kennung={z.name} zeit={z.laeuft ?? 'nichts gemeldet'} satz={z.urteil?.text ?? ''} />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </ListenGruppen>
      )}
    </section>
  );
}
