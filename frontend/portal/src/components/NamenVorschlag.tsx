import { Button } from '../../designsystem/components/core/Button';

/**
 * Ein Name, den die Anlagensteuerung im SPS-Bild meldet (Netzbetreiber, Direktvermarkter), als Vorschlag
 * (Konzept Anlagenarten S1/S2, AK-7 A). „Übernehmen“ füllt nur das Feld; gespeichert wird erst mit „Speichern“.
 * Der Name im Bild belegt kein Kundenfeld von selbst vor.
 */
export function NamenVorschlag({ satz, onUebernehmen, disabled = false }: {
  satz: string;
  onUebernehmen: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="vp-alert vp-alert-info vp-namen-vorschlag" role="status">
      <span>{satz}</span>
      <Button type="button" size="sm" variant="outline" onClick={onUebernehmen} disabled={disabled}>
        Übernehmen
      </Button>
    </div>
  );
}

/** Gleich ohne Groß-/Kleinschreibung und Leerraum-Unterschiede - dieselbe Regel wie `AnlagensteuerungService.hinweise`. */
export function gleicherName(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return n(a) === n(b);
}
