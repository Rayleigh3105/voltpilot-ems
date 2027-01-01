// Unit tests for the PURE parts of the :8484 web app.
//
// Run:  node --test edge-app/core/internal/web/jstest/
// Offline, dependency-free, no browser. The static/*.js files are plain
// browser IIFEs (`(function (global) { ... })(window)`), so we load each one
// into a fresh `vm` context with a minimal window/document/localStorage stub
// and then exercise what it hangs off `window` - the same technique
// edge-app/nodered/flows-sync.test.js uses for the flow function nodes.
//
// VM-REALM GOTCHA (the flows-sync.test.js lesson): values built inside the vm
// carry that realm's Object/Array prototypes, so deepStrictEqual against outer
// values fails. Compare scalars, or JSON round-trip first.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const STATIC = path.join(__dirname, "..", "static");

// A localStorage stub: `blocked: true` models private mode / a disabled store,
// where every access throws (technik.js must degrade to "off", never crash).
function fakeStorage(initial, blocked) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem(k) {
      if (blocked) throw new Error("storage disabled");
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (blocked) throw new Error("storage disabled");
      map.set(k, String(v));
    },
    _map: map
  };
}

function fakeDocument() {
  const classes = new Set();
  return {
    readyState: "complete",
    documentElement: {
      classList: {
        toggle(name, on) { on ? classes.add(name) : classes.delete(name); },
        contains(name) { return classes.has(name); },
        _set: classes
      }
    },
    getElementById() { return null; },
    createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; },
    addEventListener() {},
    querySelector() { return null; }
  };
}

// load runs one or more static/*.js files in ONE fresh context and returns the
// window object they attached themselves to.
function load(files, opts) {
  opts = opts || {};
  const win = {
    document: opts.document === null ? undefined : (opts.document || fakeDocument()),
    localStorage: opts.localStorage === undefined ? fakeStorage({}) : opts.localStorage,
    Intl,
    Date,
    Math,
    JSON,
    isNaN,
    setTimeout,
    addEventListener() {},
    dispatchEvent() {},
    isSecureContext: false
  };
  win.window = win;
  Object.assign(win, opts.extra || {});
  const ctx = vm.createContext(win);
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(STATIC, f), "utf8"), ctx, { filename: f });
  }
  return win;
}

/* ============================ Technikmodus ============================ */

test("Technikmodus is OFF on a fresh browser and survives a reload", () => {
  const store = fakeStorage({});
  const win = load(["technik.js"], { localStorage: store });
  const T = win.VPTechnik;

  // (a) fresh browser: nothing stored -> OFF, and nothing was written just by
  //     looking at it.
  assert.strictEqual(T.read(store), false, "default must be OFF");
  assert.strictEqual(T.enabled(), false);
  assert.strictEqual(win.document.documentElement.classList.contains("tech-on"), false);
  assert.strictEqual(store._map.size, 0, "reading must not write");

  // (b) the installer flips it once...
  T.set(true);
  assert.strictEqual(T.enabled(), true);
  assert.strictEqual(win.document.documentElement.classList.contains("tech-on"), true);
  assert.strictEqual(store._map.get(T.KEY), "1");

  // (c) ...and a page change / reload (a NEW context on the SAME store) keeps it.
  const win2 = load(["technik.js"], { localStorage: store });
  assert.strictEqual(win2.VPTechnik.enabled(), true, "must persist across pages");
  assert.strictEqual(win2.document.documentElement.classList.contains("tech-on"), true);

  // (d) turning it off persists too.
  win2.VPTechnik.set(false);
  assert.strictEqual(store._map.get(T.KEY), "0");
  assert.strictEqual(load(["technik.js"], { localStorage: store }).VPTechnik.enabled(), false);
});

test("Technikmodus degrades to OFF when storage is unavailable", () => {
  const blocked = fakeStorage({}, true);
  const win = load(["technik.js"], { localStorage: blocked });
  assert.strictEqual(win.VPTechnik.read(blocked), false);
  assert.doesNotThrow(() => win.VPTechnik.set(true), "a blocked store must never throw");
  assert.strictEqual(win.VPTechnik.enabled(), true, "the mode still applies, it just does not persist");
});

/* ======================= status.js: the CAUSE rule ======================= */

const NOW = Date.UTC(2026, 6, 27, 12, 0, 0);
const iso = (secondsAgo) => new Date(NOW - secondsAgo * 1000).toISOString();

function statusFor(state) {
  return load(["status.js"]).VPStatus.derive(state, NOW);
}

const HEALTHY = {
  pairing_state: "verbunden",
  cloud_connected: true,
  inverter: { configured: true, label: "Deye SUN-30K" },
  inverter_link: "up",
  last_telemetry: iso(5),
  mode: "fahrplan"
};

test("status: a healthy plant says so and names what makes it healthy", () => {
  const v = statusFor(HEALTHY);
  assert.strictEqual(v.tone, "ok");
  assert.strictEqual(v.title, "Alles in Ordnung");
  assert.match(v.detail, /Anlage läuft/);
  assert.match(v.detail, /Portal verbunden/);
  assert.match(v.detail, /Fahrplan aktiv/);
  assert.strictEqual(v.cause, "", "an ok verdict has nothing to explain");
});

test("status: EVERY problem verdict carries a plain-German cause", () => {
  const cases = [
    ["no device, not coupled", { pairing_state: "warte_auf_beanspruchung", cloud_connected: false }],
    ["no device, coupled", { pairing_state: "verbunden", cloud_connected: true }],
    ["measuring, not coupled", { ...HEALTHY, pairing_state: "warte_auf_beanspruchung", cloud_connected: false }],
    ["meter only, never delivered", { ...HEALTHY, inverter: null, last_telemetry: undefined, topology: { nodes: [{ id: "z" }] } }],
    ["never delivered", { ...HEALTHY, last_telemetry: undefined }],
    ["stale data", { ...HEALTHY, last_telemetry: iso(600) }],
    ["portal unreachable", { ...HEALTHY, pairing_state: "portal_nicht_erreichbar" }],
    ["key conflict", { ...HEALTHY, pairing_state: "schluessel_konflikt" }],
    ["removed in cloud", { ...HEALTHY, pairing_state: "geraet_entfernt" }],
    ["device error", { ...HEALTHY, pairing_state: "geraet_fehler" }],
    ["buffer overrun", { ...HEALTHY, cloud_connected: false, buffer_data_loss: true }],
    ["cloud down", { ...HEALTHY, cloud_connected: false, buffer_pending: 42 }],
    ["control blocked", { ...HEALTHY, control: { blocked: true, reason: "Nennleistung unbekannt." } }],
    ["control mismatch", {
      ...HEALTHY,
      control: { all_match: false, registers: [{ role: "battery_power", match: false }] }
    }]
  ];
  for (const [name, state] of cases) {
    const v = statusFor(state);
    assert.notStrictEqual(v.tone, "ok", `${name}: must not read as ok`);
    assert.ok(v.cause && v.cause.length > 20, `${name}: must name a cause, got ${JSON.stringify(v.cause)}`);
    assert.ok(v.title && v.title.length > 0, `${name}: must have a headline`);
  }
});

// Coupling comes first: a fresh box names what is MISSING - the coupling, then
// a device - and never demands an inverter. Any device counts.
test("status: a box without a device asks for the coupling, never for an inverter", () => {
  const fresh = statusFor({ pairing_state: "warte_auf_beanspruchung", cloud_connected: false });
  assert.strictEqual(fresh.title, "Noch nicht mit dem Portal gekoppelt");
  assert.strictEqual(fresh.detail, "Noch kein Gerät eingerichtet.");
  assert.match(fresh.cause, /Referenz-ID steht unter „Einrichten“/);
  assert.match(fresh.cause, /im VoltPilot-Portal/);

  const coupled = statusFor({ pairing_state: "verbunden", cloud_connected: true });
  assert.strictEqual(coupled.title, "Noch kein Gerät eingerichtet");
  assert.match(coupled.cause, /im VoltPilot-Portal an/);

  for (const v of [fresh, coupled]) {
    assert.doesNotMatch(v.title + v.detail + v.cause, /kein Wechselrichter|Ohne (ihn|Wechselrichter)/,
      "no device type is a prerequisite");
  }
});

test("status: any device counts - meter, own device, charge point, portal device", () => {
  const VP = load(["status.js"]).VPStatus;
  const bare = { pairing_state: "verbunden", cloud_connected: true };
  assert.strictEqual(VP.hasDevice(bare, 0), false);
  assert.strictEqual(VP.hasDevice(bare, 2), true, "a further source or own device");
  assert.strictEqual(VP.hasDevice({ ...bare, ocpp: { chargers: [{ id: "s1" }] } }, 0), true);
  assert.strictEqual(VP.hasDevice({ ...bare, topology: { nodes: [{ id: "n" }] } }, 0), true);
  assert.strictEqual(VP.hasDevice({ ...bare, last_telemetry: iso(5) }, 0), true);

  // A meter-only plant that delivers is healthy - no inverter is missing.
  const meter = VP.derive({ ...bare, last_telemetry: iso(5) }, NOW, 1);
  assert.strictEqual(meter.tone, "ok");

  // A charge park meters only while charging: no reading is its normal state.
  const park = VP.derive({ ...bare, ocpp: { chargers: [{ id: "s1" }] } }, NOW, 0);
  assert.strictEqual(park.tone, "ok");

  // A further source that is silent waits for its first reading.
  const silent = VP.derive(bare, NOW, 1);
  assert.strictEqual(silent.title, "Warte auf die ersten Messwerte");
  assert.doesNotMatch(silent.cause, /Wechselrichter/);
});

test("status: a measuring box that is not coupled yet names the coupling", () => {
  const v = statusFor({ ...HEALTHY, pairing_state: "warte_auf_beanspruchung", cloud_connected: false });
  assert.strictEqual(v.title, "Noch nicht mit dem Portal gekoppelt");
  assert.strictEqual(v.detail, "Die Anlage läuft und misst weiter.");
});

test("status: a blocked control plan repeats the core's own reason verbatim", () => {
  const reason = "Die Leistungsskalierung des Wechselrichters ist unbekannt.";
  const v = statusFor({ ...HEALTHY, control: { blocked: true, reason } });
  assert.strictEqual(v.cause, reason, "the cause must be the core's reason, not a paraphrase");
});

test("status: a stale reading beats a cloud outage (root cause first)", () => {
  const v = statusFor({ ...HEALTHY, last_telemetry: iso(3600), cloud_connected: false });
  assert.match(v.title, /Messwerte/);
});

/* ============ control.js: state layer vs. register layer ============ */

function controlFor(state) {
  return load(["control.js"]).VPControl.deriveState(state);
}

test("control: a blocked plan states its reason and shows NO register table", () => {
  const d = controlFor({
    inverter: { configured: true, label: "Deye" },
    control_certified: true,
    control_enabled: true,
    control: { blocked: true, reason: "Nennleistung unbekannt - bitte Modell prüfen." }
  });
  assert.strictEqual(d.text, "Nennleistung unbekannt - bitte Modell prüfen.");
  assert.strictEqual(d.chip.label, "angehalten");
  assert.strictEqual(d.showTable, false, "there is nothing to show, so the reason must carry it");
});

test("control: the branch order is unchanged (uncertified wins over blocked)", () => {
  const d = controlFor({
    inverter: { configured: true },
    control_certified: false,
    control: { blocked: true, reason: "irgendwas" }
  });
  assert.match(d.title, /noch nicht freigegeben/);
});

test("control: kill-switch off is stated before 'waiting for a readback'", () => {
  const d = controlFor({
    inverter: { configured: true }, control_certified: true, control_enabled: false
  });
  assert.match(d.title, /ausgeschaltet/);
  assert.match(d.text, /Not-Aus/);
});

test("control: a confirmed readback reads as steering, a mismatch names why", () => {
  const regs = [{ role: "battery_power", commanded_kw: -5, actual_kw: -5, match: true, addr: 1109 }];
  const ok = controlFor({
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { all_match: true, registers: regs, source: "schedule" }
  });
  assert.strictEqual(ok.chip.tone, "ok");
  assert.strictEqual(ok.showTable, true);
  assert.strictEqual(ok.banner, null);

  const bad = controlFor({
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { all_match: false, registers: regs, source: "schedule", possible_conflict: true, mismatch_roles: ["max_sell_power"] }
  });
  assert.strictEqual(bad.chip.tone, "warn");
  assert.ok(bad.text.length > 40, "a mismatch must explain itself");
  // ONE message, ONE place (live Pilsting 2026-07-28): the reason lives in `text`
  // only - the extra banner used to render the SAME paragraph twice on one card.
  assert.strictEqual(bad.banner, null, "no duplicated in-card banner");
  assert.match(bad.stateKey, /^mismatch:max_sell_power$/, "keyed by the mismatching registers");
});

// --- the FLAP fix (live Pilsting, 2026-07-30) ---------------------------------
//
// The card reads the CORE's debounced `confirm` state, so a single deviating
// readback cycle - and a cycle the inverter never answered at all - is not a
// warning. `confirm` absent = an older core, then the pre-fix reading applies
// (proven by the test above, which sends no `confirm`).
test("control: a flickering cycle keeps the confirmed state AND its 'seit' stamp", () => {
  const regs = [{ role: "remote_watchdog", commanded_raw: 60, actual_raw: 57, match: true, verdict: "held" }];
  const base = { inverter: { configured: true }, control_certified: true, control_enabled: true };
  const held = controlFor({ ...base, control: { confirm: "held", all_match: true, registers: regs, source: "schedule" } });
  const checking = controlFor({
    ...base,
    control: { confirm: "checking", all_match: true, mismatch_cycles: 1, registers: regs, source: "schedule" },
  });
  assert.strictEqual(checking.chip.tone, "ok", "one deviating cycle is noise, not a fault");
  assert.strictEqual(checking.stateKey, held.stateKey, "and the 'Zustand seit' stamp must not move");
});

test("control: no answer from the inverter is its OWN calm state, never 'nicht übernommen'", () => {
  // The live shape: every register unread, actual_raw null, all_match null.
  const regs = [
    { role: "remote_watchdog", commanded_raw: 60, actual_raw: null, match: false, verdict: "unread" },
    { role: "remote_mode", commanded_raw: 1, actual_raw: null, match: false, verdict: "unread" },
  ];
  const d = controlFor({
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: {
      confirm: "no_answer", all_match: null, registers: regs, source: "schedule",
      unread_roles: ["remote_watchdog", "remote_mode"], unconfirmed_cycles: 7,
    },
  });
  assert.strictEqual(d.chip.tone, "warn", "sustained silence is visible");
  assert.ok(!/nicht übernommen|hält den Sollwert nicht/.test(d.text),
    "but it must NOT claim the inverter refused the setpoint: " + d.text);
  assert.match(d.text, /antwortet|Bestätigung/, "it names the real cause");
  assert.strictEqual(d.stateKey, "no-answer");
  assert.strictEqual(d.showTable, true, "the register evidence stays available");
});

// --- the REASON line (price-aware in-slot trim, 2026-07-30) -------------------
//
// "Fahrplan-Sollwert 10,8 kW -> bestätigt 10,8 kW" reads like a stubborn order.
// When the device deliberately holds the charge at the measured surplus, the card
// must SAY so in normal mode - and it must never look like a refused write.
function trimFor(state) {
  return load(["control.js"]).VPControl.deriveTrim(state);
}

test("control: an active trim names the deliberate limitation with both numbers", () => {
  const d = trimFor({ trim: { active: true, planned_kw: 10.8, surplus_kw: 7.7 } });
  assert.ok(d, "an active limitation must produce a reason line");
  assert.match(d.text, /7,7 kW/, "it names what the charge is held at: " + d.text);
  assert.match(d.text, /10,8 kW/, "and what the Fahrplan wanted: " + d.text);
  assert.match(d.text, /bewusste Begrenzung/, "and that it is deliberate: " + d.text);
  assert.ok(!/nicht übernommen|Abweichung/.test(d.text),
    "a limitation must never read as a failed write: " + d.text);
});

test("control: no trim -> no reason line (the card reads exactly as before)", () => {
  assert.strictEqual(trimFor({}), null);
  assert.strictEqual(trimFor({ trim: null }), null);
  assert.strictEqual(trimFor({ trim: { active: false } }), null,
    "an inactive limitation claims nothing");
});

test("control: a trim without a known surplus still names the cause", () => {
  const d = trimFor({ trim: { active: true, planned_kw: 10.8 } });
  assert.ok(d);
  assert.match(d.text, /teurer/, "the cause is always stated: " + d.text);
  assert.ok(!/undefined|NaN/.test(d.text), "and never a broken number: " + d.text);
});

test("control: a trimmed setpoint keeps the healthy CONFIRMED state", () => {
  // The trimmed value is what gets written, so the readback matches it - the
  // state must stay "VoltPilot steuert die Anlage", with the reason underneath.
  const regs = [{ role: "battery_power", commanded_raw: 7700, commanded_kw: 7.7, actual_raw: 7700, actual_kw: 7.7, match: true, verdict: "held" }];
  const state = {
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { confirm: "held", all_match: true, registers: regs, source: "schedule" },
    trim: { active: true, planned_kw: 10.8, surplus_kw: 7.7 },
  };
  const d = controlFor(state);
  assert.strictEqual(d.chip.tone, "ok");
  assert.strictEqual(d.showNow, true, "the reason is only shown where a setpoint is shown");
  assert.ok(trimFor(state), "and the reason line is there");
});

// --- the REASON line, discharge side (in-slot load following, 2026-07-30) ----
//
// The night half of the same defect: "-4,3 kW angeordnet, -4,3 kW bestätigt"
// while the house draws 7,1 kW and the difference is bought. When the device
// raises the discharge to the measured house load, the card must SAY so - and it
// must never look like a refused write either.
function followFor(state) {
  return load(["control.js"]).VPControl.deriveFollow(state);
}

test("control: an active load following names the deliberate correction with both numbers", () => {
  const d = followFor({
    follow: { active: true, direction: "deepen", planned_kw: -4.332, deficit_kw: 7.087 },
  });
  assert.ok(d, "an active correction must produce a reason line");
  assert.match(d.text, /7,1 kW/, "it names what is being covered: " + d.text);
  assert.match(d.text, /4,3 kW/, "and what the Fahrplan had planned: " + d.text);
  assert.match(d.text, /Entladung angehoben/, "and WHICH WAY it corrected: " + d.text);
  assert.match(d.text, /bewusste Nachführung/, "and that it is deliberate: " + d.text);
  assert.ok(!/nicht übernommen|Abweichung/.test(d.text),
    "a correction must never read as a failed write: " + d.text);
  assert.ok(!/-4,3|−4,3/.test(d.text),
    "the planned value is named as a magnitude, not a raw signed number: " + d.text);
});

test("control: the limiting direction says so, and names the giveaway as the cause", () => {
  // Pilsting 23:12: -6,7 kW planned into a 5,1 kW house -> 1,4 kW verschenkt.
  const d = followFor({
    follow: { active: true, direction: "reduce", planned_kw: -6.7, deficit_kw: 5.1 },
  });
  assert.ok(d, "an active correction must produce a reason line");
  assert.match(d.text, /Entladung begrenzt/, "it names the direction: " + d.text);
  assert.match(d.text, /5,1 kW/, "what the house draws: " + d.text);
  assert.match(d.text, /6,7 kW/, "and what the Fahrplan had planned: " + d.text);
  assert.match(d.text, /Netz/, "the cause is the giveaway, not an import: " + d.text);
  assert.match(d.text, /bewusste Nachführung/, "and that it is deliberate: " + d.text);
  assert.ok(!/teurer als die gespeicherte Energie/.test(d.text),
    "limiting must not borrow the raising direction's cause: " + d.text);
  assert.ok(!/nicht übernommen|Abweichung/.test(d.text),
    "a correction must never read as a failed write: " + d.text);
});

test("control: while the hold makes a deficit wait, the follow line says so instead of naming a consumption it does not follow", () => {
  // Covering slot on a PV surplus, a consumer switches on (2026-10-13): the
  // forecast discharge stays limited to 0 until the deficit has stood 60 s.
  const d = followFor({
    follow: { active: true, direction: "reduce", planned_kw: -1.0, deficit_kw: 2.14 },
    deficit_hold: { active: true, since: "2026-10-13T15:03:00Z", hold_s: 60 },
  });
  assert.ok(d, "the correction still produces a reason line");
  assert.match(d.text, /60 Sekunden/, "it names the wait: " + d.text);
  assert.match(d.text, /2,1 kW/, "and what the house draws: " + d.text);
  assert.match(d.text, /erst angehoben/, "and that the discharge is not raised yet: " + d.text);
  assert.ok(!/Folgt dem gemessenen Hausverbrauch|Entladung begrenzt|Entladung angehoben/.test(d.text),
    "it must not claim to follow or to have raised: " + d.text);
  assert.match(d.text, /bewusste Nachführung/, "and that it is deliberate: " + d.text);
  // The same while a running cover keeps its level through an unproven step.
  const kept = followFor({
    follow: { active: true, direction: "deepen", planned_kw: -1.5, deficit_kw: 3.0 },
    deficit_hold: { active: true, hold_s: 60 },
  });
  assert.match(kept.text, /erst angehoben/, kept.text);
  assert.ok(!/Entladung angehoben/.test(kept.text), "nothing was raised: " + kept.text);
  // Without the hold block the two established lines are untouched.
  const plain = followFor({
    follow: { active: true, direction: "reduce", planned_kw: -6.7, deficit_kw: 5.1 },
    deficit_hold: null,
  });
  assert.match(plain.text, /Entladung begrenzt/, plain.text);
});

test("control: an unknown direction claims none", () => {
  const d = followFor({ follow: { active: true, planned_kw: -4.332, deficit_kw: 7.087 } });
  assert.ok(d);
  assert.ok(!/angehoben|begrenzt/.test(d.text),
    "never claim a direction the device did not report: " + d.text);
  assert.match(d.text, /bewusste Nachführung/, "but still name the correction: " + d.text);
});

test("control: no load following -> no reason line", () => {
  assert.strictEqual(followFor({}), null);
  assert.strictEqual(followFor({ follow: null }), null);
  assert.strictEqual(followFor({ follow: { active: false } }), null,
    "an inactive correction claims nothing");
});

test("control: a load following without a known deficit still names the cause", () => {
  const d = followFor({ follow: { active: true, planned_kw: -4.332 } });
  assert.ok(d);
  assert.match(d.text, /teurer/, "the cause is always stated: " + d.text);
  assert.ok(!/undefined|NaN/.test(d.text), "and never a broken number: " + d.text);
});

test("control: a followed setpoint keeps the healthy CONFIRMED state", () => {
  // The followed value is what gets written, so the readback matches it - the
  // state must stay healthy, with the reason underneath. Both directions: a
  // LIMITED discharge is a deliberate correction just like a raised one and must
  // never surface as "Sollwert nicht übernommen" either.
  for (const follow of [
    { active: true, direction: "deepen", planned_kw: -4.332, deficit_kw: 7.087 },
    { active: true, direction: "reduce", planned_kw: -6.7, deficit_kw: 5.1 },
  ]) {
    const kw = follow.deficit_kw * -1;
    const regs = [{ role: "battery_power", commanded_raw: Math.round(kw * 100), commanded_kw: kw, actual_raw: Math.round(kw * 100), actual_kw: kw, match: true, verdict: "held" }];
    const state = {
      inverter: { configured: true }, control_certified: true, control_enabled: true,
      control: { confirm: "held", all_match: true, registers: regs, source: "schedule" },
      follow: follow,
    };
    const d = controlFor(state);
    assert.strictEqual(d.chip.tone, "ok", follow.direction + ": the state stays healthy");
    assert.strictEqual(d.showNow, true, "the reason is only shown where a setpoint is shown");
    assert.ok(followFor(state), "and the reason line is there");
  }
});

// --- the REASON line, charge side RAISING (surplus absorption, 2026-08-02) ---
//
// The morning half of the same defect: "0,0 kW angeordnet, 0,0 kW bestätigt"
// while 23,9 kW of PV meets a 4,3-kW-Haus and 16,6 kW leaves the site at a
// NEGATIVE price, with the battery at 7 % SoC. When the device raises the charge
// to the measured surplus, the card must SAY so - a setpoint far ABOVE the
// Fahrplan value with no reason next to it reads as a defect too.
function absorbFor(state) {
  return load(["control.js"]).VPControl.deriveAbsorb(state);
}

test("control: an active absorption names the deliberate correction with both numbers", () => {
  const d = absorbFor({ absorb: { active: true, planned_kw: 0, surplus_kw: 19.6 } });
  assert.ok(d, "an active correction must produce a reason line");
  assert.match(d.text, /19,6 kW/, "it names what is being stored: " + d.text);
  assert.match(d.text, /0,0 kW/, "and what the Fahrplan had planned: " + d.text);
  assert.match(d.text, /Ladung angehoben/, "and WHICH WAY it corrected: " + d.text);
  assert.match(d.text, /bewusste Nachf\u00fchrung/, "and that it is deliberate: " + d.text);
  assert.ok(!/nicht \u00fcbernommen|Abweichung/.test(d.text),
    "a correction must never read as a failed write: " + d.text);
});

