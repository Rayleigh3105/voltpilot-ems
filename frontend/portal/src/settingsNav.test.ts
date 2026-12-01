import { describe, expect, it } from 'vitest';
import { parseRoute } from './nav';
import {
  BLATT_ABSCHNITTE,
  einstellungenHash,
  parseSettingsAnchor,
  SETTING_HINT,
  settingsGroupFor,
} from './settingsNav';
import { ALL_SETTINGS, settingsPageSettings } from './modeSettings';

describe('settingsGroupFor — wo eine Einstellung auf der Seite wohnt (E1)', () => {
  it('Tarif und Vergütung sind zwei der fünf Angaben (Scheibe S3); Geld & Verträge behält den anzulegenden Wert und Netzladen', () => {
    expect(settingsGroupFor('stromtarif')).toBe('anlage');
    expect(settingsGroupFor('einspeiseverguetung')).toBe('anlage');
    expect(settingsGroupFor('anzulegender-wert')).toBe('geld');
    expect(settingsGroupFor('netzladen')).toBe('geld');
  });

  it('der Umgang mit dem Speicher gehört zum Speicher, nicht zum Geld', () => {
    // Entwurf §7 P4, Gruppe C: es ist eine Verhaltens-, keine Geld-Einstellung.
    expect(settingsGroupFor('speicherschonung')).toBe('speicher');
  });

  it('was gar nicht auf der Seite wohnt, bekommt KEINE Adresse (nie ein toter Link)', () => {
    for (const id of ['leistungspreis', 'abrechnung-leistung', 'lastspitzen-reserve'] as const) {
      expect(settingsGroupFor(id)).toBeNull();
    }
  });

  it('JEDE Einstellung mit Heimat hat auch eine Gruppe — und umgekehrt', () => {
    for (const def of ALL_SETTINGS) {
      expect(settingsGroupFor(def.id) != null).toBe(def.home === 'einstellungen');
    }
    // Und jede Zeile, die die Seite rendert, ist einer Gruppe zugeordnet.
    for (const def of settingsPageSettings()) expect(settingsGroupFor(def.id)).not.toBeNull();
  });
});

describe('einstellungenHash / parseSettingsAnchor — die Adresse einer Gruppe', () => {
  it('ist ein Parameter im Hash, KEIN zweites #', () => {
    const hash = einstellungenHash('s-1', 'geld');
    expect(hash).toBe('#/anlage/s-1/modell?abschnitt=geld');
    expect(hash.indexOf('#', 1)).toBe(-1);
  });

  it('ändert die Route nicht — der Router schneidet den Parameter ab', () => {
    const plain = parseRoute(einstellungenHash('s-1'));
    const anchored = parseRoute(einstellungenHash('s-1', 'geld'));
    expect(anchored).toEqual(plain);
    expect(anchored).toEqual({ page: 'anlagen', siteId: 's-1', sub: 'modell' });
  });

  it('liest die Gruppe zurück und rät nie', () => {
    expect(parseSettingsAnchor(einstellungenHash('s-1', 'speicher'))).toBe('speicher');
    // AP-15: der Weg „Gemeinsame Steuerung ändern“ der Box-Seite springt auf #technik-gemeinsam
    expect(parseSettingsAnchor(einstellungenHash('s-1', 'gemeinsam'))).toBe('gemeinsam');
    expect(parseSettingsAnchor(einstellungenHash('s-1'))).toBeNull();
    expect(parseSettingsAnchor('#/anlage/s-1/technik?abschnitt=erfunden')).toBeNull();
    expect(parseSettingsAnchor('#/anlage/s-1/technik?z=tag')).toBeNull();
    expect(parseSettingsAnchor('')).toBeNull();
  });

  it('jede erzeugte Adresse ist auch wieder lesbar (Rundlauf)', () => {
    for (const def of settingsPageSettings()) {
      const group = settingsGroupFor(def.id);
      expect(parseSettingsAnchor(einstellungenHash('s-1', group))).toBe(group);
    }
  });

  // vp-anlage-konzept-n1 Scheibe S3 (Review 1, Punkt 10, §6.13): "?abschnitt=" öffnet seither bei
  // einer einzelnen Angabe ihr Blatt direkt, nicht nur die (fünf Zeilen breite) Gruppe "anlage".
  it('drei einzelne Angaben lesen sich zurück wie jede Gruppe - BLATT_ABSCHNITTE nennt genau sie', () => {
    expect(BLATT_ABSCHNITTE).toEqual(new Set(['stromtarif', 'einspeiseverguetung', 'netzanschluss']));
    for (const abschnitt of BLATT_ABSCHNITTE) {
      expect(parseSettingsAnchor(einstellungenHash('s-1', abschnitt))).toBe(abschnitt);
    }
  });
});

describe('Copy der Gruppe', () => {
  it('jede Einstellung der Seite trägt ihre Erklärzeile', () => {
    for (const def of settingsPageSettings()) {
      expect(SETTING_HINT[def.id]).toBeTruthy();
    }
  });

  it('die Erklärzeilen nennen kein Innenleben', () => {
    for (const text of Object.values(SETTING_HINT)) {
      expect(text).not.toMatch(/Optimizer|MILP|Broker|Entität|Messpunkt|RLS/i);
    }
  });
});
