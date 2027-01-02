import { Badge } from '../../designsystem/components/core/Badge';
import { paketFlaechen } from '../ebenenNav';
import { netzladenBadge } from '../fleet';
import { usePaket } from '../paketKontext';

/**
 * The grid-charging mode badge, one look everywhere a site shows its mode
 * (fleet site card, Standort detail drawer): green "Nur Solarladen (EEG)" for
 * the compliant default, cyan "Netzladen aktiv" where a Portal-Admin enabled
 * grid arbitrage. Wording/derivation is the pure `netzladenBadge` in fleet.ts;
 * the cyan colorway extends the design-system Badge the same way the plan's
 * mock does (the ok variant already matches the EEG green).
 *
 * Die Lade-Regel ist eine Aussage zur Steuerung: ein Messpaket zeigt sie auch mit gelesenem Speicher nicht.
 */
export function NetzladenBadge({ erlaubt, small = false }: { erlaubt: boolean; small?: boolean }) {
  const paket = usePaket();
  if (!paketFlaechen(paket).steuerung) return null;
  const badge = netzladenBadge(erlaubt);
  const style: React.CSSProperties = {
    ...(badge.kind === 'netzladen'
      // #00737D statt #00838F: 5,0:1 statt 4,1:1 auf dem Türkis-Grund (WCAG AA, kleine Schrift).
      ? { background: '#E0F7FA', color: '#00737D' }
      : {}),
    ...(small ? { padding: '0.2rem 0.55rem' } : {}),
    whiteSpace: 'nowrap',
  };
  return (
    <Badge variant="ok" style={style} title={
      badge.kind === 'netzladen'
        ? 'Der Speicher darf auch aus dem Stromnetz laden (Markt-Arbitrage).'
        : 'Der Speicher lädt nur aus eigenem Solarstrom - nie aus dem Netz (EEG-konform).'
    }>
      {badge.label}
    </Badge>
  );
}
