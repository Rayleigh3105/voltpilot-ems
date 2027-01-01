import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../../designsystem/components/core/Icon';
import { Modal } from '../../designsystem/components/shell/Modal';
import { type SiteComponentTemplate } from '../api';
import { api } from '../apiVoll';
import type { ComponentTemplate } from '../komponentenAssistent';
import type { AusstattungStand } from '../ausstattungFlaechen';
import {
  katalogEinstieg,
  KATEGORIE_SYMBOL,
  katalogAnsicht,
  katalogChips,
  kategorieVon,
  wahlFuer,
  WALLBOX_MARKE_PRAEFIX,
  type KatalogChip,
  type KatalogEintrag,
  type KatalogFund,
  type KatalogWahl,
} from '../geraeteKatalog';
import { hervorheben, suchBegriffe } from '../picker/suche';
import { useIsPhone } from '../useIsPhone';
import { AufbauSymbol } from './AufbauSymbol';
import { Recht } from './Recht';
import { UEMS_IM_HEIMNETZ_SUCHEN } from '../glossar';
import { EigeneVorlagenPanel } from './EigeneVorlagenPanel';
import { ErrorState, TextSkeleton } from './States';
import type { AufbauKategorie } from '../aufbauBaum';
import './GeraeteKatalog.css';

/**
 * Der GERÄTEKATALOG (Konzept „Aufbau und Gerätekatalog", Runde 2): „Gerät
 * hinzufügen" beginnt mit einer Suche nach Marke oder Modell, darunter die
 * Arten als Filter, und was die Box schon meldet, steht oben. Nur Darstellung -
 * was sichtbar ist, entscheidet `geraeteKatalog.ts`; was nach der Wahl
 * geschieht, entscheidet der Wirt (`onWahl`).
 */

function symbolFuer(e: KatalogEintrag, chip: KatalogChip): { kategorie: AufbauKategorie; icon: IconName } {
  switch (e.art) {
    case 'fund':
      return { kategorie: 'fund', icon: 'search' };
    case 'vorlage':
      return { kategorie: 'navy', icon: 'file-text' };
    case 'weg':
      return e.weg === 'ocpp' ? { kategorie: 'ev', icon: 'link' } : KATEGORIE_SYMBOL.selbst;
    case 'modell':
      return KATEGORIE_SYMBOL[kategorieVon(e.template)];
    case 'wallbox':
    case 'wallbox-offen':
      return { kategorie: 'ev', icon: 'link' };
    case 'marke':
      if (e.marke.startsWith(WALLBOX_MARKE_PRAEFIX)) return { kategorie: 'ev', icon: 'link' };
      return chip === 'alle' || chip === 'zaehler' ? KATEGORIE_SYMBOL.wr : KATEGORIE_SYMBOL[chip];
    default:
      return chip === 'alle' || chip === 'zaehler' ? KATEGORIE_SYMBOL.wr : KATEGORIE_SYMBOL[chip];
  }
}

function Treffer({ text, begriffe }: { text: string; begriffe: string[] }) {
  return (
    <>
      {hervorheben(text, begriffe).map((t, i) =>
        t.treffer ? <mark key={i}>{t.text}</mark> : <span key={i}>{t.text}</span>,
      )}
    </>
  );
}

