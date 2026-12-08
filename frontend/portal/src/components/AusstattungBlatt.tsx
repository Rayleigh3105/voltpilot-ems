import { useRef, useState } from 'react';
import { Button } from '../../designsystem/components/core/Button';
import { ApiError } from '../api';
import { ausstattungArt, BEFUND_BELEGE, pruefeAusstattung, type AnlageAusstattung, type AusstattungArtId } from '../ausstattung';
import { ausstattungApi } from '../ausstattungApi';
import {
  artenText,
  ausstattungFolgen,
  ausstattungGrundAus,
  grundSatz,
  normal,
  schalteArt,
  vorwahl,
  type AusstattungFolgen,
} from '../ausstattungWahl';
import { AusstattungWahl } from './AusstattungWahl';
import { Recht } from './Recht';

/** Was an einer Art schon belegt ist (Befund, §5) - ein kleiner Zusatz an ihrem Knopf. */
const BEFUND_ZUSATZ: Record<string, string> = {
  messung: 'misst Ihre Box',
  registerbild: 'meldet die Anlagensteuerung',
  geraet: 'Gerät der Anlage',
};

function befundZusatz(stand: AnlageAusstattung): Partial<Record<AusstattungArtId, string>> {
  const z: Partial<Record<AusstattungArtId, string>> = {};
  for (const a of stand.abgeleitet) {
    const beleg = a.belege.find((b) => BEFUND_BELEGE.includes(b));
    if (beleg) z[a.art] = BEFUND_ZUSATZ[beleg];
  }
  return z;
}

const gleich = (a: readonly AusstattungArtId[], b: readonly AusstattungArtId[]) => normal(a).join() === normal(b).join();

/** Die Folgen einer Änderung als kurze Sätze (P5: „was erscheint, was verschwindet“). */
function FolgenText({ folgen }: { folgen: AusstattungFolgen }) {
  const saetze: string[] = [];
  if (!folgen.vorherBekannt) {
    if (folgen.zeigt.length > 0) saetze.push(`Danach richtet sich das Portal nach Ihrer Angabe: ${folgen.zeigt.join(', ')}.`);
  } else {
    if (folgen.erscheint.length > 0) saetze.push(`Neu im Portal: ${folgen.erscheint.join(', ')}.`);
    if (folgen.verschwindet.length > 0) saetze.push(`Fällt weg: ${folgen.verschwindet.join(', ')}.`);
    if (saetze.length === 0) saetze.push('Im Portal ändert sich dadurch nichts.');
  }
  for (const b of folgen.bleibt) saetze.push(`${ausstattungArt(b.art).wort} bleibt: ${b.grund}.`);
  if (folgen.ohnePrognose.length > 0) {
    saetze.push(`Für ${folgen.ohnePrognose.map((id) => ausstattungArt(id).wort).join(' und ')} rechnet VoltPilot noch keine Prognose.`);
  }
  return (
    <div className="vp-aus-folgen" role="status">
      {saetze.map((s) => (
        <p key={s}>{s}</p>
      ))}
    </div>
  );
}

/**
 * Anlage › Einstellungen › „Ausstattung“ (Konzept Anlagenarten P5): dieselbe Auswahl wie im Assistenten, mit den
 * Folgen der Änderung, bevor sie gespeichert wird, und dem Zurücknehmen einer Angabe (`PUT … {"arten": null}`, Vertrag
 * §7) - danach gilt wieder, was die vorhandenen Daten belegen. Ändern braucht `anlage.verwalten`, wie die Route; die
 * Zeile davor zeigt Lesern nur den Wert.
 *
 * Die Vorschau rechnet §5 mit dem Zwilling (`ausstattungFolgen`); gespeichert und danach angezeigt wird, was die Route
 * antwortet.
 */
