import type { ApiError, BoxTauschOcpp, Device, UemsDatenquelle } from './api';

const name = (box: Pick<Device, 'name' | 'externalRef'>): string => box.name?.trim() || box.externalRef;

export function wechselFolgen(
  quelle: Pick<UemsDatenquelle, 'kennzeichen'>,
  box: Pick<Device, 'name' | 'externalRef'>,
  zeitText: string,
): string[] {
  return [
    `Die Messstellen an ${quelle.kennzeichen} behalten ihre Quelle.`,
    `${zeitText} liest ${name(box)}.`,
    'Die Übergabe erfolgt mit einer kurzen Lücke (unter 1 Minute), sichtbar im Verlauf.',
  ];
}

export function tauschFolgen(
  alt: Pick<Device, 'name' | 'externalRef'>,
  neu: Pick<Device, 'name' | 'externalRef'>,
  quellen: readonly Pick<UemsDatenquelle, 'kennzeichen'>[],
  fuehrt: boolean,
  wallboxen: readonly string[] = [],
): string[] {
  const teile = [
    'Heimat-Anlage',
    fuehrt ? 'Rolle führende Box' : 'Rolle lesende Box',
    quellen.length ? `Datenquellen ${quellen.map((q) => q.kennzeichen).join(', ')}` : 'Datenquellen',
    'Messwert-Auswahl',
    'Freigaben',
    'Update-Zuordnung',
  ];
  return [
    `${name(neu)} übernimmt: ${teile.join(', ')}.`,
    ...(wallboxen.length
      ? [`${wallboxen.join(', ')} ${wallboxen.length > 1 ? 'wechseln' : 'wechselt'} mit: Name, Ziel, Karten und Anschlussdaten bleiben. Danach tragen Sie in der Wallbox die neue Adresse ein.`]
      : []),
    `${name(alt)} (${alt.externalRef}) wird als ausgebaut geführt; ihre Werte und Protokolle bleiben.`,
  ];
}

export interface OcppSchrittSicht {
  /** Die Adresse zum Eintragen in der Wallbox (ohne Kennung); `null` = noch unbekannt. */
  adresse: string | null;
  satz: string;
}

/**
 * Der Pflichtschritt nach dem Tausch einer Box mit Wallbox. Eine geänderte Adresse sagt der Satz ausdrücklich:
 * die Wallbox zeigt sonst weiter auf die alte Box und meldet sich nie.
 */
export function ocppSchritt(o: BoxTauschOcpp): OcppSchrittSicht {
  const port = o.ocppPort ?? 8887;
  const pfad = o.ocppUrlPath?.trim() ? (o.ocppUrlPath.startsWith('/') ? o.ocppUrlPath : `/${o.ocppUrlPath}`) : '/ocpp';
  if (!o.neueAdresse) {
    return {
      adresse: null,
      satz: 'Die neue Box hat ihre Adresse im Heimnetz noch nicht gemeldet. Sobald sie online ist, steht sie auf der Box-Seite; tragen Sie sie dann in der Wallbox ein.',
    };
  }
  const adresse = `ws://${o.neueAdresse}:${port}${pfad}`;
  return {
    adresse,
    satz: o.adresseGeaendert
      ? `Die neue Box hat eine andere Adresse im Heimnetz${o.alteAdresse ? ` (vorher ${o.alteAdresse})` : ''}. Tragen Sie diese Adresse in der Wallbox ein, sonst findet sie die Box nicht.`
      : 'Die Adresse der Box ist gleich geblieben. Prüfen Sie trotzdem in der Wallbox, ob sie auf diese Adresse zeigt.',
  };
}

export function tauschFehler(error: unknown): string {
  const api = error as Partial<ApiError> | null;
  const body = api?.body as { grund?: string; satz?: string } | undefined;
  if (api?.status === 404) return 'Eine der beiden Boxen wurde nicht gefunden. Bitte laden Sie die Seite neu.';
  if (api?.status === 409) {
    if (body?.grund === 'nachfolger_andere_heimat') return 'Ein Box-Tausch ist nur innerhalb derselben Anlage möglich.';
    return body?.satz || api.message || 'Der Box-Tausch ist im aktuellen Zustand nicht möglich.';
  }
  return api?.message || 'Der Box-Tausch konnte nicht vorbereitet werden.';
}

export function geplanterWechsel(quelle: Pick<UemsDatenquelle, 'zeitraeume'>, jetzt = new Date()): UemsDatenquelle['zeitraeume'][number] | null {
  return quelle.zeitraeume
    .filter((z) => Date.parse(z.effective_from) > jetzt.getTime())
    .sort((a, b) => Date.parse(a.effective_from) - Date.parse(b.effective_from))[0] ?? null;
}