test("control: the charge-side trust floor names the plan's under-estimate, not a price verdict", () => {
  // The live incident (Herzogau 2026-08-29 10:53): plan +9,82 kW against a
  // measured 27,9 kW surplus, ~18 kW exported at a NEGATIVE price.
  const d = absorbFor({
    absorb: { active: true, path: "surplus_store", planned_kw: 9.82, surplus_kw: 27.9 }
  });
  assert.ok(d, "an active surplus storage must produce a reason line");
  assert.match(d.text, /27,9 kW/, "it names the measured surplus: " + d.text);
  assert.match(d.text, /9,8 kW/, "and what the Fahrplan had planned: " + d.text);
  assert.match(d.text, /Ladung angehoben/, "and WHICH WAY it corrected: " + d.text);
  assert.match(d.text, /zu niedrig gesch\u00e4tzt/, "and WHY: " + d.text);
  assert.match(d.text, /Netzstrom nie/, "and that it never buys: " + d.text);
  assert.ok(!/mehr wert/.test(d.text),
    "the local trust rule must not claim the cloud's economic verdict: " + d.text);
  assert.ok(!/PV-Puffer|Ladegrenze/.test(d.text),
    "and it is not the narrow top-band buffer: " + d.text);

  // The IDLE entry of the same rule (Herzogau 10:14, storage 19 %): the plan's
  // obsolete -7,17 kW forecast discharge is what the card must compare against.
  const idle = absorbFor({
    absorb: { active: true, path: "surplus_store", planned_kw: -7.17, surplus_kw: 22.97 }
  });
  assert.match(idle.text, /22,97 kW|23,0 kW/, "it names the measured surplus: " + idle.text);
  assert.match(idle.text, /-7,2 kW|7,2 kW/, "and the Fahrplan it deviates from: " + idle.text);
});

// Die LIVE-Abregelung (Fix D): sie erklaert, warum der befohlene Cap vom
// Fahrplan abweicht - und schweigt, wo er es nicht tut.
test("control: the live curtailment names the deviation from the Fahrplan cap", () => {
  const C = load(["control.js"]).VPControl;
  // Der Live-Fall 10:44: Plan 36,869 kW, gemessenes Haus 29 + Speicher 30.
  const raised = C.deriveCurtailTrack({
    curtail_track: {
      state: "folgt", cap_kw: 59, plan_cap_kw: 36.869,
      reason: "Die Abregelung folgt der Messung: Haus 29,0 kW + Speicher 30,0 kW = 59,0 kW, " +
        "damit nichts ins Netz geht (Planwert war 36,9 kW)."
    }
  });
  assert.ok(raised, "a live cap above the plan must produce a reason line");
  assert.strictEqual(raised.raised, true, "and say which way it went");
  assert.match(raised.text, /folgt der Messung/, "the core owns the sentence: " + raised.text);

  const lowered = C.deriveCurtailTrack({
    curtail_track: { state: "folgt", cap_kw: 36.5, plan_cap_kw: 57, reason: "x" }
  });
  assert.strictEqual(lowered.raised, false, "a tightening is reported too");

  // Kein Unterschied -> keine Zeile. Eine Korrektur, die keine ist, ist Rauschen.
  assert.strictEqual(
    C.deriveCurtailTrack({ curtail_track: { cap_kw: 36.9, plan_cap_kw: 36.869, reason: "x" } }),
    null);
  // Und ohne Abregelung im Fahrplan gibt es den Block gar nicht.
  assert.strictEqual(C.deriveCurtailTrack({}), null);
  assert.strictEqual(C.deriveCurtailTrack({ curtail_track: null }), null);
});

test("control: no absorption -> no reason line (the card reads exactly as before)", () => {
  assert.strictEqual(absorbFor({}), null);
  assert.strictEqual(absorbFor({ absorb: null }), null);
  assert.strictEqual(absorbFor({ absorb: { active: false } }), null,
    "an inactive correction claims nothing");
});

test("control: an absorption without a known surplus still names the cause", () => {
  const d = absorbFor({ absorb: { active: true, planned_kw: 0 } });
  assert.ok(d);
  assert.match(d.text, /mehr wert/, "the cause is always stated: " + d.text);
  assert.ok(!/undefined|NaN/.test(d.text), "and never a broken number: " + d.text);
});

test("control: an absorbed setpoint keeps the healthy CONFIRMED state", () => {
  // The raised value is what gets written, so the readback matches it - the
  // state must stay healthy, with the reason underneath.
  const regs = [{ role: "battery_power", commanded_raw: 1960, commanded_kw: 19.6, actual_raw: 1960, actual_kw: 19.6, match: true, verdict: "held" }];
  const state = {
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { confirm: "held", all_match: true, registers: regs, source: "schedule" },
    absorb: { active: true, planned_kw: 0, surplus_kw: 19.6 },
  };
  const d = controlFor(state);
  assert.strictEqual(d.chip.tone, "ok");
  assert.strictEqual(d.showNow, true, "the reason is only shown where a setpoint is shown");
  assert.ok(absorbFor(state), "and the reason line is there");
});

// --- „Wechselrichter-Automatik" (Selbstregel-Modus) --------------------------
//
// In a covering slot the SETPOINT ITSELF is handed back to the inverter. Two
// things must hold on the card: it says „gewollt" and „bestätigt" apart (the
// whole point - „we stopped writing" and „VoltPilot died" must never read the
// same), and it SPEAKS FIRST, because while it holds no in-slot correction is
// being written and any of their lines would explain a value nobody sent.
function nativeFor(state) {
  return load(["control.js"]).VPControl.deriveNative(state);
}

// --- „Netzseitiger Drossel-Slot" (Konzept vp-deye-netzseitig-drossel-k2, P3) --
//
// In a curtailing slot the inverter regulates the GRID POINT itself. The card
// must keep „angefordert" and „hält" apart (a requested mode is not an adopted
// one), show the measured grid point (registers that hold prove nothing about
// the effect), never mix up Bezug and Einspeisung, and name a take-back with
// the core's own sentence.
test("control: a CONFIRMED grid-side slot names target, measurement and the hand-over", () => {
  const C = load(["control.js"]).VPControl;
  const d = C.deriveGridTarget({
    grid_target: {
      active: true, proven: true, target_kw: 0, reference_kw: 5, following: true, grid_kw: -0.2,
      reason: "netzseitig_geregelt", text: "Der Wechselrichter regelt den Netzanschluss gerade selbst.",
    },
  });
  assert.ok(d);
  assert.match(d.text, /Netzseitige Regelung \(h\u00e4lt\)/, d.text);
  assert.match(d.text, /auf 0,0 kW Einspeisung/, "the target with its direction as a word: " + d.text);
  assert.match(d.text, /keinen Speicher-Sollwert/, d.text);
  assert.match(d.text, /Vergleichswert f\u00fcr den Speicher: 5,0 kW/, d.text);
  assert.match(d.text, /Gemessen am Netzanschluss: 0,2 kW Einspeisung\./, d.text);
  assert.match(d.text, /regelt den Netzanschluss gerade selbst/, "the core's sentence rides along");
  assert.match(d.text, /kein Fehler des Wechselrichters\.$/, d.text);
});

test("control: a grid-side slot off its target says so, and Bezug is never called Einspeisung", () => {
  const C = load(["control.js"]).VPControl;
  const d = C.deriveGridTarget({
    grid_target: {
      active: true, proven: true, target_kw: 0, reference_kw: 0, following: false, grid_kw: 3.2,
      reason: "netzseitig_geregelt", text: "",
      hint: "eigener_anteil_ausgeschoepft", hint_text: "Die verbleibende Einspeisung stammt von den anderen Erzeugern.",
    },
  });
  assert.match(d.text, /Gemessen am Netzanschluss: 3,2 kW Bezug \u2013 das Ziel ist noch nicht erreicht\./, d.text);
  assert.match(d.text, /stammt von den anderen Erzeugern/, "the hint is shown: " + d.text);
});

test("control: an UNCONFIRMED grid-side slot never claims the device regulates", () => {
  const C = load(["control.js"]).VPControl;
  const d = C.deriveGridTarget({
    grid_target: {
      active: true, proven: false, target_kw: 0, reference_kw: 5, reason: "nachweis_ausstehend",
      text: "Der Wechselrichter soll den Netzanschluss selbst regeln - die R\u00fcckmeldung des Ger\u00e4ts steht noch aus.",
    },
  });
  assert.ok(d);
  assert.ok(!/h\u00e4lt/.test(d.text), "a pending mode must not claim it holds: " + d.text);
  assert.match(d.text, /angefordert \(Ziel 0,0 kW Einspeisung\)/, d.text);
  assert.ok(!/Gemessen am Netzanschluss/.test(d.text), "no effect is stated before the proof: " + d.text);
  assert.strictEqual(C.deriveGridTarget({}), null);
  assert.strictEqual(C.deriveGridTarget({ grid_target: { active: false } }), null);
  assert.strictEqual(C.deriveGridTarget(null), null);
});

test("control: a TAKE-BACK of the grid-side slot is named with the core's sentence, a mere refusal is not", () => {
  const C = load(["control.js"]).VPControl;
  const d = C.deriveGridTargetEnded({
    grid_target_withheld: {
      reason: "reserve_boden", ended: true,
      text: "Der Ladestand hat die Reserve erreicht - VoltPilot \u00fcbernimmt den Speicher wieder.",
    },
  });
  assert.match(d.text, /^Netzseitige Regelung in dieser Viertelstunde beendet: Der Ladestand hat die Reserve erreicht/, d.text);
  // A slot that simply does not qualify (the plan discharges) is not a take-back.
  assert.strictEqual(C.deriveGridTargetEnded({
    grid_target_withheld: { reason: "plan_entlaedt", text: "Der Fahrplan entl\u00e4dt den Speicher." },
  }), null);
  assert.strictEqual(C.deriveGridTargetEnded({}), null);
});

test("control: a CONFIRMED native mode reads 'Wechselrichter-Automatik (hält)'", () => {
  const d = nativeFor({
    native: {
      active: true, proven: true, duty: "cover_load", reference_kw: -7.087,
      reason: "aktiv", text: "Der Wechselrichter regelt den Verbrauch gerade selbst.",
    },
  });
  assert.ok(d, "an active mode must produce a reason line");
  assert.match(d.text, /Wechselrichter-Automatik \(h\u00e4lt\)/, "the state is named: " + d.text);
  assert.match(d.text, /keinen Sollwert/, "and WHAT it means: " + d.text);
  assert.match(d.text, /-7,1 kW/, "the reference value is still shown: " + d.text);
  assert.match(d.text, /regelt den Verbrauch gerade selbst/, "the core's own sentence rides along");
  assert.ok(!/nicht \u00fcbernommen|Abweichung|Fehler des Wechselrichters\.$/.test(d.text.replace(/kein Fehler des Wechselrichters\.$/, "")),
    "a deliberate hand-over must never read as a failed write: " + d.text);
});

test("control: an UNCONFIRMED native mode never claims the device is doing it", () => {
  const d = nativeFor({
    native: {
      active: true, proven: false, duty: "cover_load", reference_kw: -7.087,
      reason: "wartet_auf_bestaetigung",
      text: "Der Wechselrichter soll selbst regeln - die R\u00fcckmeldung des Ger\u00e4ts steht noch aus.",
    },
  });
  assert.ok(d);
  assert.ok(!/h\u00e4lt/.test(d.text), "a pending mode must not claim it holds: " + d.text);
  assert.match(d.text, /angefordert/, "it is named as wanted: " + d.text);
  assert.match(d.text, /weiter nach/, "and the follower is still carrying the slot: " + d.text);
});

test("control: no native mode -> no line (the card reads exactly as before)", () => {
  assert.strictEqual(nativeFor({}), null);
  assert.strictEqual(nativeFor({ native: null }), null);
  assert.strictEqual(nativeFor({ native: { active: false } }), null,
    "an inactive mode claims nothing");
});

test("control: the native line SPEAKS FIRST - no in-slot correction explains a value nobody sent", () => {
  // The guards still compute their corrections while the mode holds (the
  // reference value is published), so both blocks reach the card at once. Only
  // ONE line is rendered, and it has to be the outermost fact - so this drives
  // the real onState() and reads what actually landed in #ctrlReason.
  const reasonEl = { textContent: "", hidden: true };
  const doc = fakeDocument();
  // ONLY #ctrlReason resolves: every other lookup stays null, which the render
  // helpers are guarded against (show(null) and the early returns of
  // renderNow/renderTable), so this exercises the chain and nothing else.
  doc.getElementById = (id) => (id === "ctrlReason" ? reasonEl : null);

  const regs = [{ role: "remote_mode", commanded_raw: 0, actual_raw: 0, match: true, verdict: "held" }];
  const state = {
    inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { confirm: "held", all_match: true, registers: regs, source: "schedule", mode: "native" },
    native: { active: true, proven: true, reference_kw: -7.087, text: "Der Wechselrichter regelt den Verbrauch gerade selbst." },
    follow: { active: true, direction: "deepen", deficit_kw: 7.087, planned_kw: -4.3 },
  };
  const C = load(["control.js"], { document: doc }).VPControl;
  assert.ok(C.deriveFollow(state), "setup: the follow block really is present");
  assert.strictEqual(C.deriveState(state).showNow, true, "setup: a reason is shown at all");

  C.onState(state);
  assert.match(reasonEl.textContent, /Wechselrichter-Automatik/,
    "the hand-over is what the card explains: " + reasonEl.textContent);
  assert.ok(!/Entladung angehoben|Nachf\u00fchrung/.test(reasonEl.textContent),
    "and NOT a correction that was never written: " + reasonEl.textContent);

  // Without the mode the very same state falls back to the follow line - so the
  // assertion above is about the ORDER, not about follow being absent.
  const without = { ...state, native: null };
  C.onState(without);
  assert.match(reasonEl.textContent, /Entladung angehoben/,
    "without the hand-over the correction speaks again: " + reasonEl.textContent);
});

test("status hero: an unanswered readback says 'keine Bestätigung', a confirmed refusal says 'übernimmt nicht'", () => {
  const regs = [{ role: "remote_mode", commanded_raw: 1, actual_raw: null, match: false, verdict: "unread" }];
  const silent = statusFor({ ...HEALTHY, control: { confirm: "no_answer", all_match: null, registers: regs } });
  assert.strictEqual(silent.tone, "warn");
  assert.match(silent.title, /Keine Bestätigung/);
  assert.ok(!/übernimmt den Sollwert nicht/.test(silent.title + silent.cause), "no false accusation");
  assert.match(silent.cause, /Steuerung & Bestätigung/, "and it points at the ONE full explanation");

  const flicker = statusFor({ ...HEALTHY, control: { confirm: "checking", all_match: true, mismatch_cycles: 1, registers: regs } });
  assert.strictEqual(flicker.tone, "ok", "a single deviating cycle must not raise the hero");

  const real = statusFor({ ...HEALTHY, control: { confirm: "not_held", all_match: false, mismatch_roles: ["remote_mode"], registers: regs } });
  assert.strictEqual(real.tone, "warn");
  assert.match(real.title, /übernimmt den Sollwert nicht/);
  assert.match(real.cause, /remote_mode/);
});

test("groups: only a CONFIRMED control problem opens the Steuerung group", () => {
  const G = groupsApi();
  const regs = [{ role: "remote_mode", commanded_raw: 1, actual_raw: null, match: false, verdict: "unread" }];
  const base = { inverter: { configured: true }, control_certified: true, control_enabled: true };
  assert.strictEqual(
    G.steuerungSummary({ ...base, control: { confirm: "checking", all_match: true, mismatch_cycles: 1, registers: regs } }).problemKey,
    null, "a flicker never opens the group",
  );
  assert.strictEqual(
    G.steuerungSummary({ ...base, control: { confirm: "no_answer", all_match: null, registers: regs } }).problemKey,
    "no_answer", "sustained silence has its own key (one message, not a mismatch claim)",
  );
  assert.match(
    G.steuerungSummary({ ...base, control: { confirm: "not_held", all_match: false, mismatch_roles: ["remote_mode"], registers: regs } }).problemKey,
    /^mismatch:remote_mode$/,
  );
});

test("control: every derived state carries a stable stateKey for the 'seit' stamp", () => {
  const keys = [
    controlFor({ inverter: { configured: false } }),
    controlFor({ inverter: { configured: true }, control_certified: false }),
    controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: false }),
    controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: true,
      control: { blocked: true, reason: "Steuerpfad noch unbestätigt", registers: [] } }),
    controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: true }),
    controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: true,
      control: { all_match: true, registers: [{ role: "battery_power", match: true, addr: 1109 }], source: "schedule" } }),
  ].map((d) => d.stateKey);
  assert.ok(keys.every((k) => typeof k === "string" && k.length > 0), "every branch is keyed: " + JSON.stringify(keys));
  assert.strictEqual(new Set(keys).size, keys.length, "distinct states have distinct keys");
  // a DIFFERENT blocked reason is a DIFFERENT state (its own 'seit'), the same one is not
  const b1 = controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { blocked: true, reason: "A", registers: [] } });
  const b2 = controlFor({ inverter: { configured: true }, control_certified: true, control_enabled: true,
    control: { blocked: true, reason: "B", registers: [] } });
  assert.notStrictEqual(b1.stateKey, b2.stateKey);
});

test("control: trackStateSince keeps the FIRST-seen time while the state holds (no 10s slideshow)", () => {
  const track = load(["control.js"]).VPControl.trackStateSince;
  let rec = track(null, "mismatch:max_sell_power", 1000);
  assert.strictEqual(rec.key, "mismatch:max_sell_power");
  assert.strictEqual(rec.at, 1000);
  // the same state re-derived on every ~10 s readback tick: the record (and thus
  // the rendered "Zustand seit …") does not move - the SAME object comes back.
  for (let t = 2000; t <= 60000; t += 10000) {
    const next = track(rec, "mismatch:max_sell_power", t);
    assert.strictEqual(next, rec, "an unchanged state never re-stamps");
  }
  // a state CHANGE re-stamps once
  const changed = track(rec, "ok", 70000);
  assert.strictEqual(changed.key, "ok");
  assert.strictEqual(changed.at, 70000);
});

test("status: the hero mismatch is a short pointer, not the card's full paragraph", () => {
  const d = statusFor({ ...HEALTHY, control: {
    registers: [{ role: "max_sell_power", match: false, addr: 143 }],
    all_match: false, possible_conflict: true, mismatch_roles: ["max_sell_power"],
    conflict_reason: "Der Wechselrichter hält den geschriebenen Sollwert nicht (max_sell_power). Möglicher Konflikt: die eigene Smart-Steuerung des Wechselrichters oder ein zweites EMS könnte gegensteuern - VoltPilot muss der einzige Controller sein."
  } });
  assert.strictEqual(d.tone, "warn");
  assert.match(d.cause, /max_sell_power/, "the cause NAMES the register that is not held");
  assert.match(d.cause, /Steuerung & Bestätigung/, "and points at the ONE full explanation");
  assert.ok(!/einzige Controller/.test(d.cause), "the full conflict paragraph lives on the card only");
});

test("control: an uncertified device WITH calibration evidence keeps its table", () => {
  const d = controlFor({
    inverter: { configured: true }, control_certified: false, control_enabled: true,
    control: { all_match: true, source: "calibration", registers: [{ role: "battery_power", match: true, addr: 1109 }] }
  });
  assert.strictEqual(d.calibrating, true);
  assert.strictEqual(d.showTable, true);
});

/* ================= commissioning.js: the guided flow ================= */

function stepsFor(state, sourceCount) {
  return load(["commissioning.js"]).VPCommissioning.derive(state, sourceCount || 0, NOW);
}

test("commissioning: a fresh device out of the box couples FIRST", () => {
  // Exactly what /api/state reports on a device that has just booted: nothing
  // configured, nothing delivered - and the reference already in the envelope.
  const res = stepsFor({
    pairing_state: "warte_auf_beanspruchung",
    cloud_connected: false,
    inverter: null,
    inverter_link: "",
    ref: "edge-k7m2xq3"
  });
  assert.strictEqual(res.steps.length, 3);
  const [portal, geraete, mess] = res.steps;

  assert.strictEqual(portal.key, "portal");
  assert.strictEqual(portal.title, "Mit dem Portal koppeln");
  assert.strictEqual(portal.state, "active", "coupling is never locked");
  assert.match(portal.cause, /noch keiner Anlage zugeordnet/);
  assert.match(geraete.cause, /Nach der Kopplung legen Sie die Geräte im VoltPilot-Portal an/,
    "after coupling, the portal does the rest");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(portal.action)),
    { label: "Zur Kopplung", href: "#portal", ghost: false });

  assert.strictEqual(geraete.key, "geraete");
  assert.strictEqual(geraete.title, "Geräte einrichten");
  assert.strictEqual(geraete.state, "todo");
  assert.match(geraete.cause, /Kein Gerät muss vorher verbunden sein/);
  assert.ok(geraete.action && geraete.action.href === "#anlage" && geraete.action.ghost,
    "local setup stays available, but it is not the lead");

  assert.strictEqual(mess.state, "todo");
  assert.strictEqual(res.doneCount, 0);
  assert.strictEqual(res.activeNum, 1);
  assert.strictEqual(res.allDone, false);
  for (const st of res.steps) {
    assert.doesNotMatch(st.title + st.detail + st.cause, /Wechselrichter verbinden|Erst den Wechselrichter|gesperrt/,
      `${st.key}: no device type is a prerequisite`);
  }
});

test("commissioning: the progress counter names the OPEN step, not done+1", () => {
  // Inverter + measurements fine, only the portal coupling is missing: two of
  // three are done, but the step the operator must act on is 1.
  const res = stepsFor({
    pairing_state: "warte_auf_beanspruchung", cloud_connected: false,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(6)
  }, 2);
  assert.strictEqual(res.doneCount, 2);
  assert.strictEqual(res.activeNum, 1, "'Schritt 3 von 3' while step 1 is open would be a lie");
  assert.strictEqual(res.allDone, false);
});

test("commissioning: a fully configured, running plant is all done and recedes", () => {
  const res = stepsFor({
    pairing_state: "verbunden",
    cloud_connected: true,
    inverter: { configured: true, label: "Deye SUN-30K" },
    inverter_link: "up",
    last_telemetry: iso(4)
  }, 3);
  const [portal, geraete, mess] = res.steps;

  assert.strictEqual(portal.state, "done");
  assert.strictEqual(geraete.state, "done");
  assert.ok(geraete.detail.includes("Deye SUN-30K"), geraete.detail);
  assert.ok(geraete.detail.includes("3 weitere Quellen"), geraete.detail);
  assert.strictEqual(mess.state, "done");

  assert.strictEqual(res.doneCount, 3);
  assert.strictEqual(res.activeNum, null);
  assert.strictEqual(res.allDone, true, "all three done -> the block recedes");
  for (const s of res.steps) {
    assert.strictEqual(s.cause, "", `${s.key}: a done step must not nag`);
  }
});

test("commissioning: any device completes step 2 - none is a prerequisite", () => {
  const coupled = { pairing_state: "verbunden", cloud_connected: true };
  // A single inverter needs no further source.
  assert.strictEqual(stepsFor({ ...coupled, inverter: { configured: true, label: "Fronius Eco" },
    last_telemetry: iso(10) }, 0).allDone, true);
  // A meter-only plant (a further source, no inverter) is set up and done.
  const meter = stepsFor({ ...coupled, last_telemetry: iso(10) }, 1);
  assert.strictEqual(meter.steps[1].state, "done");
  assert.strictEqual(meter.steps[1].detail, "1 weitere Quelle.");
  assert.strictEqual(meter.allDone, true);
  // Coupled, nothing set up: step 2 points to the portal, the box offers it too.
  const empty = stepsFor(coupled, 0);
  assert.strictEqual(empty.steps[1].state, "active");
  assert.match(empty.steps[1].cause, /im VoltPilot-Portal an/);
  assert.strictEqual(empty.activeNum, 2);
});

test("commissioning: the honest in-between states name their cause", () => {
  // Inverter configured but silent -> the coupling is still open (step 1) and
  // step 3 says why no value comes. Nothing is locked.
  const silent = stepsFor({
    pairing_state: "warte_auf_beanspruchung", cloud_connected: false,
    inverter: { configured: true, label: "Deye SUN-30K" }, inverter_link: "down"
  });
  assert.strictEqual(silent.steps[0].state, "active");
  assert.strictEqual(silent.steps[1].state, "done");
  assert.strictEqual(silent.steps[2].state, "active");
  assert.ok(silent.steps[2].cause.includes("antwortet nicht"), silent.steps[2].cause);

  // Claimed, delivering, but the data went stale -> step 3 is BLOCKED and says
  // how long ago the last value came.
  const stale = stepsFor({
    pairing_state: "verbunden", cloud_connected: true,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(3 * 3600)
  }, 1);
  assert.strictEqual(stale.steps[2].state, "blocked");
  assert.ok(stale.steps[2].cause.includes("Stunden"), stale.steps[2].cause);
  assert.strictEqual(stale.allDone, false);

  // Claimed but the cloud link dropped -> step 1 is active with the reason,
  // never a silent green tick.
  const offline = stepsFor({
    pairing_state: "cloud_getrennt", cloud_connected: false,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(5)
  }, 1);
  assert.strictEqual(offline.steps[0].state, "active");
  assert.ok(offline.steps[0].cause.length > 20);

  // Removed in the portal: the coupling step re-opens, whatever is connected.
  const removed = stepsFor({ pairing_state: "geraet_entfernt", cloud_connected: false }, 0);
  assert.strictEqual(removed.steps[0].state, "active");
  assert.strictEqual(removed.steps[0].detail, "Referenz-ID im Portal eintragen.");
});

/* ============ groups.js: the four Einrichten accordion groups ============ */

function groupsApi() {
  return load(["groups.js"]).VPGroups;
}

