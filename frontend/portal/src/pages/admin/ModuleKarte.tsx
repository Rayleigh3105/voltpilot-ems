import { useMemo, useState } from 'react';
import { Badge } from '../../../designsystem/components/core/Badge';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Icon } from '../../../designsystem/components/core/Icon';
import { IconTile } from '../../../designsystem/components/core/IconTile';
import { Modal } from '../../../designsystem/components/shell/Modal';
import { VpDatePicker } from '../../components/VpDatePicker';
import { ApiError } from '../../api';
import { datumDe } from '../../admin/kundenakte';
import { adminApi, type ModulBuchung, type ModulStand } from '../../admin/adminApi';
import { datumAnfrage } from '../../modulAnfrage';
import { basisName, MODUL_SYMBOL, MODUL_ZEILE, modulName, nachReihe, rang } from '../../modulTexte';

/** Ein Modul ist an {@code heute} noch gebucht, wenn sein Zeitraum begonnen hat und sein letzter Tag nicht vorbei ist. */
export function laeuftNoch(b: ModulBuchung, heute: string): boolean {
  return b.gebuchtAb <= heute && (b.endetAm == null || b.endetAm >= heute);
}

/** Die Zahl gebuchter Module heute - die Kopfzeile der Akte und die Karte zählen dieselben. */
export function moduleZahl(stand: ModulStand): number {
  return new Set(stand.buchungen.filter((b) => laeuftNoch(b, stand.heute)).map((b) => b.modul)).size;
}

/** Der letzte Tag des Monats von {@code tag} (JJJJ-MM-TT) - der übliche Kündigungstag. */
function monatsende(tag: string): string {
  const [j, m] = tag.split('-').map(Number);
  const letzter = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return `${j}-${String(m).padStart(2, '0')}-${String(letzter).padStart(2, '0')}`;
}

function fehlerText(e: unknown, bei: 'buchen' | 'kuendigen' | 'ablehnen'): string {
  if (e instanceof ApiError && e.status === 409) {
    return bei === 'buchen'
      ? 'Dieses Modul lässt sich gerade nicht buchen: Es ist schon gebucht oder braucht ein anderes. Die Liste ist neu geladen.'
      : 'Ein anderes gebuchtes Modul braucht dieses und läuft länger. Kündige zuerst das andere.';
  }
  if (bei === 'ablehnen') {
    return e instanceof ApiError && e.status === 404
      ? 'Die Anfrage ist schon entschieden. Die Liste ist neu geladen.'
      : 'Die Anfrage ließ sich nicht ablehnen. Bitte versuch es erneut.';
  }
  return bei === 'buchen' ? 'Das Modul konnte nicht gebucht werden. Bitte versuch es erneut.'
    : 'Die Kündigung ließ sich nicht speichern. Bitte versuch es erneut.';
}

/**
 * Die Karte „Paket und Module“ der Kundenakte (VOE-156, Teil kunde-anlegen): die Basis, jedes gebuchte Modul mit
 * Beginn und Buchendem, gekündigte mit ihrem Enddatum, dazu „Modul buchen“ und „Kündigen“ zu einem Tag. Gebucht
 * wird nur hier, in der Plattform-Verwaltung; der Server lässt nur diese Rolle schreiben.
 */
