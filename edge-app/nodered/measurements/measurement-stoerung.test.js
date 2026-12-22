'use strict';

// Stör- und Zustandswörter der Wechselrichter (Teil "geraet-stoerungen" des Konzepts PV-Monitoring):
// die Docker-Box liest sie nur lesend im Takt des Vertrags docs/contracts/v2/geraete-stoerung.md und
// innerhalb von 120 Werten je Minute. Edge Light und Edge Industrie prüfen denselben Vertrag und
// dieselben Vektoren in edge-app/core/internal/messwerte/geraete_stoerung_test.go.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { catalogDocument, decodeRegisters } = require('./measurement-driver');
const { buildPlan } = require('./measurement-planner');

const vertrag = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'contracts', 'v2', name), 'utf8'));
const stoerung = vertrag('geraete-stoerung.json');
const vektoren = vertrag('geraete-stoerung-vectors.json');
const punkt = (key) => catalogDocument.points.find((p) => p.point_key === key);

test('jedes Wort des Vertrags steht lesbar im Katalog der Box, im Takt des Vertrags', () => {
  for (const w of stoerung.woerter) {
    const p = punkt(w.punkt);
    assert.ok(p, `${w.punkt} fehlt`);
    assert.equal(p.readable, true, w.punkt);
    assert.ok(p.min_cadence_s <= w.takt_s, `${w.punkt}: kleinster Takt ${p.min_cadence_s}`);
    assert.equal((p.endian || '').includes('little'), w.wortfolge === 'little', w.punkt);
    if (p.address) assert.equal(p.address.width_words * 16, w.breite_bit, w.punkt);
  }
});

test('die Register-Vektoren ergeben den Rohwert des Vertrags', () => {
  for (const c of vektoren.dekodieren) {
    const s = decodeRegisters(punkt(c.punkt), c.worte, {}, undefined, {});
    assert.ok(s, c.id);
    assert.equal(s.quality, 'good', c.id);
    assert.equal(s.raw, c.raw, c.id);
    if (typeof s.decoded === 'number') assert.equal(s.decoded, c.wert, c.id);
  }
});

test('alle Wörter eines SunSpec-103- und eines Deye-3P-Geräts bleiben unter 120 Werten je Minute', () => {
  assert.equal(stoerung.weiche_grenze_je_minute, 120);
  for (const [prefix, erwartet] of [['sunspec.model_103.', 6], ['deye.hybrid_3p.', 3]]) {
    const sel = stoerung.woerter.filter((w) => w.punkt.startsWith(prefix)).map((w) => ({ point_key: w.punkt, cadence_s: w.takt_s }));
    assert.equal(sel.length, erwartet, prefix);
    const plan = buildPlan({ revision: 1, catalog_version: catalogDocument.catalog_version, selections: sel },
      { discovery: { models: { 103: { base: 40000 } } } });
    assert.equal(plan.applied, true, prefix);
    assert.equal(plan.metrics.samplesPerMinute, erwartet, prefix);
    assert.equal(plan.metrics.warning, null, prefix);
  }
});
