import { describe, expect, it } from 'vitest';
import {
  ABSCHLUSS_HINWEIS,
  ROLLEN,
  ablehnungText,
  bilanzHinweis,
  fehlendeFelder,
  felder,
  initialeVerbindung,
  marken,
  messwerte,
  nameHilfe,
  nameVorschau,
  ohneMesswertHinweis,
  pruefen,
  rolleVerfuegbar,
  schaltzustand,
  KEIN_EMPFAENGER_SATZ,
  NEU_EINGERICHTET_SATZ,
  haltGrund,
  sollIstText,
  sollIstTon,
  templatesFuerTuer,
  testErgebnis,
  testFehlerText,
  tueren,
  uebernahmeHinweis,
  type ComponentMatch,
  type ComponentTemplate,
  type ProbeAntwort,
  verwaltungsHinweis,
  wallboxMesswerte,
} from './komponentenAssistent';

const deye: ComponentTemplate = {
  templateRef: 'builtin:deye:sun-30k-sg01hp3',
  kind: 'builtin',
  version: 1,
  brand: 'deye',
  brandLabel: 'Deye',
  model: 'sun-30k-sg01hp3',
  modelLabel: 'SUN-30K-SG01HP3-EU',
  family: 'hybrid_3p',
  familyLabel: 'Hybrid, 3-phasig',
  communication: 'solarman_v5',
  communicationLabel: 'Solarman-V5 (WiFi-Datenlogger, TCP 8899)',
  transportSchema: [
    { key: 'ip', label: 'IP-Adresse des Datenloggers', type: 'text', required: true },
    { key: 'port', label: 'Port', type: 'number', default: 8899 },
    { key: 'serial', label: 'Datenlogger-Seriennummer', type: 'text', required: true },
    { key: 'invert_grid_sign', label: 'Netz-Vorzeichen invertieren', type: 'checkbox' },
    {
      key: 'power_scale',
      label: 'Leistungsskalierung',
      type: 'select',
      default: 0,
      options: [
        { value: 0, label: 'Automatisch (empfohlen)' },
        { value: 10, label: 'Dekawatt (×10)' },
      ],
    },
  ],
};

const fronius: ComponentTemplate = {
  ...deye,
  templateRef: 'builtin:fronius_sunspec:fronius-eco-27-3-s',
  brand: 'fronius_sunspec',
  brandLabel: 'Fronius (Modbus / SunSpec)',
  model: 'fronius-eco-27-3-s',
  modelLabel: 'Fronius Eco 27.0-3-S',
  communication: 'fronius_sunspec',
  communicationLabel: 'SunSpec über Modbus TCP',
  transportSchema: [{ key: 'ip', label: 'IP-Adresse', type: 'text', required: true }],
};

const geprueft: ComponentTemplate = { ...fronius, templateRef: 'certified:x:y', kind: 'certified' };

describe('die vier Türen', () => {
  it('öffnet die Selbstbau-Tür - seit Stufe 3 ist sie begehbar', () => {
    const t = tueren([deye]);
    const selbstbau = t.find((d) => d.id === 'selbstbau')!;
    expect(selbstbau.verfuegbar).toBe(true);
    // ⚠ Kein „bald verfügbar" mehr: sie führt jetzt wirklich irgendwohin, und
    // ein Hinhalte-Satz an einer offenen Tür wäre eine Falschaussage.
    expect(selbstbau.bald).toBeUndefined();
    expect(selbstbau.label).toContain('Eigenes Gerät');
    // Sie hängt an KEINER Vorlage - genau deshalb gibt es sie.
    expect(tueren([]).find((d) => d.id === 'selbstbau')!.verfuegbar).toBe(true);
  });

  /*
    Anlagen-Zentrale Stufe 3 (PR 3c, §13.4): „Weitere Säule anbinden" ist eine
    Tür dieses Knopfs geworden - sie erklärt den Weg, sie legt nichts an.
  */
  it('trägt die Ladesäulen-Tür - unabhängig von jeder Vorlage', () => {
    const t = tueren([]).find((d) => d.id === 'ladesaeule')!;
    expect(t.verfuegbar).toBe(true);
    expect(t.label).toContain('Ladesäule');
    // Eine Säule verbindet sich SELBST - der Hinweis sagt das, statt ein
    // Formular zu versprechen, das es nicht gibt.
    expect(t.hint).toContain('selbst an');
    expect(t.bald).toBeUndefined();
    // Und sie hängt an KEINER Vorlage.
    expect(templatesFuerTuer([deye, geprueft], 'ladesaeule')).toEqual([]);
  });

  it('sagt bei leerer Vorlagen-Liste ehrlich, dass sie leer IST', () => {
    const t = tueren([deye]);
    const vorlage = t.find((d) => d.id === 'vorlage')!;
    expect(vorlage.verfuegbar).toBe(false);
    expect(vorlage.hint).toContain('Liste leer');
  });

  it('öffnet die Vorlagen-Tür, sobald es geprüfte Vorlagen gibt', () => {
    const t = tueren([deye, geprueft]);
    expect(t.find((d) => d.id === 'vorlage')!.verfuegbar).toBe(true);
    expect(templatesFuerTuer([deye, geprueft], 'vorlage')).toEqual([geprueft]);
    expect(templatesFuerTuer([deye, geprueft], 'katalog')).toEqual([deye]);
  });

  it('gruppiert die Katalog-Vorlagen alphabetisch nach Marke', () => {
    const m = marken([fronius, deye]);
    expect(m.map((b) => b.brand)).toEqual(['deye', 'fronius_sunspec']);
    expect(m[0].models).toEqual([deye]);
  });
});

