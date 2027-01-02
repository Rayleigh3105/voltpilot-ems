import { describe, expect, it } from 'vitest';
import { buettner, gore, GERAET_GORE, ENTITY_GORE } from './test/anlagensteuerungFixtures';
import {
  anlageAusHash,
  einheitAusBezug,
  istEigeneUeberwachung,
  meldungEinheitLink,
  meldungQuelleLink,
  reiterAusHash,
  type Meldung,
  sortiereJetzt,
  sortiereVerlauf,
} from './meldungen';

function meldung(teil: Partial<Meldung>): Meldung {
  return {
    id: 'id', kennzeichen: 'AL-2026-000001', wertart: 'box.erreichbar', schwere: 'warnung',
    anlageId: 'an-1', anlageName: 'Halle 1', standortId: 'st-1', ausgeloestAm: '2026-11-03T14:00:00Z',
    zustand: 'aktiv', wiederNormalAm: null, gesehenVon: null, gesehenAm: null, erledigtAm: null,
    bezugKennung: null,
    ...teil,
  };
}

describe('Meldungen — Sortierung (§6.8 Entwurf 2)', () => {
  it('ordnet Jetzt nach Schwere (Dringend vor Warnung vor Hinweis), darin das Älteste zuerst', () => {
    const hinweis = meldung({ id: 'h', schwere: 'hinweis', ausgeloestAm: '2026-11-03T10:00:00Z' });
    const warnungAlt = meldung({ id: 'wa', schwere: 'warnung', ausgeloestAm: '2026-11-03T08:00:00Z' });
    const warnungNeu = meldung({ id: 'wn', schwere: 'warnung', ausgeloestAm: '2026-11-03T12:00:00Z' });
    const dringend = meldung({ id: 'd', schwere: 'dringend', ausgeloestAm: '2026-11-03T14:00:00Z' });

    const sortiert = sortiereJetzt([hinweis, warnungNeu, dringend, warnungAlt]);

    expect(sortiert.map((m) => m.id)).toEqual(['d', 'wa', 'wn', 'h']);
  });

  it('ordnet den Verlauf nach der jüngsten Meldung zuerst', () => {
    const alt = meldung({ id: 'alt', ausgeloestAm: '2026-11-01T00:00:00Z' });
    const neu = meldung({ id: 'neu', ausgeloestAm: '2026-11-05T00:00:00Z' });

    expect(sortiereVerlauf([alt, neu]).map((m) => m.id)).toEqual(['neu', 'alt']);
  });
});

describe('anlageAusHash — die Seite liest ihren Filter selbst (§6.2)', () => {
  it('liest ?anlage= aus der rohen Adresse', () => {
    expect(anlageAusHash('#/meldungen?anlage=an-42')).toBe('an-42');
  });

  it('liefert null ohne Filter', () => {
    expect(anlageAusHash('#/meldungen')).toBeNull();
  });
});

describe('reiterAusHash — das Energiemanagement-Verzeichnis zeigt direkt auf den Verlauf (Entscheid 14A)', () => {
  it('liest ?reiter=verlauf aus der rohen Adresse', () => {
    expect(reiterAusHash('#/meldungen?reiter=verlauf')).toBe('verlauf');
  });

  it('ignoriert einen unbekannten Reiter', () => {
    expect(reiterAusHash('#/meldungen?reiter=sonstwas')).toBeNull();
  });

  it('liefert null ohne Filter', () => {
    expect(reiterAusHash('#/meldungen')).toBeNull();
  });
});

describe('istEigeneUeberwachung — Scheibe 5, Entscheid 9A (§6.4 Nr. 7)', () => {
  it('erkennt alle fünf Scheibe-5-Wertarten', () => {
    for (const wertart of ['kennzahl.bezugsbasis', 'energieziel.kurs', 'messstelle.menge',
      'messstelle.beobachtung', 'messstelle.monat_unvollstaendig']) {
      expect(istEigeneUeberwachung(wertart)).toBe(true);
    }
  });

  it('lässt jede andere Wertart unberührt', () => {
    expect(istEigeneUeberwachung('box.erreichbar')).toBe(false);
  });
});

describe('meldungQuelleLink — „Zur Auffälligkeit zur Quelle“ (§6.4 Nr. 7)', () => {
  it('führt von einer Kennzahl-Meldung zur Kennzahl', () => {
    const m = meldung({ wertart: 'kennzahl.bezugsbasis', bezugKennung: 'kennzahl:kz-1' });
    expect(meldungQuelleLink(m)).toEqual({ label: 'Zur Kennzahl', hash: '#/portfolio/kennzahlen/kz-1' });
  });

  it('führt von einer Energieziel-Meldung zum Energieziel', () => {
    const m = meldung({ wertart: 'energieziel.kurs', bezugKennung: 'energieziel:ez-1' });
    expect(meldungQuelleLink(m)).toEqual({ label: 'Zum Energieziel', hash: '#/portfolio/verbesserung/energieziele/ez-1' });
  });

  it('führt von jeder Messstellen-Meldung zur Messstelle', () => {
    const m = meldung({ wertart: 'messstelle.beobachtung', bezugKennung: 'messstelle:ms-1' });
    expect(meldungQuelleLink(m)).toEqual({ label: 'Zur Messstelle', hash: '#/portfolio/messstellen/ms-1' });
  });

  it('liefert null ohne passenden Bezug', () => {
    expect(meldungQuelleLink(meldung({ wertart: 'kennzahl.bezugsbasis', bezugKennung: null }))).toBeNull();
  });

  it('liefert null für jede andere Wertart', () => {
    expect(meldungQuelleLink(meldung({ wertart: 'box.erreichbar', bezugKennung: 'anlage:an-1' }))).toBeNull();
  });
});