// The steady state of a fully commissioned, healthy plant - what the reworked
// page must render as exactly four QUIET rows.
const G_STATE = {
  server_now_ms: NOW,
  pairing_state: "verbunden",
  cloud_connected: true,
  inverter: { configured: true, label: "Deye SUN-30K" },
  inverter_connected: true,
  last_telemetry: iso(5),
  control_certified: true,
  control_enabled: true,
  control: { all_match: true, registers: [{ role: "battery_power", match: true, addr: 1109 }], source: "schedule" },
  curtail_units: [{ source_id: "u1", certified: false }],
  mode: "fahrplan"
};
const G_SOURCES = [
  { id: "s1", role: "pv-generation", label: "Fronius Anlage", capacity_kwp: 40 },
  { id: "s2", role: "pv-generation", label: "Fronius WR 2", capacity_kwp: 30 }
];
const G_OK = { s1: "ok", s2: "ok" };

test("groups: a healthy plant is four quiet rows - nothing auto-opens", () => {
  const G = groupsApi();

  const anlage = G.anlageSummary(G_STATE, G_SOURCES, G_OK, NOW);
  assert.strictEqual(anlage.tone, "ok");
  assert.match(anlage.text, /Deye SUN-30K/);
  assert.match(anlage.text, /2 Erzeuger/);
  assert.match(anlage.text, /70 kWp/);
  assert.match(anlage.text, /alle liefern/);
  assert.strictEqual(anlage.problemKey, null);

  const st = G.steuerungSummary(G_STATE);
  assert.strictEqual(st.text, "Batterie freigegeben · Abregelung nicht freigegeben");
  assert.strictEqual(st.problemKey, null);

  const dfOff = G.datenfreigabeSummary({ enabled: false }, "192.168.0.10");
  assert.strictEqual(dfOff.text, "Aus");
  assert.strictEqual(dfOff.tone, "off");
  const dfOn = G.datenfreigabeSummary({ enabled: true, running: true, advertise_port: 502 }, "192.168.0.10");
  assert.strictEqual(dfOn.text, "An · 192.168.0.10:502 · nur Lesen");
  assert.strictEqual(dfOn.tone, "ok");
  assert.strictEqual(dfOn.problemKey, null);

  const adv = G.erweitertSummary();
  assert.match(adv.text, /Daten löschen/);
  assert.strictEqual(adv.problemKey, null);

  // No problem key anywhere -> no group opens itself. Healthy = all closed.
  for (const sum of [anlage, st, dfOn, adv]) {
    assert.strictEqual(G.shouldAutoOpen(null, sum.problemKey), false);
  }
});

/* ---- Eigene Geräte (Einheitsmodell Stufe 3/4, Befund L5) ----
   Die Geräte, die der KUNDE im Portal selbst angelegt hat. Der Applier
   überspringt sie bewusst (ihr Leseplan reist als generierter Flow), sie
   standen deshalb bis hierher NIRGENDS auf :8484. */

const G_CUSTOM = {
  id: "9d4b6032",
  label: "Zisterne",
  communication: "modbus_baukasten",
  host: "192.168.210.77",
  port: 502,
  unit_id: 3,
  channels: [{ channel: "fuellstand_pct", label: "Füllstand Zisterne", unit: "%" }]
};

test("groups: ein eigenes Gerät nennt Weg, Adresse und seine eigenen Kanäle", () => {
  const G = groupsApi();
  const row = G.eigenesGeraetRow(G_CUSTOM);
  assert.strictEqual(row.name, "Zisterne");
  assert.match(row.meta, /^Selbstbau \(Modbus\)/);
  assert.match(row.meta, /192\.168\.210\.77:502 · Unit 3/);
  // Der Kunde hat den Kanal selbst benannt - die Zeile zeigt SEINEN Namen.
  assert.match(row.meta, /Füllstand Zisterne \(%\)/);
  assert.ok(!/schaltbar/.test(row.meta), "ein Nur-Messen-Gerät ist nicht schaltbar");

  // Ein freigegebenes Schaltgerät sagt es - und bietet trotzdem keinen Schalter.
  const sw = G.eigenesGeraetRow({ ...G_CUSTOM, switchable: true });
  assert.match(sw.meta, /schaltbar \(im Portal freigegeben\)/);

  assert.strictEqual(G.eigenNote([G_CUSTOM]), "· 1 eigenes Gerät");
  assert.strictEqual(G.eigenNote([G_CUSTOM, G_CUSTOM]), "· 2 eigene Geräte");
  assert.strictEqual(G.eigenNote([]), "· 0 eigene Geräte");
});

test("groups: ohne Messwert sagt die Pille den MECHANISMUS, nie ein Warten, das niemand tut", () => {
  const G = groupsApi();
  // Die Box POLLT ein Selbstbau-Gerät nicht selbst - "Wartet auf erste Daten"
  // (der Satz jeder Quelle) wäre eine Aussage über ein Warten, das hier
  // niemand tut.
  for (const health of ["never", "", undefined]) {
    const row = G.eigenesGeraetRow({ ...G_CUSTOM, health });
    assert.strictEqual(row.pill.label, G.EIGEN_GELESEN_VON_REGEL);
    assert.strictEqual(row.pill.pill, "off");
  }
  assert.strictEqual(G.eigenesGeraetRow({ ...G_CUSTOM, health: "ok" }).pill.label, "Liefert Daten");
  assert.strictEqual(G.eigenesGeraetRow({ ...G_CUSTOM, health: "stale" }).pill.label, "Keine aktuellen Daten");
  assert.strictEqual(G.eigenesGeraetRow({ ...G_CUSTOM, health: "stale" }).pill.pill, "warn");
});

test("groups: eine Adresse wird NIE erfunden - und ein namenloses Gerät bleibt sichtbar", () => {
  const G = groupsApi();
  assert.strictEqual(G.eigenAdresse({}), "");
  assert.strictEqual(G.eigenAdresse({ host: "10.0.0.9" }), "10.0.0.9");
  assert.strictEqual(G.eigenAdresse({ host: "10.0.0.9", port: 1502 }), "10.0.0.9:1502");

  const ohne = G.eigenesGeraetRow({ id: "abc", channels: [] });
  assert.strictEqual(ohne.meta, "Selbstbau (Modbus)", "keine Adresse, keine Behauptung");
  assert.strictEqual(ohne.name, "abc", "ohne Namen führt die Kennung - nie eine leere Zeile");
});

test("groups: die Kopfzeile ZÄHLT eigene Geräte, lässt sie aber aus dem Liefer-Urteil", () => {
  const G = groupsApi();
  // Sie stehen im Kopf …
  const sum = G.anlageSummary(G_STATE, G_SOURCES, G_OK, NOW, [G_CUSTOM]);
  assert.match(sum.text, /1 eigenes Gerät/);
  // … und sie färben die Gruppe NICHT: die Box liest sie nicht selbst, ein
  // fehlender Messwert ist hier kein Wartezustand der Anlage.
  assert.strictEqual(sum.tone, "ok");
  assert.match(sum.text, /alle liefern/);
  assert.strictEqual(sum.problemKey, null);

  // Ohne eigene Geräte (und für eine ÄLTERE Box, die das Feld gar nicht
  // liefert) ist die Kopfzeile zeichengleich wie vorher.
  const vorher = G.anlageSummary(G_STATE, G_SOURCES, G_OK, NOW);
  assert.strictEqual(G.anlageSummary(G_STATE, G_SOURCES, G_OK, NOW, []).text, vorher.text);
  assert.ok(!/eigene?s? Gerät/.test(vorher.text), vorher.text);
});

test("groups: die Adresse einer Anlagensteuerung ist kein Erzeuger und wartet auf nichts (EZ-21)", () => {
  const G = groupsApi();
  const steuerung = { id: "src-2hv35pcn", role: "plant-controller", label: "Anlagensteuerung", capacity_kwp: 0 };
  // Sie liefert nie über die Quellen-Lesung (ihr Bild liest der Messplan), ihr Status bleibt also "pending".
  const sum = G.anlageSummary(G_STATE, G_SOURCES.concat([steuerung]), { ...G_OK, "src-2hv35pcn": "pending" }, NOW);
  assert.strictEqual(sum.text, G.anlageSummary(G_STATE, G_SOURCES, G_OK, NOW).text);
  assert.strictEqual(sum.tone, "ok");
  assert.match(sum.text, /2 Erzeuger/);
});

test("groups: a source that stops delivering turns Anlage amber and opens it ONCE", () => {
  const G = groupsApi();
  const warn = G.anlageSummary(G_STATE, G_SOURCES, { s1: "ok", s2: "warn" }, NOW);
  assert.strictEqual(warn.tone, "warn");
  assert.match(warn.text, /Fronius WR 2: keine aktuellen Daten/);
  assert.ok(warn.problemKey, "a stopped source is a problem the group must open for");

  // The problem appears -> open. The SAME standing problem re-derived on every
  // poll tick never re-opens a group the operator closed; a DIFFERENT one does.
  assert.strictEqual(G.shouldAutoOpen(null, warn.problemKey), true);
  assert.strictEqual(G.shouldAutoOpen(warn.problemKey, warn.problemKey), false);
  const other = G.anlageSummary(G_STATE, G_SOURCES, { s1: "warn", s2: "ok" }, NOW);
  assert.strictEqual(G.shouldAutoOpen(warn.problemKey, other.problemKey), true);

  // A stale PRIMARY inverter is a problem too.
  const staleInv = G.anlageSummary({ ...G_STATE, last_telemetry: iso(600) }, [], {}, NOW);
  assert.strictEqual(staleInv.tone, "warn");
  assert.ok(staleInv.problemKey);
});

test("groups: die Anlage-Zeile verlangt keinen Wechselrichter - jedes Gerät zählt", () => {
  const G = groupsApi();
  const leer = { server_now_ms: NOW, pairing_state: "warte_auf_beanspruchung" };
  const nichts = G.anlageSummary(leer, [], {}, NOW);
  assert.strictEqual(nichts.text, "Noch kein Gerät eingerichtet");
  assert.strictEqual(nichts.tone, "off");
  assert.strictEqual(nichts.problemKey, null);

  // Nur ein Netz-Zähler, kein Wechselrichter: die Zeile nennt ihn und urteilt
  // über seine Lieferung.
  const zaehler = [{ id: "z1", role: "grid-meter", label: "Netz-Zähler" }];
  const nurZaehler = G.anlageSummary(leer, zaehler, { z1: "ok" }, NOW);
  assert.strictEqual(nurZaehler.text, "Netz-Zähler · alle liefern");
  assert.strictEqual(nurZaehler.tone, "ok");

  // Ein Ladepark: die Säulen werden genannt, geurteilt wird in ihrer Gruppe.
  const park = G.anlageSummary({ ...leer, ocpp: { chargers: [{ id: "s1" }, { id: "s2" }] } }, [], {}, NOW);
  assert.strictEqual(park.text, "2 Ladesäulen");
  assert.strictEqual(park.tone, "off");

  // Die Steuerung ohne Wechselrichter: eine Tatsache, keine Aufforderung.
  assert.doesNotMatch(G.steuerungSummary(leer).text, /Zuerst/);
});

test("groups: waiting for first data is calm - never an alarm, never auto-open", () => {
  const G = groupsApi();
  const pending = G.anlageSummary(G_STATE, G_SOURCES, { s1: "ok", s2: "pending" }, NOW);
  assert.strictEqual(pending.tone, "off");
  assert.match(pending.text, /wartet auf Daten/);
  assert.strictEqual(pending.problemKey, null);

  // Nothing configured yet: the guided flow leads the page; the group stays a
  // quiet pointer instead of a second nagging voice.
  const unconfigured = G.anlageSummary({ inverter: null }, [], {}, NOW);
  assert.strictEqual(unconfigured.tone, "off");
  assert.strictEqual(unconfigured.problemKey, null);
});

test("groups: the Steuerung row carries release facts + dot - the warning message lives ONCE, on the card, with its seit stamp", () => {
  const G = groupsApi();
  const mismatch = {
    ...G_STATE,
    control: {
      all_match: false, source: "schedule", possible_conflict: true,
      mismatch_roles: ["max_sell_power"],
      registers: [{ role: "max_sell_power", match: false, addr: 143 }]
    }
  };
  const sum = G.steuerungSummary(mismatch);
  assert.strictEqual(sum.tone, "warn");
  assert.match(sum.problemKey, /^mismatch:max_sell_power$/);
  // The row must NOT duplicate the warning paragraph (one message, one place).
  assert.ok(!/Sollwert|Abweichung|Konflikt/.test(sum.text), sum.text);
  assert.match(sum.text, /Batterie freigegeben/);

  // The ONE message: control.js's derived card text, stamped stable by
  // trackStateSince ("Zustand seit HH:MM") - pinned in the control tests above.
  const VPC = load(["control.js"]).VPControl;
  const card = VPC.deriveState(mismatch);
  assert.ok(card.text.length > 40, "the card carries the full reason");
  assert.strictEqual(card.stateKey, "mismatch:max_sell_power");
  const rec = VPC.trackStateSince(null, card.stateKey, 1000);
  assert.strictEqual(VPC.trackStateSince(rec, card.stateKey, 99999), rec,
    "the seit stamp holds while the state holds");

  // A blocked plan opens the group; the reason itself stays on the card.
  const blocked = G.steuerungSummary({ ...G_STATE, control: { blocked: true, reason: "Nennleistung unbekannt." } });
  assert.match(blocked.problemKey, /^blocked:/);
  assert.ok(!blocked.text.includes("Nennleistung"), "the reason renders on the card, not the row");

  // Non-release is a NORMAL state (read-only sites): quiet, never auto-open.
  const readOnly = G.steuerungSummary({ ...G_STATE, control_certified: false, control: null });
  assert.strictEqual(readOnly.text, "Batterie nicht freigegeben · Abregelung nicht freigegeben");
  assert.strictEqual(readOnly.problemKey, null);

  // A running calibration is named (the operator armed it deliberately).
  const cal = G.steuerungSummary({ ...G_STATE, mode: "kalibrierung" });
  assert.match(cal.text, /Kalibrierung läuft/);
});

test("groups: a curtailment override/blocked unit opens Steuerung", () => {
  const G = groupsApi();
  const override = G.steuerungSummary({
    ...G_STATE,
    curtail_units: [{ source_id: "u1", certified: true, possible_override: true }]
  });
  assert.strictEqual(override.tone, "warn");
  assert.match(override.problemKey, /^curtail-override:/);
  assert.match(override.text, /Abregelung freigegeben/);
});

test("groups: only a mirror ERROR opens Datenfreigabe", () => {
  const G = groupsApi();
  const err = G.datenfreigabeSummary({ enabled: true, error: "listen tcp :1502: in use" }, "10.0.0.5");
  assert.strictEqual(err.tone, "warn");
  assert.ok(err.problemKey);
  const starting = G.datenfreigabeSummary({ enabled: true, running: false }, "10.0.0.5");
  assert.strictEqual(starting.problemKey, null, "a transient start is not an alarm");
});

test("groups: legacy deep-link anchors map into their owning group", () => {
  const G = groupsApi();
  assert.strictEqual(G.groupForAnchor("wechselrichter"), "anlage");
  assert.strictEqual(G.groupForAnchor("quellen"), "anlage");
  assert.strictEqual(G.groupForAnchor("steuerung"), "steuerung");
  assert.strictEqual(G.groupForAnchor("datenfreigabe"), "datenfreigabe");
  assert.strictEqual(G.groupForAnchor("messwerte"), "erweitert");
  assert.strictEqual(G.groupForAnchor("portal"), null, "the pairing block is not inside the accordion");
});

/* ====== control.js: netzseitiger Drossel-Slot - Regelseite und Netz-Sollwert ====== */

test("control: the control-side register names its side, not a bare number", () => {
  const C = load(["control.js"]).VPControl;
  const side = (raw) => C.fmtCell({ role: "power_control_mode", commanded_raw: raw, actual_raw: raw }, "commanded_kw");
  assert.strictEqual(side(2), "netzseitig (2)");
  assert.strictEqual(side(1), "batterieseitig (1)");
  assert.strictEqual(side(0), "AC-seitig (0)");
  assert.strictEqual(C.ROLE_LABEL.power_control_mode, "Regelseite");
  assert.strictEqual(C.ROLE_LABEL.grid_power, "Netz-Sollwert");
  // The readback column speaks the same words - a deviation must be legible.
  assert.strictEqual(
    C.fmtCell({ role: "power_control_mode", commanded_raw: 2, actual_raw: 1 }, "actual_kw"),
    "batterieseitig (1)");
});

test("control: an unknown or unanswered enum value is never given a guessed word", () => {
  const C = load(["control.js"]).VPControl;
  assert.strictEqual(
    C.fmtCell({ role: "power_control_mode", commanded_raw: 65535, actual_raw: 65535 }, "commanded_kw"),
    "65535", "the 0xFFFF incident value stays a number");
  assert.strictEqual(
    C.fmtCell({ role: "power_control_mode", commanded_raw: 2, actual_raw: null }, "actual_kw"),
    "–", "no answer is not a side");
  // A flag register without words is untouched; a power register keeps its kW.
  assert.strictEqual(C.fmtCell({ role: "remote_mode", commanded_raw: 1 }, "commanded_kw"), "1");
  assert.strictEqual(
    C.fmtCell({ role: "grid_power", commanded_kw: 0, commanded_raw: 0 }, "commanded_kw"),
    "0,0 kW (0)");
});

test("control: in a grid-side slot the now tile shows the Netz-Sollwert under its name", () => {
  const C = load(["control.js"]).VPControl;
  const grid = { registers: [
    { role: "remote_mode", commanded_raw: 1 },
    { role: "power_control_mode", commanded_raw: 2 },
    { role: "grid_power", commanded_kw: -30, commanded_raw: 64536 },
  ] };
  const g = C.nowSetpoint(grid, false);
  assert.strictEqual(g.label, "Netz-Sollwert");
  assert.strictEqual(g.kw, -30);
  // Zero export is a real setpoint, not "nothing commanded".
  const zero = C.nowSetpoint({ registers: [{ role: "grid_power", commanded_kw: 0, commanded_raw: 0 }] }, false);
  assert.strictEqual(zero.kw, 0);
  assert.strictEqual(zero.label, "Netz-Sollwert");
});

test("control: the battery-side now tile is unchanged", () => {
  const C = load(["control.js"]).VPControl;
  const batt = { registers: [{ role: "battery_power", commanded_kw: -4, commanded_raw: 4000 }] };
  assert.strictEqual(C.nowSetpoint(batt, false).label, "Fahrplan-Sollwert");
  assert.strictEqual(C.nowSetpoint(batt, false).kw, -4);
  assert.strictEqual(C.nowSetpoint(batt, true).label, "Kalibrier-Sollwert");
  // No setpoint register at all: the label stays, the value is absent (never 0).
  const none = C.nowSetpoint({ registers: [{ role: "remote_mode", commanded_raw: 1 }] }, false);
  assert.strictEqual(none.label, "Fahrplan-Sollwert");
  assert.strictEqual(none.kw, null);
});

/* ============ control.js: PV curtailment (Fronius) state layer ============ */

function curtailFor(state) {
  return load(["control.js"]).VPControl.deriveCurtail(state);
}

test("curtail: no units -> section absent (older build / no Fronius sources)", () => {
  assert.strictEqual(curtailFor({}), null);
  assert.strictEqual(curtailFor({ curtail_units: [] }), null);
});

test("curtail: observed-only units state the honesty sentence (planned is not executed)", () => {
  const d = curtailFor({
    curtail_units: [{ source_id: "src-1", unit_key: "k1", applied: false, mode: "apply", certified: false }]
  });
  assert.strictEqual(d.tone, "muted");
  assert.match(d.title, /noch nicht freigegeben/);
  assert.match(d.text, /NICHT ausgeführt/);
});

test("curtail: an applied + confirmed cap reads as active curtailment with the summed kW", () => {
  const d = curtailFor({
    curtail_units: [
      { source_id: "a", unit_key: "k1", applied: true, mode: "apply", cap_kw: 8.2, all_match: true },
      { source_id: "b", unit_key: "k2", applied: true, mode: "apply", cap_kw: 9.8, all_match: true }
    ]
  });
  assert.strictEqual(d.tone, "ok");
  assert.match(d.title, /begrenzt die PV-Einspeisung/);
  assert.match(d.text, /18,0\s*kW/);
});

test("curtail: a possible override names the CAUSE in normal mode and wins over everything", () => {
  const d = curtailFor({
    curtail_units: [
      { source_id: "a", unit_key: "k1", applied: true, mode: "apply", cap_kw: 8, all_match: true },
      {
        source_id: "b", unit_key: "k2", applied: true, mode: "apply", cap_kw: 9, all_match: true,
        possible_override: true, enforcement_status: "possible_override",
        override_reason: "Der Wechselrichter liefert 20 kW trotz Begrenzung auf 9 kW."
      }
    ]
  });
  assert.strictEqual(d.tone, "warn");
  assert.match(d.title, /Override/);
  assert.match(d.text, /trotz Begrenzung/);
});

test("curtail: released units read calm, a blocked unit surfaces its reason", () => {
  const rel = curtailFor({
    curtail_units: [{ source_id: "a", unit_key: "k1", applied: true, mode: "release", all_match: true }]
  });
  assert.strictEqual(rel.tone, "muted");
  assert.match(rel.title, /Keine PV-Begrenzung aktiv/);

  const blocked = curtailFor({
    curtail_units: [{ source_id: "a", unit_key: "k1", blocked: true, reason: "Gateway nicht erreichbar" }]
  });
  assert.strictEqual(blocked.tone, "warn");
  assert.match(blocked.text, /Gateway nicht erreichbar/);
});

/* ====== control.js: dynamische Einspeisebegrenzung (Waechter-Zustand) ====== */
//
// Die Saetze schreibt der KERN (guards.ExportLimiter) - hier wird geprueft,
// dass die Oberflaeche sie durchreicht statt sie neu zu erfinden, und dass der
// eine Satz, auf den es sicherheitskritisch ankommt ("erreicht kein Geraet"),
// laut wird statt hinter einer ruhigen Abregel-Zeile zu verschwinden.

function exportGuardFor(state) {
  return load(["control.js"]).VPControl.deriveExportGuard(state);
}

const GUARD_LIMITING = {
  limit_kw: 30,
  state: "regelt",
  reason: "Die Erzeuger sind auf 22,4 kW begrenzt, damit die Einspeisegrenze von 30,0 kW " +
    "am Netzverknuepfungspunkt eingehalten wird (aktuell 29,4 kW Einspeisung bei 22,4 kW Erzeugung).",
  cap_kw: 22.4,
  limiting: true,
  effective: true
};

test("Einspeise-Waechter: ohne Grenze gibt es keine Aussage", () => {
  assert.strictEqual(exportGuardFor({}), null);
  assert.strictEqual(exportGuardFor({ export_guard: {} }), null);
});

test("Einspeise-Waechter: der Grund des Kerns wird VERBATIM durchgereicht", () => {
  const d = exportGuardFor({ export_guard: GUARD_LIMITING });
  assert.strictEqual(d.tone, "ok");
  assert.ok(d.text.includes(GUARD_LIMITING.reason), "der Satz des Kerns muss unveraendert erscheinen");
  assert.match(d.text, /Einspeisegrenze 30,0 kW/);
});

test("Einspeise-Waechter (K6): ohne geraeteseitigen Rueckhalt ist die Grenze eine WARNUNG", () => {
  const backstop = "Die Einspeisegrenze von 30,0 kW hält nur die Box: fällt sie aus, geben die " +
    "abgeregelten Wechselrichter nach ihrer Rückfallzeit (Fronius: 60 s) die volle Leistung frei.";
  const d = exportGuardFor({ export_guard: { ...GUARD_LIMITING, backstop, backstop_covered: false,
    cascade: "aussen", cascade_text: "Der Speicher nimmt nichts mehr auf." } });
  assert.strictEqual(d.tone, "warn");
  assert.strictEqual(d.backstopMissing, true);
  assert.ok(d.text.includes(backstop), "der Rueckhalt-Satz des Kerns muss unveraendert erscheinen");
  assert.ok(d.text.includes("Der Speicher nimmt nichts mehr auf."));
  const covered = exportGuardFor({ export_guard: { ...GUARD_LIMITING, backstop: "gemeldet.", backstop_covered: true } });
  assert.strictEqual(covered.tone, "ok");
  assert.ok(!covered.text.includes("gemeldet."), "ein gedeckter Rueckhalt ist keine Zeile wert");
});

test("Einspeise-Waechter: blind ist eine WARNUNG, nie ein ruhiger Zustand", () => {
  const d = exportGuardFor({
    export_guard: {
      limit_kw: 30, state: "zieht_zusammen", blind: true, effective: true, cap_kw: 18,
      reason: "Seit 3 min keine Messung am Netzverknuepfungspunkt - die Begrenzung wird " +
        "schrittweise auf die sichere Kappe von 30,0 kW zusammengezogen (aktuell 18,0 kW)."
    }
  });
  assert.strictEqual(d.tone, "warn");
  assert.match(d.text, /keine Messung/);
});

test("Einspeise-Waechter: ohne erreichbares Geraet ist er NICHT wirksam - und sagt es", () => {
  const d = exportGuardFor({
    export_guard: Object.assign({}, GUARD_LIMITING, {
      effective: false,
      reach: "Kein Wechselrichter ist für die Abregelung freigegeben (0 von 2) - die " +
        "Einspeisegrenze wird berechnet, aber an KEIN Gerät geschrieben. Sie ist damit nicht wirksam."
    })
  });
  assert.strictEqual(d.tone, "warn");
  assert.match(d.title, /NICHT wirksam/);
  assert.match(d.text, /an KEIN Gerät geschrieben/);
});

/* == control.js: die Grenze IM GERAET („Grenzen & Waechter" Stufe 0) == */
//
// Eine fremde Wahrheit im Wechselrichter des Kunden: die Box LIEST sein
// Register (0x00E7 auf hybrid_3p) und schreibt es nie. In Herzogau hielt der
// Deye 33,0 kW, waehrend im Portal 70 kW hinterlegt waren - zwei
// Untersuchungsrunden lang unsichtbar, weil niemand nachsah.

