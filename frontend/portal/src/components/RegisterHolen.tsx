import { useState } from 'react';
import { Badge } from '../../designsystem/components/core/Badge';
import { Button } from '../../designsystem/components/core/Button';
import { Icon } from '../../designsystem/components/core/Icon';
import { Input } from '../../designsystem/components/forms/Input';
import { ApiError, type MastrPreview, type Site, type SiteAsset } from '../api';
import { ausstattungArt, type AnlageAusstattung } from '../ausstattung';
import { angabeAusRegister } from '../ausstattungRegister';
import { api } from '../apiVoll';
import {
  buildMastrApply,
  mastrLocationLabel,
  normalizeSeeNummer,
  pickStorageNumber,
  validateSeeNummer,
} from '../anlageFlow';
import { registerortWarnung } from '../anlageBestaetigen';
import { fmtNum } from '../format';
import { Recht } from './Recht';

/**
 * „Aus dem Register holen“ - die MaStR-Nummer als Hilfe in Schritt 3, nicht als eigener Schritt
 * (Anlage-Flow a1, R4). Der Kunde gibt die Nummer seiner PV-Anlage ein (der verknüpfte Speicher kommt mit),
 * sieht EINE Vorschau und übernimmt Leistung, Module, Ausrichtung und Speicher in einem Zug
 * (`mastr-apply`). Der Ort aus dem Register wird gegen die Adresse der Anlage geprüft: passt er nicht,
 * sagt der Satz, was nicht passt, und „Andere Nummer“ führt zurück.
 *
 * Konzept Anlagenarten P6: die Nummer darf jede Einheit nennen, nicht nur eine PV-Anlage. Was das Register
 * über sie sagt, bildet der Server ab (`kind`, `art`): ein BHKW, ein Windrad oder eine Wasserkraftanlage
 * wird nie als PV übernommen. Beim Übernehmen füllen die Arten der Einheiten die Angabe der Anlage
 * (`angabeAusRegister`, über `PUT …/ausstattung`).
 */
