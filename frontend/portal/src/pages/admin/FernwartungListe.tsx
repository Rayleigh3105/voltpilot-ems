/**
 * Die Boxen der Fernwartung als Liste im Stil der Geräteliste: oben die Boxen beim Kunden (offene Fenster zuerst),
 * eingeklappt die ohne Kunden und die gesperrten. Eine Zeile führt in die Geräteakte, Reiter Fernwartung - dort stehen
 * „Fenster öffnen", Sperren, Anmeldung und Protokoll der Box. Hier steht nur, was mehrere Boxen zugleich zeigt.
 */
import { useMemo, useState } from 'react';
import { Button } from '../../../designsystem/components/core/Button';
import { Icon } from '../../../designsystem/components/core/Icon';
import {
  boxOrt,
  boxVerbindung,
  fensterTeile,
  type FernwartungBox,
  type FernwartungUebersicht,
} from '../../adminFernwartung';
import {
  ListenGruppen, ListenGruppenKopf, ListenKompaktZeile, ListenSteuerung, ListenTabelle, ListenZeile,
  type ListenKachel, type ListenStatus,
} from '../../components/ListenBausteine';
import { EmptyState } from '../../components/States';
import { Card } from '../../../designsystem/components/core/Card';
import { geraeteAkteHash } from '../../nav';
import { adminApi } from '../../admin/adminApi';
import { ApiError } from '../../api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import './GeraeteListe.css';

type Kachel = 'fenster' | 'warnt' | 'verbunden';
type Gruppe = 'ohne' | 'gesperrt';

const TON: Record<string, ListenStatus['ton']> = {
  verbunden: 'online',
  nicht_verbunden: 'verzoegert',
  gestoert: 'verzoegert',
  unbekannt: 'neutral',
};

const oeffne = (ref: string) => { window.location.hash = geraeteAkteHash(ref, 'fernwartung', null, 'fernwartung'); };

export function FernwartungListe({ boxen, uebersicht, jetzt, onHinterlegen, onGeaendert }: {
  boxen: readonly FernwartungBox[];
  uebersicht: FernwartungUebersicht;
  jetzt: Date;
  onHinterlegen: () => void;
  /** Nach dem Schließen eines Fensters: die Seite lädt neu. */
  onGeaendert?: () => void;
}) {
  const [schliessen, setSchliessen] = useState<{ id: string; ref: string; grund: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kachel, setKachel] = useState<Kachel | null>(null);
  const [suche, setSuche] = useState('');
  const [offen, setOffen] = useState<ReadonlySet<Gruppe>>(new Set());

  const zeilen = useMemo(
    () => boxen.map((b) => ({ b, v: boxVerbindung(b, uebersicht, jetzt) })),
    [boxen, uebersicht, jetzt],
  );
  const beiKunden = zeilen.filter(({ b }) => b.status !== 'gesperrt' && b.siteName != null);
  const ohneKunden = zeilen.filter(({ b }) => b.status !== 'gesperrt' && b.siteName == null);
  const gesperrt = zeilen.filter(({ b }) => b.status === 'gesperrt');

  const warnt = (z: (typeof zeilen)[number]) => z.v.fall === 'gestoert' || z.v.fall === 'nicht_verbunden';
  const kacheln: ListenKachel<Kachel>[] = [
    { id: 'fenster', zahl: beiKunden.filter((z) => z.b.laufendeFenster.length > 0).length, von: beiKunden.length, wort: 'Fenster offen', ton: 'neutral' },
    { id: 'warnt', zahl: beiKunden.filter(warnt).length, von: beiKunden.length, wort: 'Braucht dich', ton: 'warnung' },
    { id: 'verbunden', zahl: beiKunden.filter((z) => z.v.fall === 'verbunden').length, von: beiKunden.length, wort: 'Verbunden', ton: 'online' },
  ];
  const q = suche.trim().toLowerCase();
  const passt = (b: FernwartungBox) => q === '' || [b.edgeRef, b.adresse, b.siteName, b.tenantName].some((t) => (t ?? '').toLowerCase().includes(q));
  const sichtbar = beiKunden.filter((z) => passt(z.b) && (kachel == null
    || (kachel === 'fenster' ? z.b.laufendeFenster.length > 0 : kachel === 'warnt' ? warnt(z) : z.v.fall === 'verbunden')));
  const gruppen: { id: Gruppe; titel: string; satz: string; liste: typeof zeilen }[] = [
    { id: 'ohne', titel: 'Noch ohne Kunden', satz: 'Tunnel eingerichtet, Box noch keiner Anlage zugeordnet', liste: ohneKunden.filter((z) => passt(z.b)) },
    { id: 'gesperrt', titel: 'Gesperrt', satz: 'Der Wartungsserver führt diese Boxen nicht', liste: gesperrt.filter((z) => passt(z.b)) },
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
            <ListenTabelle kopf={['Verbindung', 'Kunde', 'Box', 'Fernwartung', 'Tunnel']}
              spalten="184px minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1.3fr) 130px" testId="fw-boxen">
              {sichtbar.map(({ b, v }) => {
                const fenster = b.laufendeFenster[0] ? fensterTeile(b.laufendeFenster[0], jetzt) : null;
                return (
                  <ListenZeile key={b.id} onOpen={() => oeffne(b.edgeRef)} ariaLabel={`Geräteakte öffnen für ${b.edgeRef}`}
                    status={{ ton: TON[v.fall] ?? 'neutral', wort: v.titel }}
                    haupt={{ titel: b.tenantName ?? boxOrt(b), sub: b.siteName }}
                    zweite={{ titel: b.edgeRef }}
                    dritte={{
                      titel: b.laufendeFenster.length === 0 ? 'kein Fenster' : `${fenster?.zustand}${b.laufendeFenster.length > 1 ? ` · +${b.laufendeFenster.length - 1}` : ''}`,
                      sub: fenster?.text,
                    }}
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
                      {g.liste.map(({ b, v }) => (
                        <ListenKompaktZeile key={b.id} onOpen={() => oeffne(b.edgeRef)} ariaLabel={`Geräteakte öffnen für ${b.edgeRef}`}
                          kennung={b.edgeRef} zeit={b.adresse} satz={g.id === 'gesperrt' ? 'gesperrt' : v.titel} />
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
      <ConfirmDialog
        open={schliessen != null}
        title="Fenster jetzt schließen?"
        intro={schliessen ? `${schliessen.ref} · ${schliessen.grund}` : ''}
        consequences={[
          'Der Tunnel-Dienst schließt den Weg beim nächsten Abruf, auch eine laufende Sitzung.',
          'Das Schließen steht im Protokoll.',
        ]}
        confirmLabel="Schließen"
        busy={busy}
        onCancel={() => setSchliessen(null)}
        onConfirm={async () => {
          const f = schliessen;
          setSchliessen(null);
          if (!f) return;
          setBusy(true);
          setFehler(null);
          try {
            await adminApi.fernwartungFensterSchliessen(f.id);
            onGeaendert?.();
          } catch (e) {
            setFehler(e instanceof ApiError ? e.message : 'Schließen fehlgeschlagen.');
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
}
