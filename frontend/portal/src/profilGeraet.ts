/**
 * Die Werte eines Geräts, das die Box aus einem Geräteprofil liest (`docs/contracts/v2/geraeteprofil.md`).
 *
 * Es meldet keine Quelle (`/sources`, `local_setup`): seine Werte stehen je Kanal an seiner Komponente, und die
 * BEDEUTUNG im gespeicherten Profil sagt, was ein Kanal ist. Die Box liefert Leistungen in kW, Laden und
 * Netzbezug positiv.
 */
import type { SiteComponentRow, TopologyEntity } from './api';
import { fmtNum } from './format';
import { NO_DATA } from './nodata';

export type Bedeutung = 'solar' | 'consumption' | 'heating_power' | 'battery' | 'grid' | 'soc' | 'temperature';

export interface ProfilKanal {
  slug: string;
  label: string;
  unit: string;
  bedeutung: Bedeutung | null;
}

/** Ein Wert nach Bedeutung: `angeboten` = das Profil hat den Kanal; `wert` null = gerade ohne Messung. */
export interface ProfilWert {
  angeboten: boolean;
  wert: number | null;
}

export interface ProfilWerte {
  solar: ProfilWert;
  verbrauch: ProfilWert;
  netz: ProfilWert;
  batterie: ProfilWert;
  ladestand: ProfilWert;
}

export function profilKanaele(row: Pick<SiteComponentRow, 'connection'> | null | undefined): ProfilKanal[] {
  const profil = row?.connection?.profil as { channels?: unknown } | undefined;
  if (!Array.isArray(profil?.channels)) return [];
  return (profil.channels as Record<string, unknown>[])
    .filter((c) => typeof c.slug === 'string')
    .map((c) => ({
      slug: c.slug as string,
      label: typeof c.label === 'string' ? c.label : (c.slug as string),
      unit: typeof c.unit === 'string' ? c.unit : '',
      bedeutung: (c.meaning as Bedeutung | undefined) ?? null,
    }));
}

/** Nur eine frische Lesung zählt: die Topologie hält den letzten Wert auch, wenn das Gerät schweigt. */
function kanalZahl(entity: TopologyEntity | undefined, slug: string): number | null {
  if (entity?.health !== 'ok') return null;
  const v = entity.capabilities.find((c) => c.channel === slug)?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function profilWerte(kanaele: readonly ProfilKanal[], entity: TopologyEntity | undefined): ProfilWerte {
  const von = (bedeutung: Bedeutung): ProfilKanal[] => kanaele.filter((k) => k.bedeutung === bedeutung);
  /** Leistungen mehrerer Kanäle gleicher Bedeutung addieren sich; fehlt einer, ist die Summe unbekannt. */
  const summe = (bedeutung: Bedeutung): ProfilWert => {
    const werte = von(bedeutung).map((k) => kanalZahl(entity, k.slug));
    const vollstaendig = werte.length > 0 && werte.every((w) => w != null);
    return {
      angeboten: werte.length > 0,
      wert: vollstaendig ? (werte as number[]).reduce((a, b) => a + b, 0) : null,
    };
  };
  const soc = von('soc')[0];
  return {
    solar: summe('solar'),
    verbrauch: summe('consumption'),
    netz: summe('grid'),
    batterie: summe('battery'),
    ladestand: { angeboten: Boolean(soc), wert: soc ? kanalZahl(entity, soc.slug) : null },
  };
}

type Groesse = keyof ProfilWerte;

const GROESSE_WORT: Record<Groesse, string> = {
  solar: 'Solarstrom',
  verbrauch: 'Verbrauch',
  netz: 'Netz',
  batterie: 'Batterieleistung',
  ladestand: 'Ladestand',
};

function aufzaehlung(namen: string[]): string {
  return namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} und ${namen[namen.length - 1]}`;
}

/** Was der Seite fehlt, beim Namen: nie vom Gerät geliefert, oder gerade ohne Messung. */
export function fehlendSaetze(werte: ProfilWerte, erwartet: readonly Groesse[], liefertDaten: boolean): string[] {
  const nie = erwartet.filter((g) => !werte[g].angeboten).map((g) => GROESSE_WORT[g]);
  const jetzt = erwartet.filter((g) => werte[g].angeboten && werte[g].wert == null).map((g) => GROESSE_WORT[g]);
  return [
    ...(nie.length > 0 ? [`Dieses Gerät liefert keine Werte für ${aufzaehlung(nie)}.`] : []),
    ...(liefertDaten && jetzt.length > 0 ? [`Gerade ohne Wert: ${aufzaehlung(jetzt)}.`] : []),
  ];
}

/** Die Kanäle, die die Bühne nicht zeigt (Temperaturen, eigene Messwerte), mit ihrem letzten Wert. */
export function weitereWerte(
  kanaele: readonly ProfilKanal[],
  entity: TopologyEntity | undefined,
  aufDerBuehne: readonly Bedeutung[],
): { label: string; wert: string }[] {
  return kanaele
    .filter((k) => k.bedeutung == null || !aufDerBuehne.includes(k.bedeutung))
    .map((k) => {
      const wert = kanalZahl(entity, k.slug);
      // Die Box liefert einen Leistungswert mit Bedeutung in kW, auch wo das Profil W nennt.
      const einheit = k.bedeutung && k.unit === 'W' ? 'kW' : k.unit;
      return { label: k.label, wert: wert == null ? NO_DATA : fmtNum(wert, einheit) };
    });
}