export function ModuleKarte({
  tenantId,
  tenantName,
  seit,
  stand,
  onStand,
  schreibbar,
  onNeuLaden,
}: {
  tenantId: string;
  tenantName: string;
  /** Beginn der Basis: der Tag, an dem der Kunde angelegt wurde (JJJJ-MM-TT). */
  seit: string;
  stand: ModulStand | null | 'fehler';
  onStand: (s: ModulStand) => void;
  /** false bei beendetem Vertrag: dann bucht und kündigt niemand mehr. */
  schreibbar: boolean;
  onNeuLaden: () => void;
}) {
  const [buchenOffen, setBuchenOffen] = useState(false);
  const [kuendigen, setKuendigen] = useState<ModulBuchung | null>(null);

  const zeilen = useMemo(() => {
    if (!stand || stand === 'fehler') return [];
    const heute = stand.heute;
    // Laufende zuerst (in der Reihenfolge des Katalogs), beendete danach als Verlauf.
    return [...stand.buchungen].sort((a, b) => {
      const la = laeuftNoch(a, heute) ? 0 : 1;
      const lb = laeuftNoch(b, heute) ? 0 : 1;
      return la - lb || a.gebuchtAb.localeCompare(b.gebuchtAb) || rang(a.modul) - rang(b.modul);
    });
  }, [stand]);

  const bereit = stand != null && stand !== 'fehler';
  const buchbar = bereit ? stand.buchbar : [];
  const offene = bereit ? (stand.anfragen ?? []).filter((a) => a.status === 'angefragt') : [];
  const [anfrageBusy, setAnfrageBusy] = useState<string | null>(null);
  const [anfrageFehler, setAnfrageFehler] = useState<Record<string, string>>({});

  /** Buchen oder Ablehnen der offenen Anfrage: derselbe Weg wie „Modul buchen“, der Server schließt die Anfrage mit. */
  async function entscheide(modul: string, was: 'buchen' | 'ablehnen') {
    if (anfrageBusy) return;
    setAnfrageBusy(modul);
    setAnfrageFehler(({ [modul]: _weg, ...rest }) => rest);
    try {
      onStand(was === 'buchen' ? await adminApi.modulBuchen(tenantId, modul) : await adminApi.modulAblehnen(tenantId, modul));
    } catch (e) {
      setAnfrageFehler((alt) => ({ ...alt, [modul]: fehlerText(e, was === 'buchen' ? 'buchen' : 'ablehnen') }));
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) onNeuLaden();
    } finally {
      setAnfrageBusy(null);
    }
  }

  return (
    <Card padding="lg" radius="lg" className="vp-mandant-karte vp-modul-karte">
      <div className="vp-section-head">
        <h2>Paket und Module</h2>
        {schreibbar && bereit && (
          <span className="actions">
            <Button variant="outline" size="sm" onClick={() => setBuchenOffen(true)}>Modul buchen</Button>
          </span>
        )}
      </div>

      {stand === 'fehler' ? (
        <div className="vp-alert vp-alert-err" role="alert">
          Paket und Module ließen sich nicht laden.{' '}
          <button type="button" className="vp-linklike" onClick={onNeuLaden}>Erneut laden</button>
        </div>
      ) : stand == null ? (
        <p className="vp-muted">Wird geladen …</p>
      ) : (
        <ul className="vp-modul-liste">
          <li className="vp-modul-zeile">
            <IconTile category="industry" size={36}><Icon name="layers" size={18} /></IconTile>
            <span className="vp-modul-text">
              <strong>{basisName(stand.basis)}</strong>
              <span className="vp-muted">seit {datumDe(seit)}</span>
            </span>
            <span className="vp-modul-rechts"><Badge variant="ok">gebucht</Badge></span>
          </li>
          {zeilen.map((b) => {
            const laeuft = laeuftNoch(b, stand.heute);
            const gekuendigt = laeuft && b.endetAm != null;
            const vorbei = !laeuft && b.endetAm != null && b.endetAm < stand.heute;
            return (
              <li key={b.id} className={`vp-modul-zeile${vorbei ? ' is-vorbei' : ''}`} data-modul={b.modul}>
                <IconTile category="industry" size={36}>
                  <Icon name={MODUL_SYMBOL[b.modul] ?? 'layers'} size={18} />
                </IconTile>
                <span className="vp-modul-text">
                  <strong>{modulName(b.modul)}</strong>
                  <span className="vp-muted">
                    {vorbei
                      ? `${datumDe(b.gebuchtAb)} bis ${datumDe(b.endetAm!)}, gebucht von ${b.gebuchtVon}`
                      : gekuendigt
                        ? `endet am ${datumDe(b.endetAm!)}`
                        : `seit ${datumDe(b.gebuchtAb)}, gebucht von ${b.gebuchtVon}`}
                  </span>
                </span>
                <span className="vp-modul-rechts">
                  <Badge variant={vorbei || gekuendigt ? 'off' : 'ok'}>
                    {vorbei ? 'beendet' : gekuendigt ? 'gekündigt' : 'gebucht'}
                  </Badge>
                  {schreibbar && laeuft && (
                    <Button variant="ghost" size="sm" onClick={() => setKuendigen(b)}
                      aria-label={`${modulName(b.modul)} ${gekuendigt ? 'Enddatum ändern' : 'kündigen'}`}>
                      {gekuendigt ? 'Enddatum ändern …' : 'Kündigen …'}
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
          {offene.map((a) => (
            <li key={a.id} className="vp-modul-zeile is-anfrage" data-anfrage={a.modul}>
              <IconTile category="industry" size={36}>
                <Icon name={MODUL_SYMBOL[a.modul] ?? 'layers'} size={18} />
              </IconTile>
              <span className="vp-modul-text">
                <strong>{modulName(a.modul)}</strong>
                <span className="vp-muted">
                  {a.personName} hat am {datumAnfrage(a.angefragtAm)} Interesse gemeldet
                </span>
                {a.mailStatus === 'fehlgeschlagen' && (
                  <span className="vp-modul-mailfehler" role="status">
                    Die Mail an VoltPilot ist nicht angekommen. Die Anfrage steht trotzdem hier.
                  </span>
                )}
                {anfrageFehler[a.modul] && (
                  <span className="vp-modul-mailfehler" role="alert">{anfrageFehler[a.modul]}</span>
                )}
              </span>
              {schreibbar && (
                <span className="vp-modul-rechts">
                  <Button variant="ghost" size="sm" disabled={anfrageBusy === a.modul}
                    onClick={() => void entscheide(a.modul, 'ablehnen')}
                    aria-label={`Anfrage ${modulName(a.modul)} ablehnen`}>Ablehnen</Button>
                  <Button variant="primary" size="sm" disabled={anfrageBusy === a.modul}
                    onClick={() => void entscheide(a.modul, 'buchen')}
                    aria-label={`${modulName(a.modul)} buchen`}>Buchen</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {buchenOffen && bereit && (
        <ModulBuchenDialog
          tenantId={tenantId}
          tenantName={tenantName}
          buchbar={buchbar}
          onClose={() => setBuchenOffen(false)}
          onGebucht={(s) => { setBuchenOffen(false); onStand(s); }}
          onNeuLaden={onNeuLaden}
        />
      )}
      {kuendigen && bereit && (
        <ModulKuendigenDialog
          tenantId={tenantId}
          tenantName={tenantName}
          buchung={kuendigen}
          heute={stand.heute}
          onClose={() => setKuendigen(null)}
          onGespeichert={(s) => { setKuendigen(null); onStand(s); }}
        />
      )}
    </Card>
  );
}

function ModulBuchenDialog({ tenantId, tenantName, buchbar, onClose, onGebucht, onNeuLaden }: {
  tenantId: string;
  tenantName: string;
  buchbar: string[];
  onClose: () => void;
  onGebucht: (s: ModulStand) => void;
  onNeuLaden: () => void;
}) {
  const [wahl, setWahl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function buchen() {
    if (!wahl || busy) return;
    setBusy(true);
    setFehler(null);
    try {
      onGebucht(await adminApi.modulBuchen(tenantId, wahl));
    } catch (e) {
      setFehler(fehlerText(e, 'buchen'));
      if (e instanceof ApiError && e.status === 409) onNeuLaden();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Modul buchen: ${tenantName}`} blatt>
      {buchbar.length === 0 ? (
        <p className="vp-note" style={{ marginTop: 0 }}>
          Es gibt nichts mehr zu buchen: Alles, was für diese Basis fertig ist, ist schon gebucht.
        </p>
      ) : (
        <fieldset className="vp-zweck vp-modul-wahl">
          <legend className="vp-field-label">Welches Modul?</legend>
          <div className="vp-zweck-wahl vp-kunde-neu-raster">
            {nachReihe(buchbar).map((id) => (
              <label key={id} className={`vp-zweck-karte${wahl === id ? ' is-an' : ''}`}>
                <input type="radio" name="modul-buchen" checked={wahl === id} onChange={() => setWahl(id)} />
                <span>
                  <strong>{modulName(id)}</strong>
                  <span className="vp-zweck-zeile">{MODUL_ZEILE[id]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {wahl && <p className="vp-note">Das Modul gilt ab heute, bis es zu einem Tag gekündigt wird.</p>}
      {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}
      <div className="vp-modul-dialog-fuss">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button variant="primary" size="sm" onClick={() => void buchen()} disabled={busy || !wahl}>
          {busy ? 'Wird gebucht…' : 'Buchen'}
        </Button>
      </div>
    </Modal>
  );
}

function ModulKuendigenDialog({ tenantId, tenantName, buchung, heute, onClose, onGespeichert }: {
  tenantId: string;
  tenantName: string;
  buchung: ModulBuchung;
  heute: string;
  onClose: () => void;
  onGespeichert: (s: ModulStand) => void;
}) {
  const [tag, setTag] = useState<string>(buchung.endetAm ?? monatsende(heute));
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const name = modulName(buchung.modul);

  async function speichern() {
    if (busy) return;
    setBusy(true);
    setFehler(null);
    try {
      onGespeichert(await adminApi.modulKuendigen(tenantId, buchung.modul, tag));
    } catch (e) {
      setFehler(fehlerText(e, 'kuendigen'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${name} kündigen: ${tenantName}`} blatt>
      <p className="vp-note" style={{ marginTop: 0 }}>
        {name} gilt noch bis zum gewählten Tag, einschließlich. Danach ist es nicht mehr gebucht
        und der Kunde sieht es nicht mehr.
      </p>
      <VpDatePicker label="Letzter Tag" value={tag} min={heute} onChange={setTag} heute={heute} />
      {fehler && <div className="vp-alert vp-alert-err" role="alert">{fehler}</div>}
      <div className="vp-modul-dialog-fuss">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button variant="primary" size="sm" onClick={() => void speichern()} disabled={busy || !tag}>
          {busy ? 'Wird gespeichert…' : `Zum ${datumDe(tag)} kündigen`}
        </Button>
      </div>
    </Modal>
  );
}
