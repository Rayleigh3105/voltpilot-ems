import { Icon } from '../../designsystem/components/core/Icon';
import './GeraetBrotkrume.css';

/**
 * Der EINE Rückweg einer Geräteseite: „‹ Anlage".
 *
 * **Der behobene Befund** (Konzept `data/vp-geraeteseite-rahmen-r2` §2.1,
 * Captain-Entscheid D1a): über einer Geräteseite standen DREI Elemente
 * übereinander, die alle „zurück" bedeuten - der Knopf „Anlage {Name}"
 * (`vp-fleet-back`), eine Reiter-Leiste ihres Bereichs, in der die Seite gar
 * nicht vorkommt (also war kein Reiter aktiv), und der Link „Zurück zu den
 * Komponenten". Keines davon war die Aussage der Seite.
 *
 * ⚠ **Nur noch EIN Rückweg** (Review 2 auf PR #2069, vp-anlage-konzept-n1
 * §6.4, Scheibe S5): seit Scheibe S3 ist „Anlage › Aufbau › …" keine echte
 * dreistufige Adresse mehr - „Aufbau" als eigene Seite ist entfallen, die
 * Seite heißt seitdem schlicht „Anlage". Ein Pfad mit einer toten mittleren
 * Stufe ist kein Pfad; der Kopf ist jetzt der EINE Rückweg „‹ Anlage", wie im
 * Bericht wörtlich vorgesehen.
 */
export function GeraetBrotkrume({ anlageHref }: {
  /** Die Anlage-Seite, zu der dieser Rückweg führt. */
  anlageHref: string;
}) {
  return (
    <nav className="vp-geraet-brotkrume" aria-label="Pfad zur Geräteseite">
      <a href={anlageHref}>
        <Icon name="chevron-left" size={13} />
        Anlage
      </a>
    </nav>
  );
}