describe('das Formular kommt aus der Vorlage, nicht aus dem Code', () => {
  it('rendert genau die Felder des transport_schema', () => {
    expect(felder(deye).map((f) => f.key)).toEqual([
      'ip',
      'port',
      'serial',
      'invert_grid_sign',
      'power_scale',
    ]);
    // Ein neues Gerät braucht damit KEINE Portal-Änderung.
    expect(felder(fronius).map((f) => f.key)).toEqual(['ip']);
  });

  it('belegt nur vor, was die Vorlage vorgibt', () => {
    expect(initialeVerbindung(deye)).toEqual({ port: 8899, power_scale: 0 });
  });

  it('behandelt eine Vorlage ohne Schema als leeres Formular', () => {
    expect(felder({ ...deye, transportSchema: null })).toEqual([]);
    expect(felder(null)).toEqual([]);
    expect(initialeVerbindung(null)).toEqual({});
  });

  it('nennt genau die fehlenden PFLICHTfelder', () => {
    expect(fehlendeFelder(deye, {}).map((f) => f.key)).toEqual(['ip', 'serial']);
    expect(fehlendeFelder(deye, { ip: '192.168.0.28', serial: '2985159064' })).toEqual([]);
  });

  it('wertet Leerzeichen als leer, aber `false` als WERT', () => {
    expect(fehlendeFelder(deye, { ip: '   ', serial: 'x' }).map((f) => f.key)).toEqual(['ip']);
    const pflichtCheckbox = {
      ...deye,
      transportSchema: [{ key: 'flag', label: 'Flag', type: 'checkbox', required: true }],
    };
    // false ist eine Antwort, keine Lücke.
    expect(fehlendeFelder(pflichtCheckbox, { flag: false })).toEqual([]);
    expect(fehlendeFelder(pflichtCheckbox, {}).map((f) => f.key)).toEqual(['flag']);
  });
});