function deviceLimitFor(state) {
  return load(["control.js"]).VPControl.deriveDeviceExportLimit(state);
}

const DEVICE_LIMIT = { limit_kw: 33, register: "0x00e7", read_at: "2026-08-17T04:12:00Z" };

test("Geraete-Grenze: ohne gemeldeten Wert gibt es keine Aussage", () => {
  assert.strictEqual(deviceLimitFor({}), null);
  assert.strictEqual(deviceLimitFor({ device_export_limit: {} }), null);
  // Auch ein Register ohne Zahl behauptet nichts.
  assert.strictEqual(deviceLimitFor({ device_export_limit: { register: "0x00e7" } }), null);
});

test("Geraete-Grenze: der Herzogau-Wert wird als SATZ gerendert, das Register als Beleg", () => {
  const d = deviceLimitFor({ device_export_limit: DEVICE_LIMIT });
  assert.match(d.text, /begrenzt die Einspeisung am Netzpunkt auf 33,0 kW/);
  assert.strictEqual(d.register, "0x00e7");
  assert.strictEqual(d.limitKw, 33);
});

test("Geraete-Grenze: 0 kW ist ein WERT, keine Luecke", () => {
  const d = deviceLimitFor({ device_export_limit: { limit_kw: 0, register: "0x00e7" } });
  assert.ok(d, "0 kW heisst 'darf gar nicht einspeisen' und muss stehen");
  assert.match(d.text, /auf 0,0 kW/);
});

test("Geraete-Grenze: sie ERSCHEINT, auch ohne Waechter und ohne Abregel-Einheit", () => {
  // Genau die Konstellation eines Deye-Standorts ohne Fronius: der Waechter
  // schweigt (keine Grenze hinterlegt), die Karte gaebe es sonst nicht - und
  // die Grenze im Geraet ist dann DIE Aussage, nicht eine Nebenzeile.
  const alone = curtailFor({ device_export_limit: DEVICE_LIMIT });
  assert.ok(alone, "ohne die Karte waere die Grenze unsichtbar");
  assert.match(alone.text, /auf 33,0 kW/);
  assert.strictEqual(alone.units.length, 0);
  assert.strictEqual(alone.deviceLimit, null, "sie steht als Kartensatz, nicht doppelt darunter");
});

test("Geraete-Grenze: neben dem Waechter steht sie als eigene Zeile", () => {
  const both = curtailFor({
    export_guard: GUARD_LIMITING,
    device_export_limit: DEVICE_LIMIT
  });
  assert.ok(both.exportGuard, "der Waechter traegt weiter die Kartenaussage");
  assert.ok(both.deviceLimit, "die Grenze im Geraet steht daneben");
  assert.match(both.deviceLimit.text, /auf 33,0 kW/);
});

test("Geraete-Grenze: ohne beides bleibt die Karte verborgen (byte-gleiche Seite)", () => {
  assert.strictEqual(curtailFor({}), null);
});

test("Einspeise-Waechter: eine unwirksame Wache ueberstimmt eine ruhige Abregel-Zeile", () => {
  // Ohne Einheiten gaebe es die Karte gar nicht - MIT Grenze existiert sie
  // genau dafuer, das zu sagen.
  const alone = curtailFor({
    export_guard: Object.assign({}, GUARD_LIMITING, {
      effective: false,
      reach: "Für diese Anlage ist kein abregelbarer Wechselrichter eingerichtet - die " +
        "Einspeisegrenze wird berechnet, aber an KEIN Gerät geschrieben. Sie ist damit nicht wirksam."
    })
  });
  assert.strictEqual(alone.tone, "warn");
  assert.match(alone.text, /kein abregelbarer Wechselrichter/);
  assert.strictEqual(alone.units.length, 0);

  // Mit Einheiten bleibt der Abregel-Satz die Ueberschrift, aber der Ton kippt
  // auf Warnung und die Wachen-Zeile reist mit.
  const withUnits = curtailFor({
    curtail_units: [{ source_id: "a", unit_key: "k1", applied: true, mode: "release", all_match: true }],
    export_guard: Object.assign({}, GUARD_LIMITING, {
      effective: false, reach: "Die Wechselrichter-Steuerung ist ausgeschaltet (Not-Aus)."
    })
  });
  assert.strictEqual(withUnits.tone, "warn");
  assert.match(withUnits.title, /Keine PV-Begrenzung aktiv/);
  assert.ok(withUnits.exportGuard, "die Wachen-Zeile muss neben der Abregel-Zeile stehen");
  assert.match(withUnits.exportGuard.text, /Not-Aus/);
});

test("Einspeise-Waechter: eine wirksame Wache aendert den Abregel-Ton NICHT", () => {
  const d = curtailFor({
    curtail_units: [{ source_id: "a", unit_key: "k1", applied: true, mode: "apply", cap_kw: 8, all_match: true }],
    export_guard: GUARD_LIMITING
  });
  assert.strictEqual(d.tone, "ok");
  assert.ok(d.exportGuard);
});

/* ============ consequences.js: die Nebenwirkungs-Regel (E3) ============ */
//
// Die Regel: eine Aktion, die ANDERSWO einen freigegebenen/bestätigten/
// aufgezeichneten Zustand entwertet, nennt diese Folge VORHER. Getestet wird
// deshalb beides - dass die Folge genannt wird, UND dass ohne Folge kein
// Dialog entsteht (ein Dialog ohne Wirkung wäre Lärm, einer mit erfundener
// Wirkung eine Lüge).

function consequences() {
  return load(["consequences.js"]).VPConsequences;
}

// Der Zustand eines freigegebenen, frisch bewiesenen Wechselrichters -
// genau die Lage, in der die Korrektur am meisten wegnimmt.
const CAL_CERTIFIED = {
  family: "hybrid_3p",
  certified: true,
  device_certified: true,
  sign_confirmed: true,
  scale_confirmed: true,
  write_readback_ok: true,
  evidence_valid: true,
};

test("E3: eine Kalibrier-Korrektur nennt die Rücknahme der Freigabe VORHER", () => {
  const C = consequences();
  const msg = C.calibrationCorrection(CAL_CERTIFIED, "Steuer-Vorzeichen umkehren");

  assert.ok(msg, "eine entwertende Korrektur muss eine Rückfrage bauen");
  // Die Aktion wird beim Namen genannt ...
  assert.match(msg, /Steuer-Vorzeichen umkehren/);
  // ... die konkrete Folge ausgesprochen ...
  assert.match(msg, /Steuerungs-Freigabe .* wird zurückgenommen/);
  // ... und was das für die ANLAGE heißt (das war der teure Teil von Wunde 2).
  assert.match(msg, /Fahrplan steuert diesen Wechselrichter dann nicht mehr/);
  // ... plus der Weg zurück und die eigentliche Frage.
  assert.match(msg, /erneut bestätigen und freigeben/);
  assert.match(msg, /Fortfahren\?/);
});

test("E3: die Korrektur nennt ALLE drei Folgen, die der Server wirklich auslöst", () => {
  const C = consequences();
  const keys = C.calibrationCorrectionEffects(CAL_CERTIFIED).map((e) => e.key);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(keys)),
    ["freigabe", "bestaetigungen", "testergebnis"]);
});

test("E3: ohne Freigabe wird KEINE Rücknahme behauptet - nur was wirklich passiert", () => {
  const C = consequences();
  // Bestätigt, aber nie freigegeben: die Haken fallen, die Freigabe nicht.
  const msg = C.calibrationCorrection(
    { sign_confirmed: true, evidence_valid: true }, "Mess-Vorzeichen der Batterie umkehren");
  assert.ok(msg);
  assert.match(msg, /Bestätigungen für Vorzeichen und Skala werden zurückgesetzt/);
  assert.match(msg, /Ergebnis des letzten Testlaufs wird verworfen/);
  assert.doesNotMatch(msg, /Freigabe/, "eine nie erteilte Freigabe darf nicht genannt werden");
});

test("E3: entwertet die Korrektur nichts, gibt es KEINE Rückfrage", () => {
  const C = consequences();
  // Frisch scharfgeschaltet: nichts freigegeben, nichts bestätigt, kein
  // gültiges Ergebnis -> die Korrektur speichert nur einen Verbindungswert.
  assert.strictEqual(C.calibrationCorrection({ armed: true }, "Leistungsskalierung ×10 (HV)"), null);
  assert.strictEqual(C.calibrationCorrection(null, "x"), null);
});

test("E3: ask() führt nur aus, wenn bestätigt wird - Abbrechen ändert nichts", () => {
  const win = load(["consequences.js"]);
  const C = win.VPConsequences;

  win.confirm = () => false;
  assert.strictEqual(C.ask("Fortfahren?"), false, "Abbrechen muss die Aktion stoppen");

  win.confirm = () => true;
  assert.strictEqual(C.ask("Fortfahren?"), true);

  // Ohne Text (nichts wird entwertet) wird gar nicht erst gefragt ...
  let asked = 0;
  win.confirm = () => { asked++; return false; };
  assert.strictEqual(C.ask(null), true, "ohne Folge läuft die Aktion unverändert durch");
  assert.strictEqual(asked, 0);

  // ... und ohne verfügbares confirm wird nie blockiert (Kiosk/Test).
  delete win.confirm;
  assert.strictEqual(C.ask("Fortfahren?"), true);
});

test("E3: 'Freigabe zurücknehmen' nennt die Folge für die Anlage, nicht nur sich selbst", () => {
  const C = consequences();
  const msg = C.calibrationDecertify(CAL_CERTIFIED);
  assert.ok(msg);
  assert.match(msg, /nur-lesend/);
  assert.match(msg, /Fahrplan steuert diesen Wechselrichter dann nicht mehr/);
  // Ehrlich: die Bestätigungen überleben diese Aktion (anders als bei der Korrektur).
  assert.match(msg, /Bestätigungen bleiben erhalten/);
  // Nicht freigegeben -> nichts zu nehmen -> keine Rückfrage.
  assert.strictEqual(C.calibrationDecertify({ certified: false }), null);
});

test("E3: die Abregelungs-Rücknahme sagt, dass der Fahrplan dann nicht mehr abregelt", () => {
  const C = consequences();
  const msg = C.curtailDecertify({ source_id: "src-1", label: "Fronius WR1", certified: true });
  assert.ok(msg);
  assert.match(msg, /Fronius WR1/);
  assert.match(msg, /nicht mehr abregeln/);
  assert.match(msg, /negativen Strompreisen/);
  assert.strictEqual(C.curtailDecertify({ source_id: "src-1", certified: false }), null);
});

test("E3: eine Quelle mit Abregelungs-Freigabe nennt beim Entfernen BEIDE Folgen", () => {
  const C = consequences();
  const src = { id: "src-1", label: "Fronius WR1", role: "pv-generation" };
  const units = [{ source_id: "src-1", certified: true }];

  const withRelease = C.sourceRemoval(src, units);
  assert.match(withRelease, /Gesamt-PV/, "die Rollen-Folge bleibt erhalten");
  assert.match(withRelease, /Abregelungs-Freigabe .* verfällt/);

  // Ohne Freigabe bleibt es beim reinen Rollen-Satz - nichts wird erfunden.
  const plain = C.sourceRemoval(src, [{ source_id: "src-1", certified: false }]);
  assert.match(plain, /Gesamt-PV/);
  assert.doesNotMatch(plain, /Abregelungs-Freigabe/);
  // Auch ohne Abregel-Modul (units unbekannt) darf nichts behauptet werden.
  assert.doesNotMatch(C.sourceRemoval(src, undefined), /Abregelungs-Freigabe/);

  // Die anderen Rollen behalten ihre eigene, wahre Folge.
  assert.match(C.sourceRemoval({ id: "g", role: "grid-meter" }, []), /Speicher-Wechselrichter gemessen/);
  assert.match(C.sourceRemoval({ id: "c", role: "consumer" }, []), /nicht mehr mitgemessen/);
});

// Auftrag „Geändertes Vorzeichen nimmt die Steuerfreigabe der Box zurück"
// (Audit-Fund CORE-3): die Box nimmt Freigabe, Bestätigungen und Steuerweg bei
// Marke, Modell, Familie, beiden Vorzeichen und der Leistungsskalierung zurück,
// und das Formular sagt es mit den Sätzen der Korrektur-Knöpfe.
const DEYE_30K = {
  brand: "deye", model: "sun-30k-sg01hp3", family: "hybrid_3p",
  connection: { ip: "192.168.0.28", port: 8899, serial: "2985159064", remote_mode: "auto" },
};
const mit = (sel, connection, rest) =>
  Object.assign({}, sel, rest, { connection: Object.assign({}, sel.connection, connection) });

test("E3: jede Änderung, die die Freigabe zurücknimmt, nennt das vor dem Speichern", () => {
  const C = consequences();
  const faelle = {
    "andere Marke": mit(DEYE_30K, {}, { brand: "kostal" }),
    "anderes Modell derselben Familie": mit(DEYE_30K, {}, { model: "sun-12k-sg04lp3" }),
    "andere Familie": mit(DEYE_30K, {}, { family: "hybrid_1p" }),
    "Steuer-Vorzeichen": mit(DEYE_30K, { invert_control_sign: true }),
    "Batterie-Vorzeichen": mit(DEYE_30K, { invert_batt_sign: true }),
    "Leistungsskalierung": mit(DEYE_30K, { power_scale: 10 }),
  };
  for (const [name, neu] of Object.entries(faelle)) {
    const msg = C.inverterChange(CAL_CERTIFIED, DEYE_30K, neu);
    assert.ok(msg, name + ": ohne Rückfrage verfällt die Freigabe stumm");
    assert.match(msg, /Steuerungs-Freigabe dieses Wechselrichters wird zurückgenommen/, name);
    assert.match(msg, /Fahrplan steuert diesen Wechselrichter dann nicht mehr/, name);
    assert.match(msg, /Bestätigungen für Vorzeichen und Skala werden zurückgesetzt/, name);
    assert.doesNotMatch(msg, /bleibt bestehen/, name);
  }
});

test("E3: die übrigen Steuerwerte sagen ehrlich 'Freigabe bleibt, Nachweis veraltet'", () => {
  const C = consequences();
  const msg = C.inverterChange(CAL_CERTIFIED, DEYE_30K, mit(DEYE_30K, { remote_mode: "off" }));
  assert.ok(msg);
  assert.match(msg, /Freigabe bleibt bestehen/);
  assert.match(msg, /nicht mehr belegt/);
  assert.match(msg, /erneut testen/);
  assert.doesNotMatch(msg, /wird zurückgenommen/, "der Server nimmt hier nichts zurück");
});

test("E3: ohne Freigabe und ohne Steuerwert-Änderung fragt das Formular nicht", () => {
  const C = consequences();
  // (a) nichts freigegeben oder bestätigt -> nie eine Rückfrage, egal was sich ändert.
  assert.strictEqual(
    C.inverterChange({ certified: false }, DEYE_30K, mit(DEYE_30K, {}, { family: "hybrid_1p" })), null);
  // (b) freigegeben, aber nur ein NICHT steuerrelevantes Feld geändert.
  assert.strictEqual(
    C.inverterChange(CAL_CERTIFIED, DEYE_30K, mit(DEYE_30K, { ip: "192.168.0.99" })), null);
  // (c) freigegeben und nichts geändert - das Formular schickt die "Automatisch"-Null
  //     mit, die der Server beim Senden weglässt.
  assert.strictEqual(
    C.inverterChange(CAL_CERTIFIED, DEYE_30K,
      mit(DEYE_30K, { power_scale: 0, control_write_fc: 0, remote_watchdog_s: 0, invert_batt_sign: false })),
    null);
});

test("E3: leer und fehlend sind derselbe Wert - ein Select erzeugt keine Geister-Rückfrage", () => {
  const C = consequences();
  // Der Server liefert Zahlen, die Selects Strings; "" und undefined heißen
  // beide "nicht gesetzt". Keiner der Fälle ist eine Änderung.
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(C.changedControlKeys({ power_scale: 10 }, { power_scale: "10" }))), []);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(C.changedControlKeys({ control_write_fc: "" }, {}))), []);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(C.changedControlKeys({ invert_control_sign: false }, {}))), []);
  // Eine echte Änderung wird erkannt.
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(C.changedControlKeys({ invert_control_sign: false }, { invert_control_sign: true }))),
    ["invert_control_sign"]);
});

/* ====== calibration.js: die Regel ist VERDRAHTET, nicht nur formuliert ====== */
//
// Wunde 2 saß in der VERDRAHTUNG, nicht im Text: der Knopf POSTete sofort.
// Diese Tests fahren deshalb den echten calibration.js-Klickpfad gegen ein
// DOM-Stub und prüfen die drei Zusicherungen des Inkrements:
//   Dialog erscheint mit Folgen-Text · Abbrechen ändert nichts · Bestätigen führt aus.

// Ein generisches Element - reicht für alles, was render()/init() anfassen.
function el(id) {
  const handlers = {};
  return {
    id,
    hidden: false, checked: false, disabled: false, value: "",
    textContent: "", innerHTML: "",
    style: {}, dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    appendChild() {}, scrollIntoView() {}, focus() {},
    querySelector() { return el(id + "-child"); },
    addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire(type) { (handlers[type] || []).forEach((fn) => fn.call(this, {})); },
    _handlers: handlers,
  };
}

// Drives the REAL calibration.js: returns the window plus the recorded POSTs.
function calibrationCard(cal, confirmAnswer) {
  const nodes = new Map();
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, el(id));
    return nodes.get(id);
  };
  const scale1 = el("scale1"); scale1.dataset.scale = "1"; scale1.textContent = "×1 (LV)";
  const scale10 = el("scale10"); scale10.dataset.scale = "10"; scale10.textContent = "×10 (HV)";

  const posts = [];
  const doc = {
    readyState: "complete",
    documentElement: { classList: { toggle() {}, contains() { return false; } } },
    getElementById: get,
    createElement: () => el("new"),
    querySelectorAll: (sel) => (sel === ".cal-scale-btn" ? [scale1, scale10] : []),
    querySelector: () => null,
    addEventListener() {},
  };
  const confirms = [];
  const win = load(["consequences.js", "calibration.js"], {
    document: doc,
    extra: {
      setInterval() {},
      confirm(msg) { confirms.push(msg); return confirmAnswer; },
      fetch(url, init) {
        if (init && init.method === "POST") posts.push({ url, body: JSON.parse(init.body || "{}") });
        return Promise.resolve({
          ok: true, status: 200,
          json: () => Promise.resolve({ calibration: cal }),
        });
      },
    },
  });
  return { win, posts, confirms, get, scale10 };
}

// Let the init-time GET /api/calibration land so lastCal is the real snapshot.
const settle = () => new Promise((r) => setTimeout(r, 0));

test("E3 verdrahtet: Abbrechen an einer Kalibrier-Korrektur ändert NICHTS", async () => {
  const c = calibrationCard(CAL_CERTIFIED, false);
  await settle();
  const before = c.posts.length;

  c.get("calInvert").fire("click");
  c.get("calBattInvert").fire("click");
  c.scale10.fire("click");
  await settle();

  assert.strictEqual(c.posts.length, before, "kein einziger POST nach Abbrechen");
  assert.strictEqual(c.confirms.length, 3, "jede der drei Korrekturen fragt nach");
  // Und jede Rückfrage nennt wirklich die Folge - nicht bloß "Sicher?".
  for (const msg of c.confirms) {
    assert.match(msg, /Steuerungs-Freigabe .* wird zurückgenommen/);
    assert.match(msg, /Fahrplan steuert diesen Wechselrichter dann nicht mehr/);
  }
  // Die Rückfrage nennt die Aktion beim Namen, auch die Skalierungs-Knöpfe.
  assert.match(c.confirms[2], /×10 \(HV\)/);
});

test("E3 verdrahtet: Bestätigen führt die Korrektur unverändert aus", async () => {
  const c = calibrationCard(CAL_CERTIFIED, true);
  await settle();
  const before = c.posts.length;

  c.get("calInvert").fire("click");
  c.scale10.fire("click");
  await settle();

  const done = c.posts.slice(before);
  assert.strictEqual(done.length, 2);
  assert.strictEqual(done[0].url, "/api/calibration/correction");
  assert.strictEqual(done[0].body.invert_control_sign, true, "der bisherige Wert wird gekippt");
  assert.strictEqual(done[1].body.power_scale, 10);
});

test("E3 verdrahtet: ohne Freigabe/Beweis läuft die Korrektur ohne Rückfrage durch", async () => {
  // Frisch scharfgeschaltet: die Korrektur entwertet nachweislich nichts.
  const c = calibrationCard({ family: "hybrid_3p", armed: true, available: true }, false);
  await settle();
  const before = c.posts.length;

  c.get("calInvert").fire("click");
  await settle();

  assert.strictEqual(c.confirms.length, 0, "ein Dialog ohne Folge wäre Lärm");
  assert.strictEqual(c.posts.length - before, 1, "die Aktion läuft unverändert durch");
});

test("E3 verdrahtet: 'Freigabe zurücknehmen' fragt vorher und respektiert Abbrechen", async () => {
  const no = calibrationCard(CAL_CERTIFIED, false);
  await settle();
  let before = no.posts.length;
  no.get("calDecertify").fire("click");
  await settle();
  assert.strictEqual(no.posts.length, before, "Abbrechen nimmt keine Freigabe zurück");
  assert.match(no.confirms[0], /nur-lesend/);

  const yes = calibrationCard(CAL_CERTIFIED, true);
  await settle();
  before = yes.posts.length;
  yes.get("calDecertify").fire("click");
  await settle();
  assert.strictEqual(yes.posts[before].url, "/api/calibration/decertify");
});

test("E3 verdrahtet: die NICHT entwertenden Bedienelemente fragen nie", async () => {
  const c = calibrationCard(CAL_CERTIFIED, false);
  await settle();
  const before = c.posts.length;

  c.get("calArm").fire("change");     // scharfschalten
  c.get("calCharge").fire("click");   // Test starten
  c.get("calAbort").fire("click");    // Test abbrechen
  c.get("calSign").fire("change");    // Haken setzen
  c.get("calCertify").fire("click");  // freigeben
  await settle();

  assert.strictEqual(c.confirms.length, 0, "nur entwertende Aktionen fragen nach");
  assert.strictEqual(c.posts.length - before, 5, "alle fünf laufen unverändert durch");
});

test("E3: eine Freigabe aus der VoltPilot-Konfiguration wird NICHT als Rücknahme behauptet", () => {
  const C = consequences();
  // `certified` ist die VEREINIGUNG aus flottenweiter Allowlist und der auf
  // diesem Gerät erteilten First-Light-Freigabe. Die Korrektur entfernt nur die
  // zweite Hälfte - live nachgemessen: mit VP_CONTROL_CERTIFIED_FAMILIES blieb
  // `certified` nach der Korrektur wahr. Ein Dialog, der hier die Rücknahme
  // verspricht, wäre also schlicht falsch.
  const envOnly = { family: "sunspec", certified: true, device_certified: false, sign_confirmed: true };

  const msg = C.calibrationCorrection(envOnly, "Steuer-Vorzeichen umkehren");
  assert.ok(msg, "die Bestätigungen fallen weiterhin - das wird gesagt");
  assert.match(msg, /Bestätigungen für Vorzeichen und Skala/);
  assert.doesNotMatch(msg, /Freigabe/, "keine Rücknahme behaupten, die nicht eintritt");

  // "Freigabe zurücknehmen" kann eine Allowlist-Freigabe nicht zurücknehmen -
  // der Dialog sagt genau das, statt eine ausbleibende Wirkung zu versprechen.
  const dec = C.calibrationDecertify(envOnly);
  assert.ok(dec);
  assert.match(dec, /nicht von diesem Gerät/);
  assert.match(dec, /bleibt steuerbar/);
  assert.doesNotMatch(dec, /nur-lesend/);

  // Und das Wechselrichter-Formular behauptet über eine Allowlist-Freigabe
  // nichts - ob sie das neue Modell abdeckt, ist von hier aus nicht entscheidbar.
  // Die Bestätigungen fallen auch hier und werden genannt.
  const form = C.inverterChange(envOnly, { family: "sunspec", connection: {} },
    { family: "hybrid_3p", connection: {} });
  assert.match(form, /Bestätigungen für Vorzeichen und Skala werden zurückgesetzt/);
  assert.doesNotMatch(form, /Freigabe/);
});

/* ====== inverter.js: der zweite Weg an dieselben Werte, verdrahtet ====== */
//
// Auftrag „Geändertes Vorzeichen nimmt die Steuerfreigabe der Box zurück": die
// Box-Seite sagt vor dem Speichern, dass die Freigabe verfällt, und eine
// unveränderte Auswahl behält sie.

