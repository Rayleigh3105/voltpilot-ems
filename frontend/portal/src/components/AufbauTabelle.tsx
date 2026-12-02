import type { BoxSoftwareUpdate } from '../api';
import { softwareZeile } from '../boxweg/boxSoftware';
import { Recht } from './Recht';
import { useId, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../../designsystem/components/core/Icon';
import { AufbauSymbol } from './AufbauSymbol';
import { VpPicker } from './VpPicker';
import { RowMenu } from './RowMenu';
import { InfoTip } from './InfoTip';
import { hervorheben, suchBegriffe } from '../picker/suche';

import {
  FILTER_LABEL,
  LEERER_FILTER,
  aktiveFilter,
  gatewaySatz,
  kurzfilter,
  mitFilter,
  type AufbauFilter,
  type AufbauZahlen,
  type FilterOption,
  type FilterSchluessel,
  type TabellenZeile,
} from '../aufbauTabelle';
import { VERBINDUNG } from '../koppelTexte';
import {
  WERT_WORT,
  komponentenText,
  type AufbauAnlage,
  type AufbauBox,
  type AufbauGeraet,
  type AufbauWurzel,
} from '../aufbauBaum';
import type { ComponentHealth, PlantComponent } from '../komponenten';
import type { AdoptableSource } from '../rollen';
import { anlageRoute, hashForRoute } from '../nav';
import { UEMS_GERAETE_SUCHEN, UEMS_LISTE_DURCHSUCHEN } from '../glossar';
import { mitStaffel, useStaffel } from '../staffel';
import { fmtNum } from '../format';

/**
 * Der Reiter „Aufbau" als TABELLE mit Gruppen (Konzept „Aufbau und
 * Gerätekatalog", Runde 2, K1–K6 = A). Nur Darstellung: was sichtbar ist,
 * entscheidet `aufbauTabelle.ts`; die Handlungen reicht `AufbauSection` herein.
 *
 * Ruhige Optik mit Absicht: einfarbige Symbole statt Verlaufs-Kacheln, dünne
 * Linien, Zahlen mit fester Breite. Farbe trägt nur Zustand und Handlung.
 * Am Telefon werden die Spalten zu zwei Zeilen (Container-Abfrage in `Aufbau.css`).
 */

const TON_PUNKT: Record<'ok' | 'warn' | 'off', string> = {
  ok: 'vp-health-ok',
  warn: 'vp-health-warn',
  off: 'vp-health-off',
};

const HEALTH_TON: Record<ComponentHealth, 'ok' | 'warn' | 'off'> = {
  ok: 'ok',
  stale: 'warn',
  never: 'off',
  unknown: 'off',
};

const HEALTH_WORT: Record<ComponentHealth, string | null> = {
  ok: null,
  stale: 'veraltet',
  never: 'noch keine Daten',
  unknown: 'unbekannt',
};

/** Zustandswörter kommen aus verschiedenen Quellen („verbunden", „Liefert Daten") - in der Spalte einheitlich. */
const gross = (s: string) => (s ? s.charAt(0).toLocaleUpperCase('de-DE') + s.slice(1) : s);

type Ebene = CSSProperties & { '--ebene': number };
const ebene = (n: number): Ebene => ({ '--ebene': n });
/** Die Klasse der Ebene - an ihr hängen die Führungslinien (`Aufbau.css`). */
const ebeneKlasse = (n: number) => ` is-e${Math.min(n, 3)}`;

function Treffer({ text, begriffe }: { text: string; begriffe: string[] }) {
  return (
    <>
      {hervorheben(text, begriffe).map((t, i) =>
        t.treffer ? <mark key={i}>{t.text}</mark> : <span key={i}>{t.text}</span>,
      )}
    </>
  );
}

function Auf({ offen, label, onClick }: { offen: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className="vp-auf-t-auf" aria-expanded={offen} aria-label={label} onClick={onClick}>
      <Icon name="chevron-down" size={15} />
    </button>
  );
}

export interface AufbauTabelleProps {
  /**
   * Im Standort-Aufbau: kein „Sie sind hier“; „Öffnen ›“ einer anderen Anlage bleibt im Standort. Die Zahl
   * über der Tabelle nennt die aufgeklappte Anlage beim Namen — „an dieser Anlage“ wäre hier mehrdeutig.
   */
  standortSicht?: { wechselHref: (anlageId: string) => string; anlageName?: string } | null;
  /**
   * Review 2 zu PR #2067, Punkt 4 (§6.2): auf der Anlage-Seite steht "Hinzufügen" schon im Kopf -
   * die Werkzeugleiste (Zähler, zweiter "Gerät hinzufügen"-Knopf, "Geräte suchen") entfällt dort
   * ganz; das Suchfeld erscheint erst ab neun Geräten. Im Standort-Aufbau (kein Kopf-Hinzufügen)
   * bleibt beides wie bisher immer da.
   */
  aufAnlageSeite?: boolean;
  /** Erstverbindung S2: das Update frisch verbundener Boxen (`useBoxSoftware`), je Box-ID. */
  softwareJeBox?: ReadonlyMap<string, BoxSoftwareUpdate>;
  wurzel: AufbauWurzel | null;
  /** F16 (Anlage-Flow a1): „Adresse nachtragen“ direkt an der Standort-Zeile, wenn sie fehlt. */
  onAdresseNachtragen?: () => void;
  anlagenZahl: number;
  boxZahl: number;
  zeilen: TabellenZeile[];
  filter: AufbauFilter;
  optionen: Record<FilterSchluessel, FilterOption[]>;
  zahlen: AufbauZahlen;
  onFilter: (f: AufbauFilter) => void;
  onAnlageUmschalten: (a: AufbauAnlage) => void;
  /** Ein Gateway (GE-1) klappt seine Geräte zu und auf. */
  onGatewayUmschalten: (id: string) => void;
  onGeraetUmschalten: (id: string) => void;
  onKurzblick: (id: string) => void;
  onUebernehmen: (q: AdoptableSource) => void;
  onTechnischUebernehmen: ((q: AdoptableSource) => void) | null;
  /**
   * Anlage v1 §6.8 (Scheibe S7): Adresse und Protokoll je Zeile (`vp-auf-t-anbindung`) sind
   * Technik - sie verschwinden mit dem Schalter „Technik" (`rollen.showTechnicalLayer`) wie jede
   * andere Technik-Angabe in diesem Baum.
   */
  technischeSicht: boolean;
  /**
   * Review 1 zu PR #2074 (B14-Nachbarbefund): fehlen derselben Person mehrere Rechte dieser Seite
   * - jeder `<Recht>`-Hebel hier trägt dann nur noch den kurzen Grund (`AufbauSection.tsx` zählt).
   */
  mehrfachGesperrt: boolean;
  /** Gerät hinzufügen (an einer Box oder allgemein); null = hier nicht möglich. */
  onGeraetHinzufuegen: ((box: AufbauBox | null) => void) | null;
  /** „Geräte suchen" an einer Box (Gerätesuche); null/absent = hier nicht angeboten. */
  onGeraeteSuchen?: ((box: AufbauBox) => void) | null;
  /**
   * „Geräte suchen" als werkzeugleisten-weite Haupthandlung (eine Box, egal welche, sucht); null = keine
   * Box an dieser Anlage kann suchen - dann bleibt „Gerät hinzufügen" die Haupthandlung.
   */
  onGeraeteSuchenHaupt?: (() => void) | null;
  /** Warum „Gerät hinzufügen" gesperrt ist - nie ein stummer grauer Knopf. */
  geraetGesperrt: string | null;
  onBoxHinzufuegen: () => void;
  onAnlageHinzufuegen: () => void;
  onBoxVerwalten: (b: AufbauBox) => void;
  /**
   * Eine Ausnahme an einer Komponente („ohne Ladestand") - das Wort steht in der Zeile, der Grund dahinter kam
   * früher nur im Kurzblick; jetzt trägt ihn ein `InfoTip` an derselben Stelle (ein Gerät mit eigener Seite
   * öffnet beim Tippen keinen Dialog mehr).
   */
  hinweisFor: (g: AufbauGeraet) => { badge: string; satz: string } | null;
  /**
   * Ein Gerät mit eigener Seite (`karte.href`) springt beim Tippen DIREKT dorthin, ein Gerät ohne Seite öffnet den
   * Kurzblick. S2 (E2, Bericht §6.2/§10): keine Zeilenmenüs mehr - Zuordnung ändern, Komponente löschen, Woanders
   * anhängen und Regel mit dieser Komponente erstellen bleiben bis S5/S6/S7 (Geräteseite, Entfernen-Dialog,
   * Technik-Schalter) ohne eigenen Weg für Geräte MIT Seite; der Kurzblick selbst bietet sie für Geräte ohne Seite
   * unverändert (`Kurzblick`/`KurzblickFuss`, unabhängig von dieser Tabelle).
   */
  /** Nur für VoltPilot: der technische Einstieg neben „Gerät hinzufügen". */
  technik?: ReactNode;
  /**
   * S1/E7/D5: die Anlage hat noch nie eine Fassung angewandt - ihr Ersatzgerät ohne Seite
   * (`dev:…`) ist deshalb der Baum-Eintritt „Wechselrichter verbinden" (gestrichelt), nicht
   * irgendein Gerät mit leeren Teilen. Eine Anlage, die schon einmal angewandt hat, behält die
   * normale Geräte-Zeile (ohne Seite öffnet sie den Kurzblick mit seinem eigenen Entfernen,
   * vp-wr-loeschen-2 bleibt bestehen).
   */
  istEinrichtung?: boolean;
  /**
   * S2 (vp-wr-loeschen-2, §13): öffnet die Rückfrage zum Entfernen des geschützten battery-hybrid DIREKT -
   * nicht über den Kurzblick, wo derselbe Knopf im zugeklappten „Mehr zu Speicher" läge (genau das war der
   * tote Punkt des Captains, den PR #2050/#2051 behoben hatte und den dieser Weg hier bestehen lässt).
   */
  onBatterieEntfernen: (g: AufbauGeraet) => void;
}

export function AufbauTabelle(p: AufbauTabelleProps) {
  const staffel = useStaffel('aufbau-tabelle');
  const begriffe = suchBegriffe(p.filter.q);
  const aktive = aktiveFilter(p.filter, p.optionen);
  const n = p.zahlen;
  // Review 2 zu PR #2067, Punkt 4 (§6.2): auf der Anlage-Seite ist der Zähler/die Werkzeugleiste
  // ganz weg (der Kopf hat schon "Hinzufügen"); das Suchfeld erst ab neun Geräten.
  const werkzeugSichtbar = !p.aufAnlageSeite || n.geraete + n.gateways >= 9;
  const leisteSichtbar = !p.aufAnlageSeite;
  // Am Telefon stehen die vier Filter hinter EINEM Knopf im Suchfeld - über der
  // Tabelle bleibt nur, was man zum Finden braucht. Am breiten Fenster stehen
  // sie immer da; der Knopf ist dort ausgeblendet (`Aufbau.css`).
  const [filterOffen, setFilterOffen] = useState(false);
  const filterId = useId();
  // Ein Filter mit weniger als zwei Werten bietet keine Wahl (eine Box, ein Hersteller …) und
  // steht nur, solange er gesetzt ist - sonst stünden bei einem Gerät vier leere Knöpfe da.
  const filterSchluessel = (Object.keys(FILTER_LABEL) as FilterSchluessel[]).filter(
    (k) => p.optionen[k].length > 1 || p.filter[k].length > 0,
  );

  return (
    <>
      {/* S2-Rest (Bericht §6.2 Punkt 3): auf der Anlage-Seite gibt es keine Meta-Zeile "Standort … ST-1 …" -
          der Standort ist dort schon eine Angabe, "ST-1" gehört in die Technik-Ansicht (S7). Am
          Standort-Aufbau (mehrere Anlagen, kein Seitentitel, der das schon sagt) bleibt sie. */}
      {!p.aufAnlageSeite && (
        <Ort wurzel={p.wurzel} anlagenZahl={p.anlagenZahl} boxZahl={p.boxZahl} onAdresseNachtragen={p.onAdresseNachtragen} mehrfachGesperrt={p.mehrfachGesperrt} />
      )}

      {werkzeugSichtbar && (
      <div className={`vp-auf-werkzeug${filterOffen ? ' is-filter-offen' : ''}${filterSchluessel.length === 0 ? ' is-ohne-filter' : ''}`}>
        <label className="vp-auf-suche">
          <Icon name="search" size={16} aria-hidden="true" />
          <input
            type="text"
            role="searchbox"
            aria-label={UEMS_LISTE_DURCHSUCHEN}
            placeholder="Name, Modell, Kennung …"
            value={p.filter.q}
            autoComplete="off"
            onChange={(e) => p.onFilter({ ...p.filter, q: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && p.filter.q) {
                e.stopPropagation();
                p.onFilter({ ...p.filter, q: '' });
              }
            }}
          />
          {p.filter.q && (
            <button
              type="button"
              className="vp-auf-suche-leeren"
              aria-label="Suche leeren"
              onClick={() => p.onFilter({ ...p.filter, q: '' })}
            >
              <Icon name="x" size={15} />
            </button>
          )}
          {filterSchluessel.length > 0 && <button
            type="button"
            className={`vp-auf-filter-auf${aktive.length > 0 ? ' is-aktiv' : ''}`}
            aria-expanded={filterOffen}
            aria-controls={filterId}
            aria-label={aktive.length > 0 ? `Filter, ${aktive.length} aktiv` : 'Filter'}
            onClick={() => setFilterOffen((offen) => !offen)}
          >
            <Icon name="sliders" size={16} />
            {aktive.length > 0 && <span aria-hidden="true">{aktive.length}</span>}
          </button>}
        </label>
        {filterSchluessel.length > 0 && <div className="vp-auf-filter" id={filterId} role="group" aria-label="Filter">
          {filterSchluessel.map((k) => (
            <VpPicker
              key={k}
              className="vp-auf-filterfeld"
              triggerClassName="vp-auf-filterknopf"
              ariaLabel={`Nach ${FILTER_LABEL[k]} filtern`}
              placeholder={FILTER_LABEL[k]}
              zaehler
              options={p.optionen[k].map((o) => ({
                value: o.wert,
                label: o.label,
                sub: `${o.anzahl} ${o.anzahl === 1 ? 'Eintrag' : 'Einträge'}`,
              }))}
              values={p.filter[k]}
              onChangeMany={(werte) => p.onFilter(mitFilter(p.filter, k, werte))}
            />
          ))}
        </div>}
      </div>
      )}
      {leisteSichtbar && (
      <div className="vp-auf-leiste">
        <div className="vp-auf-zahlen" aria-live="polite">
          {n.aktiv ? (
            <span>
              <b>{n.treffer}</b> von {n.geraete} {n.geraete === 1 ? 'Gerät' : 'Geräten'}
            </span>
          ) : (
            <span>
              <b>{n.geraete}</b> {n.geraete === 1 ? 'Gerät' : 'Geräte'}
              {n.gateways > 0 && ` · ${n.gateways} ${n.gateways === 1 ? 'Gateway' : 'Gateways'}`}
              <span className="vp-auf-breit">
                {p.standortSicht?.anlageName ? ` an ${p.standortSicht.anlageName}` : ' an dieser Anlage'}
              </span>
            </span>
          )}
          {n.achtung > 0 && (
            <button type="button" className="vp-auf-kurz is-warn" onClick={() => p.onFilter(kurzfilter('achtung'))}>
              <Icon name="alert-triangle" size={14} />
              {n.achtung}
              <span className="vp-auf-schmal-sr"> {n.achtung === 1 ? 'braucht' : 'brauchen'} Aufmerksamkeit</span>
            </button>
          )}
          {n.gemeldet > 0 && (
            <button type="button" className="vp-auf-kurz" onClick={() => p.onFilter(kurzfilter('gemeldet'))}>
              <Icon name="search" size={14} />
              {n.gemeldet}
              <span className="vp-auf-schmal-sr"> von der Box gemeldet</span>
            </button>
          )}
        </div>
        <div className="vp-auf-neu">
          {/* Geräte suchen ist die Haupthandlung beim Einrichten (Captain-Befund): „Gerät hinzufügen“
              (von Hand) rückt zur zweiten Wahl, sobald eine Box suchen kann. Der Name bleibt am
              Telefon ganz - „Suchen" allein stand dort zu nah am Suchfeld „Name, Modell, Kennung"
              und wurde damit verwechselt (Captain-Befund, PR #2050). */}
          {p.onGeraeteSuchenHaupt && (
            <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}>
              <button
                type="button"
                className="vp-btn vp-btn--primary vp-btn--sm vp-auf-neu-suchen"
                onClick={p.onGeraeteSuchenHaupt}
              >
                <Icon name="target" size={16} />
                {UEMS_GERAETE_SUCHEN}
              </button>
            </Recht>
          )}
          <div className="vp-auf-neu-hinzufuegen">
            <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}><button
              type="button"
              className={`vp-btn vp-btn--sm vp-auf-neu-haupt${p.onGeraeteSuchenHaupt ? ' vp-btn--outline' : ' vp-btn--primary'}`}
              // Schmal steht nur „Gerät“ da (die lange Beschriftung ist dann ausgeblendet) — der Name bleibt ganz.
              aria-label="Gerät hinzufügen"
              onClick={() => p.onGeraetHinzufuegen?.(null)}
              disabled={!p.onGeraetHinzufuegen}
              title={p.onGeraetHinzufuegen ? undefined : p.geraetGesperrt ?? undefined}
            >
              <Icon name="plus" size={16} />
              <span className="vp-auf-neu-lang">Gerät hinzufügen</span>
              <span className="vp-auf-neu-kurz" aria-hidden="true">
                Gerät
              </span>
            </button></Recht>
            {/* UEMS AP-03 IP-12: eine Box meldet man als Geräte-Einrichtung an, eine Anlage
                legt die Anlagen-Verwaltung an - das Menü nennt nur, was die Rolle darf. */}
            <RowMenu
              label="Box oder Anlage hinzufügen"
              icon="chevron-down"
              buttonClassName={`vp-btn vp-btn--sm vp-auf-neu-mehr${p.onGeraeteSuchenHaupt ? ' vp-btn--outline' : ' vp-btn--primary'}`}
              items={[
                { label: 'VoltPilot-Box hinzufügen', icon: 'wifi', recht: 'geraet.einrichten', onClick: p.onBoxHinzufuegen },
                { label: 'Anlage hinzufügen', icon: 'layers', recht: 'anlage.verwalten', onClick: p.onAnlageHinzufuegen },
              ]}
            />
          </div>
        </div>
        {p.technik}
      </div>
      )}

      {aktive.length > 0 && (
        <div className="vp-auf-aktiv">
          {aktive.map((a) => (
            <span key={`${a.schluessel}:${a.wert}`} className="vp-auf-aktiv-chip">
              {a.label}
              <button
                type="button"
                aria-label={`${a.label} entfernen`}
                onClick={() =>
                  p.onFilter(mitFilter(p.filter, a.schluessel, p.filter[a.schluessel].filter((w) => w !== a.wert)))
                }
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
          <button type="button" className="vp-auf-linkbtn" onClick={() => p.onFilter(LEERER_FILTER)}>
            Alle zurücksetzen
          </button>
        </div>
      )}

      {/* vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 8; §6.2/§6.11: "keine Spalten"): die
          frühere Kopfzeile GERÄT/ART/ZUSTAND/WERT ist entfallen - jede Zeile benennt sich selbst
          (Symbol, Name, kleine Zeile, Wert rechts), ein Baum trägt keine Tabellenspalten. */}
      <div className="vp-auf-t" role="table" aria-label="Aufbau: Anlagen, Boxen und Geräte">
        <div className={mitStaffel('vp-auf-t-rumpf', staffel)} role="rowgroup">
          {p.zeilen.map((z) => (
            <Zeile key={`${z.typ}:${z.key}`} z={z} begriffe={begriffe} p={p} />
          ))}
          {p.zeilen.length === 0 && (
            <div className="vp-auf-t-nichts" role="row">
              <span role="cell">
                <Icon name="search" size={18} />
                {p.filter.q.trim()
                  ? `Kein Gerät passt zu „${p.filter.q.trim()}"${aktive.length > 0 ? ' mit diesen Filtern' : ''}.`
                  : 'Kein Gerät passt zu diesen Filtern.'}
                <button type="button" className="vp-auf-linkbtn" onClick={() => p.onFilter(LEERER_FILTER)}>
                  Suche und Filter zurücksetzen
                </button>
              </span>
            </div>
          )}
        </div>
      </div>

    </>
  );
}

/**
 * Die Standort-Zeile über dem Baum - auch am Telefon (F16: dort fehlte sie, und eine Anlage desselben
 * Standorts stand ohne Erklärung in der Tabelle). Fehlt die Adresse, steht der Weg dorthin an ihr.
 */
function Ort({
  wurzel,
  anlagenZahl,
  boxZahl,
  onAdresseNachtragen,
  mehrfachGesperrt,
}: {
  wurzel: AufbauWurzel | null;
  anlagenZahl: number;
  boxZahl: number;
  onAdresseNachtragen?: () => void;
  mehrfachGesperrt: boolean;
}) {
  return (
    <p className="vp-auf-ort" aria-label={wurzel ? `Standort ${wurzel.name}` : 'Standort'}>
      <span>
        <Icon name="map-pin" size={15} />
        {wurzel ? (
          <>
            Standort <b>{wurzel.name}</b>
            {wurzel.kurzzeichen && <span className="vp-auf-mono">{wurzel.kurzzeichen}</span>}
            {wurzel.entwurf && <span className="vp-auf-tag">Entwurf</span>}
          </>
        ) : (
          <>Ihre Anlage</>
        )}
      </span>
      {wurzel?.art === 'standort' && (
        <span>
          {wurzel.adresse ?? 'Adresse noch nicht hinterlegt'}
          {!wurzel.adresse && onAdresseNachtragen && (
            <Recht aktion="standort.verwalten" kurz={mehrfachGesperrt}>
              <button type="button" className="vp-auf-linkbtn" onClick={onAdresseNachtragen}>
                Adresse nachtragen
              </button>
            </Recht>
          )}
        </span>
      )}
      <span>
        {anlagenZahl} {anlagenZahl === 1 ? 'Anlage' : 'Anlagen'} · {boxZahl} {boxZahl === 1 ? 'Box' : 'Boxen'}
      </span>
    </p>
  );
}

function Zeile({ z, begriffe, p }: { z: TabellenZeile; begriffe: string[]; p: AufbauTabelleProps }) {
  switch (z.typ) {
    case 'anlage':
      // S2-Rest (Bericht §6.2 Punkt 3): auf der Anlage-Seite gibt es keine Kopfzeile "Anlage X · N
      // Box(en) · M Geräte" für die GEÖFFNETE Anlage - die Seite IST die Anlage, ihr Name steht schon
      // im Seitenkopf. Eine Nachbar-Anlage am selben Standort (Wechseln/Öffnen) behält ihre Zeile -
      // nur über sie lässt sich dorthin wechseln.
      if (p.aufAnlageSeite && z.anlage.aktuell) return null;
      return <AnlageZeile z={z} p={p} />;
    case 'box':
      return <BoxZeile z={z} begriffe={begriffe} p={p} />;
    case 'geraet':
      return <GeraetZeile z={z} begriffe={begriffe} p={p} />;
    case 'teil':
      return <TeilZeile z={z} begriffe={begriffe} />;
    case 'gateway':
      return <GatewayZeile z={z} begriffe={begriffe} p={p} />;
    case 'anschluss':
      return <AnschlussZeile z={z} begriffe={begriffe} p={p} />;
    case 'fund':
      return <FundZeile z={z} begriffe={begriffe} p={p} />;
    case 'rest':
      return <RestZeile z={z} />;
    default:
      return (
        <div className={`vp-auf-t-zeile is-leer${ebeneKlasse(z.ebene)}`} role="row" style={ebene(z.ebene)}>
          <span role="cell" className="vp-auf-t-name">
            {z.boxHinzufuegen ? (
              <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}><button type="button" className="vp-auf-t-leer is-aktion" onClick={p.onBoxHinzufuegen}>
                <Icon name="plus" size={15} /> Noch keine VoltPilot-Box – jetzt hinzufügen
              </button></Recht>
            ) : (
              <span className="vp-auf-t-leer">{z.text}</span>
            )}
            {z.box && z.anlage.aktuell && p.onGeraeteSuchen && (
              <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}><button
                type="button"
                className="vp-auf-t-leer is-aktion vp-auf-t-suchen"
                onClick={() => z.box && p.onGeraeteSuchen?.(z.box)}
                aria-label={`${UEMS_GERAETE_SUCHEN} an ${z.box.name}`}
              >
                <Icon name="target" size={15} /> {UEMS_GERAETE_SUCHEN}
              </button></Recht>
            )}
          </span>
        </div>
      );
  }
}

