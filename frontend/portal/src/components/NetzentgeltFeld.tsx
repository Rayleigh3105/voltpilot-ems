import { useEffect, useState } from 'react';
import { Input } from '../../designsystem/components/forms/Input';
import { ApiError } from '../api';
import { hochlastzeitenApi, type Netzbetreiber } from '../hochlastzeiten';
import {
  abstandWort,
  netzentgeltApi,
  quartalAm,
  tagesAbschnitte,
  zeitenWort,
  type Eigen,
  type Netzentgelt,
  type Quartal,
  type Vorschau,
} from '../netzentgelt';
import { eigenAusFormular, eigenFormular, type EigenFormular } from '../netzentgeltEingabe';
import { heuteBerlin } from '../preisGiltAb';
import { useRollen } from '../rollen';
import { VpPicker } from './VpPicker';
import './NetzentgeltFeld.css';

export const QUELLE_SATZ =
  'Preise aus der Par14a-Database (the78mole), CC BY 4.0. Von uns je Netzbetreiber übernommen und hier mit Umsatzsteuer gerechnet.';
const QUELLE_URL = 'https://github.com/the78mole/Par14a-Database';

/** Der Zustand des Abschnitts im Blatt „Strompreis“. Gespeichert wird erst mit dem Blatt. */
export function useNetzentgeltWahl(siteId: string) {
  const [stand, setStand] = useState<Netzentgelt | null>(null);
  const [fehlt, setFehlt] = useState(false);
  const [wahl, setWahl] = useState(false);
  const [betreiber, setBetreiber] = useState<string | null>(null);
  const [vonHand, setVonHand] = useState(false);
  const [formular, setFormular] = useState<EigenFormular>(() => eigenFormular(null));
  const [liste, setListe] = useState<Netzbetreiber[] | null>(null);
  const [vorschau, setVorschau] = useState<{ id: string; daten: Vorschau } | null>(null);

  useEffect(() => {
    let aktiv = true;
    netzentgeltApi.lesen(siteId).then(
      (m) => {
        if (!aktiv) return;
        setStand(m);
        setWahl(m.gewaehlt);
        setBetreiber(m.netzbetreiberId ?? m.vorschlagNetzbetreiberId);
        setVonHand(m.eigen != null);
        setFormular(eigenFormular(m.eigen));
      },
      () => aktiv && setFehlt(true),
    );
    return () => {
      aktiv = false;
    };
  }, [siteId]);

  const braucht = wahl && stand?.moeglich === true;
  useEffect(() => {
    if (!braucht || liste) return;
    let aktiv = true;
    hochlastzeitenApi.netzbetreiber().then((l) => aktiv && setListe(l), () => aktiv && setListe([]));
    return () => {
      aktiv = false;
    };
  }, [braucht, liste]);

  const eigeneQuartale = stand && betreiber === stand.netzbetreiberId && !stand.eigen ? stand : null;
  useEffect(() => {
    if (!braucht || !betreiber || eigeneQuartale) return;
    let aktiv = true;
    netzentgeltApi.vorschau(betreiber).then((daten) => aktiv && setVorschau({ id: betreiber, daten }), () => {});
    return () => {
      aktiv = false;
    };
  }, [braucht, betreiber, eigeneQuartale]);

  const daten: Vorschau | null = eigeneQuartale ?? (vorschau && vorschau.id === betreiber ? vorschau.daten : null);
  const hand = eigenAusFormular(formular);
  const geaendert = stand != null && (wahl !== stand.gewaehlt
    || (wahl && (vonHand
      ? JSON.stringify('eigen' in hand ? hand.eigen : null) !== JSON.stringify(stand.eigen && normal(stand.eigen))
      : stand.eigen != null || betreiber !== stand.netzbetreiberId)));

  /** Der Satz, warum so nicht gespeichert werden kann; vor dem Speichern des Tarifs zu prüfen. */
  function pruefen(): string | null {
    if (!stand?.moeglich || !geaendert || !wahl) return null;
    if (vonHand) return 'fehler' in hand ? hand.fehler : null;
    if (!betreiber) return 'Bitte wählen Sie Ihren Netzbetreiber oder tragen Sie die Preise vom Preisblatt ein.';
    if (daten && daten.quartale.length === 0) {
      return 'Für Ihren Netzbetreiber liegen keine Preise vor. Bitte tragen Sie sie vom Preisblatt ein.';
    }
    return null;
  }

  async function speichern(gueltigAb: string): Promise<void> {
    if (!stand?.moeglich || !geaendert) return;
    if (wahl && !vonHand && betreiber !== stand.netzbetreiberId) {
      // Netzbetreiber und Netzebene gehen nur zusammen; die Ebene der Anlage bleibt.
      const bisher = await hochlastzeitenApi.wahl(siteId);
      await hochlastzeitenApi.waehlen(siteId, { netzbetreiberId: betreiber, netzebene: bisher.netzebene });
    }
    const eigen = wahl && vonHand && 'eigen' in hand ? hand.eigen : null;
    await netzentgeltApi.setzen(siteId, { gewaehlt: wahl, eigen, gueltigAb });
  }

  return {
    stand, fehlt, wahl, setWahl, betreiber, setBetreiber, vonHand, setVonHand, formular, setFormular, liste, daten,
    hand, geaendert, pruefen, speichern,
  };
}