// A node that keeps its children, so inverter.js reads back the very fields it
// has just rendered.
function baumKnoten() {
  const handlers = {};
  const attrs = {};
  return {
    hidden: false, checked: false, disabled: false, value: "", textContent: "",
    dataset: {}, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    set innerHTML(_) { this.children = []; },
    setAttribute(k, v) { attrs[k] = String(v); if (k === "id") this.id = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    scrollIntoView() {}, focus() {},
    alle() { return this.children.flatMap((c) => [c].concat(c.alle ? c.alle() : [])); },
    querySelector() { return null; },
    querySelectorAll(sel) {
      return sel === "[data-key]" ? this.alle().filter((n) => n.dataset && n.dataset.key) : [];
    },
    addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire(type) { (handlers[type] || []).forEach((fn) => fn.call(this, { preventDefault() {} })); },
  };
}

const FORM_KATALOG = {
  brands: [{
    id: "deye", label: "Deye", communication: "solarman_v5", families: [],
    transports: [{ communication: "solarman_v5", label: "Solarman-V5" }],
    fields: [
      { key: "ip", label: "IP-Adresse", type: "text" },
      { key: "port", label: "Port", type: "number", default: 8899 },
      { key: "serial", label: "Datenlogger-Seriennummer", type: "text" },
      { key: "invert_batt_sign", label: "Batterie-Vorzeichen invertieren (Messung)", type: "checkbox" },
      { key: "power_scale", label: "Leistungsskalierung", type: "select", default: 0,
        options: [{ value: 0, label: "Automatisch" }, { value: 1, label: "×1" }, { value: 10, label: "×10" }] },
      { key: "remote_mode", label: "Fernsteuerung (Remote Mode)", type: "select", default: "auto",
        options: [{ value: "auto", label: "Automatisch" }, { value: "off", label: "Aus" }] },
    ],
    models: [
      { id: "sun-30k-sg01hp3", label: "SUN-30K-SG01HP3-EU", family: "hybrid_3p" },
      { id: "sun-12k-sg04lp3", label: "SUN-12K-SG04LP3-EU", family: "hybrid_3p" },
    ],
  }],
};

// Drives the REAL inverter.js against a box whose selection and release state
// the test can change behind the page's back.
function wechselrichterFormular(box, confirmAnswer) {
  const nodes = new Map();
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, baumKnoten());
    return nodes.get(id);
  };
  const doc = Object.assign(fakeDocument(), {
    // Like the page, a field is found by the id it was rendered with.
    getElementById: (id) => get("fields").alle().find((n) => n.id === id) || get(id),
    createElement: baumKnoten,
    createTextNode: (t) => ({ textContent: t }),
  });
  const posts = [];
  const confirms = [];
  const antwort = {
    "/api/inverter": () => ({ catalog: FORM_KATALOG, selection: box.selection }),
    "/api/calibration": () => ({ calibration: box.calibration }),
    "/api/state": () => ({}),
  };
  load(["consequences.js", "modellsuche.js", "katalogwege.js", "inverter.js"], {
    document: doc,
    extra: {
      setInterval() {},
      confirm(msg) { confirms.push(msg); return confirmAnswer; },
      VP: {
        el: baumKnoten, clearVerify() {}, setPortalManaged() {}, lastReadLine() { return ""; },
        statusPill() { return { dot: "", pill: "", label: "" }; },
      },
      VPPicker: {
        montiere(host, o) {
          host.dataset.value = o.wert == null ? "" : o.wert;
          return {
            wert: () => host.dataset.value || null,
            setWert(v) { host.dataset.value = v; },
            setOptionen() {},
          };
        },
      },
      fetch(url, init) {
        if (init && init.method === "POST") {
          const body = JSON.parse(init.body);
          posts.push(body);
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ selection: box.selection }) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(antwort[url]()))) });
      },
    },
  });
  const oeffnen = async () => { get("invEditBtn").fire("click"); await settle(); };
  const speichern = async () => { get("form").fire("submit"); await settle(); };
  return { posts, confirms, feld: (key) => doc.getElementById("f_" + key), oeffnen, speichern, get };
}

test("Formular: ein geändertes Batterie-Vorzeichen fragt vorher, Abbrechen speichert nichts", async () => {
  const f = wechselrichterFormular({ selection: DEYE_30K, calibration: CAL_CERTIFIED }, false);
  await settle();
  await f.oeffnen();
  f.feld("invert_batt_sign").checked = true;
  await f.speichern();

  assert.strictEqual(f.confirms.length, 1);
  assert.match(f.confirms[0], /Steuerungs-Freigabe dieses Wechselrichters wird zurückgenommen/);
  assert.strictEqual(f.posts.length, 0, "Abbrechen speichert nichts");
  assert.strictEqual(f.get("form").hidden, false, "die Eingabe bleibt stehen");
  assert.strictEqual(f.get("saveBtn").disabled, false, "und lässt sich erneut speichern");
});

test("Formular: nach der Bestätigung wird die geänderte Auswahl gespeichert", async () => {
  const f = wechselrichterFormular({ selection: DEYE_30K, calibration: CAL_CERTIFIED }, true);
  await settle();
  await f.oeffnen();
  f.feld("power_scale").dataset.value = "10";
  await f.speichern();

  assert.strictEqual(f.confirms.length, 1);
  assert.match(f.confirms[0], /Steuerungs-Freigabe dieses Wechselrichters wird zurückgenommen/);
  assert.strictEqual(f.posts.length, 1);
  assert.strictEqual(f.posts[0].connection.power_scale, 10);
});

test("Formular: unverändert gespeichert bleibt das Steuer-Vorzeichen, und niemand wird gefragt", async () => {
  // Das Formular hat für dieses Vorzeichen kein Feld - nur die Kalibrierung setzt
  // es. Ohne Mitnahme dreht jedes Speichern die Schreibrichtung zurück.
  const f = wechselrichterFormular(
    { selection: mit(DEYE_30K, { invert_control_sign: true }), calibration: CAL_CERTIFIED }, false);
  await settle();
  await f.oeffnen();
  await f.speichern();

  assert.deepStrictEqual(f.confirms, []);
  assert.strictEqual(f.posts.length, 1);
  assert.strictEqual(f.posts[0].connection.invert_control_sign, true);
});

test("Formular: eine Korrektur der Kalibrier-Karte auf derselben Seite wird nicht überschrieben", async () => {
  const box = { selection: DEYE_30K, calibration: CAL_CERTIFIED };
  const f = wechselrichterFormular(box, false);
  await settle();
  // Nach dem Laden der Seite gesetzt und damit neu freigegeben.
  box.selection = mit(DEYE_30K, { invert_batt_sign: true, power_scale: 10, invert_control_sign: true });
  await f.oeffnen();
  await f.speichern();

  assert.deepStrictEqual(f.confirms, [], "nichts geändert, also keine Rückfrage");
  assert.strictEqual(f.posts[0].connection.invert_batt_sign, true);
  assert.strictEqual(f.posts[0].connection.power_scale, 10);
  assert.strictEqual(f.posts[0].connection.invert_control_sign, true);
});

// --- Einheitsmodell Stufe 2: der read-only Spiegel ---------------------------

function vpHelpers(doc) {
  return load(["verify.js"], { document: doc }).VP;
}

test("S2: eine portal-verwaltete Anlage sagt, WO gepflegt wird - nicht nur dass es hier nicht geht", () => {
  const VP = vpHelpers();
  const note = VP.portalManagedNote(true);
  assert.ok(note, "eine portal-verwaltete Anlage braucht ihren Satz");
  assert.match(note, /Portal/, "der Satz nennt den Ort der Pflege");
  assert.match(note, /läuft/, "und sagt, dass das Sehen hier erhalten bleibt");
});

test("S2: eine box-verwaltete Anlage behauptet GAR NICHTS", () => {
  const VP = vpHelpers();
  // Bestandsfall UND älterer Kern (Feld fehlt -> undefined): beide bedienbar.
  assert.strictEqual(VP.portalManagedNote(false), null);
  assert.strictEqual(VP.portalManagedNote(undefined), null);
});

test("S2: setPortalManaged blendet JEDE Bearbeitung aus - und nur die", () => {
  // Eine Mini-DOM: zwei Bearbeiten-Knöpfe, ein Anzeige-Element, der Hinweis.
  const edits = [{ hidden: false }, { hidden: false }];
  const display = { hidden: false };
  const note = { hidden: true, textContent: "" };
  const root = { querySelectorAll(sel) { return sel === "[data-vp-edit]" ? edits : []; } };
  const doc = fakeDocument();
  doc.getElementById = (id) => (id === "n" ? note : null);

  const VP = vpHelpers(doc);
  VP.setPortalManaged(root, true, "n");
  assert.ok(edits.every((e) => e.hidden), "kein Bearbeiten-Knopf bleibt sichtbar");
  assert.strictEqual(display.hidden, false, "das Anzeigen bleibt unberührt");
  assert.strictEqual(note.hidden, false);
  assert.match(note.textContent, /Portal/);

  // Und der Rückweg blendet alles wieder ein (der Admin-Rückweg der Stufe 2).
  VP.setPortalManaged(root, false, "n");
  assert.ok(edits.every((e) => !e.hidden), "box-verwaltet ist wieder voll bedienbar");
  assert.strictEqual(note.hidden, true);
});

test("S2: ohne Karte passiert nichts (die Seite ohne Anlage-Bereich darf nicht brechen)", () => {
  const VP = vpHelpers();
  VP.setPortalManaged(null, true, "n");
});

/* ---- Der EHRLICHE Fehlschlag auf der BOX (Live-Fall Mühlfeldweg 2) --------
 *
 * Eine Eigenbau-Batterie ohne gekoppeltes BMS meldet dauerhaft SoC 0. Die Box
 * BERECHNET die vollständige Diagnose (reading + finding) und lieferte sie über
 * POST /api/test-connection auch aus - ihre Oberfläche warf beides weg und
 * zeigte den festen Zweizeiler "Verbindung ok, aber die Werte ergeben keinen
 * Sinn. Bitte Modell/Anschluss prüfen."
 *
 * ⚠ ZWILLING: die Sätze hier sind wörtlich die von
 * frontend/portal/src/komponentenAssistent.ts (regelText). Beide Seiten
 * zusammen ändern - die Vektoren unten spiegeln
 * komponentenAssistent.test.ts "ein Fehlschlag ZEIGT, was ankam".
 */

// Die echte Box-Antwort des Falls (repro-output.txt, Schritt 2).
const MUEHLFELDWEG = {
  ok: false,
  error_code: "implausible",
  reading: { pv_kw: 6.1, load_kw: 4.3, grid_kw: 1.2 },
  finding: { channel: "soc_pct", rule: "missing", raw: 0, value: 0 }
};

test("Fehlschlag: die Box ZEIGT, was ankam - Werte, Befund und den Weg", () => {
  const VP = vpHelpers();
  const v = VP.fehlerAnsicht(MUEHLFELDWEG);

  // 1. Die gelesenen Werte - das allein macht aus der Sackgasse eine Diagnose.
  // (vm-Realm: über join vergleichen, nie deepStrictEqual - siehe Kopf.
  //  Die Zahl trägt ein GESCHÜTZTES Leerzeichen vor der Einheit - VP.fmtVal
  //  setzt es, damit "6,1 kW" nie umbricht.)
  assert.strictEqual(v.werte.map((c) => c.text).join(" | "), "PV 6,1 kW | Last 4,3 kW | Netzbezug 1,2 kW");
  assert.match(v.werteIntro, /gemeldet/);
  // Der verletzende Kanal reitet NIE im reading - es gibt also keinen
  // Speicher-Chip, der eine 0 behaupten würde.
  assert.ok(v.werte.every((c) => c.key !== "soc_pct"), "kein erfundener Ladestand");

  // 2. Der benannte Befund - er sagt, was GEMESSEN wurde und was daraus folgt.
  assert.match(v.befund, /Ladestand liest 0 %/);
  assert.match(v.befund, /BMS/);
  assert.match(v.befund, /Spannung, Strom und Leistung sind lesbar/);

  // 3. Der Weg nach vorn. Er VERWEIST ins Portal - die Box setzt das Opt-in nie.
  assert.match(v.weg, /VoltPilot-Portal/);
  assert.match(v.weg, /nur lesend/);
  assert.doesNotMatch(v.weg, /fortfahren/i, "die Box bietet den Ausweg nicht selbst an");

  // Der alte Zweizeiler steht weiterhin oben - er wird ERGÄNZT, nicht ersetzt.
  assert.strictEqual(v.title, "Verbindung ok, aber die Werte ergeben keinen Sinn");
});

test("Fehlschlag: ohne Werte behauptet der Befund keine lesbaren Kanäle", () => {
  const VP = vpHelpers();
  // Die Leerantwort des Loggers: alle Register 0, also auch kein reading.
  const v = VP.fehlerAnsicht({
    ok: false, error_code: "implausible", reading: {},
    finding: { channel: "soc_pct", rule: "no_answer" }
  });
  assert.strictEqual(v.werte.length, 0);
  assert.strictEqual(v.werteIntro, "");
  assert.match(v.befund, /alle Register standen auf 0/);
  assert.doesNotMatch(v.befund, /Spannung, Strom und Leistung/);
  // Und der missing-Satz behauptet lesbare Kanäle NUR, wenn welche ankamen -
  // sonst wäre der Zusatz eine Aussage über Werte, die niemand gemeldet hat.
  assert.doesNotMatch(VP.befundText({ channel: "soc_pct", rule: "missing" }, false),
    /Spannung, Strom und Leistung/);
  assert.match(VP.befundText({ channel: "soc_pct", rule: "missing" }, true),
    /Spannung, Strom und Leistung/);
  // Kein Weg: einer Lesung mit Leerantwort ist nicht zu trauen, sie darf
  // niemand durchwinken.
  assert.strictEqual(v.weg, "");
});

test("Fehlschlag: ein kaputter Rahmen nennt den unmöglichen Wert - und KEINEN Weg", () => {
  const VP = vpHelpers();
  const v = VP.fehlerAnsicht({
    ok: false, error_code: "implausible", reading: { pv_kw: 3 },
    finding: { channel: "soc_pct", rule: "out_of_range", raw: 1250, value: 1250 }
  });
  assert.match(v.befund, /1\.250 %/);
  assert.match(v.befund, /Modellauswahl/);
  assert.strictEqual(v.weg, "", "out_of_range ist ein Lesefehler, kein Gerätezustand");
  // Und ohne belegbaren Wert wird keine Zahl erfunden.
  assert.match(VP.befundText({ channel: "soc_pct", rule: "out_of_range" }, false), /unmöglichen Wert/);
});

test("Fehlschlag: zu einem unbekannten Kanal oder einer unbekannten Regel wird NICHTS gesagt", () => {
  const VP = vpHelpers();
  assert.strictEqual(VP.befundText({ channel: "temperatur", rule: "missing" }, true), "");
  assert.strictEqual(VP.befundText({ channel: "soc_pct", rule: "wackelig" }, true), "");
  assert.strictEqual(VP.befundText(null, true), "");
  // Und der Weg hängt an BEIDEM - Kanal UND Regel.
  assert.strictEqual(VP.portalWegText({ channel: "temperatur", rule: "missing" }), "");
  assert.strictEqual(VP.portalWegText({ channel: "soc_pct", rule: "out_of_range" }), "");
  assert.strictEqual(VP.portalWegText(null), "");
});

test("Fehlschlag: der generische Fall bleibt BYTE-GLEICH - kein Wert, kein Befund, kein Weg", () => {
  const VP = vpHelpers();
  const v = VP.fehlerAnsicht({ ok: false, error_code: "unreachable" });
  assert.strictEqual(v.title, "Gerät nicht erreichbar");
  assert.strictEqual(v.body, "IP-Adresse, Port und Netzwerk prüfen.");
  assert.strictEqual(v.werte.length, 0);
  assert.strictEqual(v.befund, "");
  assert.strictEqual(v.weg, "");

  // Auch eine ÄLTERE Box (implausible ganz ohne finding/reading) behauptet nichts.
  const alt = VP.fehlerAnsicht({ ok: false, error_code: "implausible" });
  assert.strictEqual(alt.body, "Bitte Modell/Anschluss prüfen.");
  assert.strictEqual(alt.werte.length, 0);
  assert.strictEqual(alt.befund, "");
  assert.strictEqual(alt.weg, "");

  // Und ein unbekannter Code / gar keine Antwort fällt weiterhin auf timeout.
  assert.strictEqual(VP.fehlerAnsicht(null).title, "Keine Antwort erhalten");
  assert.strictEqual(VP.fehlerAnsicht({ ok: false, error_code: "quatsch" }).title, "Keine Antwort erhalten");
  // invalid_request behält seinen spezifischen Server-Hinweis.
  assert.strictEqual(
    VP.fehlerAnsicht({ ok: false, error_code: "invalid_request", message: "Seriennummer fehlt" }).body,
    "Seriennummer fehlt");
});

test("readingChips zeigt nur, was das Gerät wirklich gemeldet hat - nie eine erfundene 0", () => {
  const VP = vpHelpers();
  assert.strictEqual(VP.readingChips({ pv_kw: 0, soc_pct: 87.4 }).map((c) => c.text).join(" | "),
    "PV 0 kW | Speicher 87 %");
  // Eine gemessene 0 ist ein Wert; ein fehlendes Feld ist keiner.
  assert.strictEqual(VP.readingChips({ pv_kw: null, load_kw: undefined, grid_kw: NaN }).length, 0);
  assert.strictEqual(VP.readingChips(null).length, 0);
  assert.strictEqual(VP.readingChips("nope").length, 0);
});

/* ============================ Ladepunkte (OCPP) ============================ */

function ocppMod() {
  return load(["ocpp.js"]).VPOcpp;
}

// ⚠ Seit der Ladepunkt-Server per Vorgabe laeuft (24.08.2026), ist "enabled"
// kein Signal mehr dafuer, dass diese Anlage mit Ladepunkten zu tun hat - es
// gilt auf JEDER Box. Die Zusage der Seite ("vier ruhige Zeilen") haengt also
// daran, dass die bedingte Gruppe an die TATSAECHLICHEN Ladepunkte gekoppelt
// ist, nicht an den Schalter.
test("die Ladepunkte-Gruppe erscheint erst, wenn es wirklich Ladepunkte gibt", () => {
  const O = ocppMod();
  const an = { enabled: true, listening: true, chargers: [] };

  // Der Normalfall JEDER Anlage ohne Ladesaeule: Server laeuft, Gruppe bleibt weg.
  assert.strictEqual(O.zeigeGruppe(an, [], ""), false);
  assert.strictEqual(O.zeigeGruppe(an, null, "#anlage"), false);

  // Eine eingetragene Kennung ist der Beleg - auch bevor sich die Saeule meldet.
  assert.strictEqual(O.zeigeGruppe(an, [{ id: "saeule-1" }], ""), true);
  // Und eine gemeldete Saeule ebenso (sie kaeme ohne Eintrag gar nicht herein,
  // aber die Gruppe darf nie hinter der Wirklichkeit zurueckbleiben).
  assert.strictEqual(
    O.zeigeGruppe({ ...an, chargers: [{ id: "saeule-1" }] }, [], ""), true);

  // ⚠ Der Deep-Link blendet sie ein - sonst gaebe es lokal keinen Weg zur
  // ERSTEN Saeule.
  assert.strictEqual(O.zeigeGruppe(an, [], "#ladepunkte"), true);
  assert.strictEqual(O.zeigeGruppe(an, [], "ladepunkte"), true);

  // Abgeschaltet bleibt abgeschaltet - auch mit Kennungen und Deep-Link.
  assert.strictEqual(
    O.zeigeGruppe({ enabled: false }, [{ id: "a" }], "#ladepunkte"), false);
  assert.strictEqual(O.zeigeGruppe(null, [{ id: "a" }], "#ladepunkte"), false);
});

test("the endpoint copy field uses the address the BROWSER reached the box on", () => {
  const O = ocppMod();
  // The box does not know which name the LAN reaches it under, so the host
  // comes from the browser and only the PORT (the box's own setting) from the
  // server. A fabricated hostname on a copy field is worse than none.
  assert.strictEqual(
    O.endpointFor("ws://:8887/ocpp", "voltpilot-box.local:8484", "SAEULE-1"),
    "ws://voltpilot-box.local:8887/ocpp/SAEULE-1");
  assert.strictEqual(
    O.endpointFor("ws://:8887/ocpp", "192.168.1.20:8484", ""),
    "ws://192.168.1.20:8887/ocpp");
  // Without a browser host it degrades to what the box said rather than
  // inventing one.
  assert.strictEqual(O.endpointFor("ws://<box>:8887/ocpp", "", "A"), "ws://<box>:8887/ocpp/A");
  assert.strictEqual(O.endpointFor("", "h:1", "A"), "");
});

test("the budget line never claims a measurement nobody reported", () => {
  const O = ocppMod();
  const base = { enabled: true, listening: true, budget_kw: 82.3, allocated_kw: 82.3 };

  assert.strictEqual(O.budgetLine(base), "82,3 von 82,3 kW vergeben.");
  assert.match(O.budgetLine({ ...base, measured_kw: 79.8 }), /gemessen 79,8 kW/);
  // A held-back share is NAMED without claiming a lost connection: a
  // connected session still reconciling after restart also needs that reserve.
  assert.match(O.budgetLine({ ...base, reserved_kw: 48.5 }), /48,5 kW für derzeit nicht geregelte Ladepunkte/);
  // An unconfigured site says so instead of showing a 0-kW budget as if it
  // were a decision.
  assert.match(O.budgetLine({ enabled: true, listening: true, budget_kw: 0 }), /keine Anschlussgrenze/);
  // A server that did not come up is a fault and is named.
  assert.match(O.budgetLine({ enabled: true, listening: false, error: "Port belegt" }), /Port belegt/);
  assert.strictEqual(O.budgetLine({ enabled: false }), "");
  assert.strictEqual(O.budgetLine(null), "");
});

test("the failsafe line shows the ARITHMETIC, and refuses to invent one", () => {
  const O = ocppMod();
  const line = O.failsafeLine({
    enabled: true, safe_default_kw: 15, connector_count: 6,
    max_house_load_kw: 180, safe_worst_case_kw: 270, grid_limit_kw: 277,
    safe_default_holds: true,
  });
  // The mockups' own sum, with each term labelled so it can be checked:
  // 6 × 15 kW + 180 kW Gebäudelast = 270 kW < 277 kW Anschlussgrenze ✓
  assert.match(line, /6 × 15 kW \+ 180 kW Gebäudelast = 270 kW < 277 kW Anschlussgrenze ✓/);
  assert.match(line, /Fällt die Box aus/);

  // Not computable -> the REASON, never a friendly zero.
  assert.strictEqual(
    O.failsafeLine({ enabled: true, safe_default_kw: 0, safe_default_note: "Noch kein Stecker bekannt." }),
    "Noch kein Stecker bekannt.");
  assert.strictEqual(O.failsafeLine({ enabled: false }), "");
});

test("a charging row says the state first, and a waiting one says WHY", () => {
  const O = ocppMod();
  const now = 1_000_000;

  assert.strictEqual(
    O.connectorLine({ charging: true, reason: "laedt", allocated_kw: 41.15, power_kw: 40.2, soc_pct: 64 }, now),
    "lädt · 40,2 kW (zugeteilt 41,2 kW) · Fahrzeug 64 %");
  // No measurement reported -> the allocation alone, never a fabricated 0 kW.
  assert.strictEqual(
    O.connectorLine({ charging: true, reason: "laedt", allocated_kw: 41.15 }, now),
    "lädt (zugeteilt 41,2 kW)");

  // A waiting vehicle carries its reason AND, when computable, its turn.
  assert.strictEqual(
    O.connectorLine({ charging: true, reason: "wartet_budget", reason_text: "wartet — Budget vergeben", allocated_kw: 0, next_turn_ms: now + 120_000 }, now),
    "wartet — Budget vergeben · dran in ca. 2 Min.");
  // Without a computable turn it promises nothing.
  assert.strictEqual(
    O.connectorLine({ charging: true, reason: "unter_mindestleistung", reason_text: "wartet — die verfügbare Leistung reicht für diesen Ladepunkt nicht aus", allocated_kw: 0 }, now),
    "wartet — die verfügbare Leistung reicht für diesen Ladepunkt nicht aus");
  // A turn already in the past is not shown as a countdown.
  assert.strictEqual(
    O.connectorLine({ charging: true, reason: "wartet_budget", reason_text: "wartet", allocated_kw: 0, next_turn_ms: now - 1 }, now),
    "wartet");

  assert.strictEqual(O.connectorLine({ charging: false, status: "Available" }, now), "frei");
  // Auto steckt ohne Ladevorgang: der Satz der Box mit dem Ausweg, kein nacktes „SuspendedEVSE".
  const ohne = "Die Wallbox hat für dieses Auto keinen Ladevorgang begonnen. Stecker kurz ziehen und wieder einstecken.";
  assert.strictEqual(O.connectorLine({ charging: false, status: "SuspendedEVSE", reason: "kein_ladevorgang", reason_text: ohne }, now), ohne);
  assert.strictEqual(O.connectorLine(null, now), "");
});

test("a disconnected station's line names the CONSEQUENCE, not just the fact", () => {
  const O = ocppMod();
  // "getrennt" alone would leave an operator guessing whether the cars stopped.
  assert.match(O.chargerNote({ connected: false }), /Sicherheitsprofil/);
  assert.strictEqual(O.chargerNote({ connected: false, note: "eigener Grund" }), "eigener Grund");
  assert.match(O.chargerNote({ connected: true, ready: false }), /eingerichtet/);
  // A ready station shows what it SAID about itself - display only.
  assert.strictEqual(
    O.chargerNote({ connected: true, ready: true, model: "DC-240", vendor: "AnyVendor", firmware: "1.2.3" }),
    "DC-240 · AnyVendor · Firmware 1.2.3");
});

test("the second gate is visible: a refusal nobody can see is a riddle", () => {
  const O = ocppMod();
  assert.strictEqual(O.controlNote({ enabled: true, listening: true, control_enabled: true }), "");
  assert.strictEqual(
    O.controlNote({ enabled: true, listening: true, control_enabled: false, control_note: "Die Verbrauchersteuerung ist noch nicht freigegeben." }),
    "Die Verbrauchersteuerung ist noch nicht freigegeben.");
  // Even without a server-side note the surface says SOMETHING.
  assert.notStrictEqual(O.controlNote({ enabled: true, listening: true, control_enabled: false }), "");
});