describe('das Testergebnis', () => {
  it('ist ein Ja nur bei einer ok-Zeile ohne Gesamt-Ablehnung', () => {
    const r = testErgebnis({ results: [{ ok: true, reading: { pvKw: 12.4, socPct: 87 } }] });
    expect(r.zustand).toBe('bestanden');
    expect(r.messwerte.map((m) => m.label)).toEqual(['Solarleistung', 'Ladestand']);
  });

  it('nennt jede Fehlerklasse beim deutschen Namen', () => {
    expect(testErgebnis({ errorCode: 'timeout' }).zustand).toBe('fehlgeschlagen');
    expect(testErgebnis({ errorCode: 'timeout' }).text).toContain('nicht rechtzeitig');
    expect(testErgebnis({ results: [{ ok: false, errorCode: 'unreachable' }] }).text).toContain(
      'antwortet nichts',
    );
  });

  it('erfindet zu einem unbekannten Code KEINE Erklärung', () => {
    expect(testFehlerText('brandneu', 'Serversatz.')).toBe('Serversatz.');
    expect(testFehlerText('brandneu', null)).toBe('Die Prüfung ist fehlgeschlagen.');
  });

  it('ist eine leere Antwort NIE ein Ja', () => {
    expect(testErgebnis({ results: [] }).zustand).toBe('fehlgeschlagen');
    expect(testErgebnis(null).zustand).toBe('fehlgeschlagen');
  });

  it('zeigt nur Kanäle, die das Gerät WIRKLICH meldet - nie eine 0', () => {
    expect(messwerte({ pvKw: 3.1 }).map((m) => m.label)).toEqual(['Solarleistung']);
    expect(messwerte({ pvKw: null, loadKw: 0 }).map((m) => m.label)).toEqual(['Verbrauch']);
    expect(messwerte(null)).toEqual([]);
  });

  it('meldet ein Ja ohne Messwerte ehrlich als „antwortet"', () => {
    const r = testErgebnis({ results: [{ ok: true, reading: {} }] });
    expect(r.zustand).toBe('bestanden');
    expect(r.messwerte).toEqual([]);
    expect(r.text).toBe('Das Gerät antwortet.');
  });

  // Shelly Pro 3 an der VoltPilotGATE (31.10.2026): drei Ausgänge, keine Leistungsmessung.
  // Bis zum Fix antwortete die Box `{"ok":true,"reading":{}}`, der Server machte daraus eine
  // Zeile ohne ok und ohne Grund - im Portal „Die Prüfung ist fehlgeschlagen", Speichern gesperrt.
  it('Shelly Pro 3: die Antwort ohne einen Kanal war ein Nein ohne Grund', () => {
    const r = testErgebnis({ requestId: 'r', results: [{ id: 'verbindung', ok: false }] } as ProbeAntwort);
    expect(r.zustand).toBe('fehlgeschlagen');
    expect(r.text).toBe('Die Prüfung ist fehlgeschlagen.');
  });

  it('Shelly Pro 3: der gelesene Schaltzustand ist der echte Wert und gibt das Speichern frei', () => {
    const aus = testErgebnis({
      results: [{ id: 'verbindung', ok: true, samples: [{ channel: 'relay_on', raw: 0, value: 0, count: 1 }] }],
    } as ProbeAntwort);
    expect(aus.zustand).toBe('bestanden');
    expect(aus.messwerte).toEqual([{ label: 'Schaltzustand', wert: 'aus' }]);
    expect(aus.text).toBe('Das Gerät antwortet. Diese Messwerte kommen gerade an:');
    const ein = testErgebnis({
      results: [{ ok: true, samples: [{ channel: 'relay_on', value: 1, count: 1 }] }],
    });
    expect(ein.messwerte).toEqual([{ label: 'Schaltzustand', wert: 'ein' }]);
  });

  it('zeigt einen Schaltzustand nur, wenn er gelesen wurde', () => {
    expect(schaltzustand([{ channel: 'relay_on', count: 0 }])).toEqual([]);
    expect(schaltzustand([{ channel: 'relay_on', value: 0.5, count: 1 }])).toEqual([]);
    expect(schaltzustand([{ channel: 'do_1', value: 1, count: 1 }])).toEqual([]);
    expect(schaltzustand(null)).toEqual([]);
  });
});

describe('Rolle + Bilanz', () => {
  it('bietet die vier Rollen des Assistenten', () => {
    expect(ROLLEN.map((r) => r.id)).toEqual([
      'inverter',
      'pv-generation',
      'grid-meter',
      'consumer',
    ]);
  });

  it('sagt beim Verbraucher, dass er NICHT doppelt gezählt wird', () => {
    expect(bilanzHinweis('consumer')).toContain('bereits enthalten');
    expect(bilanzHinweis('pv-generation')).toContain('addiert');
  });

  it('nennt die 0-1-Regel des Netz-Zählers VOR dem Klick', () => {
    expect(rolleVerfuegbar('grid-meter', ['pv-generation'])).toEqual({ ok: true });
    const gesperrt = rolleVerfuegbar('grid-meter', ['grid-meter']);
    expect(gesperrt.ok).toBe(false);
    expect(gesperrt.ok === false && gesperrt.grund).toContain('nur einer');
  });

  it('nennt die Ein-Wechselrichter-Regel VOR dem Klick - mit Gerät und nächstem Schritt', () => {
    // Bis 02.11.2026 sagte das erst der Server, als 409 nach bestandenem Test (Live-Fall „Zuhause").
    expect(rolleVerfuegbar('inverter', ['pv-generation', 'consumer'])).toEqual({ ok: true });
    const ohneName = rolleVerfuegbar('inverter', ['inverter']);
    expect(ohneName.ok).toBe(false);
    expect(ohneName.ok === false && ohneName.grund).toBe(
      'Diese Anlage hat bereits einen Wechselrichter. Bearbeiten Sie ihn im Aufbau, statt einen zweiten '
        + 'anzulegen - oder wählen Sie „Weiterer Erzeuger“ für einen zusätzlichen Wechselrichter.',
    );
    const mitName = rolleVerfuegbar('inverter', ['inverter'], { inverter: 'Deye Scheune' });
    expect(mitName.ok === false && mitName.grund).toContain('bereits einen Wechselrichter („Deye Scheune“)');
  });
});

