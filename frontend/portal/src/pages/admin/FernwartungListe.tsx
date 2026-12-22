/**
 * Die Boxen der Fernwartung als Liste im Stil der Geräteliste: oben die Boxen beim Kunden mit Tunnel (offene Fenster
 * zuerst, mit dem letzten Fenster je Box), eingeklappt „Beim Kunden, ohne Tunnel", „Ohne Kunde", „Abgebrochene Läufe"
 * und die gesperrten. Eine Zeile führt in die Geräteakte, Reiter Fernwartung - dort stehen „Fenster öffnen", Sperren,
 * Anmeldung und Protokoll der Box. Hier steht nur, was mehrere Boxen zugleich zeigt.
 */
import { useMemo, useState } from 'react';
import { Button } from '../../../designsystem/components/core/Button';
import { Icon } from '../../../designsystem/components/core/Icon';
import {
  boxOrt,
  boxVerbindung,
  fensterTeile,
  zeitpunkt,
  type FernwartungBox,
  type FernwartungProtokollEintrag,
  type FernwartungUebersicht,
} from '../../adminFernwartung';
import type { WerkstattBox } from '../../werkstatt';
import {
  ListenGruppen, ListenGruppenKopf, ListenKompaktZeile, ListenSteuerung, ListenTabelle, ListenZeile,
  type ListenKachel, type ListenStatus,
} from '../../components/ListenBausteine';
import { EmptyState } from '../../components/States';
import { Card } from '../../../designsystem/components/core/Card';
import { geraeteAkteHash } from '../../nav';
import { adminApi } from '../../admin/adminApi';
import { ApiError } from '../../api';
import { FensterSchliessenDialog, type SchliessFrage } from '../../components/FensterSchliessenDialog';
import './GeraeteListe.css';

type Kachel = 'fenster' | 'offline' | 'verbunden';
type Gruppe = 'ohneTunnel' | 'ohne' | 'abgebrochen' | 'gesperrt';

const TON: Record<string, ListenStatus['ton']> = {
  verbunden: 'online',
  nicht_verbunden: 'verzoegert',
  gestoert: 'verzoegert',
  unbekannt: 'neutral',
};

/** So viele Protokoll-Einträge lädt die Seite; ab dieser Zahl sagt „kein Fenster“ nur, dass keines darin steht. */
const PROTOKOLL_GRENZE = 100;

const oeffne = (ref: string) => { window.location.hash = geraeteAkteHash(ref, 'fernwartung', null, 'fernwartung'); };