test("the budget names WHERE it came from - and never re-words the box's verdict", () => {
  const O = ocppMod();
  // ⚠ The sentence is written ONCE, in the box (lastmgmt/budget.go), and
  // travels verbatim: two renderings of the same verdict must not be able to
  // word it differently, and only the box knows the numbers behind it.
  const note = "Das Ladebudget folgt der Messung am Netzanschluss: 249,3 kW planbar − 20,0 kW übriger Standortbezug = 229,3 kW.";
  assert.strictEqual(
    O.budgetSourceLine({ enabled: true, listening: true, budget_mode: "gemessen", budget_note: note }),
    note);
  // Nothing to say -> nothing said.
  assert.strictEqual(O.budgetSourceLine({ enabled: true, listening: true, budget_mode: "statisch" }), "");
  assert.strictEqual(O.budgetSourceLine({ enabled: true, listening: false, budget_note: note }), "");
  assert.strictEqual(O.budgetSourceLine({ enabled: false, budget_note: note }), "");
  assert.strictEqual(O.budgetSourceLine(null), "");
});

test("a BLIND budget stage reads as a warning even while it still charges", () => {
  const O = ocppMod();
  // Measured = the healthy state.
  assert.strictEqual(O.budgetSourceTone({ enabled: true, budget_mode: "gemessen" }), "ok");
  // Every blind stage is a warning: the budget is being held or pulled in, and
  // the operator's lever is the measurement.
  for (const mode of ["haelt", "zieht_zusammen", "sicherheitsbudget"]) {
    assert.strictEqual(O.budgetSourceTone({ enabled: true, budget_mode: mode }), "warn", mode);
  }
  // Static is honest, not broken - and an unknown word never becomes a
  // warning we invented.
  assert.strictEqual(O.budgetSourceTone({ enabled: true, budget_mode: "statisch" }), "off");
  assert.strictEqual(O.budgetSourceTone({ enabled: true, budget_mode: "irgendwas" }), "off");
  assert.strictEqual(O.budgetSourceTone({ enabled: false }), "off");
  assert.strictEqual(O.budgetSourceTone(null), "off");
});

test("removing a charge point names what STAYS, not only what goes", () => {
  const O = ocppMod();
  const msg = O.removalConsequences("Hof Nord");
  assert.match(msg, /Hof Nord/);
  // A removed station is not a stopped one - it keeps its safe profile and
  // charges slowly on. Hiding that makes the next support call a mystery.
  assert.match(msg, /Sicherheitsprofil/);
  assert.match(msg, /nicht beendet/);
});

/* ====== ocpp.js Stufe 4: PV-Überschussladen + „Jetzt voll laden“ ====== */

test("die Überschuss-Zeile WIEDERHOLT den Satz der Box, sie formuliert ihn nie neu", () => {
  const O = ocppMod();
  // ⚠ Derselbe Grund wie beim Budget: der deutsche Satz entsteht EINMAL, in
  // internal/lastmgmt/surplus.go, und nur die Box kennt die Zahlen dahinter.
  const note = "Ihre Priorität: Nur Sonnenstrom. Für die Fahrzeuge stehen gerade 65,0 kW Sonnenüberschuss zur Verfügung.";
  assert.strictEqual(
    O.surplusLine({ enabled: true, listening: true, surplus_note: note }), note);
  assert.strictEqual(O.surplusLine({ enabled: true, listening: true }), "");
  assert.strictEqual(O.surplusLine({ enabled: false, surplus_note: note }), "");
  assert.strictEqual(O.surplusLine(null), "");
});

test("eine unbelegbare Quelle warnt NUR, wo sie wirklich ein Fahrzeug aufhält", () => {
  const O = ocppMod();
  assert.strictEqual(O.surplusTone({ enabled: true, surplus_mode: "gemessen" }), "ok");
  // „Nur Sonnenstrom" ohne Messung PAUSIERT - das ist eine Warnung.
  assert.strictEqual(
    O.surplusTone({ enabled: true, surplus_mode: "nicht_belegbar", surplus_active: true }), "warn");
  // „Sonne zuerst" ohne Messung lädt weiter - ehrlich, kein Alarm.
  assert.strictEqual(
    O.surplusTone({ enabled: true, surplus_mode: "nicht_belegbar", surplus_active: false }), "off");
  // „Schnell laden" ist gar keine Quelle-Aussage.
  assert.strictEqual(O.surplusTone({ enabled: true, surplus_mode: "aus" }), "off");
  assert.strictEqual(O.surplusTone(null), "off");
});

test("die Ladebudget-Zeile zeigt BEIDE Wahrheiten - sonst liest die Drosselung wie ein Defekt", () => {
  const O = ocppMod();
  const line = O.sourceCapLine({
    surplus_active: true, surplus_kw: 110, budget_kw: 197, source_allocated_kw: 89,
  });
  assert.match(line, /110 kW aus Sonnenüberschuss/);
  assert.match(line, /physisch möglich 197 kW/);
  assert.match(line, /89 kW Ihre Sonne/);
  // Ohne Quelle-Bahn gibt es nichts zu sagen - und nie eine erfundene 0.
  assert.strictEqual(O.sourceCapLine({ surplus_active: false, budget_kw: 197 }), "");
  assert.strictEqual(O.sourceCapLine({ surplus_active: true, budget_kw: 197 }), "");
  assert.strictEqual(O.sourceCapLine(null), "");
});

test("der Fahrplan-Deckel NENNT sich - und schweigt, wo er nicht greift", () => {
  const O = ocppMod();
  // Bindet er, sagt er es: eine Begrenzung ohne Namen liest sich wie ein Defekt.
  assert.match(
    O.planCapLine({ plan_limit_binds: true, plan_limit_kw: 80 }),
    /Fahrplan hält gerade die Lastspitze.*80 kW/);
  // Ein gemeldeter, aber NICHT bindender Deckel ist keine Auskunft.
  assert.strictEqual(O.planCapLine({ plan_limit_binds: false, plan_limit_kw: 400 }), "");
  // Und ein fehlender Plan ist ausdrücklich kein Grund für einen Satz: dann
  // gilt die lokale Logik unverändert (fail-open).
  assert.strictEqual(O.planCapLine({ plan_limit_binds: true }), "");
  assert.strictEqual(O.planCapLine({}), "");
  assert.strictEqual(O.planCapLine(null), "");
});

test("„Jetzt voll laden“ wird nur angeboten, wo es etwas ändern KANN", () => {
  const O = ocppMod();
  const on = { surplus_active: true };
  assert.strictEqual(O.boostable(on, { charging: true }), true);
  // Kein Ladevorgang -> kein Knopf: eine Zusage über ein Fahrzeug, das nicht
  // da ist, wäre erfunden.
  assert.strictEqual(O.boostable(on, { charging: false }), false);
  // Schon übersteuert -> der Knopf sagt jetzt das Gegenteil (siehe Render).
  assert.strictEqual(O.boostable(on, { charging: true, boost: true }), false);
  // Ohne Quelle-Bahn gibt es nichts zu übersteuern.
  assert.strictEqual(O.boostable({ surplus_active: false }, { charging: true }), false);
  assert.strictEqual(O.boostable(null, { charging: true }), false);
});

test("die Übersteuerungs-Rückfrage sagt auch, was GLEICH bleibt", () => {
  const O = ocppMod();
  const msg = O.boostConsequences("Säule 1 · Stecker A");
  assert.match(msg, /Säule 1 · Stecker A/);
  assert.match(msg, /auch mit Netzstrom/);
  // Die zwei Punkte, die eine Übersteuerung ehrlich machen.
  assert.match(msg, /für alle anderen Ladevorgänge unverändert/);
  assert.match(msg, /Anschlussgrenze[\s\S]*gelten weiter/);
  assert.match(msg, /längstens 4 Stunden/);
});