describe('Alarm je Einheit → Seite der Einheit (GE-3)', () => {
  const m = meldung({ wertart: 'erzeuger.fernsteuerung_nicht_bereit', anlageId: 'site-gore', bezugKennung: `einheit:${GERAET_GORE};te=2` });

  it('liest die Kennung, wie der Server sie baut', () => {
    expect(einheitAusBezug(`einheit:${GERAET_GORE};te=2`)).toEqual({ geraetId: GERAET_GORE, teNr: 2 });
    expect(einheitAusBezug('anlage:site-gore')).toBeNull();
    expect(einheitAusBezug(`messreihe:x;kanal=y`)).toBeNull();
    expect(einheitAusBezug(null)).toBeNull();
  });

  it('führt mit Steuerung und Box auf `as-<Entität>~te-<n>`; ohne eines davon kein Weg', () => {
    expect(meldungEinheitLink(m, [buettner(), gore()], 'edge-gore')).toEqual({
      label: 'Zum Wechselrichter',
      hash: `#/anlage/site-gore/geraet/edge-gore/as-${ENTITY_GORE}~te-2`,
    });
    expect(meldungEinheitLink(m, [gore()], null)).toBeNull();
    expect(meldungEinheitLink(m, undefined, 'edge-gore')).toBeNull();
    expect(meldungEinheitLink({ ...m, bezugKennung: `einheit:${GERAET_GORE};te=9` }, [gore()], 'edge-gore')).toBeNull();
    // Die übrigen Meldungen bleiben, wie sie sind.
    expect(meldungQuelleLink(m)).toBeNull();
  });
});

describe('Kunden-Alarmierung P3 · ein Ort', () => {
  it('alte Links auf „Überwachungen“ landen in „Einstellen“', async () => {
    const { reiterAusHash } = await import('./meldungen');
    expect(reiterAusHash('#/meldungen?reiter=regeln')).toBe('einstellen');
    expect(reiterAusHash('#/meldungen?reiter=einstellen')).toBe('einstellen');
    expect(reiterAusHash('#/meldungen?reiter=quatsch')).toBeNull();
  });

  it('Dauer, Wartezeit und Empfänger in Kundenwörtern', async () => {
    const { dauerText, wartezeitText, empfaengerText, regelName } = await import('./meldungen');
    expect(dauerText('2026-11-13T11:18:00Z', '2026-11-13T12:00:00Z')).toBe('42 Min.');
    expect(dauerText('2026-11-13T09:00:00Z', '2026-11-13T12:05:00Z')).toBe('3 Std. 5 Min.');
    expect(dauerText('2026-11-11T08:00:00Z', '2026-11-13T12:00:00Z')).toBe('2 Tage 4 Std.');
    const r = {
      id: 'r', name: null, wertart: 'box.erreichbar', schwere: 'warnung' as const, herkunft: 'ab_werk', aktiv: true,
      probelaufBis: null, bezugJson: '{"anlage":"a"}', bedingung: { art: 'zustand', dauer_s: 900 },
      empfaenger: [
        { person: null, rolle: 'kundenadministrator', name: null },
        { person: null, rolle: 'bearbeiter', name: null },
        { person: 's1', rolle: null, name: 'Sabine Sommer' },
      ],
    };
    expect(regelName(r)).toBe('Box meldet sich nicht');
    expect(wartezeitText(r)).toBe('nach 15 Minuten');
    expect(wartezeitText({ ...r, bedingung: { dauer_s: 3600 } })).toBe('nach 1 Stunde');
    expect(wartezeitText({ ...r, bedingung: { dauer_s: 0 } })).toBe('meldet sofort');
    expect(empfaengerText(r, 'Sabine Sommer')).toBe('an Kundenadministratoren, Bearbeiter am Standort und Sie');
  });
});

describe('VOE-598 · Zeilen ab Werk je Zähler', () => {
  it('nennen das Ereignis in Alltagsworten und stehen nach Zählern getrennt', async () => {
    const { regelName, sortiereRegeln } = await import('./meldungen');
    const zaehler = (id: string, dingName: string) => ({
      id, name: 'Zähler liefert keine Daten', wertart: 'messstelle.liefert_daten', schwere: 'warnung' as const,
      herkunft: 'ab_werk', aktiv: true, probelaufBis: null, bezugJson: '{"messstelle":"m"}',
      ereignisName: 'Liefert keine Daten', dingName,
    });
    const liste = sortiereRegeln([zaehler('b', 'Werkstatt'), zaehler('a', 'Halle')]);
    expect(liste.map((r) => [regelName(r), r.dingName])).toEqual([
      ['Liefert keine Daten', 'Halle'],
      ['Liefert keine Daten', 'Werkstatt'],
    ]);
  });
});

describe('eine Aussage: was als offene Meldung zählt (Kunden-Alarmierung P4, B9)', () => {
  it('Glocke, Übersicht und Cockpit zählen nach derselben Regel: offen und kein Hinweis', async () => {
    const { zaehltAlsOffen } = await import('./meldungenApi');
    expect(zaehltAlsOffen({ zustand: 'aktiv', schwere: 'warnung' })).toBe(true);
    expect(zaehltAlsOffen({ zustand: 'gesehen', schwere: 'dringend' })).toBe(true);
    expect(zaehltAlsOffen({ zustand: 'aktiv', schwere: 'hinweis' })).toBe(false);
    expect(zaehltAlsOffen({ zustand: 'erledigt', schwere: 'dringend' })).toBe(false);
  });
});