function AnlageZeile({ z, p }: { z: Extract<TabellenZeile, { typ: 'anlage' }>; p: AufbauTabelleProps }) {
  const a = z.anlage;
  return (
    <div
      className={`vp-auf-t-zeile is-anlage${a.aktuell ? ' is-aktuell' : ' hat-wechsel'}`}
      role="row"
      style={ebene(0)}
    >
      <span role="cell" className="vp-auf-t-name">
        <button
          type="button"
          className="vp-auf-t-gruppe"
          aria-expanded={z.offen}
          onClick={() => p.onAnlageUmschalten(a)}
        >
          <span className="vp-auf-t-auf" aria-hidden="true">
            <Icon name="chevron-down" size={15} />
          </span>
          <AufbauSymbol kategorie="anlage" icon="layers" />
          <span className="vp-auf-t-text">
            <b className="vp-auf-t-titel">
              <span className="vp-auf-t-kuerze">Anlage {a.name}</span>
              {/* vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 8; §6.2/§6.11: "kein 'Sie sind
                  hier'"): auf der EINEN Anlage-Seite (`#/anlage/{id}/modell`) gibt es nichts zu
                  unterscheiden - der Name wechselt schon oben im Kopf. Die Marke bleibt dort
                  nötig, wo mehrere Anlagen nebeneinander stehen (Standort-Aufbau zeigt ohnehin
                  nie "Sie sind hier", `standortSicht` oben). */}
              {a.aktuell && !p.standortSicht && p.anlagenZahl > 1 && (
                <span className="vp-auf-tag is-hier">Sie sind hier</span>
              )}
            </b>
            <small>
              {a.boxen.length} {a.boxen.length === 1 ? 'Box' : 'Boxen'}
              {a.geraeteZahl != null && ` · ${a.geraeteZahl} ${a.geraeteZahl === 1 ? 'Gerät' : 'Geräte'}`}
              {gatewayText(a) && ` · ${gatewayText(a)}`}
              {!a.aktuell && !p.standortSicht && ' · am selben Standort'}
              {a.wertStand === 'veraltet' && <span className="is-warn"> · keine aktuellen Werte</span>}
              {a.wertAlter && <span> · Werte {a.wertAlter}</span>}
            </small>
          </span>
        </button>
      </span>
      <span role="cell" className="vp-auf-t-summe">
        {a.werte.map((w) => (
          <span key={`${w.art}:${w.text}`}>
            {WERT_WORT[w.art]} <b>{w.text}</b>
          </span>
        ))}
      </span>
      <span role="cell" className="vp-auf-t-aktion">
        {!a.aktuell && (
          p.standortSicht ? (
            <a
              className="vp-auf-t-wechsel"
              href={p.standortSicht.wechselHref(a.id)}
              aria-label={`Anlage ${a.name} öffnen, um sie zu bearbeiten`}
            >
              Öffnen <Icon name="chevron-right" size={14} />
            </a>
          ) : (
            <a
              className="vp-auf-t-wechsel"
              href={hashForRoute(anlageRoute(a.id, 'modell'))}
              aria-label={`Zu Anlage ${a.name} wechseln`}
            >
              Wechseln <Icon name="chevron-right" size={14} />
            </a>
          )
        )}
      </span>
    </div>
  );
}