export function AusstattungBlatt({
  siteId,
  stand,
  nurMessen = false,
  onCancel,
  onSaved,
}: {
  siteId: string;
  stand: AnlageAusstattung;
  nurMessen?: boolean;
  onCancel: () => void;
  /** Die neue Antwort der Route; `vorher` für das „Rückgängig“. */
  onSaved: (neu: AnlageAusstattung, vorher: AnlageAusstattung) => void;
}) {
  const [auswahl, setAuswahl] = useState<AusstattungArtId[]>(() => vorwahl(null, stand));
  const [wahlFehler, setWahlFehler] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ersteWahl = useRef<HTMLButtonElement>(null);

  const pruefung = pruefeAusstattung(auswahl);
  const geaendert = !stand.angabe || !gleich(auswahl, stand.angabe.arten);
  const folgen = pruefung.gueltig && geaendert ? ausstattungFolgen(stand, pruefung.normal) : null;
  const zurueckFolgen = stand.angabe ? ausstattungFolgen(stand, null) : null;

  async function speichere(arten: AusstattungArtId[] | null) {
    if (busy) return;
    setFehler(null);
    if (arten) {
      const p = pruefeAusstattung(arten);
      if (!p.gueltig) {
        setWahlFehler(grundSatz(p.grund));
        requestAnimationFrame(() => ersteWahl.current?.focus());
        return;
      }
    }
    setBusy(true);
    try {
      const neu = await ausstattungApi.angeben(siteId, arten);
      onSaved(neu, stand);
    } catch (e) {
      const grund = e instanceof ApiError ? ausstattungGrundAus(e.body) : null;
      if (grund) setWahlFehler(grundSatz(grund));
      else if (e instanceof ApiError && e.status === 403) setFehler('Dazu fehlt Ihnen das Recht. Ändern kann das Ihr Kundenadministrator.');
      else setFehler('Die Änderung wurde nicht gespeichert. Bitte versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vp-einst-blatt vp-aus-blatt">
      <p className="vp-note">
        Wählen Sie alles, was zur Anlage gehört. Was Ihre Box misst, gilt immer – auch ohne Haken.
      </p>
      {stand.quelle === 'abgeleitet' && (
        <p className="vp-note">Noch nicht angegeben. Vorgewählt ist, was Ihre Geräte und Anlagen-Daten zeigen.</p>
      )}
      {stand.quelle === 'unbekannt' && <p className="vp-note">Noch nicht angegeben.</p>}
      <AusstattungWahl
        ref={ersteWahl}
        id="einst-ausstattung"
        auswahl={auswahl}
        onSchalte={(id) => {
          setWahlFehler(null);
          setAuswahl((a) => schalteArt(a, id));
        }}
        nurMessen={nurMessen}
        fehler={wahlFehler}
        gesperrt={busy}
        zusatz={befundZusatz(stand)}
      />
      {folgen && <FolgenText folgen={folgen} />}
      {fehler && (
        <div className="vp-alert vp-alert-err" role="alert">
          {fehler}
        </div>
      )}
      <div className="vp-tech-editactions">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Recht aktion="anlage.verwalten">
          <Button variant="primary" size="sm" onClick={() => void speichere(auswahl)} disabled={busy || (!geaendert && pruefung.gueltig)}>
            {busy ? 'Wird gespeichert…' : 'Speichern'}
          </Button>
        </Recht>
      </div>
      {stand.angabe && zurueckFolgen && (
        <Recht aktion="anlage.verwalten">
          <p className="vp-note vp-aus-zurueck">
            <button type="button" className="vp-linklike" onClick={() => void speichere(null)} disabled={busy}>
              Angabe zurücknehmen
            </button>{' '}
            {zurueckFolgen.nachher
              ? `– danach gilt wieder, was Ihre Geräte und Anlagen-Daten zeigen: ${artenText(zurueckFolgen.nachher)}.`
              : '– danach ist die Ausstattung wieder unbekannt.'}
          </p>
        </Recht>
      )}
    </div>
  );
}
