import { useEffect, useMemo, useState } from 'react';
import { api, type Site, type SiteEntity } from './api';
import { AUSSTATTUNG_GEAENDERT, ausstattungApi, type AusstattungGeaendert } from './ausstattungApi';
import { customerFlowApi } from './flows/customerFlowApi';
import { EV_CHARGER } from './ladepunkte';
import { profileStatesFrom, type SiteProfiles } from './profiles';
import {
  aufmerksamkeit,
  type Aufmerksamkeit,
} from './steuerungAufmerksamkeit';
import { mitEnergiebilanz } from './energiebilanzReiter';
import { anlageAufEbene, anlageOhneGeld, ohneGeld } from './anlageGeld';
import { surfaceImPaket } from './ebenenNav';
import type { Paket } from './modulKatalog';
import { usePaket } from './paketKontext';
import { anlageSurface, type AnlageSurface, type SurfaceFlow } from './surface';

/**
 * M1: the shell's consumer of the M0 read-model. Composes `anlageSurface`
 * from the shipped endpoints (AE7 signals, the flows list, the `SiteDto` money
 * echo, the v2 entities) — there is deliberately NO `GET /sites/{id}/surface`
 * (report §1.2: the derivation is a pure client module first).
 *
 * Fail-soft by construction (the `useAdaptiveLive` precedent): every call is
 * `.catch(() => …)`-ed, so an older backend or a transient blip simply yields
 * a surface with no modes — the trio still renders, Steuerung just carries no
 * badge and the mode-scoped nav group stays hidden. It never blocks the shell.
 *
 * `failed` is the ONE extra signal a caller needs to tell "successfully loaded,
 * genuinely no entities" apart from "the decision-critical `/entities` call
 * itself broke" — true only for the latter. The Anlagen-Seite's
 * `anlageDecision` gate consumes it to show an honest error state instead of
 * silently guessing a layout while the backend is unreachable (Captain-Nachtrag
 * 06.08.2026).
 */
export interface AnlageSurfaceState {
  surface: AnlageSurface | null;
  /** The M3 profile shelf (null = older backend / not loaded — fail-soft). */
  profiles: SiteProfiles | null;
  /**
   * The raw v2 entities this hook already fetched. Exposed so the live surfaces
   * can match a source to its component by PIN (`edgeSourceId` / `orphanedPin`,
   * `vp-pin-werte-f8`) WITHOUT a second request. null = older backend / failed.
   */
  entities: SiteEntity[] | null;
  loading: boolean;
  /** true = the decision-critical `/entities` fetch failed. */
  failed: boolean;
  /**
   * Steuerung Stufe 8: was an dieser Anlage AUFMERKSAMKEIT braucht — die Zahl
   * hinter dem Nav-Abzeichen. Eine Anlage ohne Handeingriff und ohne bremsende
   * Regel liefert 0, und 0 rendert kein Abzeichen.
   *
   * ⚠ Die zwei Zusatz-Abrufe sind bewusst die BILLIGEN: `/interventions` ist
   * der EINE Lesepfad der Jetzt-Zone, `/entity-strategies` ein schmales
   * Aggregat über die aktiven Flows. Die Vorschläge bleiben ungezählt (die
   * Begründung steht in `steuerungAufmerksamkeit.ts`) — die Schale lädt nicht
   * die halbe Steuerungs-Seite, nur um eine Zahl zu malen.
   */
  aufmerksam: Aufmerksamkeit;
  /**
   * „Ein Ort fürs Laden" §4.6: die Zahl der Ladepunkte (Katalog-Typ
   * `ev-charger`), aus den ohnehin schon gefetchten Entities gezählt - kein
   * zweiter Abruf. Entscheidet nur den Rückfall OHNE gespeicherte
   * Betriebsart (`ebenenNav.ts` `anlageBereiche`); null = Entities nicht
   * geladen (Rückfall bleibt dann unentschieden, siehe Aufrufer).
   */
  ladepunktAnzahl: number | null;
}

/**
 * `retryKey` (default 0): bump it (e.g. on an "Erneut versuchen" click) to
 * force a fresh fetch of the SAME site without an identity change - included
 * in the effect's dependencies exactly like `siteId`.
 */