/** Die Gateways einer Anlage in ihrer Kopfzeile („1 Gateway“); null = keins. */
const gatewayText = (a: AufbauAnlage) => gatewaySatz([...a.boxen.flatMap((b) => b.wege), ...a.wegeOhneBox]);

function BoxZeile({
  z,
  begriffe,
  p,
}: {
  z: Extract<TabellenZeile, { typ: 'box' }>;
  begriffe: string[];
  p: AufbauTabelleProps;
}) {
  const b = z.box;
  // Erstverbindung S2: holt die Box gerade neue Software, sagt die Zeile das statt ihres Zustands.
  const software = softwareZeile(p.softwareJeBox?.get(b.id), new Date());
  // S2-Rest (§6.2 Punkt 4): die Box-Zeile ist ruhig - kein Knopf mehr darin. „Geräte suchen" gehört auf
  // die Box-Seite (S5), „Hinzufügen" schon in den Seitenkopf (Review 2). Ein Tipp irgendwo in der Zeile
  // führt dorthin, wie bei einer Geräte-Zeile.
  const zeilenKlick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    window.location.hash = b.href;
  };
  return (
    <div className={`vp-auf-t-zeile is-box${ebeneKlasse(1)}`} role="row" style={ebene(1)} onClick={zeilenKlick}>
      <span role="cell" className="vp-auf-t-name">
        {/* S2 (E2 A, Bericht §6.2): die Box steht als eigene Zeile UNTER dem Baum, ihre Geräte stehen schon
            dort - kein Aufklappen mehr, das nichts mehr einklappen könnte. */}
        <span className="vp-auf-t-auf-platz" />
        <AufbauSymbol kategorie="navy" icon="wifi" />
        <span className="vp-auf-t-text">
          <span className="vp-auf-t-titel">
            <span className={`vp-health-dot vp-auf-nur-mobil ${software ? 'is-software' : TON_PUNKT[b.ton]}`} />
            <a className="vp-auf-t-kuerze" href={b.href}>
              <Treffer text={b.name} begriffe={begriffe} />
            </a>
            {b.fuehrend && <span className="vp-auf-tag is-fuehrend">führend</span>}
          </span>
          <small>
            {/* S7-Rest (Bericht §6.2 Punkt d): für die Kundin zählt, OB und WIE GUT die Box verbunden ist -
                nicht ihre Kennung ("VP-BIRKENWEG-01") oder wie viele Geräte sie liest. Die Kennung/Zählung
                kehrt erst mit dem Technik-Schalter zurück (S7, Rest dieser Scheibe). */}
            {b.verbindung?.art && (
              <span className="vp-auf-t-kuerze">
                {b.verbindung.art === 'kabel'
                  ? VERBINDUNG.kabel
                  : b.verbindung.schwach
                    ? VERBINDUNG.wlanSchwach
                    : VERBINDUNG.wlanGut}
              </span>
            )}
            {software && <span className="vp-auf-nur-mobil">{'\u00a0· holt\u00a0neue\u00a0Software'}</span>}
            <span className="vp-auf-t-zustand">
              {software ? (
                <>
                  <span className="vp-ustate vp-ustate-busy vp-auf-t-software" aria-hidden="true">
                    <span className="vp-ustate-dot" />
                  </span>
                  <span className="w">{software.wort}</span>
                  {software.zeit && <span className="vp-auf-t-zeit">{software.zeit}</span>}
                </>
              ) : (
                <>
                  <span className={`vp-health-dot ${TON_PUNKT[b.ton]}`} />
                  <span className="w">{gross(b.zustandWort)}</span>
                  {b.zustandZeit && <span className="vp-auf-t-zeit">{b.zustandZeit}</span>}
                </>
              )}
            </span>
          </small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert" />
      <span role="cell" className="vp-auf-t-pfeil">
        <Icon name="chevron-right" size={16} />
      </span>
    </div>
  );
}