describe('Prüfen & Abschluss', () => {
  it('zeigt Name, Gerät, Art und jedes gefüllte Verbindungsfeld', () => {
    const rows = pruefen(deye, 'inverter', ' Dach Süd ', {
      ip: '192.168.0.28',
      port: 8899,
      serial: '2985159064',
      invert_grid_sign: false,
      power_scale: 10,
    });
    const map = Object.fromEntries(rows.map((r) => [r.label, r.wert]));
    expect(map.Name).toBe('Dach Süd');
    expect(map.Art).toBe('Wechselrichter / Speicher');
    // Ein Kontrollkästchen auf `false` ist keine Angabe und steht nicht da.
    expect(rows.some((r) => r.label.includes('Vorzeichen'))).toBe(false);
    // Eine Auswahl erscheint mit ihrem KLARTEXT, nie mit ihrem Rohwert.
    expect(map.Leistungsskalierung).toBe('Dekawatt (×10)');
  });

  it('fällt ohne eigenen Namen auf das Modell zurück', () => {
    expect(pruefen(deye, 'pv-generation', '  ', {})[0].wert).toBe('SUN-30K-SG01HP3-EU');
  });

  it('behauptet am Ende KEINE Zustellung, die niemand gemessen hat', () => {
    expect(ABSCHLUSS_HINWEIS).toContain('sobald sie das nächste Mal');
    expect(ABSCHLUSS_HINWEIS).not.toMatch(/fertig|übernommen\b/i);
  });
});

