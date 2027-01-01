/** Verbraucher, Rangliste und Ladepark. Was ein Besucher umschaltet, bleibt nur bis zum Neuladen. */
import type {
  BausteinListe, ConsumerSchedule, EntityHistory, LogikListe, SiteScene, SteuerlogikBlatt, SteuerwegAntwort, TelemetryPoint,
} from '../../api';
import type { ChargingConfig } from '../../ladepunkte';
import type { SteuerartErgebnis, SteuerartWunsch } from '../../steuerartDialog';
import type { RanglisteEintrag, SiteVerbraucher, Steuerart } from '../../verbraucherZone';
import { get, route } from '../netz';
import { bisJetzt, erzeugungKw, ladeWahl, lage, tagesgang, verbrauchGemessen, viertelStart, type Anlage } from '../modell';
import type { Welt } from '../welten';
import { heute, plusTage } from '../zeit';
import { boxId, meldung, teile } from './anlagen';

const arten = new Map<string, Steuerart>();
const raenge = new Map<string, string[]>();
const grenzen = new Map<string, Partial<ChargingConfig>>();

const wallboxId = (a: Anlage) => `${a.id}-wallbox`;
const speicherId = (a: Anlage) => `${a.id}-speicher`;
// Zuhause „Nur Sonne“, ein Betrieb lädt sofort - so, wie der Tagesgang (`modell.ts`) die Ladepunkte zieht.
const steuerart = (a: Anlage): Steuerart =>
  arten.get(wallboxId(a)) ?? { quelle: a.lastArt === 'haus' ? 'ueberschuss' : 'sofort', herkunft: 'policy', mindestleistungKw: 4.2 };

/** Der gemessene Tag bis jetzt; die laufende Viertelstunde trägt, was ein Besucher eben umgestellt hat. */
function bisher(a: Anlage) {
  const werte = tagesgang(a, heute()).slice(0, bisJetzt(a));
  return werte.length ? [...werte.slice(0, -1), lage(a)] : werte;
}

function rangliste(a: Anlage): RanglisteEintrag[] {
  const vorhanden = [
    ...(a.akkuKwh ? [{ art: 'speicher', entityId: speicherId(a), name: 'Speicher' }] : []),
    ...(a.wallboxKw ? [{ art: 'ladepunkt', entityId: wallboxId(a), name: a.lastArt === 'haus' ? 'Wallbox Carport' : 'Ladepark Hof' }] : []),
  ];
  const folge = raenge.get(a.id);
  if (folge) vorhanden.sort((x, y) => folge.indexOf(x.art) - folge.indexOf(y.art));
  return vorhanden.map((e, i) => ({ ...e, position: i + 1 }));
}

function verbraucher(a: Anlage): SiteVerbraucher {
  const art = steuerart(a);
  const laedt = a.wallboxKw ? lage(a).ladenKw > 0 : false;
  const haus = a.lastArt === 'haus';
  return {
    verbraucher: a.wallboxKw ? [{
      entityId: wallboxId(a), name: haus ? 'Wallbox Carport' : 'Ladepark Hof', typ: 'ev_charger', typLabel: 'Ladepunkt', ladepunkt: true,
      chargePointId: `${a.id}-lp1`, steuerart: art, regeln: 0, aktiv: laedt,
      optionen: {
        schreibbar: true,
        quellen: ['sofort', 'ueberschuss', 'guenstig', 'feste_zeiten'].map((id) => ({ id, gesperrt: false })),
        ziele: [], vorgaben: { preisgrenzeCtKwh: 24, mindestlaufzeitMinuten: 10, sperrzeitMinuten: 5 },
      },
    }] : [],
    ladepunkte: {
      standard: a.wallboxKw ? art : null, standardFolger: a.wallboxKw ? 1 : 0, gesamt: a.wallboxKw ? (haus ? 1 : 2) : 0,
      rahmen: a.wallboxKw ? {
        netzanschlussKw: haus ? 22 : 100, effektivGrenzeKw: haus ? 22 : 100, sicherheitsabstandPct: 10, mindestleistungKw: 4.2,
        steckerAnzahl: haus ? 1 : 2, gemeldetAm: meldung(a),
      } : null,
    },
    rangliste: rangliste(a),
  };
}

function ladegrenze(a: Anlage): ChargingConfig {
  return {
    gridLimitKw: a.wallboxKw ? (a.lastArt === 'haus' ? 22 : 100) : null, priorityChargePointIds: [], surplusPolicy: 'sonne_zuerst',
    storagePriority: 'speicher_vor_auto', ...grenzen.get(a.id),
  };
}