function GeraetZeile({
  z,
  begriffe,
  p,
}: {
  z: Extract<TabellenZeile, { typ: 'geraet' }>;
  begriffe: string[];
  p: AufbauTabelleProps;
}) {
  const g = z.geraet;
  const nurLesend = !z.anlage.aktuell;
  /**
   * S1/E7 (Konzept §6.2, §6.10, Befund B2): das Ersatzgerät ohne Seite (`dev:…`) einer Anlage, die
   * noch nie eine Fassung angewandt hat, ist keine Geräte-Zeile, die etwas vorgaukelt - es ist der
   * Baum-Eintritt für „Wechselrichter verbinden", gestrichelt, ein Tipp startet die Suche. Eine
   * Anlage, die schon einmal angewandt hat (ein später verwaistes/entferntes Gerät), bleibt eine
   * normale Zeile mit ihrem „…"-Menü (vp-wr-loeschen-2, PR #2050/#2051 - dieser Fix bleibt bestehen,
   * das Konzept ersetzt ihn nicht, §13).
   *
   * `g.id.startsWith('dev:')` allein reicht nicht: dasselbe Ersatzgerät trägt auch ein echtes,
   * einzelnes Selbstbau-Gerät ohne eigenen Transport (`komponenten.ts` `byDeviceId`, z. B. ein
   * Heizstab am Shelly) - dort bleibt `fallbackDeviceLabel` der eigene Name der Komponente. Nur die
   * Grundausstattungs-Bündelung ohne gemeldeten Wechselrichter fällt auf einen der ZWEI generischen
   * Namen zurück - „Wechselrichter" (trägt Speicher/Netz/Haus) oder „Gerät" (sonst) - genau das ist
   * B2; S2-Rest (§6.2 Punkt 5) generalisiert von nur dem ersten auf beide Fälle.
   */
  const istPlatzhalterVerbinden =
    p.istEinrichtung && g.id.startsWith('dev:') && (g.titel === 'Wechselrichter' || g.titel === 'Gerät');
  const hinweis = nurLesend || istPlatzhalterVerbinden ? null : p.hinweisFor(g);
  const wert = g.werte[0] ?? null;
  // S2-Rest (§6.2 Punkt 1): nur das generische „liefert Daten" (keine eigene Aussage über das Gerät hinaus,
  // `erzeugungseinheit.ts` Fallback ohne gelesenes `t_zustand`-Bit) wird vom Wert überflüssig - ein
  // gelesener Betriebszustand wie „läuft begrenzt" sagt etwas, das der Wert NICHT trägt, und bleibt darum
  // immer stehen, auch neben einem Wert.
  const generischesZustandswort = g.zustandWort.trim().toLocaleLowerCase('de-DE') === 'liefert daten';
  // Ein Gerät mit eigener Seite springt dorthin - nie mehr über ein Modal. Nur ohne Seite (verwaist, neu
  // gefunden, keine Geräteseite) bleibt der Kurzblick der einzige Ort - er trägt dort Entfernen, Zuordnung
  // ändern und Komponente löschen unverändert selbst (`Kurzblick`/`KurzblickFuss`, S2 Bericht §6.2 „keine
  // Zeilenmenüs"). Das Ersatzgerät ohne Seite (`dev:…`, die frisch eingerichtete Anlage, deren Box noch
  // nichts meldet) trägt sein Entfernen genauso über den Kurzblick - das war der tote Punkt des Captains
  // (PR #2050/#2051, vp-wr-loeschen-2, bleibt bestehen, §13).
  const href = g.karte.href;
  // Die ganze Zeile ist ein Ziel für die Maus; Tastatur und Vorlesesoftware
  // nehmen den Namen-Knopf/-Link - eine Zeile, die selbst ein Ziel wäre, dürfte
  // keinen Aufklapp-Knopf enthalten.
  const zeilenKlick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    if (istPlatzhalterVerbinden) {
      p.onGeraeteSuchenHaupt?.();
      return;
    }
    if (href) {
      window.location.hash = href;
      return;
    }
    if (nurLesend) return;
    p.onKurzblick(g.id);
  };
  const titel = <Treffer text={g.titel} begriffe={begriffe} />;
  return (
    <div
      className={`vp-auf-t-zeile is-geraet is-${g.ton}${g.einheit ? ' is-einheit' : ''}${nurLesend ? ' is-lesend' : ''}${istPlatzhalterVerbinden ? ' is-platzhalter-verbinden' : ''}${ebeneKlasse(z.ebene)}`}
      role="row"
      style={ebene(z.ebene)}
      data-aufbau-geraet={g.id}
      onClick={zeilenKlick}
    >
      <span role="cell" className="vp-auf-t-name">
        {z.teilbar && !istPlatzhalterVerbinden ? (
          <Auf
            offen={z.offen}
            label={`Messwerte von ${g.titel} ${z.offen ? 'zuklappen' : 'aufklappen'}`}
            onClick={() => p.onGeraetUmschalten(g.id)}
          />
        ) : (
          <span className="vp-auf-t-auf-platz" />
        )}
        <AufbauSymbol kategorie={g.kategorie} icon={g.icon} />
        <span className="vp-auf-t-text">
          {istPlatzhalterVerbinden ? (
            <button type="button" className="vp-auf-t-titel" onClick={() => p.onGeraeteSuchenHaupt?.()}>
              <span className="vp-auf-t-kuerze">{g.titel} verbinden</span>
            </button>
          ) : href ? (
            <a className="vp-auf-t-titel" href={href}>
              <span className="vp-auf-t-kuerze">{titel}</span>
            </a>
          ) : nurLesend ? (
            <span className="vp-auf-t-titel">
              <span className="vp-auf-t-kuerze">{titel}</span>
            </span>
          ) : (
            <button
              type="button"
              className="vp-auf-t-titel"
              aria-haspopup="dialog"
              onClick={() => p.onKurzblick(g.id)}
            >
              <span className="vp-auf-t-kuerze">{titel}</span>
            </button>
          )}
          <small>
            {istPlatzhalterVerbinden ? (
              <span className="vp-auf-t-kuerze">Tippen, um zu suchen</span>
            ) : g.ton !== 'ok' ? (
              // S2-Rest (§6.2 Punkt 1): „eine kleine Zeile (Modell ODER Zustand)" - ein Problem ERSETZT das
              // Modell, es steht nicht zusätzlich daneben in einer eigenen Spalte.
              <span className="vp-auf-t-zustand">
                <span className={`vp-health-dot ${TON_PUNKT[g.ton]}`} />
                <span className="w">{gross(g.zustandWort)}</span>
                {g.zustandZeit && <span className="vp-auf-t-zeit">{g.zustandZeit}</span>}
              </span>
            ) : (
              <span className="vp-auf-t-kuerze">
                {/* Review PR #2064 Punkt 2 (4. Runde): die Modellbezeichnung (vor dem ersten „·") bricht nie
                    innerhalb - sonst zerriss „Growatt MAX 125KTL3-X" am Telefon an ihrem eigenen
                    Bindestrich („125KTL3-" / „X · 125 kW"), obwohl die Spec sie als EIN Bezeichner meint.
                    Der Rest (Weg/Nennleistung) wrappt unverändert am Zeilenumbruch. */}
                {(() => {
                  const trenner = g.unterzeile.indexOf(' · ');
                  if (trenner < 0) return <Treffer text={g.unterzeile} begriffe={begriffe} />;
                  return (
                    <>
                      <span className="vp-auf-t-modell">
                        <Treffer text={g.unterzeile.slice(0, trenner)} begriffe={begriffe} />
                      </span>
                      <Treffer text={g.unterzeile.slice(trenner)} begriffe={begriffe} />
                    </>
                  );
                })()}
              </span>
            )}
            {/* S2-Rest (§6.2 Punkt 1): „Liefert Daten" erscheint nur, wenn es etwas sagt - normal ist der
                Wert selbst die Aussage. Ein gelesener Betriebszustand wie „läuft begrenzt" (nicht das
                generische „liefert Daten") sagt dagegen etwas, das kein Wert trägt, und bleibt IMMER
                stehen. Ohne eigenen Wert (z. B. eine Steuerung ohne Ist-Leistung) trüge die Zeile sonst gar
                kein Zeichen mehr, dass sie überhaupt lebt - auch das generische Wort bleibt dann stehen. */}
            {!istPlatzhalterVerbinden && g.ton === 'ok' && (!generischesZustandswort || !wert) && (
              <span className="vp-auf-t-zustand">
                <span className={`vp-health-dot ${TON_PUNKT[g.ton]}`} />
                <span className="w">{gross(g.zustandWort)}</span>
              </span>
            )}
            {!istPlatzhalterVerbinden && g.ton === 'ok' && generischesZustandswort && wert && g.zustandZeit && (
              <span className="vp-auf-t-zeit">{g.zustandZeit}</span>
            )}
            {/* GE-1: der Weg steht am Gerät — ein eigenes Stück der Zeile, das als Ganzes umbricht, nie abgeschnitten
                hinter dem Modell. */}
            {!istPlatzhalterVerbinden && p.technischeSicht && g.anbindungText && (
              <span className="vp-auf-t-anbindung">
                <Icon name="link" size={12} aria-hidden="true" />
                <span className="vp-auf-t-kuerze">
                  <span className="vp-sr-only">Anbindung: </span>
                  <Treffer text={g.anbindungText} begriffe={begriffe} />
                </span>
              </span>
            )}
            {hinweis && (
              <span className="is-warn">
                {hinweis.badge}
                <InfoTip title={hinweis.badge}>{hinweis.satz}</InfoTip>
              </span>
            )}
          </small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert">
        {istPlatzhalterVerbinden ? null : wert ? (
          <span title={wert.label}>{wert.text}</span>
        ) : g.einheit ? (
          // GE-3: eine Einheit ohne gültige Lesung — „—“ wie auf ihrer Seite, nie 0.
          <span className="is-leer" aria-label="Ist-Leistung unbekannt">
            —
          </span>
        ) : (
          <span className="is-leer" aria-label="kein Messwert">
            –
          </span>
        )}
        {/* Zählerbaum-Konzept (E3 A): nur am Netzanschluss, zeigt, dass die Kinder zum Inhalt der Wurzel passen. */}
        {z.imHaus && (
          <small className="vp-auf-t-im-haus">
            {fmtNum(z.imHaus.kw, 'kW')} im Haus
            {z.imHaus.sonneKw != null && ` · mit ${fmtNum(z.imHaus.sonneKw, 'kW')} Sonne`}
          </small>
        )}
      </span>
      <span role="cell" className="vp-auf-t-pfeil">
        {/* Die gestrichelte Zeile tippt auf Suchen, nicht auf den Kurzblick - trägt sie trotzdem schon eine
            echte (später verwaiste) battery-hybrid-Komponente, bleibt ihr EIN eigener Knopf zum Entfernen,
            kein Zeilenmenü (vp-wr-loeschen-2, PR #2050/#2051 - das Konzept ersetzt den Fix nicht, §13). Er
            öffnet die Rückfrage DIREKT, nicht den Kurzblick: dort liegt derselbe Knopf im zugeklappten „Mehr
            zu Speicher" - genau das war der tote Punkt des Captains, den der Fix behebt. */}
        {istPlatzhalterVerbinden && g.karte.komponenten.some((c) => !c.orphaned && c.entityType === 'battery-hybrid') && (
          <button
            type="button"
            className="vp-auf-t-mehr"
            aria-label={`${g.titel} entfernen …`}
            onClick={() => p.onBatterieEntfernen(g)}
          >
            <Icon name="trash" size={15} />
          </button>
        )}
        {(href || !nurLesend) && <Icon name="chevron-right" size={16} />}
      </span>
    </div>
  );
}