describe('Soll/Ist', () => {
  it('nennt die laufende Fassung, wenn Soll und Ist übereinstimmen', () => {
    expect(sollIstText('in_sync', 3)).toBe('Läuft auf dem Gerät · Fassung 3');
    expect(sollIstTon('in_sync')).toBe('ok');
  });

  it('sagt bei einer offenen Änderung „unterwegs"', () => {
    expect(sollIstText('pending', 4)).toContain('unterwegs');
    expect(sollIstTon('pending')).toBe('busy');
  });

  it('liest ein Schweigen als UNBEKANNT, nie als „nicht angekommen"', () => {
    expect(sollIstText('unreported', 1)).toBe('Stand auf dem Gerät unbekannt');
    expect(sollIstText(undefined, 1)).toBe('Stand auf dem Gerät unbekannt');
    expect(sollIstTon(null)).toBe('unbekannt');
  });

  it('nennt den fehlenden Empfänger statt „unbekannt" - und sagt, was zu tun ist', () => {
    // L10: die Anlage hat mehrere Geräte und keins ist als steuerndes Gerät des
    // Speichers hinterlegt. Der Grund ist BEKANNT, ihn zu verschweigen schickte
    // den Kunden suchen.
    const satz = sollIstText('no_gateway_device', 1);
    expect(satz).toBe(KEIN_EMPFAENGER_SATZ);
    expect(satz).toContain('mehrere Geräte');
    expect(satz).toContain('steuernde Gerät des Speichers');
    expect(satz).not.toBe('Stand auf dem Gerät unbekannt');
    // Befund B22: „Technik" gibt es als Bereich für Kundinnen nicht mehr.
    expect(satz).not.toContain('„Technik"');
    expect(satz).toContain('„Aufbau"');
  });

  it('gibt dem fehlenden Empfänger den ruhigen Ton - nichts ist unterwegs', () => {
    expect(sollIstTon('no_gateway_device')).toBe('unbekannt');
  });

  /*
    Befund L1: bis hierher gab es nur „unterwegs" - also sagte das Portal einer
    Anlage, deren letzte Anbindung geloescht wurde, DAUERHAFT eine Reise an, die
    laengst beantwortet war.
  */
  it('sagt bei einem bewussten Halt, was WIRKLICH laeuft - nie „unterwegs"', () => {
    expect(sollIstText('held', 2)).toBe('Die Box behält den letzten Gerätestand');
    expect(sollIstText('held', 2)).not.toContain('unterwegs');
    // Ein Halt ist keine Reise (`busy`) und kein Gleichstand (`ok`).
    expect(sollIstTon('held')).toBe('unbekannt');
  });

  /*
    Befund L8: nach „am Geraet verwalten" blieb die alte Ist-Zeile stehen,
    waehrend jeder Push die Soll-Revision hochzaehlte - die Zeile behauptete
    also DAUERHAFT eine Reise ueber eine Anlage, die das Portal gar nicht mehr
    steuert. Meldet die Box ihre Rueckgabe, sagt die Zeile die Lage.
  */
  it('sagt bei der gemeldeten Rueckgabe, WO gepflegt wird - nie „unterwegs"', () => {
    expect(sollIstText('box_managed', 7)).toBe('Die Geräte werden auf der Box gepflegt');
    expect(sollIstText('box_managed', 7)).not.toContain('unterwegs');
    // Und vor allem nie mehr eine Fassung, der niemand folgt.
    expect(sollIstText('box_managed', 7)).not.toContain('Fassung');
    // Nichts ist unterwegs (`busy`), und „stimmt" (`ok`) ist es auch nicht -
    // es gibt gar kein Soll/Ist mehr.
    expect(sollIstTon('box_managed')).toBe('unbekannt');
    // Ein Halt gehoert der Portal-Aera; hier gibt es keinen Grund zu nennen.
    expect(haltGrund('box_managed', 'egal')).toBeNull();
  });

  it('reicht den Grund der Box WOERTLICH durch und erfindet ohne Halt keinen', () => {
    expect(haltGrund('held', 'Im Portal ist kein verbundenes Geraet hinterlegt.'))
      .toBe('Im Portal ist kein verbundenes Geraet hinterlegt.');
    // Ohne gemeldeten Grund bleibt der Hausatz - aber nur BEI einem Halt.
    expect(haltGrund('held', null)).toContain('keine Anbindung mehr hinterlegt');
    expect(haltGrund('held', '   ')).toContain('keine Anbindung mehr hinterlegt');
    expect(haltGrund('pending', 'egal')).toBeNull();
    expect(haltGrund('in_sync', 'egal')).toBeNull();
    expect(haltGrund(undefined, undefined)).toBeNull();
  });

  /*
    Captain-Befund (vp-aufbau-hinweise, Nachtrag zu PR #2050): `held` ist auch die ERSTE Antwort
    einer frisch verbundenen Box, bevor das Portal je einen Stand angewandt hat (Go-Kern haelt von
    Anfang an das leere Soll VOR der ersten angewandten Fassung) - „behaelt den letzten/zuletzt
    angewandten Stand" behauptete dann eine Geschichte, die es nie gab, und widersprach der
    Telemetrie-Zeile darueber („Wartet auf die ersten Daten"). `everApplied=false` (Default bleibt
    `true` - bestehende Aufrufe und die Tests oben aendern sich nicht) traegt EINEN ehrlichen Satz
    statt zweier sich widersprechender Zeilen.
  */
  it('behauptet ohne je angewandte Fassung keine Geschichte, die es nie gab', () => {
    expect(sollIstText('held', 1, false)).toBe(NEU_EINGERICHTET_SATZ);
    expect(sollIstText('held', 1, false)).not.toContain('letzten');
    expect(sollIstText('held', 1, false)).not.toContain('zuletzt');
    // Mit je angewandter Fassung (der Default) bleibt der bisherige Satz unveraendert.
    expect(sollIstText('held', 1, true)).toBe('Die Box behält den letzten Gerätestand');
    expect(sollIstText('held', 1)).toBe('Die Box behält den letzten Gerätestand');
    // Ohne je angewandte Fassung steht hier NIE eine zweite Zeile - auch nicht der von der Box
    // gemeldete Grund (Befund B1): die Box meldet in dieser Lage wortwoertlich dieselbe Aussage, die
    // `sollIstText` mit `NEU_EINGERICHTET_SATZ` schon trifft; zwei Formen derselben Wahrheit waeren
    // wieder zwei sich "widersprechende" Zeilen, nur diesmal einig statt uneinig.
    expect(haltGrund('held', null, false)).toBeNull();
    expect(haltGrund('held', '   ', false)).toBeNull();
    expect(haltGrund('held', 'Im Portal ist für diese Anlage kein verbundenes Gerät hinterlegt; die Box behält deshalb den zuletzt angewandten Stand.', false)).toBeNull();
  });

  it('nennt bei einer Ablehnung BEIDES: dass der alte Stand läuft UND warum', () => {
    const t = ablehnungText('r7', 'Wechselrichter "x": Unbekannte Marke.')!;
    expect(t).toContain('vorherige Stand');
    expect(t).toContain('Unbekannte Marke');
  });

  it('behauptet ohne Ablehnung nichts', () => {
    expect(ablehnungText(null, 'egal')).toBeNull();
    expect(ablehnungText(undefined, undefined)).toBeNull();
  });
});

