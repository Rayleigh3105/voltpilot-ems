'use strict';

// Messeingänge (MPP-Tracker) je Wechselrichter: Spannung, Strom, Leistung einheitlich, nur lesend.
// Die Docker-Box liest über diese Laufzeit; Edge Light und Edge Industrie über den Go-Zwilling, der
// dieselben Vektoren (measurement-driver-vectors.json) und dieselben Fälle in
// edge-app/core/internal/layer1/messeingaenge_test.go prüft.

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { catalogDocument } = require('./measurement-driver');
const { MeasurementRuntime } = require('./measurement-runtime');
const { request } = require('../vp-palette/nodes/vp-measurements');

const config = (selections, revision = 1) => ({
  revision, catalog_version: catalogDocument.catalog_version, selections,
});
const NOW = () => new Date('2026-12-18T12:00:00Z');

// Fronius Symo (SunSpec Modell 160, zwei Tracker): Skalenfaktoren DCA_SF -2, DCV_SF -1, DCW_SF 0.
// Modell 160 beginnt bei 41000: ID, L, DCA_SF, DCV_SF, DCW_SF, DCWH_SF, Evt(2), N, TmsPer, dann je
// Tracker 20 Wörter ab Offset 10 (DCA +9, DCV +10, DCW +11).
function froniusBild(skalen = {}) {
  const image = new Map([[41002, skalen.dca ?? 0xfffe], [41003, skalen.dcv ?? 0xffff], [41004, skalen.dcw ?? 0]]);
  [[0, 842, 6205, 5230], [1, 835, 6193, 5170]].forEach(([i, a, v, w]) => {
    image.set(41000 + 10 + i * 20 + 9, a); image.set(41000 + 10 + i * 20 + 10, v);
    image.set(41000 + 10 + i * 20 + 11, w);
  });
  return image;
}
const froniusIo = (image) => ({
  discovery: { models: { 160: { base: 41000, moduleCount: 2 } } },
  readModbus: async ({ start, count }) => Array.from({ length: count }, (_, i) => {
    if (!image.has(start + i)) throw new Error(`Register ${start + i} nicht im Bild`);
    return image.get(start + i);
  }),
});
const FRONIUS = ['dcv', 'dca', 'dcw'].map((f) => ({ point_key: `sunspec.model_160.module[*].${f}`, cadence_s: 60 }));

test('Fronius: je Tracker Spannung, Strom und Leistung mit dem Skalenfaktor desselben Takts', async () => {
  const runtime = new MeasurementRuntime(froniusIo(froniusBild()), () => {}, NOW);
  assert.equal(runtime.apply(config(FRONIUS)).applied, true);
  const samples = await runtime.tick();
  const decoded = Object.fromEntries(samples.map((s) => [s.point_key, s.decoded]));
  assert.deepEqual(decoded, {
    'sunspec.model_160.module[0].dcv': 620.5, 'sunspec.model_160.module[0].dca': 8.42,
    'sunspec.model_160.module[0].dcw': 5230, 'sunspec.model_160.module[1].dcv': 619.3,
    'sunspec.model_160.module[1].dca': 8.35, 'sunspec.model_160.module[1].dcw': 5170,
  });
});

test('Fronius: ein Skalenfaktor "nicht umgesetzt" (-32768) lässt den Wert roh, nie geraten', async () => {
  const runtime = new MeasurementRuntime(froniusIo(froniusBild({ dcv: 0x8000 })), () => {}, NOW);
  runtime.apply(config(FRONIUS));
  const samples = await runtime.tick();
  const dcv = samples.find((s) => s.point_key === 'sunspec.model_160.module[0].dcv');
  assert.equal(dcv.raw, 6205);
  assert.equal('decoded' in dcv, false);
  assert.equal(samples.find((s) => s.point_key === 'sunspec.model_160.module[0].dca').decoded, 8.42);
});