function TeilZeile({ z, begriffe }: { z: Extract<TabellenZeile, { typ: 'teil' }>; begriffe: string[] }) {
  const c: PlantComponent = z.komponente;
  const text = komponentenText(c);
  const wort = HEALTH_WORT[c.health];
  return (
    <div className={`vp-auf-t-zeile is-teil${ebeneKlasse(z.ebene)}`} role="row" style={ebene(z.ebene)} data-komponente-zeile={c.id}>
      <span role="cell" className="vp-auf-t-name">
        <span className="vp-auf-t-auf-platz" />
        <span className="vp-auf-t-text">
          <span className="vp-auf-t-titel is-ruhig">
            <span className="vp-auf-t-kuerze">
              <Treffer text={c.label} begriffe={begriffe} />
            </span>
          </span>
          {wort && (
            <small className="vp-auf-t-zustand">
              <span className={`vp-health-dot ${TON_PUNKT[HEALTH_TON[c.health]]}`} />
              <span className="w">{gross(wort)}</span>
            </small>
          )}
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert">
        {text ?? (
          <span className="is-leer" aria-label="kein Messwert">
            –
          </span>
        )}
      </span>
      <span role="cell" />
    </div>
  );
}

/**
 * Der Rest EINER Ebene (Vertrag §3.1/§4.1 „Rest-Zeile"): leise, gestrichelter Platzhalter statt Symbol, Wert in
 * Grau, kein Pfeil, nicht klickbar. R2/R3 stehen als Begründung statt einer erfundenen Zahl.
 */
