'use strict';

/**
 * sunspec-live - the LIVE-MEASUREMENT read path for a real SunSpec-conformant
 * inverter over Modbus TCP. It is the missing read half of the SunSpec work: the
 * sibling sunspec/model-discovery.js walks the dynamic model linked list and
 * resolves the CONTROL-side addresses (Nameplate 120 / Immediate Controls 123 /
 * Storage 124), but decodes ZERO measurements. This module adds the measurement
 * DECODE (inverter models 111/112/113 float + 101/102/103 int+SF, meter models
 * 201-204 int+SF + 211/212/213 float, the state of charge of model 124) and the socket-driven READER that fetches the model
 * image and produces the flat edge/telemetry reading.
 *
 * It is the SunSpec analogue of deye/deye-decode.js (+ deye/solarman-v5.js): the
 * pure decoders own the field-offset arithmetic; the reader owns the socket
 * walk. The primary target is a Fronius Eco 27.0-3-S (a 3-phase PV-only string
 * inverter, SunSpec model type = float) whose Solar API does NOT work, so it must
 * be read over SunSpec Modbus TCP (port 502). See FRONIUS.md and the scout report
 * data/vp-fronius-edge-r7.
 *
 * PURITY / TESTABILITY (mirrors model-discovery.js):
 *   - The decoders take a synchronous `readBlock(addr, count) -> number[]` reader
 *     (image-backed in the offline unit tests, socket-image-backed in production),
 *     so they are deterministic and unit-tested with no hardware.
 *   - `makeSunspecReader(deps)` takes its socket dependency (`net`) + the
 *     model-discovery module injected, so the SAME code runs in a unit test (real
 *     node:net + an in-process Modbus server) and in the Node-RED flow node
 *     (global.get('net') + the embedded modules). This module `require`s NOTHING,
 *     so build-flows.js can embed it verbatim (a flow cannot `require` a repo
 *     file); flows-sync.test.js pins the embed.
 *
 * DISCOVERY IS LOAD-BEARING (report §2.1, Fronius manual): "register addresses do
 * not remain constant ... search for the model, then work with offsets." The
 * model BASE is discovered live; the FIELD offsets within a model ARE the fixed
 * SunSpec definition. Never a hard-coded absolute address.
 *
 * READ-ONLY: this module opens a socket and reads holding registers (FC3) only.
 * It NEVER writes. Control (curtailment, Model 123) is a separate, bench-gated
 * increment and lives in model-discovery.js (planned-only).
 *
 * HONESTY (report, CUSTOM-INVERTER.md): every channel is OPTIONAL. A value is
 * present only when it was actually read + is finite; a channel that could not be
 * read is ABSENT, never a fabricated 0. A W reading of exactly 0 (inverter idle /
 * night) IS a real reading and is kept. On a HYBRID (Model 124 present) the PV
 * channel comes from DC power, never from AC W - see decodeInverter.
 */

// --- numeric helpers ---------------------------------------------------------

const s16 = (v) => {
  v &= 0xffff;
  return v > 0x7fff ? v - 0x10000 : v;
};
const u32 = (hi, lo) => ((hi & 0xffff) * 0x10000 + (lo & 0xffff)) >>> 0;
const round3 = (x) => Math.round(x * 1000) / 1000;
const round1 = (x) => Math.round(x * 10) / 10;

// IEEE-754 single-precision float from two big-endian 16-bit words (SunSpec is
// big-endian, most-significant word first: reg[i] = high word, reg[i+1] = low).
function f32(hi, lo) {
  const buf = Buffer.alloc(4);
  buf.writeUInt16BE(hi & 0xffff, 0);
  buf.writeUInt16BE(lo & 0xffff, 2);
  return buf.readFloatBE(0);
}