/** Die Fenster in der Schreibweise des Formulars, damit gespeicherte und getippte Werte vergleichbar sind. */
function normal(e: Eigen): Eigen | null {
  const r = eigenAusFormular(eigenFormular(e));
  return 'eigen' in r ? r.eigen : null;
}

export function fehlerText(e: unknown): string | null {
  return e instanceof ApiError && e.status < 500 && e.message ? e.message : null;
}

export function NetzentgeltFeld({ n }: { n: ReturnType<typeof useNetzentgeltWahl> }) {
  const rollen = useRollen();
  const { stand } = n;
  if (n.fehlt) return <p className="vp-note">Das Netzentgelt nach Uhrzeit ist gerade nicht abrufbar.</p>;
  if (!stand?.moeglich) return null;
  const darfBetreiber = rollen.darf('netzanschluss.verwalten');
  const vorgeschlagen = !stand.netzbetreiberId && stand.vorschlagNetzbetreiberId != null
    && n.betreiber === stand.vorschlagNetzbetreiberId;
  const hinweis = vorgeschlagen
    ? 'Vorgeschlagen aus Ihrem Netzanschluss. Bitte prüfen.'
    : !n.betreiber && stand.anschlussNetzbetreiber
      ? `Am Netzanschluss eingetragen: ${stand.anschlussNetzbetreiber}.`
      : !darfBetreiber ? 'Den Netzbetreiber ändert, wer den Netzanschluss verwaltet.' : undefined;
  const quartale = n.vonHand
    ? ('eigen' in n.hand ? handQuartale(n.hand.eigen) : [])
    : n.daten?.quartale ?? [];

  return (
    <section className="vp-netzentgelt" aria-labelledby="vp-netzentgelt-frage">
      <div className="vp-tarif-field">
        <span className="vp-tarif-label" id="vp-netzentgelt-frage">Kostet Ihr Netz je nach Uhrzeit anders?</span>
        <div className="vp-tarif-art-knoepfe" role="group" aria-labelledby="vp-netzentgelt-frage">
          {([[false, 'Nein, immer gleich'], [true, 'Ja, nach Uhrzeit']] as const).map(([wert, text]) => (
            <button
              key={text}
              type="button"
              className={`vp-tarif-art-knopf${n.wahl === wert ? ' selected' : ''}`}
              aria-pressed={n.wahl === wert}
              onClick={() => n.setWahl(wert)}
            >
              {text}
            </button>
          ))}
        </div>
        <p className="vp-note">
          Heißt bei Stromanbietern „Modul 3“. Wählen Sie Ja, wenn Ihre Rechnung danach abrechnet.
        </p>
        {stand.geplant.map((g) => (
          <p className="vp-note" key={g.gueltigAb}>
            Geplant ab {g.gueltigAb.split('-').reverse().join('.')}:{' '}
            {g.gewaehlt ? 'Netzentgelt nach Uhrzeit' : 'immer gleiches Netzentgelt'}.
          </p>
        ))}
      </div>

      {n.wahl && (
        <>
          {!n.vonHand && (
            <VpPicker
              label="Ihr Netzbetreiber"
              value={n.betreiber}
              options={n.liste?.length
                ? n.liste.map((b) => ({ value: b.id, label: b.name }))
                : n.betreiber && stand.netzbetreiber ? [{ value: n.betreiber, label: stand.netzbetreiber }] : []}
              placeholder={n.liste ? 'Netzbetreiber wählen …' : 'Wird geladen …'}
              search="immer"
              disabled={!darfBetreiber}
              hint={hinweis}
              onChange={n.setBetreiber}
            />
          )}
          {n.vonHand && <EigenFelder formular={n.formular} onChange={n.setFormular} />}
          <Tagesbild quartale={quartale} ustPct={stand.ustPct} />
          {!n.vonHand && n.daten && n.daten.quartale.length === 0 && (
            <p className="vp-note">Für diesen Netzbetreiber liegen noch keine Preise vor.</p>
          )}
          {!n.vonHand && n.daten && n.daten.quartale.length > 0 && <Herkunft daten={n.daten} />}
          <button type="button" className="vp-linklike vp-netzentgelt-hand" onClick={() => n.setVonHand(!n.vonHand)}>
            {n.vonHand ? 'Preise des Netzbetreibers verwenden' : 'Preise stimmen nicht? Vom Preisblatt eintragen'}
          </button>
        </>
      )}
    </section>
  );
}

