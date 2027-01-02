/**
 * Die Führung durch die Demo: je Kachel eine feste Folge von Seiten mit einem Hinweis. Die Zahlen in den Sätzen
 * kommen aus demselben Tagesgang wie die Seiten selbst.
 */
import { anlageRoute, hashForRoute, pageRoute, type AnlagenSub, type PageId } from '../nav';
import { lage, type Anlage } from './modell';
import { KUNDEN_ANLAGE, type Welt } from './welten';

export interface Schritt {
  kachel: Welt['kachel'];
  sicht: Welt['sicht'];
  hash: string;
  text: () => string;
  /** Was der Hinweis zu tippen bittet: es rückt in die Bildmitte, damit der Kasten es nicht verdeckt. */
  zeige?: string;
}

const kw = (v: number) => `${Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kW`;

export function fuehrung(w: Welt): Schritt[] {
  const finde = (ende: string): Anlage => {
    const a = w.anlagen.find((x) => x.id === `demo-${ende}`);
    if (!a) throw new Error(`Demo ohne Anlage ${ende}`);
    return a;
  };
  const anlage = (a: Anlage, sub: AnlagenSub | null, text: () => string): Schritt =>
    ({ kachel: w.kachel, sicht: 'alle', hash: hashForRoute(anlageRoute(a.id, sub)), text });
  const seite = (page: PageId, text: () => string): Schritt => ({ kachel: w.kachel, sicht: 'alle', hash: hashForRoute(pageRoute(page)), text });

  if (w.kachel === 'zuhause') {
    const a = finde('ulmenrain');
    return [
      anlage(a, null, () => {
        const l = lage(a);
        const ruht = (v: number) => Math.abs(v) < 0.05;
        const teile = [
          `Das Haus braucht ${kw(l.loadKw)}`,
          ...(ruht(l.battKw) ? [] : [l.battKw > 0 ? `der Speicher lädt mit ${kw(l.battKw)}` : `der Speicher liefert ${kw(l.battKw)}`]),
          ...(ruht(l.gridKw) ? [] : [l.gridKw < 0 ? `${kw(l.gridKw)} gehen ins Netz` : `${kw(l.gridKw)} kommen aus dem Netz`]),
        ];
        const sonne = l.pvKw < 0.5 ? 'Die Sonne liefert gerade kaum Strom.' : `Die Sonne liefert ${kw(l.pvKw)}.`;
        return `${sonne} ${teile.join(', ')}.`;
      }),
      anlage(a, 'fahrplan', () => 'VoltPilot plant den Tag: Der Speicher lädt mit Sonne und versorgt am Abend das Haus.'),
      { ...anlage(a, 'laden', () => 'Probieren Sie es aus: Tippen Sie auf „Schnell“. Weil das Haus gerade viel auf L1 braucht, lädt das Auto etwas langsamer. Das wirkt nur hier in Ihrem Browser.'), zeige: '.lmodes' },
      anlage(a, 'erloese', () => 'Hier steht, was der Tag bringt: gesparter Netzstrom, Einspeisung und die Kosten für den Bezug.'),
    ];
  }
  if (w.kachel === 'betrieb') {
    const a = finde('kupferlohe');
    return [
      anlage(a, null, () => `Das Werk bezieht gerade ${kw(Math.max(0, lage(a).gridKw))}. VoltPilot hält den Bezug unter dem Ziel von ${a.zielKw} kW.`),
      anlage(a, 'lastspitzen', () => 'Der Speicher fängt die Spitzen ab. Das senkt die Leistungskosten im Jahr.'),
      seite('portfolio-verbrauch', () => 'So sieht der Betrieb, wo Sparen lohnt.'),
    ];
  }
  if (w.kachel === 'erzeuger') {
    const bio = finde('amselhof');
    const park = finde('distelfeld');
    const wind = finde('eulenkamm');
    return [
      anlage(bio, null, () => `Die Biogasanlage erzeugt ${kw(lage(bio).genKw)}. Vorgaben des Netzbetreibers zeigt das Portal sofort.`),
      anlage(bio, 'messwerte', () => 'Jeder Eingriff steht mit Uhrzeit, Dauer und geschätzter Menge in der Liste.'),
      anlage(park, null, () => {
        const ein = Math.max(0, -lage(park).gridKw);
        const satz = ein < 0.05 ? 'Der Solarpark speist gerade nichts ein, die Sonne fehlt.' : `Der Solarpark speist ${kw(ein)} ein.`;
        return `${satz} Der Börsenpreis steht daneben, denn der Strom geht in die Direktvermarktung.`;
      }),
      anlage(wind, null, () => `Der Windpark speist ${kw(Math.min(0, lage(wind).gridKw))} ein. Fehlen Messwerte, meldet das Portal das.`),
    ];
  }
  const kunde = w.anlagen.find((a) => a.id === KUNDEN_ANLAGE)!;
  const box = w.anlagen[0];
  return [
    seite('portfolio', () => '12 Anlagen auf einen Blick: Solar, Biogas und Wind. Eine Scheune meldet sich nicht.'),
    seite('anlagen', () => 'Jede Anlage hat eine Karte. Tippen Sie auf den Windpark oder den Solarpark.'),
    { kachel: 'viele', sicht: 'kunde', hash: hashForRoute(anlageRoute(kunde.id)), text: () => 'So sieht es der Kunde: nur das eigene Haus. Die anderen 11 Anlagen bleiben unsichtbar.' },
    anlage(box, 'modell', () => 'So sieht ein Installateur, was angeschlossen ist. Hier kommt auch ein neues Gerät dazu.'),
  ];
}