// --- SunSpec measurement model field offsets (BODY-relative) -----------------
//
// Body-relative = offset from the model BODY start (discovered bodyAddr = model
// header start + 2 for the id/len header). The canonical SunSpec model
// definitions (github.com/sunspec/models) give offsets from the MODEL start
// (including the 2-word header); body-relative = that number - 2. These are the
// STANDARD, not a guessed absolute table - the base is discovered.
//
// Inverter model 111/112/113 (FLOAT), from model_113.json:
//   W@22 Hz@24 WH@32 DCW@38 St@48 Evt1@50 (model-start) -> body-relative below.
const INV_FLOAT = {
  W: 20, // float32 - AC real power (W)
  Hz: 22, // float32 - line frequency
  DCW: 36, // float32 - DC power (W) = the TRUE PV on a hybrid. VERIFY-on-device.
  St: 46, // enum16  - operating state
  Evt1: 48, // bitfield32 - event flags 1
};
// Inverter model 101/102/103 (INT+SF), from model_103.json:
//   W@14 W_SF@15 Hz@16 Hz_SF@17 DCW@31 DCW_SF@32 St@38 Evt1@40 (model-start)
//   -> body-relative below.
const INV_INT = {
  W: 12, // int16 - AC real power, scaled by W_SF
  W_SF: 13, // sunssf (signed)
  Hz: 14, // int16, scaled by Hz_SF
  Hz_SF: 15, // sunssf
  DCW: 29, // int16 - DC power, scaled by DCW_SF. VERIFY-on-device.
  DCW_SF: 30, // sunssf
  St: 36, // enum16
  Evt1: 38, // bitfield32
};

// SunSpec "not implemented" sentinels: int16/sunssf 0x8000, uint16 0xFFFF. A
// float field signals not-implemented as NaN, which isFinite() already catches.
// SMA answers with the sentinel while it sleeps at night, so reading it as a
// number would publish a power nobody measured.
const INT16_NOT_IMPLEMENTED = -32768;
const UINT16_NOT_IMPLEMENTED = 0xffff;

// int16 value times its scale factor, or null when either is not implemented.
function scaledInt16(raw, sfRaw) {
  const v = s16(raw);
  const sf = s16(sfRaw);
  if (v === INT16_NOT_IMPLEMENTED || sf === INT16_NOT_IMPLEMENTED) return null;
  const out = v * Math.pow(10, sf);
  return isFinite(out) ? out : null;
}

// Inverter operating-state enum (SunSpec St, models 10X/11X). St=4 MPPT =
// producing; St=5 THROTTLED is the tell-tale that a curtailment (or the device's
// own dynamic power reduction) is active - useful for a later override check.
const INV_STATE = {
  1: 'OFF',
  2: 'SLEEPING',
  3: 'STARTING',
  4: 'MPPT',
  5: 'THROTTLED',
  6: 'SHUTTING_DOWN',
  7: 'FAULT',
  8: 'STANDBY',
};

// Which model ids are inverter measurement models, and their type.
const INVERTER_FLOAT = { 111: 'single', 112: 'split', 113: 'three' };
const INVERTER_INT_SF = { 101: 'single', 102: 'split', 103: 'three' };

// Meter measurement models (total real power W only). Float 211/212/213
// (model_213.json): W at model-start offset 28 -> body-relative 26. Int+SF
// 201-204 (model_201.json ... model_204.json, one layout): W at model-start 18
// and W_SF at 22 -> body-relative 16 and 20. Not yet confirmed on a real meter.
const METER_FLOAT = { 211: 'single', 212: 'split', 213: 'three' };
const METER_INT_SF = { 201: 'single', 202: 'split', 203: 'wye', 204: 'delta' };
const MET_FLOAT = {
  W: 26, // float32 - total real power (grid), body-relative
};
const MET_INT = {
  W: 16, // int16 - total real power (grid), scaled by W_SF
  W_SF: 20, // sunssf
};

// Storage model 124 (model_124.json): ChaState at model-start offset 8 and
// ChaState_SF at 22 -> body-relative 6 and 20.
const MODEL_STORAGE = 124;
const STORAGE = {
  ChaState: 6, // uint16 - state of charge in percent, scaled by ChaState_SF
  ChaState_SF: 20, // sunssf
};

// --- pure decoders -----------------------------------------------------------

