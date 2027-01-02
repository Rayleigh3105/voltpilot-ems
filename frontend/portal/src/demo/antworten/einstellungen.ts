/** Benachrichtigungen und Stammdaten der Anlage. In der Demo ist kein eigener Weg eingerichtet und nichts wird verschickt. */
import type {
  AnlagensteuerungListe, Einspeiseverguetung, NetzVermarktung, RegisterEinheit, RegisterEinheitHinweis, SiteComponents,
  SiteDeletionPreview, UemsDatenquellenListe, UemsGemeinsameSteuerungZustand,
} from '../../api';
import type { RuhezeitZustand, WegeAngebot } from '../../benachrichtigungenApi';
import { get, route } from '../netz';
import { VERGUETUNG_EUR, type Anlage } from '../modell';
import type { Welt } from '../welten';
import { PROFIL_KANAELE, teile } from './anlagen';
import { NETZBETREIBER, VERMARKTER } from './erzeuger';

function komponenten(a: Anlage): SiteComponents {
  return {
    componentAuthority: 'portal',
    components: teile(a).map((t) => ({
      id: t.id, role: t.role, entityType: t.entityType, label: t.label, definitionVersion: 1,
      capacityKwp: t.id.endsWith('-speicher') || t.id.endsWith('-pv') ? a.pvKwp || null : null, syncStatus: 'in_sync',
      ...(a.profil && t.entityType === 'battery-hybrid'
        ? {
          communication: 'modbus_profil', brand: 'sungrow', model: 'SH10RT', templateRef: 'certified:sungrow-sh10rt',
          templateVersion: 1,
          connection: { ip: '192.168.178.40', port: 502, unit_id: 1, vergleich: 'ja', profil: { channels: PROFIL_KANAELE } },
        }
        : {}),
    })),
  };
}

function verguetung(a: Anlage): Einspeiseverguetung {
  const direkt = a.plantKind === 'direktvermarktung';
  const ct = direkt || !a.pvKwp ? null : VERGUETUNG_EUR * 100;
  return {
    zustand: direkt ? 'direktvermarktung' : a.pvKwp ? 'eeg' : 'ohne_angabe', wirksamCtKwh: ct, angegebenCtKwh: null,
    inbetriebnahmeAbSolarspitzengesetz: a.pvKwp ? true : null, hergeleitetCtKwh: ct, hergeleitetGenaehert: false,
    inbetriebnahme: '2025-05-14', leistungKwp: a.pvKwp || null, eegEndeAm: ct ? '2045-12-31' : null,
    ohneVerguetungBeiNegativpreis: ct != null, anzulegenderWertCtKwh: direkt ? 7.4 : null, einheiten: [],
  };
}

const vermarktung = (a: Anlage): NetzVermarktung => {
  const direkt = a.plantKind === 'direktvermarktung';
  return {
    site_id: a.id, netzbetreiber: NETZBETREIBER, direktvermarkter: direkt ? VERMARKTER : null, direktvermarkter_kanal: null,
    einspeisemanagement: null, einspeisemanagement_prozent: null, namen_aus_bild: null, hinweise: [], revision: 1,
  };
};

export function registriereEinstellungen(w: Welt): void {
  const eine = (id: string) => w.anlagen.find((a) => a.id === id);
  const je = (pfad: string, antwort: (a: Anlage) => unknown) =>
    get(`/sites/:site${pfad}`, ({ teile: t }) => { const a = eine(t.site); return a && antwort(a); });

  je('/components', komponenten);
  je('/einspeiseverguetung', verguetung);
  je('/data-sources', (): UemsDatenquellenListe => ({ datenquellen: [] }));
  je('/geraete', () => ({ geraete: [] }));
  je('/anlagensteuerungen', (): AnlagensteuerungListe => ({ einrichtung: { moeglich: false, grund: null, boxen: [] }, steuerungen: [] }));
  je('/umzug-merkzettel', () => null);
  je('/gemeinsame-steuerung', (): UemsGemeinsameSteuerungZustand => ({ eingerichtet: false, zustand: 'nicht_eingerichtet' }));
  je('/netz-vermarktung', vermarktung);
  je('/register-einheiten', (): RegisterEinheit[] => []);
  je('/register-einheiten-hinweis', (a): RegisterEinheitHinweis => ({
    moeglicherweiseFehlendeEinheit: false, gemessenePeakKw: null, summeKwp: a.pvKwp || null, messwerteViertelstunden: 0,
  }));
  je('/deletion-preview', (): SiteDeletionPreview => ({
    deviceCount: 1, telemetryCount: 0, telemetryFrom: null, telemetryTo: null, forecastCount: 0, scheduleCount: 0, weatherCount: 0,
  }));

  get('/zustellwege/angebot', (): WegeAngebot => ({ email: true, webpush: false, telegram: false, webhook: true }));
  get('/zustellwege/email', () => null);
  get('/zustellwege/push', () => []);
  get('/zustellwege/webhook', () => []);
  get('/zustellwege/telegram', () => ({ verfuegbar: false, ziele: [] }));
  get('/zustellwege/ausfaelle', () => []);
  route('POST', '/ruhezeit/probe', () => ({ aktivBis: null }));
  get('/ruhezeit', (): RuhezeitZustand => ({ regeln: '{}', zeitzone: 'Europe/Berlin', dringendDurch: true }));
}
