import { useMemo, useRef, useState } from 'react';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Input } from '../../../designsystem/components/forms/Input';
import { ApiError, neueAnfrageKennung } from '../../api';
import { adminApi, type Tenant } from '../../admin/adminApi';
import { BASEN, type BasisId } from '../../modulKatalog';
import { BASIS_ZEILE, modulName, MODUL_ZEILE, moduleFuer, paketText } from '../../modulTexte';

const BASEN_REIHE: BasisId[] = ['basis-zuhause', 'basis-industrie'];

/**
 * „Neuer Kunde“ (VOE-156, Teil kunde-anlegen): Name, die Basis und die Module als Häkchen - eine Karte über der
 * Liste. Welche Module es gibt, ob sie fertig sind und was sie brauchen, sagt der Katalog; ein graues Modul
 * nennt seinen Grund. Ein Wechsel der Basis nimmt Häkchen weg, die dort nicht gelten.
 *
 * Doppelter Kunde (Befund vp-kundenakte-fremde-personen, Punkt 5): je Formular EINE Anfrage-Kennung - ein
 * Doppelklick oder das Wiederholen nach einem Netzfehler legt nie zweimal an. Ein Name, den es schon gibt,
 * warnt vor dem Anlegen (Namen sind bewusst nicht eindeutig), der Knopf heißt dann „Trotzdem anlegen“.
 */
export function NeuerKundeFormular({
  tenants,
  onAbbrechen,
  onAngelegt,
}: {
  tenants: Tenant[];
  onAbbrechen: () => void;
  onAngelegt: (t: Tenant) => void;
}) {
  const [name, setName] = useState('');
  const [basis, setBasis] = useState<BasisId>('basis-industrie');
  const [module, setModule] = useState<string[]>([]);
  const [nameFehler, setNameFehler] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kennung] = useState(() => neueAnfrageKennung());
  const laeuft = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const gleicherName = useMemo(() => {
    const n = name.trim().toLowerCase();
    return n !== '' && tenants.some((t) => t.name.trim().toLowerCase() === n);
  }, [name, tenants]);

  const liste = useMemo(() => moduleFuer(basis), [basis]);

  /** Der Grund, warum ein Modul grau ist; `null` = wählbar. */
  function grund(m: (typeof liste)[number]): string | null {
    if (!m.fertig) return 'Noch nicht fertig';
    const fehlt = m.braucht.filter((b) => !module.includes(b));
    return fehlt.length > 0 ? `Braucht „${fehlt.map(modulName).join('“, „')}“` : null;
  }

  function basisWaehlen(neu: BasisId) {
    setBasis(neu);
    setModule((alt) => {
      const erlaubt = new Set(moduleFuer(neu).filter((m) => m.fertig).map((m) => m.id));
      return alt.filter((id) => erlaubt.has(id));
    });
  }

  function haken(id: string, an: boolean) {
    setModule((alt) => {
      if (an) return alt.includes(id) ? alt : [...alt, id];
      // Was das abgewählte Modul braucht, fällt mit ihm weg: nie ein Häkchen ohne seine Voraussetzung.
      const fallen = new Set([id]);
      for (let wachsen = true; wachsen;) {
        wachsen = false;
        for (const m of liste) {
          if (!fallen.has(m.id) && m.braucht.some((b) => fallen.has(b))) {
            fallen.add(m.id);
            wachsen = true;
          }
        }
      }
      return alt.filter((x) => !fallen.has(x));
    });
  }

  async function anlegen() {
    if (laeuft.current) return;
    if (!name.trim()) {
      setNameFehler(true);
      nameRef.current?.focus();
      return;
    }
    laeuft.current = true;
    setBusy(true);
    setError(null);
    try {
      const t = await adminApi.createTenant({ name: name.trim(), basis, module }, kennung);
      onAngelegt(t);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? 'Ein Modul lässt sich so nicht buchen. Prüf die Häkchen und versuch es erneut.'
          : 'Der Kunde konnte nicht angelegt werden. Bitte versuch es erneut.',
      );
    } finally {
      laeuft.current = false;
      setBusy(false);
    }
  }

  return (
    <Card padding="lg" radius="lg" className="vp-kunde-neu">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void anlegen();
        }}
        onKeyDown={(e) => { if (e.key === 'Escape') onAbbrechen(); }}
      >
        <h2 className="vp-kunde-neu-titel">Neuer Kunde</h2>
        <Input
          ref={nameRef}
          label="Name"
          placeholder="z. B. Stadtwerke Musterstadt"
          value={name}
          autoFocus
          error={nameFehler && !name.trim() ? 'Bitte gib einen Namen ein.' : undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setName(e.target.value); setNameFehler(false); }}
          // Bei gleichem Namen legt nur der ausdrückliche Knopf „Trotzdem anlegen“ an: ein blindes Enter
          // soll die Warnung nicht überspringen.
          onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' && gleicherName) e.preventDefault(); }}
        />
        {gleicherName && (
          <p className="vp-note" role="status" style={{ margin: 'var(--vp-space-2) 0 0' }}>
            Einen Kunden mit diesem Namen gibt es schon. Zwei Kunden dürfen gleich heißen -
            prüf aber, ob du nicht den vorhandenen meinst.
          </p>
        )}

        <fieldset className="vp-zweck vp-kunde-neu-gruppe">
          <legend className="vp-field-label">Was ist das für ein Kunde?</legend>
          <div className="vp-zweck-wahl vp-kunde-neu-raster">
            {BASEN_REIHE.map((id) => (
              <label key={id} className={`vp-zweck-karte${basis === id ? ' is-an' : ''}`}>
                <input type="radio" name="neuer-kunde-basis" checked={basis === id} onChange={() => basisWaehlen(id)} />
                <span>
                  <strong>{BASEN[id].name}</strong>
                  <span className="vp-zweck-zeile">{BASIS_ZEILE[id]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="vp-zweck vp-kunde-neu-gruppe">
          <legend className="vp-field-label">Was bucht er dazu?</legend>
          <div className="vp-zweck-wahl vp-kunde-neu-raster">
            {liste.map((m) => {
              const warum = grund(m);
              const an = module.includes(m.id);
              return (
                <label key={m.id} className={`vp-zweck-karte${an ? ' is-an' : ''}${warum ? ' is-aus' : ''}`}>
                  <input
                    type="checkbox"
                    name="neuer-kunde-modul"
                    value={m.id}
                    checked={an}
                    disabled={warum != null && !an}
                    onChange={(e) => haken(m.id, e.target.checked)}
                  />
                  <span>
                    <strong>{m.name}</strong>
                    <span className="vp-zweck-zeile">{warum ?? MODUL_ZEILE[m.id]}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {error && <div className="vp-alert vp-alert-err" role="alert">{error}</div>}

        <div className="vp-kunde-neu-fuss">
          <strong className="vp-kunde-neu-paket" aria-live="polite">{paketText(basis, module.length)}</strong>
          <span className="vp-kunde-neu-knoepfe">
            <Button variant="ghost" type="button" onClick={onAbbrechen} disabled={busy}>Abbrechen</Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {busy ? 'Wird angelegt…' : gleicherName ? 'Trotzdem anlegen' : 'Kunde anlegen'}
            </Button>
          </span>
        </div>
      </form>
    </Card>
  );
}