// --- Einheitsmodell Stufe 2: wo wird gepflegt? -------------------------------

describe('verwaltungsHinweis', () => {
  it('sagt einer box-verwalteten Anlage, dass sie noch wartet - und dass sie nichts tun muss', () => {
    const text = verwaltungsHinweis('box', null);
    expect(text).toBeTruthy();
    // Ohne diesen Satz wäre die Abwesenheit des Assistenten unerklärlich.
    expect(text).toMatch(/Box/);
    expect(text).toMatch(/nichts tun/);
  });

  it('erklärt eine ÜBERNOMMENE Anlage - inklusive der Zusage, dass am Gerät nichts passiert ist', () => {
    const text = verwaltungsHinweis('portal', '2026-08-12T09:00:00Z');
    expect(text).toBeTruthy();
    expect(text).toMatch(/im Portal gepflegt/);
    expect(text).toMatch(/nichts geändert/);
  });

  it('schweigt bei einer Anlage, die immer schon im Portal entstanden ist', () => {
    // Portal-verwaltet OHNE Übernahme: es gibt nichts zu erklären, also wird
    // nichts behauptet.
    expect(verwaltungsHinweis('portal', null)).toBeNull();
    expect(verwaltungsHinweis('portal', undefined)).toBeNull();
  });

  it('liest alles, was nicht wörtlich portal ist, als box (die Autoritäts-Regel des Hauses)', () => {
    for (const authority of [null, undefined, '', 'BOX', 'irgendwas-neues']) {
      expect(verwaltungsHinweis(authority, null)).toMatch(/Box/);
    }
  });
});

// --- Alias-Kontinuität: die verwaiste Komponente wird ÜBERNOMMEN --------------
// Live-Fall Anlage Pilsting/Herzogau, 20.08.2026 (Captain: „beim neu hinzufügen
// sind die Aliase jetzt weg").