function RestZeile({ z }: { z: Extract<TabellenZeile, { typ: 'rest' }> }) {
  return (
    <div className={`vp-auf-t-zeile is-rest${ebeneKlasse(z.ebene)}`} role="row" style={ebene(z.ebene)} data-aufbau-rest={z.key}>
      <span role="cell" className="vp-auf-t-name">
        <span className="vp-auf-t-auf-platz" />
        <span className="vp-auf-sym is-rest" aria-hidden="true" />
        <span className="vp-auf-t-text">
          <span className="vp-auf-t-titel is-ruhig">
            <span className="vp-auf-t-kuerze">{z.wort}</span>
          </span>
          <small>berechnet</small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert">
        {z.kw != null ? (
          <span>{fmtNum(z.kw, 'kW')}</span>
        ) : (
          <span className={z.konflikt ? 'is-warn' : 'is-leer'}>{z.konflikt ? z.note : '–'}</span>
        )}
        {z.kw == null && !z.konflikt && z.note && <small>{z.note}</small>}
      </span>
      <span role="cell" />
    </div>
  );
}

/**
 * Ein Gateway (GE-1, GD-3 A): ein Kasten, hinter dem mehrere Geräte antworten — eine Zeile mit Weg und
 * Box-Rückmeldung, die Geräte eine Ebene tiefer. Der Name und der Pfeil führen auf seine Seite (GE-5).
 */