export function RegisterHolen({
  site,
  plz,
  ort,
  onUebernommen,
  onZurueck,
}: {
  site: Site;
  /** Postleitzahl und Ort der Anlage aus Schritt 1 - `null`, wenn unbekannt (dann fragt die Zeile nur). */
  plz: string | null;
  ort: string | null;
  /**
   * Nach dem Übernehmen: die Stammdaten der Anlage und - wenn eine Einheit eine Art trägt - die neue Ausstattung
   * (`null`: nichts geschrieben oder nicht lesbar).
   */
  onUebernommen: (assets: SiteAsset[], ausstattung?: AnlageAusstattung | null) => void;
  onZurueck: () => void;
}) {
  const [mode, setMode] = useState<'enter' | 'preview'>('enter');
  const [pvNummer, setPvNummer] = useState('');
  const [storageNummer, setStorageNummer] = useState('');
  const [storageAutoFilled, setStorageAutoFilled] = useState(false);
  const [previews, setPreviews] = useState<MastrPreview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abgeschickt, setAbgeschickt] = useState(false);

  const pvHint = validateSeeNummer(pvNummer);
  const storageHint = validateSeeNummer(storageNummer);
  const leer = pvNummer.trim() === '' && storageNummer.trim() === '';

  const pvPreview = previews?.find((p) => p.kind === 'pv') ?? null;
  const storagePreview = previews?.find((p) => p.kind === 'storage') ?? null;
  const erzeugerPreviews = previews?.filter((p) => p.kind === 'erzeuger') ?? [];

  async function lookup() {
    if (busy) return;
    setAbgeschickt(true);
    if (pvHint || storageHint || leer) {
      document.getElementById(pvHint || leer ? 'register-pv' : 'register-speicher')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const found: MastrPreview[] = [];
      let pv: MastrPreview | null = null;
      const pvNorm = normalizeSeeNummer(pvNummer);
      if (pvNorm) {
        pv = await api.mastrLookup(site.id, pvNorm);
        found.push(pv);
      }
      // Den verknüpften Speicher übernehmen, wenn das Feld leer ist.
      const storage = pickStorageNumber(pv, storageNummer);
      if (storage) {
        found.push(await api.mastrLookup(site.id, storage.number));
        if (storage.autoFilled) {
          setStorageNummer(storage.number);
          setStorageAutoFilled(true);
        }
      }
      const kinds = found.map((p) => p.kind);
      if (new Set(kinds).size !== kinds.length) {
        setError(
          'Beide Nummern gehören zur gleichen Einheitenart. Bitte geben Sie die SEE-Nummer der PV-Anlage und - falls vorhanden - die des Speichers an.',
        );
        return;
      }
      setPreviews(found);
      setMode('preview');
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : 'Die Registerabfrage ist gerade nicht erreichbar. Bitte versuchen Sie es gleich noch einmal.',
      );
      document.getElementById('register-pv')?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!previews || busy) return;
    setBusy(true);
    setError(null);
    try {
      const input = buildMastrApply(previews);
      // Eine Einheit ohne PV und Speicher (BHKW, Wind …) hat keine Stammdaten - dann bleibt `mastr-apply` aus.
      const assets = input.pv || input.storage ? await api.mastrApply(site.id, input) : await api.siteAssets(site.id);
      // Die Arten füllen die Angabe. Scheitert nur dieser zweite Schritt, sind die Stammdaten trotzdem gespeichert;
      // die Ausstattung lässt sich danach in der Anlage angeben.
      const ausstattung = await angabeAusRegister(site.id, previews).catch(() => null);
      onUebernommen(assets, ausstattung);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Die Daten konnten nicht übernommen werden. Bitte versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'preview' && previews) {
    return (
      <div className="vp-register-holen">
        <h4 className="vp-onb-block-title">Im Register gefunden</h4>
        <p className="vp-muted" style={{ marginTop: 0 }}>Bitte kurz prüfen - erst dann speichern wir die Werte.</p>
        {pvPreview && <MastrPreviewCard preview={pvPreview} plz={plz} ort={ort} />}
        {storagePreview && <MastrPreviewCard preview={storagePreview} linked={storageAutoFilled} plz={plz} ort={ort} />}
        {erzeugerPreviews.map((p) => (
          <MastrPreviewCard key={p.mastrNummer} preview={p} plz={plz} ort={ort} />
        ))}
        <p className="vp-note">Datenquelle: Marktstammdatenregister der Bundesnetzagentur (dl-de/by-2-0).</p>
        {error && <div className="vp-alert vp-alert-err" role="alert">{error}</div>}
        <Recht aktion="anlage.verwalten">
          <Button variant="primary" fullWidth onClick={apply} disabled={busy} style={{ marginTop: 8 }}>
            {busy ? 'Wird übernommen…' : 'Übernehmen'}
          </Button>
        </Recht>
        <p className="vp-note" style={{ marginTop: 8, textAlign: 'center' }}>
          <button
            type="button"
            className="vp-linklike"
            onClick={() => {
              setMode('enter');
              setError(null);
            }}
          >
            Andere Nummer
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="vp-register-holen">
      <h4 className="vp-onb-block-title">Aus dem Register holen</h4>
      <p className="vp-muted" style={{ marginTop: 0 }}>
        Mit der MaStR-Nummer Ihrer Anlage holen wir, was das Register über sie weiß - bei Solar Leistung,
        Modulzahl und Ausrichtung; den verknüpften Speicher erkennen wir mit.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
        <Input
          id="register-pv"
          label="MaStR-Nummer der Anlage"
          placeholder="z. B. SEE966831669444"
          value={pvNummer}
          error={pvHint ?? (abgeschickt && leer ? 'Bitte geben Sie eine MaStR-Nummer ein.' : null)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setPvNummer(e.target.value);
            setError(null);
          }}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') void lookup();
          }}
        />
        <Input
          id="register-speicher"
          label="MaStR-Nummer des Speichers (optional)"
          placeholder="z. B. SEE972142227037"
          value={storageNummer}
          error={storageHint}
          hint={storageAutoFilled ? 'Verknüpft - automatisch aus der PV-Anlage übernommen.' : 'Ist der Speicher verknüpft, finden wir ihn selbst.'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setStorageNummer(e.target.value);
            setStorageAutoFilled(false);
            setError(null);
          }}
        />
      </div>
      {error && <div className="vp-alert vp-alert-err" role="alert">{error}</div>}
      <Button variant="primary" fullWidth onClick={lookup} disabled={busy} style={{ marginTop: 16 }}>
        <Icon name="search" size={17} style={{ marginRight: 8, verticalAlign: '-3px' }} />
        {busy ? 'Suche im Register…' : 'Im Register suchen'}
      </Button>
      <p className="vp-note" style={{ marginTop: 8, textAlign: 'center' }}>
        <button type="button" className="vp-linklike" onClick={onZurueck}>
          Ohne Register weiter
        </button>
      </p>
    </div>
  );
}

