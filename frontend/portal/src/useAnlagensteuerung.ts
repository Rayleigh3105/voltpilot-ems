/**
 * Die Anlagensteuerung einer Erzeugeranlage laden (UEMS EZ-10) - für Steuerung › Geräte, die Geräteseite und
 * Anlage › Einstellungen. Jede Quelle fehlertolerant: ein älteres Backend (404) oder ein Fehler lässt nur das
 * Stück weg, das sie belegt hätte; die Seiten zeigen dann, was sie heute zeigen.
 *
 * Takt nach `pollCadence.ts`: die Werte sind gemessene Ist-Werte (`LIVE_POLL_MS`), Liste und Stammdaten ein
 * Verwaltungsstand (`LIST_POLL_MS`); verdeckte Tabs fragen nicht.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { type AnlagensteuerungListe, type AnlagensteuerungWerte, type Koppelbild, type NetzVermarktung } from './api';
import { api } from './apiVoll';
import { LIST_POLL_MS, LIVE_POLL_MS } from './pollCadence';
import { useFreshnessPoll } from './useFreshnessPoll';

export interface AnlagensteuerungStand {
  /** `null` = lädt noch, älteres Backend oder Fehler - dann gibt es keine Anlagensteuerung zu zeigen. */
  liste: AnlagensteuerungListe | null;
  netzVermarktung: NetzVermarktung | null;
  /** Je Gerät die jüngsten Werte; fehlt ein Eintrag, ist noch nichts geladen. */
  werte: Record<string, AnlagensteuerungWerte>;
  /** Nach einer Änderung: neu laden. */
  neuLaden: () => void;
  /** Eine Antwort übernehmen, ohne neu zu laden (z. B. nach `PUT`). */
  setzeNetzVermarktung: (nv: NetzVermarktung) => void;
}

/**
 * `mitNetzVermarktung = false` (Aufbau, GE-3): nur Steuerungen und Werte — die Stammdaten Netz und Vermarktung braucht
 * dort niemand, und jede Anlage ohne Steuerung fragte sie sonst umsonst.
 */
export function useAnlagensteuerung(siteId: string | null, mitWerten = true, mitNetzVermarktung = true): AnlagensteuerungStand {
  const [liste, setListe] = useState<AnlagensteuerungListe | null>(null);
  const [nv, setNv] = useState<NetzVermarktung | null>(null);
  const [werte, setWerte] = useState<Record<string, AnlagensteuerungWerte>>({});
  const [stand, setStand] = useState(0);
  const siteRef = useRef(siteId);
  siteRef.current = siteId;

  const ladeListe = useCallback(() => {
    const id = siteId;
    if (!id) return;
    api.anlagensteuerungen(id).then(
      (l) => siteRef.current === id && setListe(l),
      () => undefined,
    );
    if (!mitNetzVermarktung) return;
    api.netzVermarktung(id).then(
      (v) => siteRef.current === id && setNv(v),
      () => undefined,
    );
  }, [siteId, mitNetzVermarktung]);

  const geraete = (liste?.steuerungen ?? []).map((s) => s.geraet_id).join(',');
  const ladeWerte = useCallback(() => {
    const id = siteId;
    if (!id || !mitWerten || !geraete) return;
    for (const g of geraete.split(',')) {
      api.anlagensteuerungWerte(id, g).then(
        (w) => siteRef.current === id && setWerte((alt) => ({ ...alt, [g]: w })),
        () => undefined,
      );
    }
  }, [siteId, mitWerten, geraete]);

  useEffect(() => {
    setListe(null);
    setNv(null);
    setWerte({});
  }, [siteId]);
  useEffect(() => ladeListe(), [ladeListe, stand]);
  useEffect(() => ladeWerte(), [ladeWerte]);
  useFreshnessPoll(ladeListe, LIST_POLL_MS, Boolean(siteId));
  useFreshnessPoll(ladeWerte, LIVE_POLL_MS, Boolean(siteId) && mitWerten && Boolean(geraete));

  return {
    liste,
    netzVermarktung: nv,
    werte,
    neuLaden: useCallback(() => setStand((n) => n + 1), []),
    setzeNetzVermarktung: setNv,
  };
}

/**
 * Netz und Vermarktung der Anlage (Geräteseite, Block „Vorrang an dieser Anlage“): einmal je Anlage und nur, solange
 * `noetig` - die Namen ändern sich nicht im Takt der Werte. `null` = nicht geladen, nicht lesbar oder nicht nötig.
 */
export function useNetzVermarktung(siteId: string | null, noetig: boolean): NetzVermarktung | null {
  const [nv, setNv] = useState<{ site: string; nv: NetzVermarktung | null } | null>(null);
  useEffect(() => {
    if (!siteId || !noetig) return;
    let aktiv = true;
    api.netzVermarktung(siteId).then(
      (v) => aktiv && setNv({ site: siteId, nv: v }),
      () => undefined,
    );
    return () => {
      aktiv = false;
    };
  }, [siteId, noetig]);
  return noetig && nv?.site === siteId ? nv.nv : null;
}

/** Die jüngsten Werte EINER Anlagensteuerung (Geräteseite); `null` = noch nicht geladen oder nicht lesbar. */
export function useAnlagensteuerungWerte(siteId: string | null, geraetId: string | null): AnlagensteuerungWerte | null {
  const [werte, setWerte] = useState<AnlagensteuerungWerte | null>(null);
  const ziel = siteId && geraetId ? `${siteId}|${geraetId}` : null;
  const zielRef = useRef(ziel);
  zielRef.current = ziel;
  const lade = useCallback(() => {
    if (!siteId || !geraetId) return;
    const z = `${siteId}|${geraetId}`;
    api.anlagensteuerungWerte(siteId, geraetId).then(
      (w) => zielRef.current === z && setWerte(w),
      () => undefined,
    );
  }, [siteId, geraetId]);
  useEffect(() => {
    setWerte(null);
    lade();
  }, [lade]);
  useFreshnessPoll(lade, LIVE_POLL_MS, ziel != null);
  return werte;
}

/**
 * Das Koppelbild EINER Anlagensteuerung (PFC200 Stufe 4) im Takt der Ist-Werte. `undefined` = lädt noch,
 * `null` = älteres Backend (404) oder nicht lesbar - dann zeigt die Seite keine Stellplätze.
 */
export function useKoppelbild(
  siteId: string | null,
  geraetId: string | null,
): { bild: Koppelbild | null | undefined; neuLaden: () => void; setze: (bild: Koppelbild) => void } {
  const [bild, setBild] = useState<Koppelbild | null | undefined>(undefined);
  const ziel = siteId && geraetId ? `${siteId}|${geraetId}` : null;
  const zielRef = useRef(ziel);
  zielRef.current = ziel;
  const lade = useCallback(() => {
    if (!siteId || !geraetId) return;
    const z = `${siteId}|${geraetId}`;
    api.anlagensteuerungKoppelbild(siteId, geraetId).then(
      (b) => zielRef.current === z && setBild(b),
      () => zielRef.current === z && setBild((alt) => alt ?? null),
    );
  }, [siteId, geraetId]);
  useEffect(() => {
    setBild(undefined);
    lade();
  }, [lade]);
  useFreshnessPoll(lade, LIVE_POLL_MS, ziel != null);
  return { bild, neuLaden: lade, setze: setBild };
}