function GatewayZeile({
  z,
  begriffe,
  p,
}: {
  z: Extract<TabellenZeile, { typ: 'gateway' }>;
  begriffe: string[];
  p: AufbauTabelleProps;
}) {
  const w = z.weg;
  const n = w.geraete.length;
  // Wie die Gerätezeile: die ganze Zeile ist ein Ziel für die Maus, Tastatur und Vorlesesoftware nehmen den Namen.
  const zeilenKlick = (e: MouseEvent<HTMLDivElement>) => {
    if (!w.href || (e.target as HTMLElement).closest('button, a, input')) return;
    window.location.hash = w.href;
  };
  const titel = (
    <>
      <span className={`vp-health-dot vp-auf-nur-mobil ${TON_PUNKT[w.ton]}`} />
      <span className="vp-auf-t-kuerze">
        <Treffer text={w.titel} begriffe={begriffe} />
      </span>
    </>
  );
  return (
    <div className={`vp-auf-t-zeile is-gateway is-${w.ton}${ebeneKlasse(z.ebene)}`} role="row" style={ebene(z.ebene)} data-aufbau-weg={w.id} onClick={zeilenKlick}>
      <span role="cell" className="vp-auf-t-name">
        <Auf offen={z.offen} label={`Geräte hinter ${w.titel} ${z.offen ? 'zuklappen' : 'aufklappen'}`} onClick={() => p.onGatewayUmschalten(w.id)} />
        <AufbauSymbol kategorie="navy" icon="link" />
        <span className="vp-auf-t-text">
          {w.href ? (
            <a className="vp-auf-t-titel" href={w.href}>{titel}</a>
          ) : (
            <b className="vp-auf-t-titel">{titel}</b>
          )}
          <small>
            <span className="vp-auf-t-kuerze">
              <Treffer text={w.weg} begriffe={begriffe} />
            </span>
            {/* S2-Rest (§6.2 Punkt 1): kein eigener Zustand neben dem Weg - nur ein Problem ergänzt die
                Zeile, ein gesunder Gateway sagt nichts zusätzlich zu seinem Weg und seiner Geräte-Zahl. */}
            {w.ton !== 'ok' && (
              <span className="vp-auf-t-zustand">
                <span className={`vp-health-dot ${TON_PUNKT[w.ton]}`} />
                <span className="w">{gross(w.zustandWort)}</span>
                {w.zustandZeit && <span className="vp-auf-t-zeit">{w.zustandZeit}</span>}
              </span>
            )}
          </small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert">
        {n} {n === 1 ? 'Gerät' : 'Geräte'}
      </span>
      <span role="cell" className="vp-auf-t-pfeil" aria-hidden="true">
        {w.href && <Icon name="chevron-right" size={16} />}
      </span>
    </div>
  );
}