export function useAnlageSurface(
  site: Site | null,
  retryKey: number | string = 0,
  /** Das Paket, wo der Aufrufer über dem Paket-Anbieter steht (die Schale selbst); sonst gilt der Anbieter. */
  paketVorgabe?: Paket | null,
): AnlageSurfaceState {
  const [surface, setSurface] = useState<AnlageSurface | null>(null);
  const [profiles, setProfiles] = useState<SiteProfiles | null>(null);
  const [entityList, setEntityList] = useState<SiteEntity[] | null>(null);
  const [loading, setLoading] = useState(site != null);
  const [failed, setFailed] = useState(false);
  const [aufmerksam, setAufmerksam] = useState<Aufmerksamkeit>(() => aufmerksamkeit(null));
  const [ladepunktAnzahl, setLadepunktAnzahl] = useState<number | null>(null);

  const siteId = site?.id ?? null;
  // The money/contract master data comes from the SiteDto we already hold, so
  // the effect only depends on the fields the derivation actually reads.
  const plantKind = site?.plantKind ?? null;
  const tarifArt = site?.tarifArt ?? null;
  const netzladen = site?.netzladenErlaubt ?? null;
  const leistungspreis = site?.leistungspreisEurKw ?? null;

  useEffect(() => {
    if (!siteId) {
      setSurface(null);
      setProfiles(null);
      setEntityList(null);
      setLoading(false);
      setFailed(false);
      setAufmerksam(aufmerksamkeit(null));
      setLadepunktAnzahl(null);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setFailed(false);
    // Only `/entities` is decision-critical (it is what `hasEntities` reads);
    // profile/flows/profileStates stay best-effort as before.
    let entitiesFailed = false;
    Promise.all([
      api.usageProfile(siteId).catch(() => null),
      api.siteEntities(siteId).catch(() => {
        entitiesFailed = true;
        return null;
      }),
      customerFlowApi(siteId)
        .list()
        .catch(() => null),
      // M3: the stored profile intent is an OVERLAY over the derivation.
      // Fail-soft like everything else here - an older backend simply yields
      // no states, and the surface is byte-identical to before M3.
      api.siteProfiles(siteId).catch(() => null),
      // Konzept Anlagenarten P4: die Ausstattung (Angabe, sonst beim Lesen abgeleitet) mit ihren Fähigkeiten -
      // Bereich 2, Zustand und Wörter folgen ihr (`ausstattungFlaechen.ts`). Fail-soft: ohne sie bleibt alles wie vorher.
      ausstattungApi.ausstattung(siteId).catch(() => null),
      // UEMS AP-01 IP-8, Geld-Regel je Anlage. Die Funktionen sagen, ob die
      // Anlage auf einer Ebene steht und ob sie steuert; nur dann braucht es
      // ihre Zeile der Übersicht (Erzeuger/Speicher — derselbe Fakt wie auf der
      // Ebene). Er gehört in DIESE Entscheidung: sonst stünde das Geld einen
      // Augenblick da und verschwände. Ohne Funktionen bleibt alles wie vorher.
      api
        .funktionen()
        .catch(() => null)
        .then(async (funktionen) => {
          if (!anlageAufEbene(siteId, funktionen)) return { funktionen, zeile: null, bilanz: null };
          // UEMS AP-13 IP-8: der Reiter „Energiebilanz“ nur mit Hauptzähler in der Stellung — gefragt wird die
          // Bilanz-Route selbst (heute, ein Tag), und nur für eine Anlage auf einer Ebene. Ohne Antwort kein Reiter.
          const [overview, bilanz] = await Promise.all([
            api.overview().catch(() => null),
            Promise.resolve()
              .then(() => api.anlageBilanz(siteId, 'tag'))
              .catch(() => null),
          ]);
          return { funktionen, zeile: overview?.sites.find((s) => s.id === siteId) ?? null, bilanz };
        }),
    ]).then(([profile, entities, flows, shelf, ausstattung, geld]) => {
      if (!active) return;
      setProfiles(shelf);
      setEntityList(entities?.entities ?? null);
      setLadepunktAnzahl(
        entities ? entities.entities.filter((e) => e.entityType === EV_CHARGER).length : null,
      );
      const projektion = anlageSurface({
        signals: profile?.signals ?? null,
        config: {
          plantKind,
          tarifArt,
          netzladenErlaubt: netzladen,
          leistungspreisEurKw: leistungspreis,
        },
        // FlowSummary is structurally a SurfaceFlow (report §1.2).
        flows: (flows as SurfaceFlow[] | null) ?? null,
        entities: entities?.entities ?? null,
        profileStates: profileStatesFrom(shelf),
      });
      const geldRegel = anlageOhneGeld(siteId, geld.funktionen, geld.zeile, tarifArt) ? ohneGeld(projektion) : projektion;
      setSurface({ ...mitEnergiebilanz(geldRegel, geld.bilanz), ausstattung });
      setFailed(entitiesFailed);
      setLoading(false);
    });
    // Das Nav-Abzeichen entscheidet nicht über das Cockpit-Layout. Eine
    // langsame Antwort hier darf die fertigen Layout-Eingaben nicht aufhalten.
    setAufmerksam(aufmerksamkeit(null));
    Promise.all([
      api.siteInterventions(siteId).catch(() => null),
      api.entityStrategies(siteId).catch(() => null),
    ]).then(([eingriffe, strategien]) => {
      if (!active) return;
      setAufmerksam(aufmerksamkeit({
        automationPaused: eingriffe?.automationPaused ?? null,
        eingriffe: eingriffe?.interventions ?? null,
        ansprueche: strategien ?? null,
        vorschlaege: null,
        now: new Date(),
      }));
    });
    return () => {
      active = false;
    };
  }, [siteId, plantKind, tarifArt, netzladen, leistungspreis, retryKey]);

  // Konzept Anlagenarten P4: eine geschriebene Angabe (Register, Einstellungen) gilt sofort, ohne Neuladen.
  useEffect(() => {
    if (!siteId) return undefined;
    const neu = (e: Event) => {
      const d = (e as CustomEvent<AusstattungGeaendert>).detail;
      if (d?.siteId === siteId) setSurface((s) => (s ? { ...s, ausstattung: d.ausstattung } : s));
    };
    window.addEventListener(AUSSTATTUNG_GEAENDERT, neu);
    return () => window.removeEventListener(AUSSTATTUNG_GEAENDERT, neu);
  }, [siteId]);

  const ausAnbieter = usePaket();
  const paket = paketVorgabe !== undefined ? paketVorgabe : ausAnbieter;
  const imPaket = useMemo(() => (surface ? surfaceImPaket(surface, paket) : null), [surface, paket]);

  return { surface: imPaket, profiles, entities: entityList, loading, failed, aufmerksam, ladepunktAnzahl };
}
