import type { Netzanschluesse } from '../../api';
import type { AnlageWahl, Pruefung, Veroeffentlichung } from '../../hochlastzeiten';
import { mitModul3, tagesgang, type Anlage } from '../modell';
import { get } from '../netz';
import { standorte, type Welt } from '../welten';
import { heute } from '../zeit';
import { tageVon } from './werte';

// Der Netzbetreiber ist erfunden; die Form seiner Uhrzeiten entspricht üblichen Veröffentlichungen.
export const NETZ = { id: 'demo-netz', name: 'Netz Ellerbrück' };
const EBENE = 'ms_ns';

const zeiten = (jahr: number): Veroeffentlichung => ({
  netzebene: EBENE, jahr,
  zeiten: [{ jahreszeit: 'winter', von: '17:30', bis: '20:00' }, { jahreszeit: 'herbst', von: '18:30', bis: '18:45' }],
  quelleUrl: 'https://netz-ellerbrueck.example/hochlastzeiten', veroeffentlichtAm: `${jahr - 1}-10-27`, geprueftAm: `${jahr - 1}-11-05`,
});

/** Eine Anlage mit Lastspitzenziel ist hier die mit Leistungsmessung. */
const mitLeistungsmessung = (a: Anlage) => a.zielKw != null;

/** Aus demselben Modell wie Cockpit und Verlauf: die Spitzen des Vorjahres. */
function pruefung(a: Anlage): Pruefung {
  const jahr = Number(heute().slice(0, 4));
  const z = zeiten(jahr);
  let spitze = 0;
  let hochlast = 0;
  for (const tag of tageVon('year', `${jahr - 1}-07-01`)) {
    const datum = new Date(`${tag}T12:00:00`);
    const monat = datum.getMonth();
    const werktag = datum.getDay() % 6 !== 0 && !(monat === 11 && datum.getDate() >= 24);
    tagesgang(a, tag).forEach((w, i) => {
      spitze = Math.max(spitze, w.gridKw);
      const zeit = `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`;
      const jahreszeit = monat === 11 || monat < 2 ? 'winter' : monat >= 8 && monat < 11 ? 'herbst' : null;
      if (werktag && z.zeiten.some((f) => f.jahreszeit === jahreszeit && zeit >= f.von && zeit < f.bis)) {
        hochlast = Math.max(hochlast, w.gridKw);
      }
    });
  }
  const noetig = Math.max(100, spitze * 0.3);
  const abstand = spitze - hochlast;
  const fehlen = Math.max(0, noetig - abstand);
  return {
    zutreffend: true,
    zustand: fehlen === 0 ? 'erreicht' : spitze > 100 && fehlen <= noetig * 0.3 ? 'knapp_verfehlt' : 'passt_nicht',
    fehlt: null, netzbetreiber: NETZ.name, netzebene: EBENE, hochlastJahr: jahr, messJahr: jahr - 1,
    jahresspitzeKw: spitze, hochlastspitzeKw: hochlast, abstandKw: abstand, noetigKw: noetig, prozent: 30,
    hoechstensKw: Math.max(0, spitze - noetig), fehlenKw: fehlen,
    messwerte: { fehlendeTage: 0, fehlendeJahreszeiten: [] }, hochlastzeiten: z, voltpilot: null,
  };
}

const NICHT_ZUTREFFEND: Pruefung = {
  zutreffend: false, zustand: null, fehlt: null, netzbetreiber: null, netzebene: null, hochlastJahr: 0, messJahr: 0,
  jahresspitzeKw: null, hochlastspitzeKw: null, abstandKw: null, noetigKw: null, prozent: null, hoechstensKw: null,
  fehlenKw: null, messwerte: null, hochlastzeiten: null, voltpilot: null,
};

export function registriereHochlast(w: Welt): void {
  const anlage = (id: string) => w.anlagen.find((a) => a.id === id);
  const jahr = () => Number(heute().slice(0, 4));
  get('/netzbetreiber', () => [NETZ]);
  get('/netzbetreiber/:id/hochlastzeiten', ({ suche }) => ({
    jahr: jahr(), hochlastzeiten: suche.get('netzebene') === EBENE ? zeiten(jahr()) : null,
  }));
  get('/sites/:site/netzbetreiber', ({ teile }): AnlageWahl | undefined => {
    const a = anlage(teile.site);
    if (!a) return undefined;
    const gewaehlt = mitLeistungsmessung(a);
    return {
      netzbetreiberId: gewaehlt || mitModul3(a) ? NETZ.id : null, netzbetreiber: gewaehlt || mitModul3(a) ? NETZ.name : null,
      netzebene: gewaehlt ? EBENE : null, jahr: jahr(), hochlastzeiten: gewaehlt ? zeiten(jahr()) : null,
    };
  });
  get('/sites/:site/hochlastzeiten', ({ teile }): Pruefung | undefined => {
    const a = anlage(teile.site);
    return a && (mitLeistungsmessung(a) ? pruefung(a) : NICHT_ZUTREFFEND);
  });
  // In der Vorführung läuft „Hochlastzeiten meiden“ an keiner Anlage.
  get('/sites/:site/hochlast-betrieb', ({ teile }) => (anlage(teile.site) ? null : undefined));
  get('/hochlast-fristen', () => []);
  get('/standorte/:standort/netzanschluesse', ({ teile }): Netzanschluesse | undefined => {
    const o = standorte(w).find((x) => x.id === teile.standort);
    if (!o) return undefined;
    const ref = { id: o.id, kurzzeichen: o.kurzzeichen };
    return {
      standort: ref, stichtag: null, kennzeichen_vorschlag: 'NA-2',
      netzanschluesse: o.anlagen.filter(mitLeistungsmessung).map((a) => ({
        id: `${a.id}-na`, kennzeichen: 'NA-1', name: 'Netzanschluss Halle', malo: null, netzbetreiber: NETZ.name,
        anschluss_kva: null, vereinbart_kw: null, messung: 'RLM', gueltig_ab: null, gueltig_bis: null, standort: ref,
        hinweise: [], angelegt_am: '2025-05-14T08:00:00Z',
        anlagen: [{ id: `${a.id}-na-bindung`, anlage: { id: a.id, name: a.name }, gueltig_ab: '2025-05-14', gueltig_bis: null }],
      })),
    };
  });
  get('/standorte/:standort/netzanschluesse/vorschlaege', () => []);
}
