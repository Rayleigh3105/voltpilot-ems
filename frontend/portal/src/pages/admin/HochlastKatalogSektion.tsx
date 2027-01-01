import { useEffect, useState } from 'react';
import { Button } from '../../../designsystem/components/core/Button';
import { Card } from '../../../designsystem/components/core/Card';
import { Input } from '../../../designsystem/components/forms/Input';
import { Modal } from '../../../designsystem/components/shell/Modal';
import { ApiError } from '../../api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, TextSkeleton } from '../../components/States';
import { VpDatePicker } from '../../components/VpDatePicker';
import { VpPicker } from '../../components/VpPicker';
import { fensterAus, fensterText, JAHRESZEITEN, datum, hochlastzeitenApi, zeitZeilen, type AdminUebersicht, type Jahreszeit, type Veroeffentlichung } from '../../hochlastzeiten';
import { NETZEBENEN, netzebeneName } from '../../netzebene';
import './HochlastKatalogSektion.css';

type Betreiber = AdminUebersicht['netzbetreiber'][number];

const satz = (e: unknown) => (e instanceof ApiError ? e.message : 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.');

/**
 * Katalog › Hochlastzeiten: die Netzbetreiber der Kunden und ihre geprüften Veröffentlichungen. Ein Netzbetreiber
 * steht erst in der Auswahl der Kunden, wenn er hier angelegt ist.
 */
export function HochlastKatalogSektion(): JSX.Element {
  const [stand, setStand] = useState<AdminUebersicht | null>(null);
  const [failed, setFailed] = useState(false);
  const [lauf, setLauf] = useState(0);
  const [neu, setNeu] = useState('');
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [eintrag, setEintrag] = useState<{ betreiber: Betreiber; vorlage: Partial<Veroeffentlichung> } | null>(null);
  const [loeschen, setLoeschen] = useState<{ betreiber: Betreiber; v: Veroeffentlichung } | null>(null);

  useEffect(() => {
    let aktiv = true;
    setFailed(false);
    hochlastzeitenApi.uebersicht().then(
      (s) => aktiv && setStand(s),
      () => aktiv && setFailed(true),
    );
    return () => {
      aktiv = false;
    };
  }, [lauf]);

  const tun = async (was: () => Promise<AdminUebersicht>, danach?: () => void) => {
    setBusy(true);
    setFehler(null);
    try {
      setStand(await was());
      danach?.();
    } catch (e) {
      setFehler(satz(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="vp-admin-sec vp-hlk" id="sektion-hochlast">
      <h2 className="vp-admin-sec-head">Hochlastzeiten</h2>
      <p className="vp-cert-summary">
        Die veröffentlichten Hochlastzeiten je Netzbetreiber, Netzebene und Jahr. Netzbetreiber veröffentlichen bis
        31.10. die Zeiten des Folgejahres.
      </p>
      {fehler && !eintrag && <div className="vp-alert-warn vp-cert-error" role="alert">{fehler}</div>}
      {failed && <ErrorState message="Die Hochlastzeiten konnten nicht geladen werden." onRetry={() => setLauf((x) => x + 1)} />}
      {!failed && !stand && <TextSkeleton lines={3} />}
      {stand && (
        <>
          {stand.fehlt.length > 0 && (
            <div className="vp-alert-warn vp-hlk-fehlt" data-testid="hochlast-fehlt">
              {stand.fehlt.map((f) => (
                <p key={`${f.netzbetreiberId}-${f.netzebene}-${f.jahr}`}>
                  {f.netzbetreiber}: {netzebeneName(f.netzebene)} {f.jahr} fehlt.
                </p>
              ))}
            </div>
          )}
          <form
            className="vp-hlk-neu"
            onSubmit={(e) => {
              e.preventDefault();
              if (neu.trim()) void tun(() => hochlastzeitenApi.anlegen(neu.trim()), () => setNeu(''));
            }}
          >
            <Input id="hlk-neu" label="Neuer Netzbetreiber" value={neu} onChange={(e) => setNeu(e.target.value)} />
            <Button type="submit" disabled={busy || !neu.trim()}>Anlegen</Button>
          </form>
          {stand.unbekannt.length > 0 && (
            <p className="vp-cert-summary">
              Bei Kunden als Text eingetragen und noch nicht in der Liste:{' '}
              {stand.unbekannt.map((u) => u.name).join(', ')}.
            </p>
          )}
          {stand.netzbetreiber.map((b) => (
            <Card key={b.id} radius="lg" className="vp-hlk-karte">
              <div className="vp-hlk-kopf">
                <div>
                  <h3>{b.name}</h3>
                  <p className="vp-cert-summary">
                    {b.anlagen.length
                      ? b.anlagen.map((a) => `${a.anlagen} × ${netzebeneName(a.netzebene) ?? 'Netzebene offen'}`).join(' · ')
                      : 'Von keiner Anlage gewählt'}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setEintrag({ betreiber: b, vorlage: {} })}>
                  Uhrzeiten eintragen
                </Button>
              </div>
              <ul>
                {b.veroeffentlichungen.map((v) => (
                  <li key={`${v.netzebene}-${v.jahr}`}>
                    <div>
                      <b>{v.jahr} · {netzebeneName(v.netzebene)}</b>
                      <p>{zeitZeilen(v.zeiten).filter((z) => z.zeit).map((z) => `${z.jahreszeiten} ${z.zeit}`).join(' · ')}</p>
                      <p className="vp-cert-summary">
                        Geprüft am {datum(v.geprueftAm)} · <a href={v.quelleUrl} target="_blank" rel="noreferrer">Quelle</a>
                      </p>
                    </div>
                    <div className="vp-hlk-aktionen">
                      <Button variant="outline" size="sm" onClick={() => setEintrag({ betreiber: b, vorlage: v })}>Ändern</Button>
                      <Button variant="outline" size="sm" onClick={() => setLoeschen({ betreiber: b, v })}>Löschen</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}
      {eintrag && (
        <EintragDialog
          betreiber={eintrag.betreiber.name}
          vorlage={eintrag.vorlage}
          busy={busy}
          fehler={fehler}
          onClose={() => {
            setEintrag(null);
            setFehler(null);
          }}
          onSpeichern={(v) => void tun(() => hochlastzeitenApi.speichern(eintrag.betreiber.id, v), () => setEintrag(null))}
        />
      )}
      <ConfirmDialog
        open={loeschen != null}
        title="Uhrzeiten löschen?"
        intro={loeschen ? `${loeschen.betreiber.name}, ${netzebeneName(loeschen.v.netzebene)} ${loeschen.v.jahr}.` : ''}
        consequences={['Kunden dieses Netzbetreibers sehen dann „Uhrzeiten fehlen“.']}
        confirmLabel="Löschen"
        tone="danger"
        busy={busy}
        onCancel={() => setLoeschen(null)}
        onConfirm={() => loeschen && void tun(
          () => hochlastzeitenApi.loeschen(loeschen.betreiber.id, loeschen.v.netzebene, loeschen.v.jahr),
          () => setLoeschen(null),
        )}
      />
    </section>
  );
}

function EintragDialog({ betreiber, vorlage, busy, fehler, onClose, onSpeichern }: {
  betreiber: string;
  vorlage: Partial<Veroeffentlichung>;
  busy: boolean;
  fehler: string | null;
  onClose: () => void;
  onSpeichern: (v: Veroeffentlichung) => void;
}) {
  const [netzebene, setNetzebene] = useState(vorlage.netzebene ?? null);
  const [jahr, setJahr] = useState(String(vorlage.jahr ?? new Date().getFullYear()));
  const [zeiten, setZeiten] = useState<Record<Jahreszeit, string>>(() => fensterText(vorlage.zeiten ?? []));
  const [quelleUrl, setQuelleUrl] = useState(vorlage.quelleUrl ?? '');
  const [veroeffentlicht, setVeroeffentlicht] = useState(vorlage.veroeffentlichtAm ?? '');
  const [geprueft, setGeprueft] = useState(vorlage.geprueftAm ?? '');
  const [eingabe, setEingabe] = useState<string | null>(null);

  const speichern = () => {
    const fenster = fensterAus(zeiten);
    if (!fenster) return setEingabe('Zeitfenster bitte als 17:30-20:00 schreiben, mehrere mit Komma.');
    if (!netzebene || !geprueft) return setEingabe('Bitte Netzebene und Prüfdatum angeben.');
    setEingabe(null);
    onSpeichern({
      netzebene, jahr: Number(jahr), zeiten: fenster, quelleUrl: quelleUrl.trim(),
      veroeffentlichtAm: veroeffentlicht || null, geprueftAm: geprueft,
    });
  };

  return (
    <Modal
      open
      title="Uhrzeiten eintragen"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>Abbrechen</Button>
          <Button disabled={busy} onClick={speichern}>Speichern</Button>
        </>
      }
    >
      <div className="vp-hlk-form">
        <p>{betreiber}</p>
        <VpPicker
          label="Netzebene"
          value={netzebene}
          options={NETZEBENEN.map((n) => ({ value: n.wert, label: n.name }))}
          placeholder="Netzebene wählen …"
          disabled={busy || Boolean(vorlage.netzebene)}
          onChange={setNetzebene}
        />
        <Input id="hlk-jahr" label="Jahr" inputMode="numeric" value={jahr} disabled={busy || Boolean(vorlage.jahr)}
          onChange={(e) => setJahr(e.target.value)} />
        {JAHRESZEITEN.map((j) => (
          <Input key={j.wert} id={`hlk-${j.wert}`} label={j.name} placeholder="17:30-20:00, leer = keine" value={zeiten[j.wert]}
            disabled={busy} onChange={(e) => setZeiten((z) => ({ ...z, [j.wert]: e.target.value }))} />
        ))}
        <Input id="hlk-quelle" label="Link zur Veröffentlichung" type="url" value={quelleUrl} disabled={busy}
          onChange={(e) => setQuelleUrl(e.target.value)} />
        <VpDatePicker label="Veröffentlicht am" value={veroeffentlicht} disabled={busy} onChange={setVeroeffentlicht} />
        <VpDatePicker label="Geprüft am" value={geprueft} disabled={busy} onChange={setGeprueft} />
        {(eingabe ?? fehler) && <p role="alert">{eingabe ?? fehler}</p>}
      </div>
    </Modal>
  );
}
