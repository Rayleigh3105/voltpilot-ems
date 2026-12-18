/**
 * Die Seite „Steuerung" einer Anlage - seit dem Konzept „Steuerung neu"
 * (`docs/konzepte/steuerung`, E1–E9 = A) mit drei Reitern: Geräte · Laden ·
 * Regeln. Die Fläche selbst wohnt in `src/steuerung/`; diese Datei ist der
 * Einstieg, den die Anlagen-Seite lazy lädt (`pageChunks.ts`).
 *
 * Was hier früher untereinander stand, hat seinen Ort gefunden:
 *  - „Jetzt" und die Verbraucher-Zone → Reiter Geräte (Jetzt-Kopf, Tagesbild,
 *    die Geräte als Reihenfolge),
 *  - die Betriebsmodelle → das Blatt „Speicher" unter „Was immer gilt"
 *    (Betriebsmodelle wählen, mit Folgen vor dem Wechsel),
 *  - der Ladepark-Rahmen → Reiter Laden,
 *  - die Regel-Kapsel → Reiter Regeln (Satzbaukasten mit Probelauf).
 * Geräte legt die Steuerung nicht an; das geschieht in der Anlage.
 */
import type { Device, Site } from '../api';
import type { AusstattungStand } from '../ausstattungFlaechen';
import type { BereichTab } from '../ebenenNav';
import type { AnlagenSub } from '../nav';
import { SteuerungSeite, type SteuerungReiter } from '../steuerung/SteuerungSeite';

export function SteuerungSection({
  site,
  reiter = 'steuerung',
  tabs,
  onOpenSub,
  devices,
  ausstattung = null,
}: {
  site: Site;
  reiter?: SteuerungReiter;
  tabs?: BereichTab[];
  onOpenSub?: (sub: AnlagenSub) => void;
  /** Für die Technik-Zeile auf „Laden" (Konzept e1 §4.3): der Weg zur Geräteseite der Wallbox. */
  devices?: Device[];
  /** Konzept Anlagenarten P4: die Ausstattung der Anlage (`surface.ausstattung`). */
  ausstattung?: AusstattungStand;
}) {
  // `[]` ist „keine Reiter“ (das Paket kennt nur die Geräte); nur ein fehlendes `tabs` bekommt die Vorgabe.
  const reiterListe: BereichTab[] = tabs
    ? tabs
    : [
        { key: 'steuerung', label: 'Geräte', sub: 'steuerung' },
        { key: 'regeln', label: 'Regeln', sub: 'regeln' },
      ];
  return (
    <SteuerungSeite
      site={site}
      reiter={reiter}
      tabs={reiterListe}
      onOpenSub={(sub) => (onOpenSub ? onOpenSub(sub) : (window.location.hash = `#/anlage/${site.id}/${sub}`))}
      devices={devices}
      ausstattung={ausstattung}
    />
  );
}