function handQuartale(e: Eigen): Quartal[] {
  const jahr = Number(heuteBerlin().slice(0, 4));
  return [1, 2, 3, 4].map((quartal) => ({
    ...e, jahr, quartal, aktiv: e.quartale.includes(quartal), status: 'endgueltig', stand: '', preisblattUrl: null,
  }));
}

/** Tagesband und die drei Preise des laufenden Quartals, sonst des nächsten, in dem die Stufen gelten. */
function Tagesbild({ quartale, ustPct }: { quartale: Quartal[]; ustPct: number }) {
  const jetzt = quartalAm(quartale, heuteBerlin());
  const q = jetzt ?? quartale.find((x) => x.aktiv);
  if (!q) return null;
  const zeile = (stufe: 'ht' | 'nt' | 'st', titel: string, wert: string, zeiten: string) => (
    <li>
      <span className={`vp-netzentgelt-punkt ${stufe}`} aria-hidden="true" />
      <b>{titel}</b>
      <b className="vp-netzentgelt-wert">{wert}</b>
      <span className="vp-netzentgelt-zeiten">{zeiten}</span>
    </li>
  );
  return (
    <div className="vp-tarif-field">
      <span className="vp-tarif-label">So ändert sich Ihr Preis am Tag</span>
      {!jetzt && <p className="vp-note">Im laufenden Quartal gilt ganztags der normale Preis. Ab Quartal {q.quartal}:</p>}
      <div className="vp-netzentgelt-band" aria-hidden="true">
        {tagesAbschnitte(q).map((a) => (
          <span key={a.von} className={a.stufe} style={{ flexGrow: a.bis - a.von }} />
        ))}
      </div>
      <div className="vp-netzentgelt-skala" aria-hidden="true">
        <span>0</span><span>6</span><span>12</span><span>18</span><span>24 Uhr</span>
      </div>
      <ul className="vp-netzentgelt-stufen">
        {zeitenWort(q, 'nt') && zeile('nt', 'Günstig', abstandWort(q, 'nt', ustPct), zeitenWort(q, 'nt'))}
        {zeile('st', 'Normal', 'Ihr Preis von oben', 'alle anderen Stunden')}
        {zeitenWort(q, 'ht') && zeile('ht', 'Teuer', abstandWort(q, 'ht', ustPct), zeitenWort(q, 'ht'))}
      </ul>
      <p className="vp-note">Je kWh mit Umsatzsteuer.</p>
    </div>
  );
}

function Herkunft({ daten }: { daten: Vorschau }) {
  const jahr = daten.quartale[0].jahr;
  const blatt = daten.quartale.find((q) => q.preisblattUrl)?.preisblattUrl;
  return (
    <div className="vp-tarif-field">
      <p className="vp-note">
        {daten.ersatzJahr != null
          ? `Für dieses Jahr liegen noch keine Preise vor. Bis dahin gelten die von ${jahr}.`
          : `Preise ${jahr}${daten.vorlaeufig ? ', noch vorläufig' : ''}.`}{' '}
        {blatt && <a href={blatt} target="_blank" rel="noreferrer">Preisblatt öffnen</a>}
      </p>
      <p className="vp-note vp-netzentgelt-quelle">
        {QUELLE_SATZ} <a href={QUELLE_URL} target="_blank" rel="noreferrer">Zur Datensammlung</a>
      </p>
    </div>
  );
}

function EigenFelder({ formular, onChange }: { formular: EigenFormular; onChange: (f: EigenFormular) => void }) {
  const feld = (name: 'htCt' | 'stCt' | 'ntCt' | 'htFenster' | 'ntFenster', label: string, platz: string) => (
    <Input
      id={`vp-netzentgelt-${name}`}
      label={label}
      placeholder={platz}
      inputMode={name.endsWith('Ct') ? 'decimal' : 'text'}
      value={formular[name]}
      onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...formular, [name]: e.target.value })}
    />
  );
  return (
    <fieldset className="vp-netzentgelt-eigen">
      <legend className="vp-tarif-label">Netzentgelt vom Preisblatt, netto in ct/kWh</legend>
      <div className="vp-netzentgelt-drei">
        {feld('ntCt', 'Günstig', '2,06')}
        {feld('stCt', 'Normal', '5,39')}
        {feld('htCt', 'Teuer', '10,78')}
      </div>
      {feld('ntFenster', 'Günstige Zeiten', '00:00-06:00, 11:00-15:00')}
      {feld('htFenster', 'Teure Zeiten', '17:00-21:00')}
      <div className="vp-netzentgelt-quartale" role="group" aria-label="Quartale, in denen die Stufen gelten">
        <span>Gilt in</span>
        {[1, 2, 3, 4].map((q) => (
          <label key={q}>
            <input
              type="checkbox"
              checked={formular.quartale.includes(q)}
              onChange={(e) => onChange({
                ...formular,
                quartale: e.target.checked
                  ? [...formular.quartale, q].sort()
                  : formular.quartale.filter((x) => x !== q),
              })}
            />
            Q{q}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