/**
 * decodeInverter - decode the inverter measurement model (float 111/112/113 or
 * int+SF 101/102/103) that discovery classified, using DISCOVERED addresses.
 * Returns { pv_power_kw, pvSource, hybrid, w_kw, hz, st, stLabel, evt1 } or null
 * (idle-safe) when discovery has no inverter model or the body cannot be read /
 * W is not finite or not implemented.
 *
 * PV SOURCE DEPENDS ON WHETHER THE DEVICE HAS A BATTERY (report
 * data/vp-pv-battery-bug §7 item 1):
 *   - NO Model 124 (Storage) -> batteryless string inverter (the Fronius Eco):
 *     `pv_power_kw = max(0, W)/1000` - its AC output IS its PV generation. A
 *     negative W (rare, night self-consumption) floors to 0 for the PV channel
 *     while w_kw keeps the signed value for diagnostics. UNCHANGED behaviour.
 *   - Model 124 PRESENT -> a HYBRID (Symo GEN24 + storage): AC W = PV + battery
 *     discharge - battery charge, so publishing it as PV would inflate PV by the
 *     discharge (and `max(0,…)` would silently swallow a charging error as 0).
 *     We therefore read the inverter model's DC power DCW = the true PV, and
 *     drop the one-sided clamp so a sign/scale error shows up as a VISIBLE
 *     negative instead of a silent 0. If DCW is unreadable we return null -
 *     publish NOTHING rather than an AC number ("idle, never fabricate").
 *
 * VERIFY-on-device: the DCW offsets above are the standard SunSpec model
 * definitions (model_113 / model_103) but could not be bench-verified here - no
 * hybrid Fronius exists on any live site yet. Confirm DCW against the device
 * before trusting a hybrid's PV number (FRONIUS.md §6 / CONTROL-BENCH.md).
 *
 *   { discovery, readBlock, modelType? }
 *     modelType - optional override hint 'float' | 'int_sf'; when absent the
 *                 walker's classification (discovery.inverter.type) is used.
 */
function decodeInverter(args) {
  args = args || {};
  const discovery = args.discovery;
  const readBlock = args.readBlock;
  if (!discovery || !discovery.ok || !discovery.inverter) return null;
  const inv = discovery.inverter;
  const m = discovery.byId && discovery.byId[inv.id];
  if (!m || typeof m.bodyAddr !== 'number') return null;

  const type = args.modelType === 'float' || args.modelType === 'int_sf' ? args.modelType : inv.type;
  const off = type === 'int_sf' ? INV_INT : INV_FLOAT;
  // Read the whole model body (len words) so every field offset is covered.
  const need = Math.max(off.Evt1 + 2, (typeof m.len === 'number' ? m.len : 0));
  const regs = safeRead(readBlock, m.bodyAddr, need);
  if (!regs) return null;

  const wWatts = type === 'int_sf' ? scaledInt16(regs[off.W], regs[off.W_SF]) : f32(regs[off.W], regs[off.W + 1]);
  if (wWatts === null || !isFinite(wWatts)) return null;

  let hz = null;
  if (type === 'int_sf') {
    // Hz is a uint16 in models 101-103.
    const raw = regs[off.Hz] & 0xffff;
    const v = raw === UINT16_NOT_IMPLEMENTED ? null : scaledInt16(raw, regs[off.Hz_SF]);
    if (v !== null) hz = round1(v);
  } else {
    const v = f32(regs[off.Hz], regs[off.Hz + 1]);
    if (isFinite(v)) hz = round1(v);
  }

  const st = regs[off.St] & 0xffff;
  const evt1 = u32(regs[off.Evt1], regs[off.Evt1 + 1]);

  // A Model 124 (Storage) at this unit means the device has a battery -> its AC
  // W is NOT PV. Use DC power instead, unclamped; unreadable DCW -> nothing.
  const hybrid = !!(discovery.storage && discovery.storage.present);
  let pvWatts;
  if (hybrid) {
    const dcWatts = readDcWatts(regs, off, type);
    if (dcWatts === null) return null;
    pvWatts = dcWatts;
  } else {
    pvWatts = Math.max(0, wWatts);
  }

  return {
    pv_power_kw: round3(pvWatts / 1000),
    pvSource: hybrid ? 'dc' : 'ac',
    hybrid,
    w_kw: round3(wWatts / 1000),
    hz,
    st,
    stLabel: INV_STATE[st] || null,
    evt1,
  };
}

/**
 * readDcWatts - the inverter model's DC power (DCW) in watts, or null when it is
 * not readable (short body, float NaN, int16/sunssf "not implemented" sentinel).
 * Null is the honest answer - the caller publishes nothing rather than falling
 * back to the AC number.
 */
function readDcWatts(regs, off, type) {
  if (type === 'int_sf') {
    if (regs.length <= off.DCW_SF) return null;
    return scaledInt16(regs[off.DCW], regs[off.DCW_SF]);
  }
  if (regs.length <= off.DCW + 1) return null;
  const v = f32(regs[off.DCW], regs[off.DCW + 1]);
  return isFinite(v) ? v : null;
}