test('Fronius Eco ohne Modell 160: die Tracker-Punkte werden abgelehnt, nie als Summe vorgetäuscht', () => {
  const runtime = new MeasurementRuntime({ discovery: { models: { 103: { base: 40070 } } },
    readModbus: async () => [0] }, () => {}, NOW);
  const plan = runtime.apply(config(FRONIUS));
  assert.deepEqual(plan.rejected.map((r) => r.reason), ['driver_unavailable', 'driver_unavailable', 'driver_unavailable']);
});

test('KOSTAL: Werte kommen über die dxsId, nie über die Stelle; ein fehlender Eintrag ist unbekannt', async () => {
  const entry = (dxsId, value) => ({ dxsId, value });
  // Gerät antwortet in eigener Reihenfolge und ohne DC3 (Nacht).
  const payload = { dxsEntries: [entry(33555459, 3887), entry(33555458, 598), entry(33555203, 4440),
    entry(33555201, 7.25), entry(33555202, 612.5)] };
  let seen;
  const runtime = new MeasurementRuntime({ readJSON: async (a) => { seen = a; return payload; } }, () => {}, NOW);
  const keys = ['pv1-voltage', 'pv1-current', 'pv1-power', 'pv2-voltage', 'pv2-power', 'pv3-voltage']
    .map((k) => ({ point_key: `kostal_piko.${k}`, cadence_s: 60 }));
  assert.equal(runtime.apply(config(keys)).applied, true);
  const samples = await runtime.tick();
  assert.deepEqual(Object.fromEntries(samples.map((s) => [s.point_key, s.decoded])), {
    'kostal_piko.pv1-voltage': 612.5, 'kostal_piko.pv1-current': 7.25, 'kostal_piko.pv1-power': 4440,
    'kostal_piko.pv2-voltage': 598, 'kostal_piko.pv2-power': 3887,
  });
  assert.equal(seen.points[0].selector.split('#')[0].match(/dxsEntries=/g).length, 9);
});

test('Huawei: Strings ab 32016 als int16, Spannung 0,1 V und Strom 0,01 A', async () => {
  const bild = new Map([[30071, 4], [32016, 6205], [32017, 842], [32018, 6190], [32019, 835],
    [32020, 0xffff], [32021, 0]]);
  const runtime = new MeasurementRuntime({ discovery: {}, readModbus: async ({ start, count }) =>
    Array.from({ length: count }, (_, i) => bild.get(start + i) ?? 0) }, () => {}, NOW);
  const wanted = ['pv-string-count', 'pv1-voltage', 'pv1-current', 'pv2-voltage', 'pv3-voltage'];
  // Die Zahl der Strings ändert sich nie im Betrieb: Mindesttakt 3600 s.
  runtime.apply(config(wanted.map((k) => ({ point_key: `huawei_sun2000_luna.${k}`,
    cadence_s: k === 'pv-string-count' ? 3600 : 60 }))));
  const samples = await runtime.tick();
  assert.deepEqual(Object.fromEntries(samples.map((s) => [s.point_key.split('.')[1], s.decoded])), {
    'pv-string-count': 4, 'pv1-voltage': 620.5, 'pv1-current': 8.42, 'pv2-voltage': 619, 'pv3-voltage': -0.1,
  });
});

// Der Smart Dongle bleibt direkt nach dem Verbinden taub (Messbericht 2026-11): die erste Anfrage
// geht erst nach der Wartezeit hinaus, wie im Telemetrie-Takt der Box.
test('request wartet nach dem Verbinden die Pause ab, bevor es die erste Anfrage sendet', async () => {
  const arrivals = [];
  const server = net.createServer((socket) => {
    const connected = Date.now();
    socket.on('data', () => { arrivals.push(Date.now() - connected); socket.write(Buffer.from([1])); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await request('127.0.0.1', port, Buffer.from([0]), (data) => data.length >= 1 ? 1 : 0, 2000, 0);
    await request('127.0.0.1', port, Buffer.from([0]), (data) => data.length >= 1 ? 1 : 0, 2000, 300);
  } finally { server.close(); }
  assert.ok(arrivals[0] < 150, `ohne Pause sofort, war ${arrivals[0]} ms`);
  assert.ok(arrivals[1] >= 290, `mit Pause erst danach, war ${arrivals[1]} ms`);
});
