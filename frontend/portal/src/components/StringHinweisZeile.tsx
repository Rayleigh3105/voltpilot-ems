import { Icon } from '../../designsystem/components/core/Icon';
import { geraetSeiteHash } from '../nav';
import { befundSatz, type StringHinweis } from '../stringAnsicht';
import { useStringHinweise } from './useStrings';
import './Strings.css';

/** Cockpit und Übersicht nennen nur die Auffälligkeit, mit dem Weg zur Geräteseite. */
export function StringHinweisLink({ h }: { h: StringHinweis }) {
  return (
    <a className="vp-str-hinweis" href={geraetSeiteHash(h.siteId, h.boxRef, h.geraetId)} data-testid="strings-hinweis">
      <Icon name="alert-triangle" size={16} />
      <span>
        {h.geraetName}: {befundSatz(h.wort, h)}
      </span>
      <Icon name="chevron-right" size={16} />
    </a>
  );
}

export function CockpitStringHinweise({ siteId }: { siteId: string }) {
  return (
    <>
      {useStringHinweise()
        .filter((h) => h.siteId === siteId)
        .map((h) => (
          <StringHinweisLink key={`${h.boxRef}-${h.geraetId}-${h.eingang}`} h={h} />
        ))}
    </>
  );
}