/**
 * decodeMeter - the first meter measurement model in the list (int+SF 201-204 or
 * float 211/212/213): total real power W -> the grid channel `power_kw`.
 * Returns { power_kw } or null (idle-safe) when no meter model, unreadable or
 * not implemented. VoltPilot's convention is +import/-export; a meter that
 * counts the other way round is turned with `invertGridSign`.
 *
 *   { discovery, readBlock, invertGridSign? }
 */
function decodeMeter(args) {
  args = args || {};
  const discovery = args.discovery;
  const readBlock = args.readBlock;
  if (!discovery || !discovery.ok || !Array.isArray(discovery.models)) return null;
  const m = discovery.models.find((x) => METER_FLOAT[x.id] || METER_INT_SF[x.id]);
  if (!m || typeof m.bodyAddr !== 'number') return null;
  const isInt = !!METER_INT_SF[m.id];
  const last = isInt ? MET_INT.W_SF + 1 : MET_FLOAT.W + 2;
  const need = Math.max(last, typeof m.len === 'number' ? m.len : 0);
  const regs = safeRead(readBlock, m.bodyAddr, need);
  if (!regs) return null;
  const wWatts = isInt ? scaledInt16(regs[MET_INT.W], regs[MET_INT.W_SF]) : f32(regs[MET_FLOAT.W], regs[MET_FLOAT.W + 1]);
  if (wWatts === null || !isFinite(wWatts)) return null;
  // SolarEdge meters count export as positive. The maker's note only refers to
  // IEEE 1459; the direction rests on what other energy managers apply
  // (unmeasured by us). The user's switch flips on top.
  const vendorSign = isSolarEdge(discovery, readBlock) ? -1 : 1;
  const sign = args.invertGridSign ? -vendorSign : vendorSign;
  return { power_kw: round3((sign * wWatts) / 1000) };
}

function isSolarEdge(discovery, readBlock) {
  const common = discovery.models.find((x) => x.id === 1);
  if (!common || typeof common.bodyAddr !== 'number' || !(common.len >= 64)) return false;
  const words = safeRead(readBlock, common.bodyAddr, 16);
  if (!words) return false;
  return words.map((w) => String.fromCharCode((w >> 8) & 0xff, w & 0xff)).join('').startsWith('SolarEdge');
}

/**
 * decodeStorage - the state of charge of storage model 124 -> { soc_pct } or
 * null: no model 124, a short body, a value the device does not implement or
 * one outside 0..100. Never a 0 the device did not report.
 */
function decodeStorage(args) {
  args = args || {};
  const discovery = args.discovery;
  const readBlock = args.readBlock;
  if (!discovery || !discovery.ok || !Array.isArray(discovery.models)) return null;
  const m = discovery.models.find((x) => x.id === MODEL_STORAGE);
  if (!m || typeof m.bodyAddr !== 'number' || !(m.len > STORAGE.ChaState_SF)) return null;
  const regs = safeRead(readBlock, m.bodyAddr, STORAGE.ChaState_SF + 1);
  if (!regs) return null;
  const raw = regs[STORAGE.ChaState] & 0xffff;
  const sf = s16(regs[STORAGE.ChaState_SF]);
  if (raw === UINT16_NOT_IMPLEMENTED || sf === INT16_NOT_IMPLEMENTED) return null;
  const soc = round1(raw * Math.pow(10, sf));
  return soc >= 0 && soc <= 100 ? { soc_pct: soc } : null;
}

/**
 * decodeMeasurements - the read profile: discover() a device (or take an existing
 * discovery result), decode whatever measurement models are present at this
 * (ip, unit_id), and merge into the flat edge/telemetry reading. For a PV-only
 * inverter (the Eco) that is `{ pv_power_kw }`; a meter, if present, adds
 * `power_kw`. Returns { reading, meta } or null when nothing decodable.
 *
 *   { discovery, readBlock, invertGridSign? }
 * `reading` never carries a `ts` - the caller (flow node) stamps it, mirroring
 * modbus-tcp.js / deye-decode.js.
 */
