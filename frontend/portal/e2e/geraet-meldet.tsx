/** Die Karte „Das Gerät meldet“ im echten Geräterahmen mit fiktiven Meldungen eines Deye-Hybrid-Wechselrichters. */
import ReactDOM from 'react-dom/client';
import { GeraetRahmen } from '../src/components/GeraetRahmen';
import { GeraetMeldetInhalt } from '../src/components/GeraetMeldet';
import { geraetMeldetSicht, type GeraetMeldungZeile } from '../src/geraetMeldet';
import '../designsystem/tokens/fonts.css';
import '../designsystem/tokens/colors.css';
import '../designsystem/tokens/typography.css';
import '../designsystem/tokens/spacing.css';
import '../designsystem/tokens/effects.css';
import '../designsystem/components/core/core.css';
import '../designsystem/components/shell/shell.css';
import '../src/index.css';

const SZENARIO = new URLSearchParams(window.location.search).get('szenario') ?? 'verlauf';
const JETZT = new Date(2026, 5, 13, 13, 30, 0);
const lokal = (h: number, m: number) => new Date(2026, 5, 13, h, m, 0).toISOString();
const WR = '2f6f6f6e-0000-4000-8000-000000000001';

const netz: GeraetMeldungZeile = {
  entityId: WR, familie: 'deye', wort: 'device-fault', wortAnzeige: 'Fehler', code: 12, titel: 'Netzspannung zu hoch',
  ursache: 'Die Spannung im Netz lag über dem erlaubten Wert, der Wechselrichter hat sich vom Netz getrennt.',
  schritt: 'Meist geht es von selbst vorbei. Kehrt es täglich wieder, melden Sie es Ihrem Installateur.',
  lage: 'stoerung', herstellertext: 'Grid Overvoltage', herkunft: 'Deye-Registerbeschreibung',
  von: lokal(13, 2), bis: lokal(13, 9),
};
const unbekannt: GeraetMeldungZeile = {
  ...netz, wort: 'alarm-1', wortAnzeige: 'Alarm 1', code: 40, titel: null, ursache: null, schritt: null,
  herstellertext: null, familie: 'huawei', von: lokal(8, 14), bis: lokal(8, 20),
};
const antwort = (teil: object) => ({ status: 'keine' as const, gelesenAm: lokal(13, 29), aktuell: [], verlauf: [], ...teil });
const FAELLE: Record<string, object> = {
  verlauf: antwort({ verlauf: [netz, unbekannt] }),
  stoerung: antwort({ status: 'meldet', aktuell: [{ ...netz, bis: null }], verlauf: [unbekannt] }),
  unbekannt: antwort({ status: 'unbekannt', gelesenAm: lokal(9, 15) }),
  wartet: antwort({ status: 'wartet_auf_box', gelesenAm: null }),
};
const sicht = geraetMeldetSicht([FAELLE[SZENARIO] as never], JETZT)!;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <GeraetRahmen
    testId="geraet-meldet-vorschau"
    geraetKey="vorschau-wr"
    brotkrume={{ anlageHref: '#/' }}
    kopf={{ titel: 'Wechselrichter', typ: 'Hybrid-Wechselrichter', modell: 'Deye SUN-12K', symbol: { icon: 'sun', farbe: 'pv' } }}
    bausteine={{ meldet: { titel: 'Das Gerät meldet', inhalt: <GeraetMeldetInhalt sicht={sicht} /> } }}
  />,
);
