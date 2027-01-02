import type { EntityHistoryBucket, SiteEntity } from '../api';

/** Eine Wallbox ohne OCPP: die Box fragt sie ab, es gibt keinen Ladepunkt-Bericht. */
export interface DirektWallbox {
  /** `null` = die Wallbox hat es nicht (aktuell) gesagt. */
  auto: 'laedt' | 'angesteckt' | 'frei' | 'stoerung' | null;
  kw: number | null;
  zaehlerKwh: number | null;
}

export const UNBEKANNTE_WALLBOX: DirektWallbox = { auto: null, kw: null, zaehlerKwh: null };

/** Die Verlaufs-Eimer sind 15 Minuten breit: der laufende und der davor gelten noch als jetzt. */
const FRISCH_MS = 30 * 60_000;

export function istDirektWallbox(e: Pick<SiteEntity, 'entityType' | 'communication'> | null | undefined): boolean {
  return e?.entityType === 'wallbox' && (e.communication === 'modbus_profil' || e.communication === 'goe_http_api');
}

/** Die Zahlen zu `charge_state`/`plug_state` stehen im Geräteprofil (`docs/contracts/v2/geraeteprofil.md`). */
export function wallboxWerte(
  kanaele: Record<string, EntityHistoryBucket[]>,
  nowMs: number,
): DirektWallbox {
  const letzter = (kanal: string): number | null => {
    const reihe = kanaele[kanal] ?? [];
    const b = reihe[reihe.length - 1];
    if (!b || nowMs - Date.parse(b.start) > FRISCH_MS) return null;
    return typeof b.last === 'number' ? b.last : null;
  };
  const zustand = letzter('charge_state');
  const stecker = letzter('plug_state');
  const auto = zustand === 3 ? 'laedt'
    : zustand === 4 ? 'stoerung'
      : stecker === 2 ? 'angesteckt'
        : stecker === 0 || stecker === 1 ? 'frei'
          : null;
  return { auto, kw: letzter('power_kw'), zaehlerKwh: letzter('energy_kwh') };
}
