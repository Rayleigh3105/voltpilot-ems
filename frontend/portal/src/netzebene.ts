/** Die Netzebenen der Stromrechnung; Kennungen wie `Netzebene.java`. Reihenfolge: die häufigen Anschlüsse zuerst. */
export const NETZEBENEN = [
  { wert: 'ns', name: 'Niederspannung' },
  { wert: 'ms_ns', name: 'Umspannung Mittel-/Niederspannung' },
  { wert: 'ms', name: 'Mittelspannung' },
  { wert: 'hs_ms', name: 'Umspannung Hoch-/Mittelspannung' },
  { wert: 'hs', name: 'Hochspannung' },
  { wert: 'hoes_hs', name: 'Umspannung Höchst-/Hochspannung' },
  { wert: 'hoes', name: 'Höchstspannung' },
] as const;

export type NetzebeneKennung = (typeof NETZEBENEN)[number]['wert'];

export const netzebeneName = (wert: string | null): string | null =>
  NETZEBENEN.find((n) => n.wert === wert)?.name ?? null;