test("ein übersteuerter Ladevorgang SAGT es in seiner Zeile", () => {
  const O = ocppMod();
  const now = Date.UTC(2026, 7, 20, 13, 24);
  const line = O.connectorLine({ charging: true, reason: "laedt", allocated_kw: 50, boost: true }, now);
  // Eine volle Ladung, die niemand angefordert hat, wäre ein stiller Bruch der
  // eigenen Priorität des Kunden.
  assert.match(line, /voll auf Ihren Wunsch/);
  assert.match(O.connectorLine({ charging: true, reason: "laedt", allocated_kw: 50 }, now), /^lädt \(zugeteilt/);
});

/* ====== control.js: die „Auto vor Speicher“-Klemme wird BENANNT ====== */

test("eine Klemme aus „Auto vor Speicher“ nennt die Wahl, die sie verursacht hat", () => {
  const C = load(["control.js"]).VPControl;
  const d = C.deriveCarsFirst({ cars_first_cap_kw: 20 });
  assert.ok(d, "die Klemme muss eine Zeile bekommen");
  assert.match(d.text, /20,0 kW/);
  assert.match(d.text, /Auto vor Speicher/);
  // Ohne Klemme wird NICHTS behauptet.
  assert.strictEqual(C.deriveCarsFirst({}), null);
  assert.strictEqual(C.deriveCarsFirst(null), null);
});

/* ====== commissioning.js: der Flow kennt die portal-verwaltete Anlage ====== */

// stepsPortal fährt dieselbe Ableitung mit dem VIERTEN, additiven Eingang.
function stepsPortal(state, sourceCount) {
  return load(["commissioning.js"]).VPCommissioning.derive(state, sourceCount || 0, NOW, true);
}

test("commissioning: eine portal-verwaltete Anlage legt Geräte im PORTAL an", () => {
  // Befund L6: der Flow versprach hier "Erzeuger & Zähler erfassen ... werden
  // hier nachgetragen" - auf einer Anlage, deren Anlege-Knöpfe alle ausgeblendet
  // sind. Konzept vp-komponenten-einheit-h2 §4.3: "Geräte im PORTAL anlegen".
  const leer = stepsPortal({ pairing_state: "verbunden", cloud_connected: true }, 0);
  const two = leer.steps[1];
  assert.strictEqual(two.title, "Geräte im Portal anlegen");
  assert.strictEqual(two.state, "active");
  assert.match(two.cause, /im VoltPilot-Portal angelegt/);
  assert.doesNotMatch(two.cause, /hier nachgetragen|hier auf der Box/,
    "eine Anlage ohne Anlege-Knopf darf nicht behaupten, hier werde etwas eingerichtet");
  assert.strictEqual(two.action, null, "kein Knopf für eine Handlung, die gesperrt ist");

  // Sehen bleibt lokal - der Anker zeigt auf die Anlage-Gruppe.
  const laeuft = stepsPortal({
    pairing_state: "verbunden", cloud_connected: true,
    inverter: { configured: true, label: "Deye SUN-30K" }, inverter_link: "up",
    last_telemetry: iso(4)
  }, 0);
  assert.strictEqual(laeuft.steps[1].action.label, "Geräte ansehen");
  assert.strictEqual(laeuft.steps[1].action.href, "#anlage");
});

test("commissioning: portal-verwaltet zählt den GEMELDETEN Bestand", () => {
  // Der Erledigt-Stand kommt aus dem, was der Registry-Push wirklich angelegt
  // hat (/api/sources) - es gibt hier keine lokale Eingabe, die zählen könnte.
  const res = stepsPortal({
    pairing_state: "verbunden", cloud_connected: true,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(4)
  }, 2);
  const two = res.steps[1];
  assert.strictEqual(two.state, "done");
  assert.match(two.detail, /2 weitere Geräte – aus dem Portal/);
  assert.strictEqual(two.cause, "", "ein erledigter Schritt nörgelt nicht");
});

test("commissioning: portal-verwaltet bietet den Verbindungstest weiter an", () => {
  // Der Test ist LOKAL und ändert nichts - er bleibt deshalb der eine Weg, den
  // Schritt 3 auf einer stummen portal-verwalteten Anlage anbietet. Möglich ist
  // das erst, seit die Taste an der ZEILE sitzt (inverter.js invRowTestBtn) und
  // nicht mehr im ausgeblendeten Bearbeiten-Formular.
  const stumm = stepsPortal({
    pairing_state: "verbunden", cloud_connected: true,
    inverter: { configured: true, label: "Deye" }, inverter_link: "down"
  }, 0);
  const three = stumm.steps[2];
  assert.strictEqual(three.state, "active");
  assert.strictEqual(three.action.label, "Verbindung prüfen");
  assert.strictEqual(three.action.href, "#wechselrichter");
});

test("commissioning: ohne portal_managed ändert sich nur Schritt 2", () => {
  // Derselbe Zustand, einmal mit dem Drei-Argument-Aufruf und einmal mit dem
  // vierten Argument auf false: kein Wort anders.
  const base = {
    pairing_state: "warte_auf_beanspruchung", cloud_connected: false,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(6)
  };
  const alt = JSON.parse(JSON.stringify(stepsFor(base, 2).steps));
  const neu = JSON.parse(JSON.stringify(
    load(["commissioning.js"]).VPCommissioning.derive(base, 2, NOW, false).steps));
  assert.deepStrictEqual(neu, alt);
  assert.strictEqual(alt[1].title, "Geräte einrichten");
  assert.strictEqual(alt[1].detail, "Deye · 2 weitere Quellen.");
  // Box-verwaltet und leer: die Box bietet das Einrichten an, ohne zu führen.
  const leer = stepsFor({ pairing_state: "verbunden", cloud_connected: true }, 0).steps[1];
  assert.deepStrictEqual(JSON.parse(JSON.stringify(leer.action)),
    { label: "Hier auf der Box einrichten", href: "#anlage", ghost: true });
});

/* ====== commissioning.js: der Ladepark hat keinen Wechselrichter ====== */

test("commissioning: eine Anlage NUR aus Ladepunkten wird trotzdem geführt", () => {
  // Eine Ladepark-Box hat keinen Wechselrichter - ihre Säulen SIND die Geräte,
  // und ihre Messwerte kommen aus den Säulen selbst.
  const res = stepsFor({
    pairing_state: "warte_auf_beanspruchung", cloud_connected: false,
    inverter: null, charge_point_connected: true,
    ocpp: {
      chargers: [
        { id: "saeule-1", connected: true, last_seen_ms: NOW,
          connectors: [{ id: 1, power_kw: 41 }, { id: 2 }] },
        { id: "saeule-2", connected: true, last_seen_ms: NOW, connectors: [{ id: 1 }] }
      ]
    }
  });
  const [portal, geraete, mess] = res.steps;
  // Der Portal-Schritt ist der offene.
  assert.strictEqual(portal.state, "active");
  assert.strictEqual(res.activeNum, 1);
  assert.strictEqual(geraete.state, "done");
  assert.match(geraete.detail, /2 Ladesäulen/);
  // Messwerte kommen aus den Säulen — `last_telemetry` bliebe hier für immer
  // leer, und "noch keine Messwerte" wäre die falscheste aller Aussagen.
  assert.strictEqual(mess.state, "done");
  assert.match(mess.detail, /Ladesäulen/);
});

test("commissioning: eine eingetragene, aber stumme Säule ist NICHT verbunden", () => {
  const res = stepsFor({
    pairing_state: "warte_auf_beanspruchung", inverter: null,
    charge_point_connected: false,
    ocpp: { chargers: [{ id: "saeule-1", connectors: [] }] }
  });
  const [portal, geraete, mess] = res.steps;
  assert.strictEqual(portal.state, "active", "die Kopplung wartet auf keine Säule");
  assert.strictEqual(geraete.state, "done");
  assert.strictEqual(mess.state, "active");
  // Der Grund NENNT den Weg: die Säule wählt uns an, nicht umgekehrt.
  assert.match(mess.cause, /wählt dieses Gerät selbst an/);
  assert.strictEqual(mess.action.href, "#ladepunkte");
});

test("commissioning: ohne Ladepunkte ändert sich KEIN Wort", () => {
  // Der Wächter gegen eine schleichende Verschlechterung jeder Bestandsbox:
  // dieselbe Eingabe wie oben, nur ohne ocpp-Block.
  const base = {
    pairing_state: "warte_auf_beanspruchung", cloud_connected: false,
    inverter: { configured: true, label: "Deye" }, inverter_link: "up",
    last_telemetry: iso(6)
  };
  // JSON-Rundlauf: `load()` baut je Aufruf einen eigenen vm-Realm, dessen
  // Objekt-Prototypen deepStrictEqual sonst auseinanderhält (die dokumentierte
  // vm-Realm-Falle des Hauses).
  const plain = JSON.parse(JSON.stringify(stepsFor(base, 2).steps));
  const withEmptyOcpp = JSON.parse(JSON.stringify(stepsFor({ ...base, ocpp: { chargers: [] } }, 2).steps));
  assert.deepStrictEqual(withEmptyOcpp, plain);
  // Und eine Anlage MIT Wechselrichter, die zusätzlich eine Säule hat, misst
  // über den Wechselrichter: Schritt 3 spricht von dessen Messwerten.
  const both = stepsFor({
    ...base,
    ocpp: { chargers: [{ id: "s1", connected: true, last_seen_ms: NOW }] },
    charge_point_connected: true
  }, 2);
  assert.strictEqual(both.steps[2].detail, "Aktuelle Messwerte kommen an.");
  assert.match(both.steps[1].detail, /Deye · 2 weitere Quellen · 1 Ladesäule/);
});

/* ============ katalogwege.js: der Verbindungsweg gehört dem MODELL ============ */
//
// Katalog-Neustruktur (Konzept data/vp-anlegen-rework/konzept.md, Stufe 1):
// ein Fronius Eco spricht SunSpec Modbus, ein GEN24 die Solar API - und beide
// sind ein Fronius. Die Regeln sind die Anzeige-Hälfte von
// Brand.TransportsFor/FieldsFor/resolveTransport in inverter.go.

const WEG_MARKE = {
  id: "fronius", label: "Fronius", device_type: "inverter",
  communication: "fronius_solar_api",
  fields: [{ key: "ip" }, { key: "port", default: 80 }],
  transports: [
    { communication: "fronius_solar_api", label: "Solar API (HTTP)",
      family: "fronius_solar_api",
      fields: [{ key: "ip" }, { key: "port", default: 80 }, { key: "insecure_tls" }] },
    { communication: "fronius_sunspec", label: "SunSpec über Modbus TCP",
      family: "sunspec_live",
      fields: [{ key: "ip" }, { key: "port", default: 502 }, { key: "unit_id", default: 1 }] }
  ],
  models: [
    { id: "gen24", label: "Fronius GEN24 / Symo / Primo",
      transports: ["fronius_solar_api", "fronius_sunspec"],
      fields: [{ key: "transport", default: "fronius_solar_api",
                 options: [{ value: "fronius_solar_api" }, { value: "fronius_sunspec" }] },
               { key: "ip" }, { key: "port", default: 80 }, { key: "insecure_tls" }] },
    { id: "eco-27", label: "Fronius Eco 27.0-3-S",
      transports: ["fronius_sunspec", "fronius_solar_api"],
      fields: [{ key: "transport", default: "fronius_sunspec",
                 options: [{ value: "fronius_sunspec" }, { value: "fronius_solar_api" }] },
               { key: "ip" }, { key: "port", default: 502 }, { key: "unit_id", default: 1 }] }
  ]
};

// Eine Marke mit GENAU EINEM Weg - der Normalfall (Deye/KOSTAL/go-e/Shelly):
// das Modell trägt seine Registerkarte selbst.
const EIN_WEG = {
  id: "deye", label: "Deye", device_type: "inverter", communication: "solarman_v5",
  fields: [{ key: "ip" }, { key: "port", default: 8899 }, { key: "serial" }],
  transports: [{ communication: "solarman_v5", label: "Solarman-V5",
                 fields: [{ key: "ip" }, { key: "port", default: 8899 }, { key: "serial" }] }],
  models: [{ id: "sun-30k", label: "SUN-30K-SG01HP3-EU", family: "hybrid_3p" }]
};

const KW = () => load(["katalogwege.js"]).VPKatalogWege;
const modell = (b, id) => b.models.find((m) => m.id === id);

test("Wege: das MODELL nennt seinen Weg, ein Modell ohne Angabe erbt den der Marke", () => {
  const K = KW();
  assert.deepStrictEqual(K.wege(WEG_MARKE, modell(WEG_MARKE, "eco-27")),
    ["fronius_sunspec", "fronius_solar_api"], "der Eco liest SunSpec zuerst");
  assert.deepStrictEqual(K.wege(WEG_MARKE, modell(WEG_MARKE, "gen24")),
    ["fronius_solar_api", "fronius_sunspec"], "das GEN24 die Solar API");
  assert.deepStrictEqual(K.wege(EIN_WEG, modell(EIN_WEG, "sun-30k")), ["solarman_v5"]);
});

test("Wege: die Familie folgt dem WEG - ausser das Modell nennt eine eigene", () => {
  const K = KW();
  const eco = modell(WEG_MARKE, "eco-27");
  assert.strictEqual(K.familie(WEG_MARKE, eco), "sunspec_live", "Vorgabeweg des Eco");
  assert.strictEqual(K.familie(WEG_MARKE, eco, "fronius_solar_api"), "fronius_solar_api",
    "auf dem Ausweg gilt dessen Profil - sonst wäre die Umstellung wirkungslos");
  // Deye: die Registerkarte gehört dem PRODUKT, der Weg trägt keine.
  assert.strictEqual(K.familie(EIN_WEG, modell(EIN_WEG, "sun-30k")), "hybrid_3p");
});

test("Wege: OHNE gewähltes Modell gibt es kein Auswahlfeld - und mit einem Weg auch nicht", () => {
  const K = KW();
  assert.deepStrictEqual(K.felder(WEG_MARKE, null).map((f) => f.key), ["ip", "port"],
    "ohne Modell entscheidet die Marke - eine Frage zu einem unbenannten Gerät wäre sinnlos");
  assert.deepStrictEqual(K.felder(EIN_WEG, modell(EIN_WEG, "sun-30k")).map((f) => f.key),
    ["ip", "port", "serial"], "ein Weg = nichts zu wählen");
  assert.deepStrictEqual(K.felder(WEG_MARKE, modell(WEG_MARKE, "eco-27")).map((f) => f.key),
    ["transport", "ip", "port", "unit_id"], "mehrere Wege: das Auswahlfeld steht voran");
  assert.deepStrictEqual(
    K.felder(WEG_MARKE, modell(WEG_MARKE, "eco-27"), "fronius_solar_api").map((f) => f.key),
    ["transport", "ip", "port", "insecure_tls"], "der Ausweg zeigt SEINE Felder");
});

test("Wege: ein MODELLWECHSEL setzt auf den Vorgabeweg des NEUEN Modells zurück", () => {
  const K = KW();
  const eco = modell(WEG_MARKE, "eco-27");
  const gen24 = modell(WEG_MARKE, "gen24");
  // Derselbe Stand: die getroffene Wahl bleibt stehen.
  assert.strictEqual(
    K.gewaehlterWeg(WEG_MARKE, eco, { modell: "eco-27", feldWert: "fronius_solar_api" }),
    "fronius_solar_api", "eine ausdrückliche Wahl überlebt ein Neuzeichnen");
  // Anderes Modell: der Weg des Vorgängers wäre eine Übersteuerung, die
  // niemand gewählt hat.
  assert.strictEqual(
    K.gewaehlterWeg(WEG_MARKE, gen24, { modell: "eco-27", feldWert: "fronius_sunspec" }),
    "fronius_solar_api");
  // Ein Weg, den das Modell gar nicht kennt, zählt nie.
  assert.strictEqual(
    K.gewaehlterWeg(EIN_WEG, modell(EIN_WEG, "sun-30k"),
      { modell: "sun-30k", feldWert: "fronius_sunspec" }), "solarman_v5");
  // Eine GESPEICHERTE Auswahl trägt ihren Weg als `communication`.
  assert.strictEqual(
    K.gewaehlterWeg(WEG_MARKE, gen24, { gespeichert: "fronius_sunspec" }), "fronius_sunspec");
});

test("Wege: beim Wechsel überlebt nur, was WIRKLICH eingetippt wurde", () => {
  const K = KW();
  const eco = modell(WEG_MARKE, "eco-27");
  // ⚠ vm-Realm: ein im Kontext gebautes Objekt trägt dessen eigene Prototypen -
  // vor dem Vergleich einmal durch JSON (die dokumentierte Regel).
  const rein = (o) => JSON.parse(JSON.stringify(o));
  const alt = K.vorgaben(K.felder(WEG_MARKE, eco, "fronius_sunspec"));
  assert.deepStrictEqual(rein(alt), { transport: "fronius_sunspec", port: 502, unit_id: 1 });
  const behalten = K.ohneVorgaben(
    { transport: "fronius_solar_api", ip: "192.168.210.40", port: 502, unit_id: 1 }, alt);
  assert.deepStrictEqual(rein(behalten),
    { transport: "fronius_solar_api", ip: "192.168.210.40" },
    "der vorbelegte Port 502 wäre auf der Solar API falsch");
  const getippt = K.ohneVorgaben({ ip: "192.168.210.40", port: 8080 }, alt);
  assert.strictEqual(getippt.port, 8080, "ein wirklich eingetippter Port bleibt stehen");
});

test("Wege: eine VERSTECKTE Alias-Marke wird nie angeboten", () => {
  const K = KW();
  const sichtbar = K.sichtbar([
    { id: "fronius" }, { id: "fronius_sunspec", hidden: true }, { id: "deye" }
  ]).map((b) => b.id);
  assert.deepStrictEqual(sichtbar, ["fronius", "deye"]);
});

/* ==================== modellsuche.js: die MODELL-SUCHE ==================== */
//
// Sie ist der PRIMÄRE Weg zum Modell (Captain 21.08.2026) und läuft über ALLE
// Marken. Die zwei Regeln, die hier hängen: schreibweisen-tolerant vergleichen,
// aber im ORIGINAL hervorheben.

const KATALOG = {
  brands: [
    {
      id: "deye", label: "Deye", communication: "solarman_v5",
      families: [{ id: "hybrid_3p", label: "Hybrid, 3-phasig" }],
      models: [
        { id: "sun-30k-sg01hp3", label: "SUN-30K-SG01HP3-EU", family: "hybrid_3p", rated_kw: 30 },
        { id: "sun-12k-sg04lp3", label: "SUN-12K-SG04LP3-EU", family: "hybrid_3p", rated_kw: 12 }
      ]
    },
    {
      id: "fronius_sunspec", label: "Fronius (Modbus / SunSpec)", communication: "fronius_sunspec",
      families: [], models: [{ id: "eco-27", label: "Eco 27.0-3-S", rated_kw: 27 }]
    }
  ]
};

const suche = (q) => load(["modellsuche.js"]).VPModellSuche.suche(KATALOG, q);

test("Modell-Suche: die Anbindung der Zeile ist die des MODELLS, nicht die der Marke", () => {
  // Seit der Katalog-Neustruktur haengt der Verbindungsweg am Geraet: die
  // Eco-Zeile darf nicht die Anbindung des GEN24 tragen.
  const zwei = {
    brands: [{
      id: "fronius", label: "Fronius", communication: "fronius_solar_api",
      families: [],
      models: [
        { id: "gen24", label: "Fronius GEN24", transports: ["fronius_solar_api"] },
        { id: "eco-27", label: "Fronius Eco 27.0-3-S", transports: ["fronius_sunspec"] }
      ]
    }]
  };
  const r = load(["modellsuche.js"]).VPModellSuche.suche(
    zwei, "fronius", (brand, m) => (m.transports[0] === "fronius_sunspec"
      ? "SunSpec über Modbus TCP" : "Solar API (HTTP)"));
  const byId = Object.fromEntries(r.treffer.map((t) => [t.model.id, t.zusatz]));
  assert.match(byId["eco-27"], /SunSpec/);
  assert.match(byId["gen24"], /Solar API/);
});

test("Modell-Suche: eine VERSTECKTE Alias-Marke taucht NIE als Treffer auf", () => {
  // Die Katalog-Neustruktur laesst abgeloeste Marken-Kennungen aufloesbar
  // (eine Bestandsanlage traegt sie), aber nicht mehr anbieten - sonst stuende
  // dasselbe Geraet zweimal in der Liste und der Kunde muesste raten.
  const mitAlias = {
    brands: [
      KATALOG.brands[0],
      {
        id: "fronius", label: "Fronius", communication: "fronius_solar_api",
        families: [], models: [{ id: "eco-27", label: "Fronius Eco 27.0-3-S", rated_kw: 27 }]
      },
      {
        id: "fronius_sunspec", label: "Fronius", hidden: true,
        superseded_by: "fronius", communication: "fronius_sunspec",
        families: [], models: [{ id: "eco-27", label: "Fronius Eco 27.0-3-S", rated_kw: 27 }]
      }
    ]
  };
  const r = load(["modellsuche.js"]).VPModellSuche.suche(mitAlias, "eco 27");
  assert.strictEqual(r.treffer.length, 1, "genau ein Treffer, nicht zwei gleiche");
  assert.strictEqual(r.treffer[0].brand, "fronius");
});

test("Modell-Suche: findet über ALLE Marken - ohne dass eine Marke gewählt ist", () => {
  // Der Kunde tippt, was auf dem Typenschild steht; welche Katalog-Marke das
  // ist, muss er nicht wissen.
  const r = suche("eco 27");
  assert.strictEqual(r.treffer.length, 1);
  assert.strictEqual(r.treffer[0].brand, "fronius_sunspec");
  assert.strictEqual(r.treffer[0].model.id, "eco-27");
});

test("Modell-Suche: ist tolerant gegen Bindestriche, Leerzeichen und Groß/klein", () => {
  // Genau die Schreibweisen, an denen die frühere rohe Suche scheiterte.
  for (const q of ["SUN-30K", "sun 30k", "sun30k", "SUN30k", "sUn-30 K"]) {
    // VM-REALM: die Liste kommt aus dem vm-Kontext - erst spreaden, dann vergleichen.
    const ids = [...suche(q).treffer].map((t) => t.model.id);
    assert.deepStrictEqual(ids, ["sun-30k-sg01hp3"], "fand nichts für: " + q);
  }
});

test("Modell-Suche: jeder Begriff muss vorkommen (UND, nicht ODER)", () => {
  assert.strictEqual(suche("deye 12k").treffer.length, 1);
  // "deye eco" gibt es nicht - eine ODER-Suche fände hier drei Geräte.
  assert.strictEqual(suche("deye eco").treffer.length, 0);
});

test('Modell-Suche: der Zusatz beantwortet „ist das meins?“ ohne Klick', () => {
  const t = suche("sg01hp3").treffer[0];
  assert.match(t.zusatz, /30 kW/);
  assert.match(t.zusatz, /Hybrid, 3-phasig/);
});

test("Modell-Suche: eine unbekannte Nennleistung wird WEGGELASSEN, nie als 0 kW erfunden", () => {
  const ohne = {
    brands: [{ id: "x", label: "X", families: [], models: [{ id: "m", label: "Modell M" }] }]
  };
  const t = load(["modellsuche.js"]).VPModellSuche.suche(ohne, "modell").treffer[0];
  assert.ok(!/kW/.test(t.zusatz), "erfand eine Leistung: " + t.zusatz);
});

test("Modell-Suche: ohne Treffer steht der WEG da, nicht nur Leere", () => {
  const r = suche("huawei");
  assert.strictEqual(r.treffer.length, 0);
  assert.match(r.leer, /huawei/);
  assert.match(r.leer, /Marken-Auswahl/);
});

test("Modell-Suche: eine leere Eingabe behauptet NICHTS", () => {
  for (const q of ["", "   "]) {
    const r = suche(q);
    assert.strictEqual(r.treffer.length, 0);
    assert.strictEqual(r.leer, null, "eine leere Eingabe ist kein Fehlschlag");
    assert.strictEqual(r.zaehler, null);
  }
});

test("Modell-Suche: hebt im ORIGINAL hervor - quer über den Bindestrich", () => {
  const S = load(["modellsuche.js"]).VPModellSuche;
  // Die Fundstelle liegt in der normalisierten Fassung ("sun30k"); markiert
  // werden muss der Text, den der Kunde liest.
  const teile = JSON.parse(JSON.stringify(S.hervorheben("SUN-30K-SG01HP3", ["sun30k"])));
  assert.deepStrictEqual(teile, [
    { text: "SUN-30K", treffer: true },
    { text: "-SG01HP3", treffer: false }
  ]);
});

test("Modell-Suche: eine Kappung wird GESAGT, nie verschwiegen", () => {
  const S = load(["modellsuche.js"]).VPModellSuche;
  const viele = {
    brands: [{
      id: "x", label: "X", families: [],
      models: Array.from({ length: S.MAX_TREFFER + 3 }, (_, i) => ({ id: "m" + i, label: "Modell " + i }))
    }]
  };
  const r = S.suche(viele, "modell");
  assert.strictEqual(r.treffer.length, S.MAX_TREFFER);
  assert.match(r.zaehler, new RegExp(String(S.MAX_TREFFER + 3)));
});

/* ============ pickerregeln.js: DIE REGELN DES VpPicker DER BOX ============ */
//
// Der Picker der Box ist die vanilla-Zwillings-Fassung des Portal-VpPicker
// (Konzept `vp-picker-system`, Welle 3). Die TASTATUR ist hier ein
// Rechen-Gegenstand, kein Nebeneffekt: „der Eigenbau darf dem nativen Select in
// NICHTS nachstehen" ist nur prüfbar, wenn die Bewegung eine Funktion ist.
//
// Geladen wird IMMER zusammen mit modellsuche.js - die Regeln holen ihre
// Such-Toleranz von dort, damit auf einer Seite nicht zwei Toleranzen wohnen.

const P = () => load(["modellsuche.js", "pickerregeln.js"]).VPPickerRegeln;

const MARKEN = [
  { value: "deye", label: "Deye", sub: "Solarman-V5" },
  { value: "generic_modbus", label: "Anderer Hersteller (Modbus / SunSpec)", sub: "Modbus TCP" },
  { value: "fronius", label: "Fronius", sub: "Solar API" },
  { value: "kostal", label: "Kostal", sub: "Modbus TCP" }
];

// Ein Katalog mit Gruppen, wie ihn der Quellen-Drawer für die Deye-Modelle baut.
const MODELLE = [
  { value: "sun-30k", label: "SUN-30K-SG01HP3-EU", sub: "30 kW · Hybrid 3-phasig", group: "hybrid_3p", keywords: "hybrid_3p" },
  { value: "sun-12k", label: "SUN-12K-SG04LP3-EU", sub: "12 kW · Hybrid 3-phasig", group: "hybrid_3p" },
  { value: "sun-5k", label: "SUN-5K-SG03LP1-EU", sub: "5 kW · Hybrid 1-phasig", group: "hybrid_1p" }
];
const MODELL_GRUPPEN = [{ key: "hybrid_3p", label: "Hybrid, 3-phasig" }, { key: "hybrid_1p", label: "Hybrid, 1-phasig" }];

test("Picker: die Suche erscheint erst, wenn eine Liste sie braucht", () => {
  const R = P();
  // Sieben Zeilen liest man schneller, als man tippt - ein leeres Suchfeld
  // darüber sähe aus, als fehlte etwas.
  assert.strictEqual(R.sucheSichtbar(4), false);
  assert.strictEqual(R.sucheSichtbar(R.SUCHE_AB - 1), false);
  assert.strictEqual(R.sucheSichtbar(R.SUCHE_AB), true);
  // Der Aufrufer darf beides erzwingen.
  assert.strictEqual(R.sucheSichtbar(2, "immer"), true);
  assert.strictEqual(R.sucheSichtbar(99, "nie"), false);
});

test("Picker: ohne Eingabe bleibt die Reihenfolge des Aufrufers unangetastet", () => {
  // Eine Liste, die sich beim Öffnen umsortiert, nimmt jedem seine Ortskenntnis.
  const zeilen = P().suche(MARKEN, "", []).zeilen;
  assert.deepStrictEqual([...zeilen.map((z) => z.key)], ["deye", "generic_modbus", "fronius", "kostal"]);
});

test("Picker: die Suche ist schreibweisen-tolerant (dieselbe wie die Modell-Suche)", () => {
  const R = P();
  for (const q of ["sun 30k", "SUN30K", "sun-30k"]) {
    const treffer = R.suche(MODELLE, q, MODELL_GRUPPEN).zeilen.filter((z) => z.art === "option");
    assert.strictEqual(treffer.length, 1, q + " fand " + treffer.length);
    assert.strictEqual(treffer[0].key, "sun-30k");
  }
});

test("Picker: durchsucht wird AUCH die Nebenzeile, die Gruppe und die Stichwörter", () => {
  const R = P();
  // Nebenzeile ("Modbus TCP") - zwei Marken teilen sie.
  assert.strictEqual(R.suche(MARKEN, "modbus", []).anzahl, 2);
  // Gruppen-Beschriftung: „1-phasig" steht nur in der Gruppe bzw. Nebenzeile.
  assert.strictEqual(R.suche(MODELLE, "1-phasig", MODELL_GRUPPEN).anzahl, 1);
  // Stichwort: `hybrid_3p` steht in KEINER sichtbaren Zeile des ersten Modells,
  // nur in `keywords` - es macht die Suche tolerant, ohne die Zeile zu füllen.
  assert.strictEqual(R.suche([MODELLE[0]], "hybrid_3p", []).anzahl, 1);
});

test("Picker: was mit der Eingabe BEGINNT, steht oben", () => {
  const R = P();
  // „fronius" trifft die Marke Fronius (Anfang) und - über die Nebenzeile -
  // nichts sonst; „modbus" trifft zwei Nebenzeilen, „kostal" den Namen.
  const zeilen = R.suche(
    [{ value: "a", label: "Zweitgerät", sub: "Deye Solarman" },
     { value: "b", label: "Deye SUN-30K", sub: "Hybrid" }],
    "deye", []
  ).zeilen;
  assert.deepStrictEqual([...zeilen.map((z) => z.key)], ["b", "a"], "Namens-Treffer muss oben stehen");
});

test("Picker: Gruppen werden gebündelt und tragen ihre Überschrift", () => {
  const zeilen = P().suche(MODELLE, "", MODELL_GRUPPEN).zeilen;
  assert.deepStrictEqual(
    [...zeilen.map((z) => (z.art === "gruppe" ? "#" + z.label : z.key))],
    ["#Hybrid, 3-phasig", "sun-30k", "sun-12k", "#Hybrid, 1-phasig", "sun-5k"]
  );
});

test("Picker: eine GESPERRTE Zeile bleibt sichtbar und nennt ihren Grund", () => {
  const R = P();
  const mit = [
    { value: "erz", label: "Erzeuger" },
    { value: "netz", label: "Netz-Zähler", disabled: true, disabledHint: "Bereits eingerichtet" }
  ];
  const s = R.suche(mit, "", []);
  // Sie ist die Antwort auf „warum kann ich das nicht wählen?" - sie darf nicht
  // verschwinden ...
  assert.strictEqual(s.anzahl, 2);
  assert.strictEqual(s.zeilen[1].option.disabledHint, "Bereits eingerichtet");
  // ... aber die Tastatur springt NIE auf sie.
  assert.deepStrictEqual([...R.waehlbare(s.zeilen)], [0]);
  assert.strictEqual(R.naechster(s.zeilen, 0, 1), 0, "darf nicht auf die Gesperrte wandern");
});

test("Picker: ohne Treffer steht ein Satz da, nie ein stiller leerer Bereich", () => {
  const R = P();
  const s = R.suche(MARKEN, "huawei", []);
  assert.strictEqual(s.anzahl, 0);
  assert.match(s.leer, /huawei/);
  // Der Aufrufer darf den Satz überschreiben (jede Fläche kennt ihren Weg).
  assert.strictEqual(R.suche(MARKEN, "huawei", [], () => "Nichts da.").leer, "Nichts da.");
  // Und eine wirklich leere Liste sagt das ehrlich statt „nichts gefunden".
  assert.match(R.suche([], "", []).leer, /noch nichts zur Auswahl/);
});

test("Picker: die Pfeiltasten laufen NICHT um - wie das native Select", () => {
  const R = P();
  const zeilen = R.suche(MODELLE, "", MODELL_GRUPPEN).zeilen;   // 0=Gruppe,1,2,3=Gruppe,4
  const ziele = R.waehlbare(zeilen);
  assert.deepStrictEqual([...ziele], [1, 2, 4]);
  // Aus dem Nichts: abwärts an den Anfang, aufwärts ans Ende.
  assert.strictEqual(R.naechster(zeilen, -1, 1), 1);
  assert.strictEqual(R.naechster(zeilen, -1, -1), 4);
  // Über die Gruppen-Überschrift hinweg.
  assert.strictEqual(R.naechster(zeilen, 2, 1), 4);
  // Am Ende bleibt es stehen, statt an den Anfang zu springen.
  assert.strictEqual(R.naechster(zeilen, 4, 1), 4);
  assert.strictEqual(R.naechster(zeilen, 1, -1), 1);
  // Bild-ab/-auf springen weit, aber nie über den Rand.
  assert.strictEqual(R.naechster(zeilen, 1, 10), 4);
  assert.strictEqual(R.naechster(zeilen, 4, -10), 1);
  // Ein Anker AUF der Überschrift wandert in die Richtung weiter.
  assert.strictEqual(R.naechster(zeilen, 3, 1), 4);
  assert.strictEqual(R.naechster(zeilen, 3, -1), 2);
});

test("Picker: beim Öffnen steht der Anker auf dem GEWÄHLTEN Wert", () => {
  const R = P();
  const zeilen = R.suche(MODELLE, "", MODELL_GRUPPEN).zeilen;
  assert.strictEqual(R.ersteAktive(zeilen, "sun-5k"), 4);
  // Ohne Wert (oder wenn er herausgefiltert ist): die erste wählbare Zeile.
  assert.strictEqual(R.ersteAktive(zeilen, null), 1);
  assert.strictEqual(R.ersteAktive(zeilen, "gibtsnicht"), 1);
  assert.strictEqual(R.ersteAktive([], null), -1);
});

test("Picker: Tippen-zum-Springen tut, was das native Select tut", () => {
  const R = P();
  const zeilen = R.suche(MARKEN, "", []).zeilen;
  // Es springt auf den ANFANG der Hauptzeile ...
  assert.strictEqual(R.tippSprung(zeilen, "fr", -1), 2);
  assert.strictEqual(R.tippSprung(zeilen, "k", -1), 3);
  // ... ab der aktuellen Position, danach von vorn.
  assert.strictEqual(R.tippSprung(zeilen, "d", 2), 0);
  // Ein wiederholter gleicher Buchstabe bleibt stehen, statt zu wandern.
  assert.strictEqual(R.tippSprung(zeilen, "dd", 0), -1);
  assert.strictEqual(R.tippSprung(zeilen, "deye", 0), 0);
  // Und es ist genauso schreibweisen-tolerant wie die Suche.
  assert.strictEqual(R.tippSprung(zeilen, "andererhersteller", -1), 1);
});

test("Picker: der Auslöser zeigt den Wert - und der LEERE String ist ein Wert", () => {
  const R = P();
  assert.strictEqual(R.ausloeserText(MARKEN, "fronius", "Bitte wählen"), "Fronius");
  // Ein Wert, den die Liste NICHT kennt, fällt auf den Platzhalter zurück.
  assert.strictEqual(R.ausloeserText(MARKEN, "huawei", "Bitte wählen"), "Bitte wählen");
  assert.strictEqual(R.ausloeserText(MARKEN, null, "Bitte wählen"), "Bitte wählen");
  // ⚠ `""` ist eine gültige Wahl, wenn die Liste sie führt - genau wie im
  // nativen `<option value="">`.
  const mitLeer = [{ value: "", label: "Automatisch" }].concat(MARKEN);
  assert.strictEqual(R.ausloeserText(mitLeer, "", "Bitte wählen"), "Automatisch");
});

test("Picker: die Ansage behauptet nur, was gezählt wurde", () => {
  const R = P();
  // Ohne Suche steht die Liste vollständig da - eine Trefferzahl wäre Lärm.
  assert.strictEqual(R.ansage(R.suche(MARKEN, "", []), ""), "");
  assert.strictEqual(R.ansage(R.suche(MARKEN, "modbus", []), "modbus"), "2 Treffer");
  assert.strictEqual(R.ansage(R.suche(MARKEN, "fronius", []), "fronius"), "1 Treffer");
  // Ohne Treffer wird der GRUND angesagt, nie eine Null.
  assert.match(R.ansage(R.suche(MARKEN, "huawei", []), "huawei"), /huawei/);
});

test("Picker: die Fundstellen werden im ORIGINAL hervorgehoben", () => {
  const R = P();
  const zeile = R.suche(MODELLE, "sun30k", MODELL_GRUPPEN).zeilen.find((z) => z.art === "option");
  const teile = JSON.parse(JSON.stringify(zeile.label));
  assert.deepStrictEqual(teile, [
    { text: "SUN-30K", treffer: true },
    { text: "-SG01HP3-EU", treffer: false }
  ]);
  // Eine Zeile ohne Nebenzeile behauptet keine.
  assert.strictEqual(R.suche(MARKEN, "deye", []).zeilen[0].sub !== null, true);
  assert.strictEqual(R.suche([{ value: "x", label: "X" }], "x", []).zeilen[0].sub, null);
});

/* --- vppicker.js: die VERANKERUNG (die eine Geometrie-Regel der Fläche) --- */
//
// Der Rest von vppicker.js ist DOM und gehört in den Browser-Beweis; `platziere`
// ist reine Arithmetik und deshalb hier prüfbar. Sie ist der Grund, aus dem das
// Panel an `document.body` hängt statt im Feld: die Wirte dieser Seite tragen
// Scroll- und Überlauf-Grenzen.

function feld(r) {
  return { getBoundingClientRect: () => r };
}

test("Picker-Panel: es klappt nach OBEN, wenn unten kein Platz ist", () => {
  const V = load(["modellsuche.js", "pickerregeln.js", "vppicker.js"]).VPPicker;
  const sicht = { w: 1440, h: 800 };
  const panel = { offsetHeight: 300 };

  // Genug Luft darunter: normal, unter dem Feld.
  const unten = V.platziere(feld({ top: 100, bottom: 146, left: 200, width: 320 }), panel, sicht);
  assert.strictEqual(unten.oben, false);
  assert.strictEqual(unten.top, 150);
  assert.strictEqual(unten.left, 200);

  // Feld weit unten: der Umschlag greift, das Panel steht ÜBER dem Feld.
  const oben = V.platziere(feld({ top: 700, bottom: 746, left: 200, width: 320 }), panel, sicht);
  assert.strictEqual(oben.oben, true);
  assert.strictEqual(oben.top, 700 - 4 - 300);
});

test("Picker-Panel: es wird waagerecht in den sichtbaren Bereich geklemmt", () => {
  const V = load(["modellsuche.js", "pickerregeln.js", "vppicker.js"]).VPPicker;
  const sicht = { w: 375, h: 812 };   // Telefon-Breite als Rechenfall
  const p = V.platziere(feld({ top: 40, bottom: 86, left: 300, width: 320 }), { offsetHeight: 200 }, sicht);
  // 300 + 320 liefe rechts hinaus - also links geklemmt, mit 12 px Rand.
  assert.strictEqual(p.left, 375 - 320 - 12);
  assert.ok(p.left + p.width <= 375 - 12);
});

test("Picker-Panel: schmaler als die Mindestbreite wird es nie", () => {
  const V = load(["modellsuche.js", "pickerregeln.js", "vppicker.js"]).VPPicker;
  // Darunter passt keine Nebenzeile mehr - ein 140 px breites Feld (die
  // Testleistung der Kalibrierung) bekommt trotzdem ein lesbares Panel.
  const p = V.platziere(feld({ top: 40, bottom: 80, left: 20, width: 140 }), { offsetHeight: 120 }, { w: 1440, h: 800 });
  assert.strictEqual(p.width, V.MIN_PANEL_PX);
});

test("Picker: die Vorwahl ist die des nativen Select - erste Zeile, wenn nichts gesetzt ist", () => {
  // ⚠ `onBrandChange` fände sonst gar keine Marke: ein `<select>` steht ab dem
  // Moment, in dem es seine Optionen bekommt, auf seiner ersten Zeile. Nur ein
  // ausdrückliches `ohneVorwahl` lässt den Platzhalter stehen.
  const R = P();
  assert.strictEqual(R.ausloeserText(MARKEN, MARKEN[0].value, "Bitte wählen"), "Deye");
  // Die Regel selbst wohnt in vppicker.js; hier steht sie als AUSSAGE, damit
  // ein späterer Umbau sie nicht unbemerkt umdreht.
  const quelle = fs.readFileSync(path.join(STATIC, "vppicker.js"), "utf8");
  assert.match(quelle, /ohneVorwahl/, "das ausdrückliche Opt-out muss es geben");
  assert.match(quelle, /optionen\[0\]\.value/, "ohne Wert steht die erste Zeile");
});

test("Picker: die Beschriftung wird ERST beim Montieren verknüpft", () => {
  // Im Browser gefunden: ein `for` im Markup zeigt bis zum Montieren ins Leere
  // (Chrome: „Incorrect use of <label for=…>"), und die Beschriftung eines
  // dynamisch gebauten Feldes hängt beim Montieren noch gar nicht im Dokument -
  // deshalb reicht der Aufrufer sie als ELEMENT durch (`labelEl`).
  const quelle = fs.readFileSync(path.join(STATIC, "vppicker.js"), "utf8");
  assert.match(quelle, /opts\.labelEl \|\| doc\.getElementById\(opts\.labelledBy\)/);
  assert.match(quelle, /lbl\.htmlFor = basisId/);
  // Und das Markup trägt deshalb KEIN `for` auf den vier Picker-Beschriftungen.
  const html = fs.readFileSync(path.join(STATIC, "einrichten.html"), "utf8");
  for (const id of ["brandLabel", "calMagLabel", "srcBrandLabel", "srcModelLabel"]) {
    assert.match(html, new RegExp('<label id="' + id + '">'),
      id + ' darf im Markup kein for tragen');
  }
});

test("Die Einrichten-Seite trägt KEIN natives Auswahlfeld mehr (Welle 3)", () => {
  // Der Beweis der Welle: `grep '<select'` über die ausgelieferten Seiten = 0.
  for (const datei of ["einrichten.html", "index.html", "einstellungen.html", "inverter.html"]) {
    const html = fs.readFileSync(path.join(STATIC, datei), "utf8");
    assert.ok(!/<select/i.test(html), datei + " trägt noch ein natives Auswahlfeld");
  }
  // Auch nicht nachträglich gebaut: kein Skript erzeugt eines.
  for (const datei of fs.readdirSync(STATIC).filter((f) => f.endsWith(".js"))) {
    const js = fs.readFileSync(path.join(STATIC, datei), "utf8");
    assert.ok(!/createElement\((["'])select\1\)/.test(js) && !/\bel\((["'])select\1/.test(js),
      datei + " erzeugt ein natives Auswahlfeld zur Laufzeit");
  }
});

/* =================== Datenfreigabe: the mirror card ===================
   Backlog vp-mirror-blocks-anzeige - the two Falschanzeigen of 30.07.:
   (1) "0 gelernte Registerbereiche" while the mirror provably delivers,
   (2) the accordion head reading "Aus" over a card reading "Bereit".
   ==================================================================== */

// mirrorApi loads mirror.js in a DOM-less context: the pure part hangs off
// window BEFORE the `if (!card) return` early exit, so it is testable without
// a page (the VPGroups/VPControl pattern).
function mirrorApi() {
  return load(["mirror.js"]).VPMirror;
}

test("the mirror detail names the DELIVERY facts and hides a meaningless zero", () => {
  const M = mirrorApi();

  // The live 30.07. case: both units answer with real values, and nothing had
  // to be learned because the primary poll already covers the reads.
  const serving = M.detailLine({
    native_unit: 1, vp_unit: 100, stale_after_s: 90,
    learned_blocks: [], raw_age_s: 3, telemetry_age_s: 7
  });
  assert.match(serving, /Gerät 1 = Original-Register des Wechselrichters · vor 3 s/);
  assert.match(serving, /Gerät 100 = VoltPilot-Standardwerte · vor 7 s/);
  assert.match(serving, /Frische-Schwelle 90 s/);
  // The misleading headline is GONE: a zero count claims nothing.
  assert.ok(!/gelernte Registerbereiche/.test(serving), serving);
  assert.ok(!/\b0 /.test(serving), "a bare zero must not appear: " + serving);

  // Learned blocks are named only when there really are some.
  const learned = M.detailLine({ learned_blocks: [{ start: 1280, count: 2 }, { start: 1536, count: 4 }] });
  assert.match(learned, /2 zusätzlich gelernte Registerbereiche/);
});

test("the mirror detail says 'noch keine Daten' instead of pretending freshness", () => {
  const M = mirrorApi();

  // Just enabled, nothing polled yet: both ages are absent - and absent is
  // NOT "vor 0 s". Defaults fill in for the unit numbers only.
  const fresh = M.detailLine({});
  assert.match(fresh, /Gerät 1 = Original-Register des Wechselrichters · noch keine Daten/);
  assert.match(fresh, /Gerät 100 = VoltPilot-Standardwerte · noch keine Daten/);
  assert.match(fresh, /Frische-Schwelle 90 s/);
  assert.ok(!/vor \d+ s/.test(fresh), fresh);

  // A measured zero IS a value ("read this very second"), never "no data".
  assert.match(M.detailLine({ raw_age_s: 0 }), /Original-Register des Wechselrichters · vor 0 s/);

  // Null-safe: an unreachable /api/mirror must not crash the card.
  assert.strictEqual(typeof M.detailLine(null), "string");
});

test("the mirror state is published from ONE source, null until the first poll", () => {
  const M = mirrorApi();
  // No card in this context -> render() never ran -> honestly nothing known.
  assert.strictEqual(M.state(), null);
});

test("the Datenfreigabe head says '…' while unknown and never claims 'Aus'", () => {
  const G = groupsApi();

  // (a) BEFORE the first /api/mirror answer: unknown, and it SAYS so. This is
  //     the 30.07. bug - it used to render "Aus" next to a card showing
  //     "Bereit", i.e. a claim nobody had measured.
  const unknown = G.datenfreigabeSummary(null, "192.168.0.10");
  assert.strictEqual(unknown.text, "…");
  assert.strictEqual(unknown.tone, "off");
  assert.strictEqual(unknown.problemKey, null);

  // (b) a MEASURED off is still "Aus" - the honest claim keeps its wording.
  assert.strictEqual(G.datenfreigabeSummary({ enabled: false }, "h").text, "Aus");

  // (c) and the running mirror the card calls "Bereit" reads the same way in
  //     the head.
  const running = G.datenfreigabeSummary({ enabled: true, running: true, advertise_port: 502 }, "192.168.0.10");
  assert.strictEqual(running.text, "An · 192.168.0.10:502 · nur Lesen");
  assert.strictEqual(running.tone, "ok");

  // Unknown must never auto-open the group (it is not a problem).
  assert.strictEqual(G.shouldAutoOpen(null, unknown.problemKey), false);
});

/* ===================== flowrollen.js: die ROLLEN der Betrieb-Seite ===================== */
//
// Befund L3 (Scout vp-portal-box-spiegel-s2): seit PR 550 liefert die
// Go-Topologie für eine Wallbox/einen Ladepunkt `charging` bzw. `charging-own`
// statt `consumer`. Kannte das Box-JavaScript das Wort nicht, verschwand die
// Wallbox mit dem Edge-Release .31 STILL aus Kachel-Leiste UND Energiefluss.

function rollen() {
  return load(["flowrollen.js"]).VPFlowRollen;
}

/** Ein Rollen-Knoten des Read-Models mit N Mitgliedern. */
function knoten(role, opts) {
  opts = opts || {};
  const members = (opts.members || ["Gerät"]).map((label, i) => ({
    entity_id: role + "-" + i, label, primary: false,
    value_kw: opts.memberKw === undefined ? opts.kw : opts.memberKw
  }));
  return {
    role,
    value_kw: opts.kw === undefined ? null : opts.kw,
    soc_pct: opts.soc === undefined ? null : opts.soc,
    flow_active: !!opts.active,
    direction: opts.direction || "",
    members
  };
}

const HAUS = knoten("consumer", { members: ["Hausverbrauch"], kw: 1.2, active: true, direction: "out" });

test("Rollen: eine Wallbox bekommt ihre Kachel UND ihren Knoten zurück", () => {
  const R = rollen();
  const topo = { nodes: [HAUS, knoten("charging", { members: ["Wallbox Garage"], kw: 7.4, active: true, direction: "out" })] };

  // (a) Kachel: der PORTAL-Name, Leistung und Zustand wie bei einem Verbraucher.
  const kacheln = R.deriveTiles(topo);
  const laden = kacheln.filter((t) => t.icon === "battery-charging");
  assert.strictEqual(laden.length, 1, "genau eine Lade-Kachel je Ladepunkt");
  assert.strictEqual(laden[0].title, "Wallbox Garage");
  assert.strictEqual(laden[0].valueText, "7,4");
  assert.strictEqual(laden[0].unit, "kW");
  assert.strictEqual(laden[0].stateLabel, "lädt");
  assert.strictEqual(laden[0].subLine, "");

  // (b) Knoten: vorhanden, mit dem Kunden-Wort "Laden".
  const L = R.flowLayout(topo);
  const v = L.vertices.filter((x) => x.role === "charging");
  assert.strictEqual(v.length, 1, "der Lade-Knoten fehlt");
  assert.strictEqual(v[0].label, "Laden");
  assert.strictEqual(v[0].value, "7,4 kW");
});

test("Rollen: der Abzweig hängt am HAUS, ein eigener Anschluss am Hub", () => {
  const R = rollen();
  const topo = {
    nodes: [
      HAUS,
      knoten("charging", { members: ["Wallbox"], kw: 5, active: true, direction: "out" }),
      knoten("charging-own", { members: ["Ladepark"], kw: 11, active: true, direction: "out" })
    ]
  };
  const L = R.flowLayout(topo);
  const haus = L.vertices.find((v) => v.role === "consumer");
  const abzweig = L.vertices.find((v) => v.role === "charging");
  const eigen = L.vertices.find((v) => v.role === "charging-own");

  // Der Abzweig nennt das HAUS als Speichen-Ziel und sitzt unter ihm.
  assert.strictEqual(abzweig.toX, haus.x, "der Abzweig hängt nicht am Haus");
  assert.ok(abzweig.toY > haus.y, "das Ziel liegt unter dem Haus-Kreis");
  assert.ok(abzweig.toY < abzweig.y, "die Speiche läuft nach oben zum Haus");
  assert.ok(abzweig.y > haus.y, "der Abzweig sitzt unter dem Haus");
  assert.ok(abzweig.baseWidth < 6, "der Abzweig ist dünner als eine Hub-Speiche");

  // Der eigene Anschluss nennt KEIN Ziel - er hängt am Hub wie jede Rolle.
  assert.strictEqual(eigen.toX, undefined);
  assert.strictEqual(eigen.toY, undefined);
  assert.notStrictEqual(eigen.x, abzweig.x, "zwei Anschlusspunkte, zwei Plätze");

  // Und der eigene Anschluss sagt es auch in seiner Kachel.
  const eigenKachel = R.deriveTiles(topo).find((t) => t.title === "Ladepark");
  assert.strictEqual(eigenKachel.subLine, "eigener Anschluss");
});

test("Rollen: ein Abzweig ohne Haus wird NICHT an den Hub gehängt", () => {
  // Seine Kilowatt stecken per Definition in der Hauslast; ihn an den Hub zu
  // hängen behauptete einen EIGENEN Anschluss - also etwas anderes.
  const R = rollen();
  const topo = { nodes: [knoten("charging", { members: ["Wallbox"], kw: 5, active: true })] };
  const L = R.flowLayout(topo);
  assert.strictEqual(L.vertices.length, 0, "kein Knoten ohne sein Haus");
  // Die Kachel nennt ihn trotzdem - die Information geht nicht verloren.
  assert.strictEqual(R.deriveTiles(topo).length, 1);
});

test("Rollen: mehrere Ladepunkte werden gezählt, nicht erfunden", () => {
  const R = rollen();
  const topo = { nodes: [HAUS, knoten("charging", { members: ["Links", "Rechts"], kw: 8, active: true })] };
  const v = R.flowLayout(topo).vertices.find((x) => x.role === "charging");
  assert.strictEqual(v.subLine, "2 Ladepunkte");
  assert.strictEqual(v.fullLabel, "Links, Rechts");
  const kacheln = R.deriveTiles(topo).filter((t) => t.icon === "battery-charging");
  assert.strictEqual(kacheln.map((t) => t.title).join(" | "), "Links | Rechts");
});

test("Rollen: ohne Messwert wird nie eine 0 behauptet", () => {
  const R = rollen();
  const topo = { nodes: [HAUS, knoten("charging", { members: ["Wallbox"], memberKw: null })] };
  const kachel = R.deriveTiles(topo).find((t) => t.icon === "battery-charging");
  assert.strictEqual(kachel.valueText, "–");
  assert.strictEqual(kachel.unit, "");
  assert.strictEqual(kachel.stateLabel, "wartet auf Daten");
  const v = R.flowLayout(topo).vertices.find((x) => x.role === "charging");
  assert.strictEqual(v.value, "–");
  assert.strictEqual(v.subLine, null, "ohne Fluss keine Zustandszeile");
});

test("Rollen: eine Anlage OHNE Ladepunkt zeichnet exakt das Bild von vorher", () => {
  // Die Grundfigur ist konstant: die viewBox, die vier Plätze und die
  // Beschriftung dürfen sich durch die neuen Rollen um kein Pixel ändern.
  const R = rollen();
  const topo = {
    nodes: [
      knoten("pv", { members: ["Dach"], kw: 4, active: true, direction: "in" }),
      knoten("storage", { members: ["Speicher"], soc: 72, kw: 2, active: true, direction: "out" }),
      HAUS,
      knoten("grid", { members: ["Netz"], kw: 0.8, active: true, direction: "in" })
    ]
  };
  const L = R.flowLayout(topo);
  assert.strictEqual(L.W, 520);
  assert.strictEqual(L.H, 332);
  assert.strictEqual(L.hubX, 260);
  assert.strictEqual(L.hubY, 150);
  // (vm-Realm: joinen statt deepStrictEqual - siehe Kopf dieser Datei)
  assert.strictEqual(
    L.vertices.map((v) => v.role + "@" + v.x + "," + v.y).join(" | "),
    "pv@260,48 | storage@62,150 | consumer@458,150 | grid@260,252"
  );
  // Kein Knoten nennt ein eigenes Speichen-Ziel; alle hängen am Hub.
  assert.ok(L.vertices.every((v) => v.toX === undefined && v.baseWidth === 6));
  // Und die Kachel-Reihenfolge ist unverändert PV · Speicher · Verbraucher · Netz.
  assert.strictEqual(R.deriveTiles(topo).map((t) => t.key).join(" | "),
    "role-pv | role-storage | consumer-consumer-0-0 | role-grid");
});

test("Rollen: eine Lade-Zeile macht das Bild höher, nicht die Grundfigur anders", () => {
  const R = rollen();
  const ohne = R.flowLayout({ nodes: [HAUS] });
  const mit = R.flowLayout({ nodes: [HAUS, knoten("charging", { members: ["Wallbox"], kw: 5 })] });
  assert.ok(mit.H > ohne.H, "die viewBox wächst um die Lade-Zeile");
  assert.strictEqual(mit.W, ohne.W);
  const hausOhne = ohne.vertices.find((v) => v.role === "consumer");
  const hausMit = mit.vertices.find((v) => v.role === "consumer");
  assert.strictEqual(hausMit.x, hausOhne.x, "das Haus verrutscht nicht");
  assert.strictEqual(hausMit.y, hausOhne.y);
  // Der Lade-Kreis samt Beschriftung passt in die viewBox.
  const lade = mit.vertices.find((v) => v.role === "charging");
  const G = R.GEOM;
  assert.ok(lade.y + G.NODE_R + G.LBL_GAP + 2 * G.LBL_LH <= mit.H, "die Beschriftung läuft über den Rand");
});

test("Rollen: die Kachel-Leiste stellt Laden zwischen Verbraucher und Netz", () => {
  const R = rollen();
  const topo = {
    nodes: [
      HAUS,
      knoten("grid", { members: ["Netz"], kw: 1, active: true, direction: "in" }),
      knoten("charging", { members: ["Wallbox"], kw: 5, active: true })
    ]
  };
  assert.strictEqual(R.deriveTiles(topo).map((t) => t.tile).join(" | "), "load | load | grid");
  const keys = R.deriveTiles(topo).map((t) => t.key);
  assert.ok(keys.indexOf("charging-charging-0") < keys.indexOf("role-grid"));
});

test("Rollen: ein unbekanntes Rollen-Wort wird übersprungen, nie geraten", () => {
  const R = rollen();
  const topo = { nodes: [HAUS, knoten("waermepumpe-neu", { members: ["X"], kw: 3 })] };
  assert.strictEqual(R.flowLayout(topo).vertices.map((v) => v.role).join(" | "), "consumer");
});

test("Rollen: die Rollen-Liste deckt das Vokabular der Go-Topologie ab", () => {
  // Der Zwilling: internal/topology/topology.go canonicalRoleOrder. Ein dort
  // ergänztes Wort ohne Platz hier lässt Knoten UND Kachel still verschwinden.
  const go = fs.readFileSync(
    path.join(__dirname, "..", "..", "topology", "topology.go"), "utf8");
  const block = go.slice(go.indexOf("var canonicalRoleOrder"));
  const namen = block.slice(block.indexOf("{") + 1, block.indexOf("}")).match(/Role[A-Za-z]+/g) || [];
  const konstanten = {};
  for (const m of go.matchAll(/\n\t(Role[A-Za-z]+)\s*=\s*"([a-z-]+)"/g)) konstanten[m[1]] = m[2];
  const R = rollen();
  assert.ok(namen.length >= 6, "die Go-Rollenordnung wurde nicht gefunden");
  for (const n of namen) {
    const wort = konstanten[n];
    assert.ok(wort, "keine Konstante für " + n);
    assert.ok(R.ROLE_SIDE[wort], "Rolle " + wort + " hat keinen Platz im Diagramm");
    assert.ok(R.ROLE_NODE_LABEL[wort], "Rolle " + wort + " hat kein Kunden-Wort");
  }
});

/* =================== Das Zeichen der Marke im Kopf ===================
   Der Kopf beider Seiten (Startseite, Einrichten) zeigt das echte Zeichen
   der Marke - Punkt über dem schräg stehenden Blitz, das „i" der Wortmarke -
   mit denselben Zahlen wie `VP_MARK` im Portal
   (frontend/portal/src/components/VpLoader.tsx), nicht mehr den generischen
   Blitz. Das Kästchen ist weiß, das Zeichen steht in seinen eigenen Farben.
   ==================================================================== */

const VP_MARK_DOT = '<circle cx="36.87" cy="19.64" r="3.22" fill="#000000"/>';
const VP_MARK_BOLT =
  '<path d="M33.9 24.29 L40.03 24.29 L34.76 32.17 L39.9 32.17 L25.98 47.36 L31.89 35.7 L27.95 35.7 Z" fill="#95B9FF"/>';

test("brand-mark: beide Köpfe tragen das echte Zeichen, nicht mehr den generischen Blitz", () => {
  for (const datei of ["index.html", "einrichten.html"]) {
    const html = fs.readFileSync(path.join(STATIC, datei), "utf8");
    const m = /<span class="brand-mark"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/.exec(html);
    assert.ok(m, datei + ": kein .brand-mark mit SVG");
    const svg = m[1];
    assert.ok(svg.includes(VP_MARK_DOT), datei + ": Punkt der Marke fehlt");
    assert.ok(svg.includes(VP_MARK_BOLT), datei + ": Blitz der Marke fehlt");
    assert.ok(!/currentColor/.test(svg), datei + ": Zeichen hängt an currentColor");
    assert.ok(!html.includes("M13 2 4.5 13.5"), datei + ": der alte Blitz steht noch da");
  }
});

test("brand-mark: Kästchen weiß, kein blauer Grund unter dem hellblauen Blitz", () => {
  const css = fs.readFileSync(path.join(STATIC, "shell.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ");
  const regel = /\.brand-mark\s*\{([^}]*)\}/.exec(css);
  assert.ok(regel, "shell.css: keine .brand-mark-Regel");
  assert.match(regel[1], /background:\s*#fff\s*;/);
  assert.ok(!/gradient|--vp-primary/.test(regel[1]), "blauer Grund unter dem Zeichen");
  for (const datei of ["shell.css", "dashboard.css"]) {
    const c = fs.readFileSync(path.join(STATIC, datei), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
    for (const r of c.matchAll(/\.brand-mark\s*\{([^}]*)\}/g)) {
      assert.ok(!/background/.test(r[1]) || r[1] === regel[1], datei + ": zweiter Grund für .brand-mark");
    }
  }
});

test("brand-mark: dieselben Zahlen wie VP_MARK im Portal (wenn das Portal daneben liegt)", (t) => {
  const quelle = path.join(__dirname, "..", "..", "..", "..", "..", "frontend", "portal",
    "src", "components", "VpLoader.tsx");
  if (!fs.existsSync(quelle)) {
    t.skip("Portal-Quelle nicht im Baum (Einzelbau des Core)");
    return;
  }
  const tsx = fs.readFileSync(quelle, "utf8");
  assert.match(tsx, /dot: \{ cx: 36\.87, cy: 19\.64, r: 3\.22, fill: '#000000' \}/);
  const d = /d: 'M33\.9 24\.29 L40\.03[^']*'/.exec(tsx);
  assert.ok(d, "VP_MARK.bolt.d nicht gefunden");
  assert.ok(VP_MARK_BOLT.includes(d[0].slice(4, -1)), "Blitz weicht von VP_MARK ab");
  assert.match(tsx, /fill: '#95B9FF'/);
});

// ---- einrichtung.js: die reinen Helfer der Einrichtungsseite ----------------

test("Einrichtung: balkenstufe stuft das Signal wie die Netzliste", () => {
  const w = load(["einrichtung.js"]);
  const f = w.VPEinrichtung.balkenstufe;
  assert.strictEqual(f(-30), 4);
  assert.strictEqual(f(-50), 4);
  assert.strictEqual(f(-55), 3);
  assert.strictEqual(f(-65), 2);
  assert.strictEqual(f(-70), 2); // -70 reicht (Konzept 4.2), nie nur ein Balken
  assert.strictEqual(f(-71), 1);
  assert.strictEqual(f("kaputt"), 1);
});

test("Einrichtung: skala misst gegen die Schwelle -70, auch als Text", () => {
  const w = load(["einrichtung.js"]);
  const f = w.VPEinrichtung.skala;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(f("-70", "-70"))), { prozent: 33, schwach: false });
  assert.strictEqual(f(-71, -70).schwach, true);
  assert.strictEqual(f(-30, -70).prozent, 100);
  assert.strictEqual(f(-95, -70).prozent, 0);  // unter dem Skalenende
  assert.strictEqual(f("", "").schwach, true); // kein Wert = kein Urteil "reicht"
  assert.strictEqual(f(-69, "kaputt").schwach, false); // kaputte Schwelle faellt auf -70
});

test("Einrichtung: ergebnisZiel lenkt die Rueckgaben des Netz-Skripts", () => {
  const w = load(["einrichtung.js"]);
  const f = w.VPEinrichtung.ergebnisZiel;
  assert.strictEqual(f(0, { urteil: "reicht" }), "reicht");        // 6W
  assert.strictEqual(f(0, { urteil: "reicht_nicht" }), "schwach"); // 6W'
  assert.strictEqual(f(5, {}), "passwort");                        // 6W''
  assert.strictEqual(f(4, {}), "weg");                             // Netz nicht gefunden
  assert.strictEqual(f(9, {}), "weg");
  assert.strictEqual(f(0, {}), "schwach"); // ohne Urteil nie "reicht" behaupten
});

test("Einrichtung: schwacher Empfang bleibt abschliessbar (Fertig-Knopf sichtbar wie bei reicht)", () => {
  const w = load(["einrichtung.js"]);
  const f = w.VPEinrichtung.ergebnisAnzeige;
  const schwach = f("schwach", { signal: "-75", schwelle: "-70" });
  assert.strictEqual(schwach.fertig, true);  // keine Sperre: Fertig bleibt sichtbar
  assert.strictEqual(schwach.neu, true);     // "neu pruefen" bleibt ein freiwilliger Weg
  assert.strictEqual(schwach.kabel, true);   // "per Kabel" bleibt ein freiwilliger Weg
  assert.ok(!/reicht nicht/i.test(schwach.text)); // Warnung, keine Sperrmeldung

  const reicht = f("reicht", { internet: "ja" });
  assert.strictEqual(reicht.fertig, true);
  assert.strictEqual(reicht.neu, false);
  assert.strictEqual(reicht.kabel, false);
});

/* ============ einrichtwlan.js: das Einrichtungs-WLAN am Kabel ============ */

function einrichtWlan(z) {
  return load(["einrichtwlan.js"]).VPEinrichtWlan.beschreibe(z);
}

test("Einrichtungs-WLAN: nichts zu zeigen ohne Waechter (Docker-Box)", () => {
  assert.strictEqual(einrichtWlan({ verfuegbar: false }), null);
  assert.strictEqual(einrichtWlan(null), null);
});

test("Einrichtungs-WLAN offen ohne Cloud: sagt, was zu tun ist", () => {
  const d = einrichtWlan({ verfuegbar: true, einrichtung: "offen", sendet: "ja", kanal: "1", cloud: "nein", grund: "keine_cloud", wan_traeger: "1" });
  assert.strictEqual(d.ton, "info");
  assert.match(d.titel, /ist offen/);
  assert.match(d.text, /erreicht die Cloud nicht/);
  assert.match(d.technik, /Kanal 1/);
  assert.match(d.technik, /Träger an WAN: ja/);
  assert.strictEqual(d.nurTechnik, false);
});

test("Einrichtungs-WLAN offen in festen Fenstern: nennt die Restzeit und das Kunden-WLAN", () => {
  const d = einrichtWlan({ verfuegbar: true, einrichtung: "offen", sendet: "ja", grund: "keine_cloud", zu_in: 300, kunden_wlan: "Familie Müller" });
  assert.match(d.text, /noch etwa 5 Minuten offen/);
  assert.match(d.text, /„Familie Müller“/);
});

test("Einrichtungs-WLAN offen, aber das Funkmodul sendet nicht: Warnung", () => {
  const d = einrichtWlan({ verfuegbar: true, einrichtung: "offen", sendet: "nein", grund: "keine_cloud" });
  assert.strictEqual(d.ton, "warn");
  assert.match(d.titel, /sendet es nicht/);
});

test("Einrichtungs-WLAN zu: wartet, Versuch, Cloud, Anlauf, ausgebliebener Takt", () => {
  const wartet = einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "wartet", auf_in: 420 });
  assert.strictEqual(wartet.ton, "warn");
  assert.match(wartet.titel, /in etwa 7 Minuten/);

  const versuch = einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "versuch", auf_in: 50, kunden_wlan: "Heim" });
  assert.match(versuch.titel, /„Heim“/);
  assert.match(versuch.text, /etwa einer Minute/);

  const cloud = einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "cloud", cloud: "ja" });
  assert.strictEqual(cloud.ton, "ok");
  assert.strictEqual(cloud.nurTechnik, true, "der Normalfall steht nur im Technikmodus");

  const ruhe = einrichtWlan({ verfuegbar: true, einrichtung: "offen", sendet: "ja", grund: "cloud_ruhe", zu_in: 120 });
  assert.strictEqual(ruhe.ton, "ok");
  assert.match(ruhe.text, /in etwa 2 Minuten von selbst/);

  assert.match(einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "anlauf" }).titel, /startet/);
  assert.match(einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "gleich" }).titel, /gleich/);

  const aus = einrichtWlan({ verfuegbar: true, einrichtung: "zu", grund: "takt_aus", takt_ausgeblieben: true });
  assert.strictEqual(aus.ton, "warn");
  assert.match(aus.titel, /Wächter läuft nicht/);
});

test("Einrichtungs-WLAN: die Texte sprechen den Kunden mit Sie an und tragen keinen langen Gedankenstrich", () => {
  const faelle = [
    { einrichtung: "offen", sendet: "ja", grund: "keine_cloud", zu_in: 300 },
    { einrichtung: "offen", sendet: "nein", grund: "keine_cloud" },
    { einrichtung: "zu", grund: "wartet", auf_in: 300 },
    { einrichtung: "zu", grund: "takt_aus" },
    { einrichtung: "zu", grund: "versuch", auf_in: 30 }
  ];
  for (const f of faelle) {
    const d = einrichtWlan(Object.assign({ verfuegbar: true }, f));
    assert.doesNotMatch(d.titel + d.text, /\bdu\b|\bdein/i);
    assert.doesNotMatch(d.titel + d.text, /—/);
  }
});