export function GeraeteKatalog({
  open,
  siteId,
  funde,
  onClose,
  onWahl,
  onSuche = null,
  onBoxHinzufuegen = null,
  onAnlageHinzufuegen = null,
  ausstattung = null,
}: {
  open: boolean;
  siteId: string;
  /** Was die Box meldet und noch niemand übernommen hat. */
  funde: KatalogFund[];
  /**
   * Konzept Anlagenarten P4 (AK-5 A): mit ausdrücklicher Angabe beginnt der Einstieg mit Kacheln aus der Ausstattung
   * (`katalogEinstieg`); ohne sie die fünf von heute.
   */
  ausstattung?: AusstattungStand;
  onClose: () => void;
  onWahl: (wahl: KatalogWahl) => void;
  /**
   * Gerätesuche (Bericht §4 „Einstiege"): die Kachel „Im Heimnetz suchen" ganz oben; null = an dieser Anlage gibt es
   * keine Box, die suchen könnte.
   */
  onSuche?: (() => void) | null;
  /**
   * S2 (Bericht §6.3, „zwei kleine Links" ganz unten am Einstieg): dieselben Handlungen, die zuvor nur im
   * Werkzeugleisten-Menü „Box oder Anlage hinzufügen" standen; null = kein Recht, kein Link.
   */
  onBoxHinzufuegen?: (() => void) | null;
  onAnlageHinzufuegen?: (() => void) | null;
}) {
  const isPhone = useIsPhone();
  const [templates, setTemplates] = useState<ComponentTemplate[] | null>(null);
  const [vorlagen, setVorlagen] = useState<SiteComponentTemplate[]>([]);
  const [fehler, setFehler] = useState(false);
  const [versuch, setVersuch] = useState(0);
  const [q, setQ] = useState('');
  const [chip, setChip] = useState<KatalogChip>('alle');
  const [marke, setMarke] = useState<string | null>(null);
  const sucheRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let aktiv = true;
    setFehler(false);
    api.componentTemplates().then(
      (liste) => aktiv && setTemplates(liste),
      () => aktiv && setFehler(true),
    );
    // Eigene Vorlagen fail-soft: ohne sie fehlt genau ihre Gruppe, nie der Katalog.
    api.siteComponentTemplates(siteId).then(
      (liste) => aktiv && setVorlagen(liste ?? []),
      () => aktiv && setVorlagen([]),
    );
    return () => {
      aktiv = false;
    };
  }, [open, siteId, versuch]);

  // Jedes Öffnen beginnt vorn - und am Rechner im Suchfeld. Am Telefon nicht:
  // dort schöbe die Tastatur den Katalog sofort aus dem Bild.
  useEffect(() => {
    if (!open) return;
    setQ('');
    setChip('alle');
    setMarke(null);
    if (isPhone) return;
    const t = window.setTimeout(() => sucheRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open, isPhone]);

  const chips = useMemo(() => katalogChips(templates ?? [], vorlagen), [templates, vorlagen]);
  const ansicht = useMemo(
    () => katalogAnsicht({ templates: templates ?? [], vorlagen, funde, q, chip, marke }),
    [templates, vorlagen, funde, q, chip, marke],
  );
  const begriffe = suchBegriffe(q);
  // S2 (Bericht §6.3): nichts gewählt, nichts gesucht - der Einstieg zeigt die fünf Kategorien statt der vollen
  // Liste. Der Chip „Alle" (noch in der Leiste, sobald man drin ist) führt genau hierher zurück - kein eigener
  // Rückweg nötig.
  const amEinstieg = chip === 'alle' && !marke && !q.trim();
  // „Wechselrichter und Speicher" bündelt zwei Kategorien (s. `KATALOG_EINSTIEG`): der eigene Hinweis der
  // Batterie-Kategorie („Speicher entsteht über den Hybrid-Wechselrichter") gilt dort immer mit.
  const batterieHinweis = useMemo(
    () =>
      chip === 'wr'
        ? katalogAnsicht({ templates: templates ?? [], vorlagen, funde, q: '', chip: 'batterie', marke: null }).hinweis
        : null,
    [chip, templates, vorlagen, funde],
  );

  const waehle = (e: KatalogEintrag) => {
    if (e.art === 'marke') {
      // Aus der Suche in eine Wallbox-Marke: die Suche gäbe sonst weiter den Ton an.
      if (e.marke.startsWith(WALLBOX_MARKE_PRAEFIX)) {
        setQ('');
        setChip('laden');
      }
      setMarke(e.marke);
      return;
    }
    const wahl = wahlFuer(e, chip);
    if (wahl) onWahl(wahl);
  };

  return (
    <Modal open={open} onClose={onClose} title="Gerät hinzufügen" breit>
      <div className="vp-kat">
        <div className="vp-kat-kopf">
          <label className="vp-kat-suche">
            <Icon name="search" size={17} aria-hidden="true" />
            <input
              ref={sucheRef}
              type="text"
              role="searchbox"
              aria-label="Katalog durchsuchen"
              placeholder="Marke oder Modell, z. B. Deye, 12K, go-e"
              value={q}
              autoComplete="off"
              onChange={(e) => {
                setQ(e.target.value);
                setMarke(null);
              }}
            />
            {q && (
              <button type="button" className="vp-kat-leeren" aria-label="Suche leeren" onClick={() => setQ('')}>
                <Icon name="x" size={15} />
              </button>
            )}
          </label>
          {/* S2 (Bericht §6.3): die Leiste gehört zur Listen-Ansicht einer Kategorie/Suche - am Einstieg
              übernehmen die fünf Kacheln darunter dieselbe Rolle, der Chip „Alle" führt von dort zurück hierher. */}
          {!amEinstieg && (
            <div className="vp-kat-arten" role="group" aria-label="Art">
              {chips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="vp-kat-art"
                  aria-pressed={chip === c.id}
                  onClick={() => {
                    setChip(c.id);
                    setMarke(null);
                  }}
                >
                  {c.label}
                  {c.anzahl != null && <span className="n">{c.anzahl}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {fehler && (
          <ErrorState message="Der Gerätekatalog konnte nicht geladen werden." onRetry={() => setVersuch((n) => n + 1)} />
        )}
        {!fehler && !templates && <TextSkeleton lines={5} />}

        {!fehler && templates && (
          <div className="vp-kat-inhalt" key={`${chip}:${marke ?? ''}`}>
            {onSuche && amEinstieg && (
              <Recht aktion="geraet.einrichten">
                <ul className="vp-kat-liste vp-kat-heimnetz">
                  <li>
                    <button type="button" className="vp-kat-eintrag is-suche" onClick={onSuche} data-testid="kat-heimnetz">
                      <AufbauSymbol kategorie="navy" icon="target" />
                      <span className="vp-kat-text">
                        <b>{UEMS_IM_HEIMNETZ_SUCHEN}</b>
                        <small>Ihre Box findet Geräte und füllt alles vor – es wird nur gelesen</small>
                      </span>
                      <span className="vp-kat-ende" aria-hidden="true">
                        <Icon name="chevron-right" size={16} />
                      </span>
                    </button>
                  </li>
                </ul>
              </Recht>
            )}
            {!amEinstieg && ansicht.zurueck && (
              <button type="button" className="vp-kat-zurueck" onClick={() => setMarke(null)}>
                <Icon name="chevron-left" size={16} /> {ansicht.zurueck}
              </button>
            )}
            {!amEinstieg && ansicht.hinweis && (
              <p className="vp-kat-hinweis">
                <Icon name="info" size={15} />
                <span>{ansicht.hinweis}</span>
              </p>
            )}
            {!amEinstieg && batterieHinweis && (
              <p className="vp-kat-hinweis">
                <Icon name="info" size={15} />
                <span>{batterieHinweis}</span>
              </p>
            )}
            {!amEinstieg && ansicht.leer && (
              <p className="vp-kat-leer" role="status">
                {ansicht.leer}
              </p>
            )}
            {(amEinstieg ? ansicht.gruppen.filter((g) => g.key === 'gemeldet') : ansicht.gruppen).map((g) => (
              <section key={g.key} className="vp-kat-gruppe" aria-label={g.titel}>
                <h3>
                  <span>{g.titel}</span>
                  {g.rechts && <small>{g.rechts}</small>}
                </h3>
                <ul className="vp-kat-liste">
                  {g.eintraege.map((e) => {
                    const sym = symbolFuer(e, chip);
                    if (e.art === 'wallbox-offen') {
                      return (
                        <li key={e.key}>
                          <div className="vp-kat-eintrag is-wallbox-offen">
                            <AufbauSymbol kategorie={sym.kategorie} icon={sym.icon} />
                            <span className="vp-kat-text">
                              <b>
                                <Treffer text={e.titel} begriffe={begriffe} />
                              </b>
                              <small>{e.zusatz}</small>
                            </span>
                          </div>
                        </li>
                      );
                    }
                    return (
                      <li key={e.key}>
                        <button type="button" className={`vp-kat-eintrag is-${e.art}`} onClick={() => waehle(e)}>
                          <AufbauSymbol kategorie={sym.kategorie} icon={sym.icon} />
                          <span className="vp-kat-text">
                            <b>
                              <Treffer text={e.titel} begriffe={begriffe} />
                            </b>
                            {e.zusatz && <small>{e.zusatz}</small>}
                          </span>
                          <span className="vp-kat-ende" aria-hidden="true">
                            {e.art === 'fund' && <span className="vp-kat-wort">Übernehmen</span>}
                            <Icon name="chevron-right" size={16} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {amEinstieg && (
              <section className="vp-kat-gruppe" aria-label="Oder selbst wählen">
                <h3>
                  <span>Oder selbst wählen</span>
                </h3>
                <ul className="vp-kat-liste">
                  {katalogEinstieg(ausstattung).map((k) => (
                    <li key={k.key}>
                      <button
                        type="button"
                        className="vp-kat-eintrag"
                        onClick={() => {
                          // Eine Kachel mit eigenem Weg (Anlagensteuerung) öffnet ihn direkt; die anderen filtern vor.
                          if (k.weg) {
                            onWahl({ art: 'weg', weg: k.weg });
                            return;
                          }
                          setChip(k.chip);
                          setMarke(null);
                        }}
                      >
                        <AufbauSymbol kategorie={k.kategorie} icon={k.icon} />
                        <span className="vp-kat-text">
                          <b>{k.label}</b>
                        </span>
                        <span className="vp-kat-ende" aria-hidden="true">
                          <Icon name="chevron-right" size={16} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {amEinstieg && (onBoxHinzufuegen || onAnlageHinzufuegen) && (
              <p className="vp-kat-mehr">
                {onBoxHinzufuegen && (
                  <Recht aktion="geraet.einrichten"><button type="button" onClick={onBoxHinzufuegen}>VoltPilot-Box</button></Recht>
                )}
                {onAnlageHinzufuegen && (
                  <Recht aktion="anlage.verwalten"><button type="button" onClick={onAnlageHinzufuegen}>Weitere Anlage</button></Recht>
                )}
              </p>
            )}
            {!amEinstieg && ansicht.zaehler && <p className="vp-kat-zaehler">{ansicht.zaehler}</p>}
            {!amEinstieg && ansicht.vorlagenVerwalten && (
              <EigeneVorlagenPanel siteId={siteId} onAnlegen={(vorlage) => onWahl({ art: 'vorlage', vorlage })} />
            )}
            {!amEinstieg && q.trim() && !ansicht.leer && (
              <p className="vp-kat-nicht">
                Nicht das Richtige?{' '}
                <button type="button" onClick={() => onWahl({ art: 'weg', weg: 'modbus' })}>
                  Modbus-Gerät selbst beschreiben
                </button>
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
