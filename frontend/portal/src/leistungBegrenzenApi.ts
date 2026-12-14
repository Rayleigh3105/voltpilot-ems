import { request } from './api';

/**
 * „Leistung begrenzen“ an einer Anlagensteuerung (`…/leistungsgrenze`, Vertrag `docs/contracts/openapi.yaml` →
 * `Leistungsgrenze`). Ein eigenes Modul wie `anlagensteuerungApi.ts`, damit es nicht im Einstieg liegt.
 */

/** Warum es keinen Regler gibt. */
export type GrundOhneRegler = 'kein_angebot' | 'box_kann_nicht' | 'nicht_freigegeben' | 'mindestlast_fehlt';
export type SperrGrund = 'netzbetreiber' | 'not_aus' | 'unbekannt' | 'pausiert';

export interface LeistungsRegler {
  /** 100 % = „ohne Grenze“. */
  voll_kw: number;
  /** Der kleinste Wert über 0. */
  unten_kw: number;
  /** 0 kW („Motor aus“) darf gewählt werden. */
  aus_erlaubt: boolean;
  motor: boolean;
  mindestlast_kw: number | null;
  abstellen_bestaetigt: boolean;
}

export interface GrenzeVonHand {
  id: string;
  wert_kw: number;
  gesetzt_at: string;
  gesetzt_von: string;
  /** `null` = bis jemand sie aufhebt. */
  gilt_bis: string | null;
  /** `null` = noch nicht bei der Box. */
  gesendet_at: string | null;
  /** So lange hält die Box sie ohne Verbindung. */
  box_haelt_bis: string | null;
  antwort: 'offen' | 'angenommen' | 'ueberstimmt' | 'abgelehnt';
  urteil: string | null;
}

export interface Leistungsgrenze {
  moeglich: boolean;
  grund: GrundOhneRegler | null;
  freigegeben: boolean;
  regler: LeistungsRegler | null;
  sperre: { gesperrt: boolean; grund: SperrGrund | null };
  grenze: GrenzeVonHand | null;
  wird_aufgehoben: boolean;
  box: { erreichbar: boolean; zuletzt: string | null };
}

export interface LeistungsgrenzeSetzen {
  wert_kw: number;
  dauer_min?: number;
  endet_at?: string;
  ohne_ende?: boolean;
}

export const leistungBegrenzenApi = {
  lesen: (siteId: string, geraetId: string) =>
    request<Leistungsgrenze>(`/api/v1/sites/${siteId}/anlagensteuerungen/${geraetId}/leistungsgrenze`),
  /** Recht `handeingriff.setzen`; 409, solange der Netzbetreiber Vorrang hat. Ab `voll_kw` hebt es die Grenze auf. */
  setzen: (siteId: string, geraetId: string, body: LeistungsgrenzeSetzen) =>
    request<Leistungsgrenze>(`/api/v1/sites/${siteId}/anlagensteuerungen/${geraetId}/leistungsgrenze`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  /** Geht immer, auch während der Netzbetreiber begrenzt. */
  aufheben: (siteId: string, geraetId: string) =>
    request<Leistungsgrenze>(`/api/v1/sites/${siteId}/anlagensteuerungen/${geraetId}/leistungsgrenze`, { method: 'DELETE' }),
  /** Mindestlast und „stellt bei 0 kW sauber ab“; Recht `freigabe.erteilen`. */
  betriebsgrenzen: (geraetId: string, body: { mindestlast_kw: number | null; abstellen_bestaetigt: boolean }) =>
    request<Leistungsgrenze>(`/api/v1/geraete/${geraetId}/betriebsgrenzen`, { method: 'PUT', body: JSON.stringify(body) }),
};