function decodeMeasurements(args) {
  args = args || {};
  const discovery = args.discovery;
  const readBlock = args.readBlock;
  if (!discovery || !discovery.ok) return null;

  const inv = decodeInverter({ discovery, readBlock, modelType: args.modelType });
  const meter = decodeMeter({ discovery, readBlock, invertGridSign: args.invertGridSign });
  const storage = decodeStorage({ discovery, readBlock });

  const reading = {};
  const meta = { base: discovery.base };
  if (inv) {
    reading.pv_power_kw = inv.pv_power_kw;
    meta.inverterModel = discovery.inverter ? discovery.inverter.id : null;
    meta.inverterType = discovery.inverter ? discovery.inverter.type : null;
    meta.pvSource = inv.pvSource; // 'ac' (string inverter) | 'dc' (hybrid, DCW)
    meta.hybrid = inv.hybrid;
    meta.w_kw = inv.w_kw;
    meta.hz = inv.hz;
    meta.st = inv.st;
    meta.stLabel = inv.stLabel;
    meta.evt1 = inv.evt1;
  }
  if (meter) {
    reading.power_kw = meter.power_kw;
    meta.meter = true;
  }
  if (storage) reading.soc_pct = storage.soc_pct;
  if (Object.keys(reading).length === 0) return null;
  return { reading, meta };
}

function safeRead(readBlock, addr, count) {
  let r;
  try {
    r = readBlock(addr, count);
  } catch (e) {
    return null;
  }
  if (!Array.isArray(r) || r.length < count) return null;
  for (let i = 0; i < count; i++) {
    if (typeof r[i] !== 'number' || !isFinite(r[i])) return null;
  }
  return r;
}

// --- socket-driven reader ----------------------------------------------------

const FN_READ_HOLDING = 0x03;
const SID = 0x53756e53; // "SunS"
const END_MODEL_ID = 0xffff;
const COMMON_BASES = [40000, 50000, 0];
const MAX_MODELS = 256; // runaway guard (a real device has ~10)
const MAX_BODY_CHUNK = 125; // FC3 max registers per read

/**
 * makeSunspecReader - build a reader that opens ONE Modbus-TCP connection, walks
 * the SunSpec model linked list (following the real dynamic list, reading exactly
 * what exists - no over-read, no cap guessing), assembles the register image, and
 * then runs the PURE discover() + decodeMeasurements() over it. Read-only: FC3
 * only, never a write.
 *
 *   deps = { net, discovery, connectTimeoutMs?, readTimeoutMs?, bases? }
 *     net       - node:net (or global.get('net') in the flow)
 *     discovery - the sunspec/model-discovery module (injected so this module
 *                 needs no `require`, so the flow can embed it)
 *
 * Returns readSunspec(target) -> Promise<{ reading, meta } | null> where
 *   target = { ip, port, unitId, invertGridSign?, modelType? }
 * and null means unreachable / no SunSpec device / nothing decodable (idle-safe,
 * never throws).
 */
