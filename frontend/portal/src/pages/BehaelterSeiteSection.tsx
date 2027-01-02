import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card } from '../../designsystem/components/core/Card';
import { Icon } from '../../designsystem/components/core/Icon';
import type { AnlagensteuerungListe, Site } from '../api';
import { api } from '../apiVoll';
import { BehaelterBild, TemperaturKurve } from '../components/BehaelterBild';
import { BiogasFormular } from '../components/BiogasFormular';
import { GeraetBrotkrume } from '../components/GeraetBrotkrume';
import { GeraetBuehne } from '../components/GeraetBuehne';
import { GeraetRahmen, type BausteinInhalt } from '../components/GeraetRahmen';
import { Recht } from '../components/Recht';
import { EmptyState, TextSkeleton } from '../components/States';
import { behaelterSeite, fuellstandTrendText, tiefsterWertHeute } from '../behaelterSeite';
import { biogasLageApi, type BiogasBehaelterHeute } from '../biogasLageApi';
import { anlagensteuerungGeraetId } from '../geraetAdresse';
import { anlageRoute, geraetSeiteHash, hashForRoute } from '../nav';
import { LIST_POLL_MS } from '../pollCadence';
import { useBiogasLage } from '../useBiogasLage';
import { useFreshnessPoll } from '../useFreshnessPoll';
import { fmtNum } from '../format';
import '../components/BiogasAbschnitt.css';
import '../components/BehaelterBild.css';
import '../components/GeraetHeute.css';
import './GeraetSeite.css';

/**
 * Die SEITE EINES BEHÄLTERS der Biogas-Anlage (`…/geraet/{ref}/as-<Entität>~bh-<n>`, VOE-293 Teil behaelter-antriebe):
 * Temperatur gegen den üblichen Bereich, Füllstand und die Rührwerke und Pumpen im Behälter - im Geräteseiten-Rahmen wie
 * die Seite eines Motors. Alle Werte kommen über die Routen der Steuerung (`/biogas`, `/biogas-befunde`); der Behälter
 * hat keine eigene Komponente. Rührwerke und Pumpen werden nur gelesen: die Seite hat keine Steuerung, keinen Schalter und
 * keine Vorgabe. Jeder Nebenabruf ist fail-soft; fällt die Tageskurve aus, fällt ihre Karte weg.
 */