/** Die Messpunkte seit gestern, im Viertelstundentakt bis zur letzten Meldung. */
function messpunkte(a: Anlage): TelemetryPoint[] {
  return [plusTage(heute(), -1), heute()].flatMap((tag) =>
    (tag === heute() ? bisher(a) : tagesgang(a, tag)).map((w, i): TelemetryPoint => ({
      ts: viertelStart(tag, i), powerKw: a.bhkwKw ? null : w.gridKw, socPct: w.socPct, pvPowerKw: erzeugungKw(a, w),
      loadKw: verbrauchGemessen(a) ? w.loadKw : null, gridLimitKw: null,
    })));
}

/** Der heutige Tag einer Komponente je Messkanal, aus demselben Tagesgang wie die Anlage. */
function komponentenVerlauf(a: Anlage, komponente: string): EntityHistory | undefined {
  const teil = teile(a).find((t) => t.id === komponente);
  if (!teil) return undefined;
  const werte = bisher(a);
  const wert = (kanal: string, w: (typeof werte)[number]): number | null => {
    if (kanal === 'pv_power_kw') return w.pvKw;
    if (kanal === 'load_kw') return w.loadKw;
    if (kanal === 'battery_power_kw') return w.battKw;
    if (kanal === 'soc_pct') return w.socPct;
    if (teil.entityType === 'chp') return w.genKw;
    if (teil.entityType === 'house-load') return w.loadKw;
    return teil.entityType === 'ev-charger' ? w.ladenKw : w.gridKw;
  };
  return {
    range: 'day', from: viertelStart(heute(), 0), to: viertelStart(plusTage(heute(), 1), 0), bucketMinutes: 15,
    channels: Object.fromEntries(teil.measures.map(({ channel }) => [channel, werte.map((w, i) => {
      const v = wert(channel, w);
      return { start: viertelStart(heute(), i), avg: v, min: v, max: v, last: v, n: v == null ? 0 : 60 };
    })])),
  };
}

export function registriereSteuerung(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage, suche: URLSearchParams) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile: t, suche }) => { const a = eine(t.site); return a && antwort(a, suche); });

  je('/telemetry', (a, q) => {
    const von = q.get('from');
    const bis = q.get('to');
    return messpunkte(a).filter((p) => (!von || Date.parse(p.ts) >= Date.parse(von)) && (!bis || Date.parse(p.ts) <= Date.parse(bis)));
  });
  je('/verbraucher', verbraucher);
  route('PUT', '/sites/:site/verbraucher/:entity/steuerart', ({ teile: t, koerper }): SteuerartErgebnis => {
    const neu: Steuerart = { ...(koerper as SteuerartWunsch), herkunft: 'policy' };
    arten.set(t.entity, neu);
    if (neu.quelle === 'sofort' && eine(t.site)?.lastArt === 'haus') ladeWahl.set(t.site, 'voll');
    else ladeWahl.delete(t.site);
    return { steuerart: neu, aktiv: true, verteilt: true };
  });
  route('PUT', '/sites/:site/rangliste', ({ teile: t, koerper }) => {
    const a = eine(t.site);
    if (!a) return undefined;
    raenge.set(a.id, (koerper as { eintraege: { art: string }[] }).eintraege.map((e) => e.art));
    return verbraucher(a);
  });
  je('/consumer-schedule', (): ConsumerSchedule => ({ planId: null, generatedAt: null, slotMinutes: 15, entities: [] }));
  je('/consumer-overrides', () => []);
  je('/consumers', () => []);
  je('/charging-config', ladegrenze);
  route('PUT', '/sites/:site/charging-config', ({ teile: t, koerper }) => {
    const a = eine(t.site);
    if (!a) return undefined;
    grenzen.set(a.id, { ...grenzen.get(a.id), ...(koerper as Partial<ChargingConfig>) });
    return ladegrenze(a);
  });
  je('/ocpp/transactions/economics', () => []);
  je('/fahrzeuge', () => ({ fahrzeuge: [] }));
  je('/scene', (): SiteScene => ({ scene: null, offen: [], message: null }));
  je('/steuerlogik/logiken', (): LogikListe => ({ darfBearbeiten: false, darfAnfragen: false, logiken: [] }));
  je('/steuerlogik', () => ({ logiken: [] }));
  je('/steuerlogik/bausteine', (): BausteinListe => ({ darfEinsetzen: false, darfSpeichern: false, bausteine: [] }));
  je('/steuerlogik/steuerweg', (): SteuerwegAntwort => ({
    darf: false,
    stand: {
      modus: 'alt', seit: null, boxArt: 'docker', boxKannMitlauf: false, boxKannScharf: false, regeln: [], schritte: [],
      geraeteModus: 'alt', geraeteSeit: null, boxKannSteuerarten: false, geraete: [],
    },
  }));
  get('/sites/:site/entities/:entity/history', ({ teile: t }) => { const a = eine(t.site); return a && komponentenVerlauf(a, t.entity); });
  get('/admin/sites/:site/steuerlogik', ({ teile: t }): SteuerlogikBlatt => ({ box: boxId(eine(t.site)!), boxKann: false, logiken: [] }));
}
