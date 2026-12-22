import { ConfirmDialog } from './ConfirmDialog';

export interface SchliessFrage { id: string; ref: string; grund: string; geplant?: boolean }

/** Die Rückfrage vor dem Schließen eines Fernwartungs-Fensters: das Schließen beendet auch eine laufende Sitzung. */
export function FensterSchliessenDialog({ frage, busy, onCancel, onConfirm }: {
  frage: SchliessFrage | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (id: string) => void;
}) {
  return (
    <ConfirmDialog
      open={frage != null}
      title={frage?.geplant ? 'Geplantes Fenster absagen?' : 'Fenster jetzt schließen?'}
      intro={frage ? `${frage.ref} · ${frage.grund}` : ''}
      consequences={[
        'Der Tunnel-Dienst schließt den Weg beim nächsten Abruf, auch eine laufende Sitzung.',
        'Das Schließen steht im Protokoll.',
      ]}
      confirmLabel={frage?.geplant ? 'Absagen' : 'Schließen'}
      busy={busy}
      onCancel={onCancel}
      onConfirm={() => { if (frage) onConfirm(frage.id); }}
    />
  );
}