describe('Übernahme statt Verdopplung', () => {
  const benannt: ComponentMatch = {
    entityId: 'wr1',
    label: 'Fronius Anlage WR1',
    role: 'pv-generation',
    brand: 'fronius_sunspec',
    model: 'fronius-eco-27-3-s',
    orphaned: true,
  };

  it('nameVorschau: ein leeres Feld ÜBERSCHREIBT den Kundennamen nie', () => {
    expect(nameVorschau(fronius, '', benannt)).toBe('Fronius Anlage WR1');
    expect(nameVorschau(fronius, '   ', benannt)).toBe('Fronius Anlage WR1');
  });

  it('nameVorschau: ein getippter Name gewinnt', () => {
    expect(nameVorschau(fronius, ' Dach Süd ', benannt)).toBe('Dach Süd');
  });

  it('nameVorschau: ohne Übernahme und ohne Eingabe steht der Modellname als Vorschau', () => {
    expect(nameVorschau(fronius, '', null)).toBe(fronius.modelLabel);
    expect(nameVorschau(fronius, '', { entityId: 'x', label: null })).toBe(fronius.modelLabel);
  });

  it('uebernahmeHinweis nennt den bisherigen Namen und sagt, was erhalten bleibt', () => {
    const text = uebernahmeHinweis(benannt, fronius)!;
    expect(text).toContain('Fronius Anlage WR1');
    expect(text).toMatch(/Verbindung zu diesem Gerät war unterbrochen/);
    expect(text).toMatch(/statt eine zweite anzulegen/);
    expect(text).toMatch(/Name, Verlauf und Zuordnungen bleiben erhalten/);
  });

  it('uebernahmeHinweis erfindet keinen Namen, wenn die Zeile keinen trägt', () => {
    const text = uebernahmeHinweis({ entityId: 'x', label: null, orphaned: false }, fronius)!;
    expect(text).toMatch(/eine Komponente, die Sie schon angelegt haben/);
    expect(text).toMatch(/noch keinem Gerät zugeordnet/);
    expect(text).not.toContain('„"');
  });

  it('ohne Übernahme wird nichts behauptet', () => {
    expect(uebernahmeHinweis(null, fronius)).toBeNull();
    expect(uebernahmeHinweis(undefined, fronius)).toBeNull();
  });

  it('nameHilfe sagt, was ein LEERES Feld bedeutet', () => {
    expect(nameHilfe(benannt)).toContain('Fronius Anlage WR1');
    expect(nameHilfe(benannt)).toMatch(/Leer lassen/);
    expect(nameHilfe(null)).toMatch(/Marke und Modell/);
  });

  it('pruefen zeigt die Übernahme - und die Namens-Vorschau, die daraus folgt', () => {
    const rows = pruefen(fronius, 'pv-generation', '', {}, benannt);
    expect(rows.find((r) => r.label === 'Komponente')?.wert)
      .toBe('Vorhandene Komponente wird wieder verbunden');
    expect(rows.find((r) => r.label === 'Name')?.wert).toBe('Fronius Anlage WR1');
    // Ohne Übernahme bleibt die Liste unverändert (kein neuer Eintrag).
    const ohne = pruefen(fronius, 'pv-generation', '', {});
    expect(ohne.some((r) => r.label === 'Komponente')).toBe(false);
    expect(ohne.find((r) => r.label === 'Name')?.wert).toBe(fronius.modelLabel);
  });
});

// --- Der EHRLICHE Fehlschlag + der Ausweg (Live-Fall Mühlfeldweg 2) ---------
// Eine Eigenbau-Batterie ohne gekoppeltes BMS meldet dauerhaft SoC 0. Vorher
// endete der Assistent hier in einer Sackgasse: „die Messwerte sind
// unplausibel", keine Zahl, „Weiter" tot.

const MUEHLFELDWEG = {
  results: [
    {
      ok: false,
      errorCode: 'implausible',
      reading: { pvKw: 6.1, loadKw: 4.3, gridKw: 1.2 },
      finding: { channel: 'soc_pct', rule: 'missing', raw: 0, value: 0 },
    },
  ],
};

