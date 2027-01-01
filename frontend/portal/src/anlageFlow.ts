import type { MastrApplyInput, MastrPreview } from './api';
import { FLOW_STEPS } from './anlageFlowSchritte';

/**
 * Die reine Logik des Anlege-Flusses (Anlage-Flow a1): Schrittleiste und Satz darüber, Kennung der Box,
 * Gebotszone, MaStR-Hilfen für „Aus dem Register holen“ (Schritt 3, `components/RegisterHolen.tsx`). Beide
 * Einstiege - der Einrichtungs-Assistent und „Anlage anlegen“ - rendern `components/AnlageFlow.tsx`, das
 * alles Wort- und Schrittbezogene von hier bezieht, damit es ohne DOM prüfbar bleibt.
 */

/** Die Schrittleiste wohnt in `anlageFlowSchritte.ts` (Einstiegs-Bündel). */
export { FLOW_STEPS };

/** Zahlwörter für die Schrittzahl - so weit, wie ein Assistent je reichen kann. */
const ZAHLWORT = ['null', 'einem', 'zwei', 'drei', 'vier', 'fünf', 'sechs'] as const;

/** „In drei Schritten ist Ihre Anlage startklar." — ABGELEITET aus {@link FLOW_STEPS}, nicht getippt. */
export const STARTKLAR_SATZ = startklarSatz(FLOW_STEPS.length);

/** Derselbe Satz für die Schritte, die der Fluss wirklich zeigt (mit Standort-Schritt vier). */
export function startklarSatz(anzahl: number): string {
  return `In ${ZAHLWORT[anzahl] ?? anzahl} Schritten ist Ihre Anlage startklar.`;
}

/** Bidding zone from the address' country; everything else defaults to DE-LU. */
export function zoneForCountry(countryCode: string | null | undefined): string {
  switch ((countryCode ?? '').toUpperCase()) {
    case 'AT':
      return 'AT';
    case 'CH':
      return 'CH';
    default:
      return 'DE-LU';
  }
}

/**
 * Geräte-IDs come in two shapes and typing case must not matter, so the field
 * mirrors the canonical form as you type (the api canonicalizes the same way on
 * claim): sticker IDs are printed uppercase (VP-1234-ABCD), self-generated edge
 * references lowercase (edge-k7m2xq3). Other refs are left alone.
 */
export function normalizeDeviceIdInput(value: string): string {
  if (/^\s*vp-/i.test(value)) return value.toUpperCase();
  if (/^\s*edge-/i.test(value)) return value.toLowerCase();
  return value;
}

/**
 * Shared claim-field copy so the flow and the Box dialog speak with ONE voice
 * about where the Kennung comes from: seit Entscheid 8 (26.10.2026) steht sie
 * gedruckt unten auf dem Gehäuse, unter dem QR-Code („EDGE-“ und sieben Zeichen,
 * `werkstatt.ts → beschriftung`); die Einrichtungsseite der Box zeigt sie weiter
 * als „Referenz-ID dieses Geräts“ (edge-app `web/static/einrichten.html`). Der
 * QR-Code führt direkt ins Portal (`koppelLink.ts`). The check itself lives in
 * `edgeRef.ts`.
 */
export const DEVICE_ID_FIELD = {
  label: 'Kennung',
  placeholder: 'z. B. edge-k7m2xq3',
  help: 'Die Kennung steht unten auf Ihrer Box, unter dem QR-Code: „EDGE-“ und sieben Zeichen. Wer den QR-Code scannt, findet sie schon im Feld.',
} as const;

/** One 422 message for both gates (unknown register ID OR a ref that is no box Kennung). */
export const DEVICE_ID_UNKNOWN_MSG =
  'Diese Kennung kennen wir nicht. Bitte vergleichen Sie sie Zeichen für Zeichen mit dem Aufdruck unten auf Ihrer Box - schon ein Tippfehler verhindert die Verbindung.';

/**
 * 409 `kennung_nicht_verbindbar`: unbekannt ODER einem anderen Konto zugeordnet. Der Server sagt
 * bewusst nicht, was von beidem gilt - der Satz darf es auch nicht behaupten.
 */