function makeSunspecReader(deps) {
  const net = deps.net;
  const discovery = deps.discovery;
  const CONNECT_TIMEOUT_MS = deps.connectTimeoutMs || 8000;
  const READ_TIMEOUT_MS = deps.readTimeoutMs || 8000;
  const BASES = Array.isArray(deps.bases) ? deps.bases : COMMON_BASES;

  return function readSunspec(target) {
    target = target || {};
    const ip = typeof target.ip === 'string' ? target.ip.trim() : '';
    const port = Number(target.port) > 0 ? Number(target.port) : 502;
    const unitId = Number(target.unitId) > 0 ? Number(target.unitId) : 1;
    if (!ip) return Promise.resolve(null);

    return new Promise((resolve) => {
      const sock = new net.Socket();
      sock.setNoDelay(true);
      let settled = false;
      let acc = Buffer.alloc(0);
      let pending = null; // { resolve, reject } for the one outstanding request
      let txid = 0;

      const done = (res, errorClass) => {
        if (!settled && (errorClass || res === null) && typeof deps.onError === 'function') deps.onError({ error_class:errorClass || 'invalid_response' });
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        clearTimeout(readTimer);
        try { sock.destroy(); } catch (e) { /* ignore */ }
        resolve(res);
      };

      const connectTimer = setTimeout(() => done(null, 'unreachable'), CONNECT_TIMEOUT_MS);
      let readTimer = null;
      const armReadTimer = () => {
        clearTimeout(readTimer);
        readTimer = setTimeout(() => done(null, 'no_answer'), READ_TIMEOUT_MS);
      };

      sock.once('error', () => done(null, 'unreachable'));

      // One FC3 request over the open socket -> Promise<number[]>. Rejects on a
      // Modbus exception / short frame / illegal address (used to detect the end
      // of the readable image while walking).
      const readReg = (addr, count) => new Promise((res, rej) => {
        txid = (txid + 1) & 0xffff;
        const wantTxid = txid;
        const buf = Buffer.alloc(12);
        buf.writeUInt16BE(wantTxid, 0);
        buf.writeUInt16BE(0, 2);
        buf.writeUInt16BE(6, 4);
        buf[6] = unitId & 0xff;
        buf[7] = FN_READ_HOLDING;
        buf.writeUInt16BE(addr & 0xffff, 8);
        buf.writeUInt16BE(count & 0xffff, 10);
        pending = { res, rej, wantTxid, count };
        acc = Buffer.alloc(0);
        armReadTimer();
        sock.write(buf);
      });

      sock.on('data', (chunk) => {
        acc = Buffer.concat([acc, chunk]);
        if (!pending) return;
        if (acc.length < 6) return;
        const need = 6 + acc.readUInt16BE(4);
        if (acc.length < need) return;
        const frame = acc.slice(0, need);
        acc = acc.slice(need);
        const p = pending;
        pending = null;
        clearTimeout(readTimer);
        try {
          if (frame.readUInt16BE(0) !== p.wantTxid) throw new Error('txid');
          const fn = frame[7];
          if (fn & 0x80) throw new Error('exception 0x' + (frame[8] || 0).toString(16));
          if (fn !== FN_READ_HOLDING) throw new Error('fn 0x' + fn.toString(16));
          const bc = frame[8];
          if (bc <= 0 || frame.length < 9 + bc) throw new Error('short payload');
          const regs = [];
          for (let i = 0; i < bc >> 1; i++) regs.push(frame.readUInt16BE(9 + i * 2));
          p.res(regs);
        } catch (e) {
          p.rej(e);
        }
      });

      // Read a model body (possibly > 125 regs) in <=125-reg sub-chunks.
      const readBody = async (addr, len) => {
        const out = [];
        let a = addr;
        let remaining = len;
        while (remaining > 0) {
          const n = Math.min(remaining, MAX_BODY_CHUNK);
          const part = await readReg(a, n);
          for (let i = 0; i < n; i++) out.push(part[i]);
          a += n;
          remaining -= n;
        }
        return out;
      };

      // Walk the linked list at a base, storing header + body words into `img`.
      // Returns true when a valid SunS marker was found at this base.
      const walkInto = async (base, img) => {
        let sid;
        try {
          sid = await readReg(base, 2);
        } catch (e) {
          return false;
        }
        if (u32(sid[0], sid[1]) !== SID) return false;
        img.set(base, sid[0]);
        img.set(base + 1, sid[1]);
        let addr = base + 2;
        for (let i = 0; i < MAX_MODELS; i++) {
          let hdr;
          try {
            hdr = await readReg(addr, 2);
          } catch (e) {
            break; // truncated / end of readable image - keep what we have
          }
          const id = hdr[0];
          const len = hdr[1];
          img.set(addr, id);
          img.set(addr + 1, len);
          if (id === END_MODEL_ID) break;
          if (len > 0 && len <= 8192) {
            let body;
            try {
              body = await readBody(addr + 2, len);
            } catch (e) {
              break;
            }
            for (let j = 0; j < len; j++) img.set(addr + 2 + j, body[j]);
          }
          addr += 2 + len;
        }
        return true;
      };

      sock.connect(port, ip, async () => {
        clearTimeout(connectTimer);
        try {
          const img = new Map();
          let found = false;
          for (const base of BASES) {
            if (await walkInto(base, img)) { found = true; break; }
          }
          if (!found) return done(null);
          const readBlock = (addr, count) => {
            const out = [];
            for (let i = 0; i < count; i++) {
              const w = img.get(addr + i);
              if (w === undefined) break;
              out.push(w);
            }
            return out;
          };
          const disc = discovery.discover(readBlock, { bases: BASES });
          const decoded = decodeMeasurements({
            discovery: disc,
            readBlock,
            invertGridSign: !!target.invertGridSign,
            modelType: target.modelType,
          });
          done(decoded);
        } catch (e) {
          done(null);
        }
      });
    });
  };
}

module.exports = {
  INV_FLOAT,
  INV_INT,
  INV_STATE,
  INVERTER_FLOAT,
  INVERTER_INT_SF,
  METER_FLOAT,
  METER_INT_SF,
  MET_FLOAT,
  MET_INT,
  STORAGE,
  decodeInverter,
  decodeMeter,
  decodeStorage,
  decodeMeasurements,
  makeSunspecReader,
  _helpers: { s16, u32, f32, round3, round1 },
};