describe('testErgebnis: ein Fehlschlag ZEIGT, was ankam', () => {
  it('nennt die verletzte Regel im Klartext und listet die gelesenen Werte', () => {
    const e = testErgebnis(MUEHLFELDWEG);
    expect(e.zustand).toBe('fehlgeschlagen');
    expect(e.regelText).toContain('Ladestand liest 0 %');
    expect(e.regelText).toContain('BMS');
    expect(e.messwerte.map((m) => m.label)).toEqual(['Solarleistung', 'Verbrauch', 'Netz']);
    expect(e.messwerte[0].wert).toBe('6,1 kW');
  });

  it('bietet den Ausweg an - mit einer Folgenliste, die auch nennt, was AUS bleibt', () => {
    const e = testErgebnis(MUEHLFELDWEG);
    expect(e.override?.channel).toBe('soc_pct');
    expect(e.override?.label).toBe('Trotzdem fortfahren (nur Lesen)');
    expect(e.override?.folgen.join(' ')).toContain('Steuerung des Speichers bleibt aus');
    expect(e.override?.folgen.join(' ')).toContain('nie eine erfundene 0');
  });

  it('bietet KEINEN Ausweg bei einem kaputten Rahmen - da ist der Lesung nicht zu trauen', () => {
    const e = testErgebnis({
      results: [
        {
          ok: false,
          errorCode: 'implausible',
          reading: { pvKw: 3 },
          finding: { channel: 'soc_pct', rule: 'out_of_range', raw: 1250, value: 1250 },
        },
      ],
    });
    expect(e.override).toBeUndefined();
    expect(e.regelText).toContain('1.250 %');
    expect(e.regelText).toContain('Modellauswahl');
  });

  it('bietet KEINEN Ausweg bei der Leerantwort des Loggers', () => {
    const e = testErgebnis({
      results: [
        {
          ok: false,
          errorCode: 'implausible',
          reading: {},
          finding: { channel: 'soc_pct', rule: 'no_answer' },
        },
      ],
    });
    expect(e.override).toBeUndefined();
    expect(e.regelText).toContain('alle Register standen auf 0');
  });

  it('behauptet ohne Befund GAR NICHTS - keine Regel, keine Werte, kein Ausweg', () => {
    const e = testErgebnis({ results: [{ ok: false, errorCode: 'unreachable' }] });
    expect(e.regelText).toBeUndefined();
    expect(e.override).toBeUndefined();
    expect(e.messwerte).toEqual([]);
    expect(e.text).toContain('antwortet nichts');
  });

  it('erfindet zu einem unbekannten Kanal oder einer unbekannten Regel nichts', () => {
    const e = testErgebnis({
      results: [
        {
          ok: false,
          errorCode: 'implausible',
          reading: { pvKw: 1 },
          finding: { channel: 'temperatur', rule: 'missing' },
        },
      ],
    });
    expect(e.regelText).toBeUndefined();
    expect(e.override).toBeUndefined();
  });

  it('lässt einen bestandenen Test byte-gleich wie vorher', () => {
    const e = testErgebnis({ results: [{ ok: true, reading: { pvKw: 12.4, socPct: 87 } }] });
    expect(e).toEqual({
      zustand: 'bestanden',
      text: 'Das Gerät antwortet. Diese Messwerte kommen gerade an:',
      messwerte: [
        { label: 'Solarleistung', wert: '12,4 kW' },
        { label: 'Ladestand', wert: '87 %' },
      ],
    });
  });
});

describe('ohneMesswertHinweis: die Ausnahme bleibt an der Komponente sichtbar', () => {
  it('nennt Zustand, Datum und die Folge für die Steuerung', () => {
    const h = ohneMesswertHinweis({
      ip: '192.168.0.28',
      allow_missing_soc: true,
      reading_override: {
        channel: 'soc_pct',
        accepted_at: '2026-08-21T13:41:07Z',
        accepted_by: 'sub-1',
        origin: 'kunde',
      },
    });
    expect(h?.badge).toBe('ohne Ladestand');
    expect(h?.satz).toContain('mit unplausiblen Testwerten angelegt am 21.08.2026');
    expect(h?.satz).toContain('Steuerung des Speichers bleibt deshalb aus');
  });

  it('behauptet ohne Datum kein Datum', () => {
    const h = ohneMesswertHinweis({ reading_override: { channel: 'soc_pct' } });
    expect(h?.satz).not.toContain(' am ');
  });

  it('schweigt ohne Beleg und bei einem unbekannten Kanal', () => {
    expect(ohneMesswertHinweis(null)).toBeNull();
    expect(ohneMesswertHinweis({ ip: '10.0.0.1' })).toBeNull();
    expect(ohneMesswertHinweis({ reading_override: { channel: 'temperatur' } })).toBeNull();
  });
});

// VOE-620: der Test zeigt, was man an der Wallbox selbst vergleichen kann.
describe('wallboxMesswerte', () => {
  const s = (channel: string, value: number) => ({ channel, value, count: 1 });
  it('zeigt Auto, Leistung und Zähler', () => {
    expect(testErgebnis(
      { results: [{ id: 'verbindung', ok: true, reading: { loadKw: 7.4 }, samples: [s('charge_state', 3), s('plug_state', 2), s('energy_kwh', 1284)] }] },
      false,
      true,
    )).toMatchObject({
      zustand: 'bestanden',
      text: 'Verbunden',
      messwerte: [{ label: 'Auto', wert: 'lädt' }, { label: 'Leistung', wert: '7,4 kW' }, { label: 'Zähler', wert: '1.284 kWh' }],
    });
  });

  it('lässt weg, was die Wallbox nicht gesagt hat', () => {
    expect(wallboxMesswerte({}, [s('plug_state', 0)])).toEqual([{ label: 'Auto', wert: 'nicht angesteckt' }]);
  });
});