/** Die Bestätigungskarte eines Registereintrags (PV, Speicher oder eine andere Erzeugungseinheit). */
function MastrPreviewCard({
  preview,
  linked,
  plz,
  ort,
}: {
  preview: MastrPreview;
  linked?: boolean;
  plz: string | null;
  ort: string | null;
}) {
  const isPv = preview.kind === 'pv';
  const location = mastrLocationLabel(preview);
  const warnung = registerortWarnung(preview, plz, ort);
  if (preview.kind === 'erzeuger') {
    return <ErzeugerKarte preview={preview} location={location} warnung={warnung} plz={plz} />;
  }
  return (
    <div className={`vp-mastr-card ${isPv ? 'vp-mastr-pv' : 'vp-mastr-storage'}`}>
      <div className="vp-mastr-card-head">
        <span className="vp-mastr-card-title">
          <Icon name={isPv ? 'sun' : 'battery'} size={16} />
          {isPv ? 'PV-Anlage' : 'Batteriespeicher'}
        </span>
        {linked && (
          <Badge variant="tint" dot>
            verknüpft
          </Badge>
        )}
        <span className="vp-mono vp-note vp-mastr-nr">{preview.mastrNummer}</span>
      </div>
      <dl className="vp-kv-list">
        {isPv ? (
          <>
            <KvRow k="Leistung" v={preview.powerKw != null ? fmtNum(preview.powerKw, 'kWp', 2) : null} />
            <KvRow k="Module" v={preview.moduleCount != null ? String(preview.moduleCount) : null} />
            <KvRow k="Ausrichtung" v={[preview.azimuthLabel, preview.tiltLabel].filter(Boolean).join(' · ') || null} />
            <KvRow k="In Betrieb seit" v={preview.commissionedOn} />
          </>
        ) : (
          <>
            <KvRow k="Kapazität" v={preview.storageCapacityKwh != null ? fmtNum(preview.storageCapacityKwh, 'kWh', 1) : null} />
            <KvRow k="Entladeleistung" v={preview.powerKw != null ? fmtNum(preview.powerKw, 'kW', 2) : null} />
            <KvRow k="Ladeleistung" v={preview.chargePowerKw != null ? fmtNum(preview.chargePowerKw, 'kW', 2) : null} />
            <KvRow k="Technologie" v={preview.batteryTechnology} />
          </>
        )}
      </dl>
      {warnung ? (
        <div className="vp-alert vp-alert-warn" role="status" style={{ marginBottom: 0, marginTop: 10 }}>
          {warnung}
        </div>
      ) : (
        location && (
          <p className="vp-mastr-plaus">
            <Icon name="map-pin" size={14} />
            <span>{plz ? `${location} - passt zu Ihrer Adresse` : `${location} - stimmt das?`}</span>
          </p>
        )
      )}
      {preview.warnings.map((w) => (
        <div key={w} className="vp-alert vp-alert-info" style={{ marginBottom: 0, marginTop: 10 }}>
          {w}
        </div>
      ))}
    </div>
  );
}

function KvRow({ k, v }: { k: string; v: string | null }) {
  return (
    <div className="vp-kv-row">
      <dt>{k}</dt>
      <dd>{v ?? <span className="vp-muted">nicht im Register</span>}</dd>
    </div>
  );
}

/**
 * Konzept Anlagenarten P6: eine Erzeugungseinheit, die weder Solar noch Speicher ist. Sie hat keine Stammdaten in
 * VoltPilot; übernommen wird nur ihre Art in die Ausstattung - ein Energieträger ohne Art bleibt ehrlich ohne.
 */
export function ErzeugerKarte({
  preview,
  location,
  warnung,
  plz,
}: {
  preview: MastrPreview;
  location: string | null;
  warnung: string | null;
  plz: string | null;
}) {
  const art = preview.art ? ausstattungArt(preview.art) : null;
  return (
    <div className="vp-mastr-card vp-mastr-erzeuger">
      <div className="vp-mastr-card-head">
        <span className="vp-mastr-card-title">
          <Icon name={preview.art === 'bhkw' ? 'flame' : 'zap'} size={16} />
          {art?.wort ?? preview.plantType ?? 'Erzeugungseinheit'}
        </span>
        <span className="vp-mono vp-note vp-mastr-nr">{preview.mastrNummer}</span>
      </div>
      <dl className="vp-kv-list">
        <KvRow k="Energieträger" v={preview.plantType} />
        <KvRow k="Leistung" v={preview.powerKw != null ? fmtNum(preview.powerKw, 'kW', 1) : null} />
        <KvRow k="In Betrieb seit" v={preview.commissionedOn} />
      </dl>
      <p className="vp-note" style={{ marginBottom: 0, marginTop: 10 }}>
        {art
          ? `Übernommen wird „${art.wort}“ in die Ausstattung Ihrer Anlage. Leistungsdaten dazu speichert VoltPilot nicht.`
          : `„${preview.plantType ?? 'Dieser Energieträger'}“ gehört zu keiner Art der Ausstattung - übernommen wird davon nichts.`}
      </p>
      {warnung ? (
        <div className="vp-alert vp-alert-warn" role="status" style={{ marginBottom: 0, marginTop: 10 }}>
          {warnung}
        </div>
      ) : (
        location && (
          <p className="vp-mastr-plaus">
            <Icon name="map-pin" size={14} />
            <span>{plz ? `${location} - passt zu Ihrer Adresse` : `${location} - stimmt das?`}</span>
          </p>
        )
      )}
    </div>
  );
}