export function BehaelterSeiteSection({ site, boxRef, entityId, nr }: { site: Site; boxRef: string; entityId: string; nr: number }) {
  const [liste, setListe] = useState<AnlagensteuerungListe | null | 'fehler'>(null);
  const [heute, setHeute] = useState<BiogasBehaelterHeute | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [gespeichert, setGespeichert] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [neuLaden, setNeuLaden] = useState(0);

  useEffect(() => {
    let aktiv = true;
    setListe(null);
    setHeute(null);
    setBearbeiten(false);
    setGespeichert(false);
    api.anlagensteuerungen(site.id).then(
      (l) => aktiv && setListe(l ?? 'fehler'),
      () => aktiv && setListe('fehler'),
    );
    return () => {
      aktiv = false;
    };
  }, [site.id, entityId, nr]);

  const steuerung = liste && liste !== 'fehler' ? liste.steuerungen.find((s) => s.entity_id === entityId) ?? null : null;
  const biogas = useBiogasLage(site.id, neuLaden);
  useEffect(() => setNow(Date.now()), [biogas]);

  const ladeHeute = useCallback(() => {
    biogasLageApi.behaelterHeute(site.id, nr).then(
      (h) => setHeute(h),
      () => undefined,
    );
  }, [site.id, nr]);
  useEffect(() => {
    setHeute(null);
    ladeHeute();
  }, [ladeHeute]);
  useFreshnessPoll(ladeHeute, LIST_POLL_MS, true);

  const lage = biogas?.lage && steuerung && biogas.lage.geraetId === steuerung.geraet_id ? biogas.lage : null;
  const steuerungName = steuerung?.bezeichnung ?? 'Anlagensteuerung';
  const view = useMemo(
    () => (biogas ? behaelterSeite(lage, biogas.befunde, nr, steuerungName, now) : null),
    [biogas, lage, nr, steuerungName, now],
  );
  const anlageHref = hashForRoute(anlageRoute(site.id));

  if (liste === null || biogas === null) {
    return (
      <div className="vp-geraet">
        <GeraetBrotkrume anlageHref={anlageHref} />
        <Card padding="lg" radius="lg">
          <TextSkeleton lines={6} />
        </Card>
      </div>
    );
  }
  if (!steuerung || !lage || !view) {
    return (
      <div className="vp-geraet">
        <GeraetBrotkrume anlageHref={anlageHref} />
        <Card padding="lg" radius="lg">
          <EmptyState
            icon="cpu"
            category="primary"
            title="Dieser Behälter ist hier nicht (mehr) zu finden"
            description={
              liste === 'fehler'
                ? 'Die Anlagensteuerung dieser Anlage konnte nicht geladen werden.'
                : `Das Biogas-Bild dieser Anlage trägt keinen Behälter ${nr}.`
            }
          />
        </Card>
      </div>
    );
  }

  const steuerungHref = geraetSeiteHash(site.id, boxRef, anlagensteuerungGeraetId(steuerung.entity_id));
  const trend = fuellstandTrendText(heute);
  const zeilen = view.zeilen.map((z) => (trend && z.startsWith('Füllstand') && !z.includes('voll in') ? `${z} · ${trend}` : z));
  const buehne: BausteinInhalt = {
    inhalt: (
      <GeraetBuehne
        zahl={view.temperatur ? { zahl: view.temperatur.zahl, einheit: view.temperatur.einheit, wort: 'Temperatur', ton: null, key: 'temperatur' } : null}
        satz={view.satz}
        satzTon={view.satzTon}
        zeilen={zeilen}
        inhalt={<div className="vp-behaelter-buehne"><BehaelterBild fuellung={view.fuellung} ruehrwerk={view.ruehrwerk} /></div>}
      />
    ),
  };

  const heuteKarte: BausteinInhalt | null = heute
    ? {
        titel: 'Heute · Temperatur',
        inhalt: (
          <div className="vp-heute is-pv" data-testid="behaelter-heute">
            <TemperaturKurve punkte={heute.temperatur} ueblich={view.ueblich} von={heute.von} />
            <p className="vp-heute-legende" data-testid="behaelter-legende">
              {[view.ueblich ? 'Hellblau: der übliche Bereich der letzten 7 Tage.' : null, tiefsterWertHeute(heute)].filter(Boolean).join(' ')}
            </p>
            <div className="vp-heute-achse" aria-hidden="true">
              <span className="is-anfang" style={{ left: '0%' }}>0 Uhr</span>
              <span style={{ left: '50%' }}>12 Uhr</span>
              <span className="is-ende" style={{ left: '100%' }}>24 Uhr</span>
            </div>
            <p className="vp-heute-legende" data-testid="behaelter-fuellstand-heute">
              {fuellstandHeute(heute)}
            </p>
          </div>
        ),
      }
    : null;

  const antriebe: BausteinInhalt | null = view.antriebe.length > 0
    ? {
        titel: 'Rührwerke und Pumpen',
        inhalt: (
          <ul className="vp-bio-zeilen" aria-label="Rührwerke und Pumpen" data-testid="behaelter-antriebe">
            {view.antriebe.map((z) => (
              <li key={z.id} className={`is-${z.ton}`}>
                <span className="vp-bio-name">
                  {z.name}
                  {z.unter && <small>{z.unter}</small>}
                </span>
                <b>{z.wert}</b>
              </li>
            ))}
          </ul>
        ),
      }
    : null;

  const aktivitaet: BausteinInhalt = {
    inhalt:
      view.befunde.length === 0 ? (
        <p className="vp-note" data-testid="behaelter-aktivitaet-leer">
          Kein offener Befund für {view.kopf.titel}.
        </p>
      ) : (
        <dl className="vp-geraet-kv" data-testid="behaelter-aktivitaet">
          {view.befunde.map((b) => (
            <div key={b.key} className="is-warn">
              {/* Geschützt: in der schmalen Spalte stünde „Uhr“ sonst allein in der nächsten Zeile. */}
              <dt>{b.seit.includes(',') ? 'seit dem' : 'seit'} {b.seit}{'\u00a0'}Uhr</dt>
              <dd>
                <span>{b.titel}</span>
                {b.sub && <small>{b.sub}</small>}
              </dd>
            </div>
          ))}
          <div>
            <dt />
            <dd>
              <a href="#/meldungen">
                Meldung ansehen <Icon name="chevron-right" size={13} />
              </a>
            </dd>
          </div>
        </dl>
      ),
  };

  return (
    <div className="vp-geraet">
      <GeraetRahmen
        testId="geraet-rahmen"
        geraetKey={`${site.id}:${steuerung.entity_id}:bh-${nr}`}
        brotkrume={{ anlageHref }}
        kopf={{
          titel: view.kopf.titel,
          typ: view.kopf.typ,
          symbol: { icon: 'thermometer', farbe: 'batt' },
          zustand: view.kopf.zustand,
          frische: view.kopf.frische,
          abzeichen: (
            <>
              <a className="vp-kern-abzeichen" href={steuerungHref} data-testid="behaelter-ueber-steuerung">
                <Icon name="cpu" size={13} /> über {steuerungName}
              </a>
              <span className="vp-kern-abzeichen">
                <Icon name="eye" size={13} /> nur Messung
              </span>
            </>
          ),
        }}
        kopfAktion={
          <Recht aktion="geraet.einrichten">
            <button type="button" className="vp-btn vp-btn--outline vp-btn--md" onClick={() => { setGespeichert(false); setBearbeiten(true); }}>
              <Icon name="pencil" size={15} /> Bearbeiten
            </button>
          </Recht>
        }
        unterKopf={
          <>
            {gespeichert && (
              <div className="vp-alert vp-alert-ok" role="status">
                <Icon name="check" size={16} /> Gespeichert. Nummer und Messreihe des Behälters bleiben dieselben.
              </div>
            )}
            {bearbeiten && (
              <Card padding="lg" radius="lg">
                <BiogasFormular
                  lage={lage}
                  geraetId={steuerung.geraet_id}
                  beiGespeichert={() => {
                    setBearbeiten(false);
                    setGespeichert(true);
                    setNeuLaden((k) => k + 1);
                  }}
                />
              </Card>
            )}
          </>
        }
        veraltet={view.kopf.zustand.ton === 'off'}
        bausteine={{ buehne, heute: heuteKarte, motorwerte: antriebe, aktivitaet }}
        details={{
          kurz: [view.kopf.typ, `über ${steuerungName}`].join(' · '),
          inhalt: (
            <dl className="vp-geraet-kv" data-testid="behaelter-details">
              {view.details.map((z) => (
                <div key={z.label}>
                  <dt>{z.label}</dt>
                  <dd>
                    {z.label === 'Gelesen über' ? (
                      <a href={steuerungHref}>
                        {z.wert} <Icon name="chevron-right" size={13} />
                      </a>
                    ) : (
                      <span>{z.wert}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ),
        }}
      />
    </div>
  );
}

/** „Füllstand heute 81 % → 82 %“; ohne zwei Werte nur der eine, ohne Wert ein ehrliches „noch keine“. */
function fuellstandHeute(h: BiogasBehaelterHeute): string {
  const f = h.fuellstand;
  if (f.length === 0) return 'Füllstand heute: noch keine Werte.';
  const erst = fmtNum(f[0].wert, '%', 0);
  const letzt = fmtNum(f[f.length - 1].wert, '%', 0);
  return erst === letzt ? `Füllstand heute ${letzt}` : `Füllstand heute ${erst} → ${letzt}`;
}