export const DEVICE_ID_TAKEN_MSG =
  'Diese Kennung können wir nicht verbinden. Bitte vergleichen Sie sie mit dem Aufdruck auf Ihrer Box. Stimmt sie, wenden Sie sich an unseren Support.';

/** 429: zu viele abgelehnte Kennungen aus diesem Konto oder von dieser Adresse. */
export const DEVICE_ID_LIMIT_MSG =
  'Zu viele Versuche. Bitte warten Sie eine Stunde oder wenden Sie sich an unseren Support.';

export { parseDecimal } from './zahl';

// --- MaStR (Marktstammdaten) helpers: the register-first heart of the flow ---

/** Canonical SEE number: strip whitespace, uppercase (the api canonicalizes too). */
export function normalizeSeeNummer(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/**
 * Client-side SEE-number check with the same friendly hints the backend
 * returns, so a wrong prefix is caught before the round-trip. Returns null for
 * an empty field (optional) or a well-formed SEE number, else a German hint.
 */
export function validateSeeNummer(raw: string): string | null {
  const cleaned = normalizeSeeNummer(raw);
  if (!cleaned) return null;
  if (/^SEE\d{12}$/.test(cleaned)) return null;
  const prefix = cleaned.slice(0, 3);
  if (prefix === 'SES') {
    return 'SES-Nummern kennzeichnen keine Einheit. Auch Batteriespeicher haben eine SEE-Nummer.';
  }
  if (prefix === 'SSE') {
    return 'Das ist die Nummer der Speicher-Anlage. Bitte die SEE-Nummer der Speicher-Einheit eingeben.';
  }
  if (prefix === 'EEG') {
    return 'Das ist die Nummer der EEG-Anlage. Bitte die SEE-Nummer der Einheit eingeben.';
  }
  if (prefix === 'ABR') {
    return 'Das ist Ihre Betreibernummer. Bitte die SEE-Nummer der Einheit eingeben.';
  }
  return 'Eine Einheitennummer beginnt mit SEE, gefolgt von 12 Ziffern (z. B. SEE966831669444).';
}

/**
 * Which storage number to look up: an explicitly typed one always wins; when
 * the field is empty and the PV record cross-links a storage unit
 * (`linkedUnitNumber`), that number is adopted automatically so the customer
 * usually never types the second number. Null = no storage to look up.
 */
export function pickStorageNumber(
  pvPreview: MastrPreview | null,
  explicitStorage: string,
): { number: string; autoFilled: boolean } | null {
  const explicit = normalizeSeeNummer(explicitStorage);
  if (explicit) return { number: explicit, autoFilled: false };
  const linked = pvPreview?.linkedUnitNumber ? normalizeSeeNummer(pvPreview.linkedUnitNumber) : '';
  if (linked) return { number: linked, autoFilled: true };
  return null;
}

/**
 * Map confirmed MaStR previews onto the apply payload (PV onto the PV asset,
 * storage onto the battery asset) - `mastr-apply` persists both atomically and
 * auto-links the battery to the site's device. Any other generating unit
 * (`erzeuger`, Konzept Anlagenarten P6) has no asset: it only names its art
 * for the Angabe (`ausstattungRegister.angabeAusRegister`), never a PV or a
 * storage.
 */
export function buildMastrApply(previews: MastrPreview[]): MastrApplyInput {
  const input: MastrApplyInput = {};
  for (const p of previews) {
    if (p.kind === 'erzeuger') continue;
    if (p.kind === 'pv') {
      input.pv = {
        mastrNummer: p.mastrNummer,
        capacityKwp: p.powerKw,
        moduleCount: p.moduleCount,
        azimuthDeg: p.azimuthDeg,
        tiltDeg: p.tiltDeg,
        commissionedOn: p.commissionedOn,
      };
    } else {
      input.storage = {
        mastrNummer: p.mastrNummer,
        capacityKwh: p.storageCapacityKwh,
        maxChargeKw: p.chargePowerKw,
        maxDischargeKw: p.powerKw,
        commissionedOn: p.commissionedOn,
      };
    }
  }
  return input;
}

/** The register plausibility line, e.g. "89551 Königsbronn". Null when absent. */
export function mastrLocationLabel(p: MastrPreview): string | null {
  const label = `${p.plz ?? ''} ${p.ort ?? ''}`.trim();
  return label || null;
}