/**
 * Ein Anschluss ohne Gerät (GE-1, 1 : 0): ein Weg ist angelegt, aber kein Gerät dahinter bekannt — sichtbar,
 * auch ohne zuständige Box, mit dem Weg zum Hinzufügen.
 */
function AnschlussZeile({
  z,
  begriffe,
  p,
}: {
  z: Extract<TabellenZeile, { typ: 'anschluss' }>;
  begriffe: string[];
  p: AufbauTabelleProps;
}) {
  const w = z.weg;
  // S2-Rest (§6.2 Punkt 5): „Anschluss ohne Gerät" trägt dieselbe leise, gestrichelte Sprache wie ein
  // fehlendes Gerät heute („… verbinden") - kein auffälliger Knopf mehr.
  const kannVerbinden = z.anlage.aktuell && !!p.onGeraetHinzufuegen;
  return (
    <div
      className={`vp-auf-t-zeile is-anschluss is-${w.ton} is-platzhalter-verbinden${ebeneKlasse(z.ebene)}`}
      role="row"
      style={ebene(z.ebene)}
      data-aufbau-weg={w.id}
    >
      <span role="cell" className="vp-auf-t-name">
        <span className="vp-auf-t-auf-platz" />
        <span className="vp-auf-sym is-rest" aria-hidden="true" />
        <span className="vp-auf-t-text">
          {/* Review 1 zu PR #2074 (§6.2/§6.3, §6.8): der NAME bleibt immer stehen - ein fehlendes
              Recht ersetzt nie den Namen, nur die Handlung („verbinden") daneben entfällt. Ohne
              Technik ist „DQ-1" keine Kundenwort (reine Kennung); der Titel bleibt dann das
              bestehende, ehrliche „Anschluss ohne Gerät" statt der Kennung. */}
          <span className="vp-auf-t-titel is-ruhig">
            <span className="vp-auf-t-kuerze">{p.technischeSicht ? w.kennzeichen : w.titel}</span>
            {kannVerbinden && (
              <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}>
                <button type="button" className="vp-linklike vp-auf-t-verbinden" onClick={() => p.onGeraetHinzufuegen?.(z.box)}>
                  Verbinden
                </button>
              </Recht>
            )}
          </span>
          <small>
            {p.technischeSicht && (
              <span className="vp-auf-t-kuerze">
                <Treffer text={w.weg} begriffe={begriffe} />
              </span>
            )}
            {/* Review 1 zu PR #2074, Punkt 4 (D5): ohne Technik zählt nur EIN ehrliches Wort - „noch
                nicht übernommen" (dieselbe Formel wie FundZeile) statt des technischen
                Health-Worts, das für sich („Liefert Daten") wie ein erledigter Zustand liest und
                der Kopfzeile „Noch kein Gerät verbunden" widerspricht. Mit Technik bleibt die
                feinere technische Unterscheidung (liefert/meldet sich nicht) sichtbar. */}
            <span className="vp-auf-t-zustand">
              <span className={`vp-health-dot ${p.technischeSicht ? TON_PUNKT[w.ton] : 'vp-health-off'}`} />
              <span className="w">{p.technischeSicht ? gross(w.zustandWort) : 'Noch nicht übernommen'}</span>
              {p.technischeSicht && w.zustandZeit && <span className="vp-auf-t-zeit">{w.zustandZeit}</span>}
            </span>
          </small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-wert" />
      <span role="cell" className="vp-auf-t-pfeil" />
    </div>
  );
}

function FundZeile({
  z,
  begriffe,
  p,
}: {
  z: Extract<TabellenZeile, { typ: 'fund' }>;
  begriffe: string[];
  p: AufbauTabelleProps;
}) {
  const g = z.geraet;
  const quelle = g.karte.quelle;
  const nurLesend = !z.anlage.aktuell;
  return (
    <div className={`vp-auf-t-zeile is-fund${ebeneKlasse(z.ebene)}`} role="row" style={ebene(z.ebene)} data-aufbau-geraet={g.id}>
      <span role="cell" className="vp-auf-t-name">
        <span className="vp-auf-t-auf-platz" />
        <AufbauSymbol kategorie="fund" icon="search" />
        <span className="vp-auf-t-text">
          <b className="vp-auf-t-titel">
            <span className="vp-auf-t-kuerze">
              <Treffer text={g.titel} begriffe={begriffe} />
            </span>
          </b>
          <small>
            <span className="vp-auf-t-kuerze">
              <Treffer text={g.unterzeile} begriffe={begriffe} />
            </span>
            <span className="vp-auf-t-zustand">
              <span className="vp-health-dot vp-health-off" />
              <span className="w">Noch nicht übernommen</span>
            </span>
          </small>
        </span>
      </span>
      <span role="cell" className="vp-auf-t-aktion is-breit">
        {!nurLesend && quelle && (
          <>
            <Recht aktion="geraet.einrichten" kurz={p.mehrfachGesperrt}><button type="button" className="vp-btn vp-btn--outline vp-btn--sm" onClick={() => p.onUebernehmen(quelle)}>
              Übernehmen
            </button></Recht>
            {/* Die TECHNISCHE Übernahme steht NEBEN der geführten - Typ,
                Nennleistung und MaStR von Hand (nur VoltPilot). */}
            {p.onTechnischUebernehmen && (
              <button type="button" className="vp-auf-technik-add" onClick={() => p.onTechnischUebernehmen?.(quelle)}>
                technisch
              </button>
            )}
          </>
        )}
      </span>
    </div>
  );
}