export function FernwartungListe({ boxen, uebersicht, jetzt, register = [], protokoll = [], onHinterlegen, onGeaendert }: {
  boxen: readonly FernwartungBox[];
  uebersicht: FernwartungUebersicht;
  jetzt: Date;
  /** Das Werkstatt-Register: wer beim Kunden steht und welcher Lauf von einem späteren desselben Geräts abgelöst ist. */
  register?: readonly WerkstattBox[];
  /** Das Protokoll (neueste zuerst oder nicht - die Zeit entscheidet): daraus kommt „Letztes Fenster“. */
  protokoll?: readonly FernwartungProtokollEintrag[];
  onHinterlegen: () => void;
  /** Nach dem Schließen eines Fensters: die Seite lädt neu. */
  onGeaendert?: () => void;
}) {
  const [schliessen, setSchliessen] = useState<SchliessFrage | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kachel, setKachel] = useState<Kachel | null>(null);
  const [suche, setSuche] = useState('');
  const [offen, setOffen] = useState<ReadonlySet<Gruppe>>(new Set());

  const registerNach = useMemo(() => new Map(register.map((r) => [r.edgeRef, r])), [register]);
  const abgeloest = (ref: string) => { const r = registerNach.get(ref); return r != null && r.kunde == null ? r.abgeloestDurch ?? null : null; };
  const letztesFenster = useMemo(() => {
    const nach = new Map<string, string>();
    for (const e of protokoll) {
      if (e.aktion !== 'fenster_geoeffnet' || !e.edgeRef) continue;
      const alt = nach.get(e.edgeRef);
      if (!alt || new Date(e.zeit).getTime() > new Date(alt).getTime()) nach.set(e.edgeRef, e.zeit);
    }
    return nach;
  }, [protokoll]);

  const zeilen = useMemo(
    () => boxen.map((b) => ({ b, v: boxVerbindung(b, uebersicht, jetzt) })),
    [boxen, uebersicht, jetzt],
  );
  const beiKunden = zeilen.filter(({ b }) => b.status !== 'gesperrt' && b.siteName != null);
  const ohneKunden = zeilen.filter(({ b }) => b.status !== 'gesperrt' && b.siteName == null && abgeloest(b.edgeRef) == null);
  const abgebrochen = zeilen.filter(({ b }) => b.status !== 'gesperrt' && b.siteName == null && abgeloest(b.edgeRef) != null);
  const gesperrt = zeilen.filter(({ b }) => b.status === 'gesperrt');
  // Beim Kunden gemeldet, aber ohne Tunnel-Schlüssel hier: nur das Register weiß davon.
  const tunnelRefs = new Set(boxen.map((b) => b.edgeRef));
  const ohneTunnel = register.filter((r) => r.kunde != null && !tunnelRefs.has(r.edgeRef));

  const offline = (z: (typeof zeilen)[number]) => z.v.fall === 'gestoert' || z.v.fall === 'nicht_verbunden';
  const kacheln: ListenKachel<Kachel>[] = [
    { id: 'fenster', zahl: beiKunden.filter((z) => z.b.laufendeFenster.length > 0).length, von: beiKunden.length, wort: 'Fenster offen', ton: 'neutral' },
    { id: 'offline', zahl: beiKunden.filter(offline).length, von: beiKunden.length, wort: 'Offline', ton: 'warnung' },
    { id: 'verbunden', zahl: beiKunden.filter((z) => z.v.fall === 'verbunden').length, von: beiKunden.length, wort: 'Verbunden', ton: 'online' },
  ];
  const q = suche.trim().toLowerCase();
  const passtText = (...t: (string | null | undefined)[]) => q === '' || t.some((x) => (x ?? '').toLowerCase().includes(q));
  const passt = (b: FernwartungBox) => passtText(b.edgeRef, b.adresse, b.siteName, b.tenantName);
  const sichtbar = beiKunden.filter((z) => passt(z.b) && (kachel == null
    || (kachel === 'fenster' ? z.b.laufendeFenster.length > 0 : kachel === 'offline' ? offline(z) : z.v.fall === 'verbunden')));
  const tunnelZeile = (g: 'ohne' | 'abgebrochen' | 'gesperrt') => ({ b, v }: (typeof zeilen)[number]) => ({
    ref: b.edgeRef, zeit: b.adresse,
    satz: g === 'gesperrt' ? 'gesperrt' : g === 'abgebrochen' ? `ersetzt durch ${abgeloest(b.edgeRef)}` : v.titel,
  });
  const aus = (liste: typeof zeilen, g: 'ohne' | 'abgebrochen' | 'gesperrt') => liste.filter((z) => passt(z.b)).map(tunnelZeile(g));
  const gruppen: { id: Gruppe; titel: string; satz: string; liste: { ref: string; zeit: string | null; satz: string }[] }[] = [
    { id: 'ohneTunnel', titel: 'Beim Kunden, ohne Tunnel', satz: 'Die Box steht beim Kunden, ein Tunnel-Schlüssel ist nicht hinterlegt',
      liste: ohneTunnel.filter((r) => passtText(r.edgeRef, r.kunde?.anlage, r.kunde?.mandant)).map((r) => ({ ref: r.edgeRef, zeit: null, satz: 'kein Tunnel-Schlüssel' })) },
    { id: 'ohne', titel: 'Ohne Kunde', satz: 'Tunnel eingerichtet, Box noch keiner Anlage zugeordnet', liste: aus(ohneKunden, 'ohne') },
    { id: 'abgebrochen', titel: 'Abgebrochene Läufe', satz: 'Ein späterer Lauf hat dasselbe Gerät eingerichtet', liste: aus(abgebrochen, 'abgebrochen') },
    { id: 'gesperrt', titel: 'Gesperrt', satz: 'Der Wartungsserver führt diese Boxen nicht', liste: aus(gesperrt, 'gesperrt') },
  ];
  const umschalten = (g: Gruppe) => setOffen((alt) => { const neu = new Set(alt); if (neu.has(g)) neu.delete(g); else neu.add(g); return neu; });

  return (
    <section className="vp-fw-sektion" aria-labelledby="fw-sektion-boxen">
      <div className="vp-fw-sektion-kopf">
        <h2 id="fw-sektion-boxen">Boxen mit Tunnel</h2>
        <Button variant="outline" size="sm" iconLeft={<Icon name="plus" size={16} />} onClick={onHinterlegen}>
          Tunnel-Schlüssel hinterlegen
        </Button>
      </div>
      {boxen.length === 0 ? (
        <Card padding="lg" radius="lg">
          <EmptyState
            icon="lock"
            title="Noch keine Box mit Tunnel-Schlüssel"
            description="Die Box erzeugt ihren Schlüssel selbst (service-tunnel.sh <box> key). Den öffentlichen Teil hier hinterlegen; die Box bekommt dann ihre Tunnel-Adresse."
          />
        </Card>
      ) : (
        <div className="vp-gl" data-testid="fw-liste">
          <ListenSteuerung kacheln={kacheln} aktiv={kachel} onWahl={setKachel} label="Boxen mit Tunnel filtern"
            suche={suche} onSuche={setSuche} suchLabel="Box suchen" platzhalter="Kunde, Anlage, Box oder Adresse suchen" />
          {beiKunden.length > 0 && (
            <ListenTabelle kopf={['Verbindung', 'Kunde', 'Box', 'Letztes Fenster', 'Tunnel']}
              spalten="184px minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1.3fr) 130px" testId="fw-boxen">
              {sichtbar.map(({ b, v }) => {
                const fenster = b.laufendeFenster[0] ? fensterTeile(b.laufendeFenster[0], jetzt) : null;
                const zuletzt = letztesFenster.get(b.edgeRef);
                return (
                  <ListenZeile key={b.id} onOpen={() => oeffne(b.edgeRef)} ariaLabel={`Geräteakte öffnen für ${b.edgeRef}`}
                    status={{ ton: TON[v.fall] ?? 'neutral', wort: v.titel }}
                    haupt={{ titel: b.tenantName ?? boxOrt(b), sub: b.siteName }}
                    zweite={{ titel: b.edgeRef }}
                    dritte={b.laufendeFenster.length > 0
                      ? { titel: `${fenster?.zustand}${b.laufendeFenster.length > 1 ? ` · +${b.laufendeFenster.length - 1}` : ''}`, sub: fenster?.text }
                      : zuletzt
                        ? { titel: zeitpunkt(zuletzt, jetzt), sub: 'zuletzt geöffnet' }
                        : { titel: 'kein Fenster', sub: protokoll.length >= PROTOKOLL_GRENZE ? 'in den letzten Einträgen' : undefined }}
                    vierte={{ titel: b.adresse }}
                    aktion={b.laufendeFenster[0]?.zustand === 'offen' ? {
                      label: 'Schließen', ariaLabel: `Fenster von ${b.edgeRef} schließen`,
                      onClick: () => setSchliessen({ id: b.laufendeFenster[0].id, ref: b.edgeRef, grund: b.laufendeFenster[0].grund }),
                    } : undefined}
                    daten={{ 'data-box': b.edgeRef, 'data-fall': v.fall }} />
                );
              })}
            </ListenTabelle>
          )}
          {gruppen.some((g) => g.liste.length > 0) && (
            <ListenGruppen titel="Weitere Boxen" testId="fw-rest">
              {gruppen.filter((g) => g.liste.length > 0).map((g) => (
                <div key={g.id} className="vp-gl-gruppe" data-gruppe={g.id}>
                  <ListenGruppenKopf titel={g.titel} satz={g.satz} anzahl={g.liste.length} offen={offen.has(g.id)} onToggle={() => umschalten(g.id)} />
                  {offen.has(g.id) && (
                    <ul className="vp-gl-liste">
                      {g.liste.map((z) => (
                        <ListenKompaktZeile key={z.ref} onOpen={() => oeffne(z.ref)} ariaLabel={`Geräteakte öffnen für ${z.ref}`}
                          kennung={z.ref} zeit={z.zeit} satz={z.satz} />
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </ListenGruppen>
          )}
        </div>
      )}
      {fehler && <p className="vp-alert vp-alert-err">{fehler}</p>}
      <FensterSchliessenDialog frage={schliessen} busy={busy} onCancel={() => setSchliessen(null)}
        onConfirm={async (id) => {
          setSchliessen(null);
          setBusy(true);
          setFehler(null);
          try {
            await adminApi.fernwartungFensterSchliessen(id);
            onGeaendert?.();
          } catch (e) {
            setFehler(e instanceof ApiError ? e.message : 'Schließen fehlgeschlagen.');
          } finally {
            setBusy(false);
          }
        }} />
    </section>
  );
}
