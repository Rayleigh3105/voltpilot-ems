'use strict';

const net = require('net');
const http = require('http');
const https = require('https');
const losslessJSON = require('../lib/lossless-json');
const sourcesConfig = require('./vp-sources-config');
const binding = require('../../measurements/measurement-binding');
const sourceStatus = require('../../measurements/data-source-status');

const CONFIG = 'edge/measurements/config';
const INVERTER = 'edge/inverter/config';
// Stufe 3c: the two retained documents that turn a selection's `entity_id`
// into the device it must be read from - the pin lives in the per-entity
// registry, the connection behind it in the source list.
const SOURCES = sourcesConfig.TOPIC;
const ENTITY_CONFIG = 'edge/entities/+/config';
const ENTITY_PREFIX = 'edge/entities/';
const SUNSPEC_COMMUNICATIONS = ['fronius_sunspec', 'sunspec_tcp'];
const OCPP = 'edge/measurements/ocpp-meter-values';
const OCPP_RESULT = 'edge/measurements/ocpp-configuration-result';
const OCPP_CONFIG = 'edge/measurements/ocpp-configuration';
const CONTROL = 'edge/setpoint';

const HUAWEI_CONNECT_PAUSE_MS = 1000;

function request(host, port, frame, expectedLength, timeoutMs, connectPauseMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let data = Buffer.alloc(0); let settled = false;
    const finish = (error, value) => {
      if (settled) return; settled = true; socket.destroy();
      error ? reject(error) : resolve(value);
    };
    socket.setTimeout(timeoutMs || 3000, () => finish(Object.assign(new Error('Zeitüberschreitung'), { code:'no_answer' })));
    // Smart Dongle: first request only after the pause (Messbericht 2026-11, huawei-decode.js).
    socket.on('connect', () => {
      if (connectPauseMs > 0) setTimeout(() => { if (!settled) socket.write(frame); }, connectPauseMs);
      else socket.write(frame);
    });
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      const length = expectedLength(data);
      if (length && data.length >= length) finish(null, data.subarray(0, length));
    });
    socket.on('error', (error) => finish(error));
    socket.on('end', () => finish(new Error('Verbindung vor Antwort beendet')));
  });
}

function getJSON(url) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.get(url, { timeout: 4000, rejectUnauthorized: false }, (res) => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', (chunk) => { if (body.length < 1024 * 1024) body += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(Object.assign(new Error('HTTP ' + res.statusCode),{code:'invalid_response'}));
        try { resolve(losslessJSON.parse(body)); } catch (error) { reject(Object.assign(error,{code:'invalid_response'})); }
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('Zeitüberschreitung'),{code:'no_answer'})));
    req.on('error', reject);
  });
}

function shapeShellyStatus(points, status) {
  const selector=points[0]&&points[0].selector||'';
  const endpoint=selector.split('#')[0];
  const method=endpoint.split('?')[0];
  if (method==='Shelly.GetDeviceInfo') return status;
  const prefixes=method.replace(/\.GetStatus$/,'').split('|').map((value)=>value.toLowerCase());
  if (endpoint.includes('id=*')) {
    const responses=[];
    for (const [key,value] of Object.entries(status||{})) {
      const split=key.lastIndexOf(':');
      const prefix=(split<0?key:key.slice(0,split)).toLowerCase();
      const id=Number(split<0?'':key.slice(split+1));
      if (prefixes.includes(prefix)&&Number.isInteger(id)&&value&&typeof value==='object') {
        responses.push(Object.assign({id},value));
      }
    }
    return {__vpResponses:responses};
  }
  for (const prefix of prefixes) if (status&&status[prefix]!==undefined) return status[prefix];
  return status;
}

function inverterJSONEndpoint(selector, serial) {
  let endpoint=String(selector||'').split('#')[0];
  if (!endpoint.includes('{serial}')) return endpoint;
  if (!serial) throw new Error('keine Seriennummer');
  return endpoint.replaceAll('{serial}',encodeURIComponent(String(serial)));
}

async function discoverSunSpec(read) {
  for (const candidate of [40000, 50000, 0]) {
    let sid;
    try { sid = await read({ start:candidate, count:2, source_kind:'sunspec_model' }); }
    catch (_) { continue; }
    if (!Array.isArray(sid) || sid[0] !== 0x5375 || sid[1] !== 0x6e53) continue;
    const models = {}; let address = candidate + 2;
    for (let i=0;i<256 && address-candidate<8192;i++) {
      const header = await read({ start:address, count:2, source_kind:'sunspec_model' });
      if (!Array.isArray(header) || header.length<2) break;
      const id=header[0], length=header[1];
      if (id===0xffff) break;
      if (length>8192) break;
      // The catalog's offset_words count from the model's ID register, as the
      // SunSpec model definitions do (ID and L are their first two points).
      const model={ base:address, length };
      // Model 160's N field is at offset 8. Read that live field;
      // never infer a module count from a length or portal selection.
      if (id===160) {
        const count=await read({start:model.base+8,count:1,source_kind:'sunspec_model'});
        const n=Array.isArray(count)?Number(count[0]):NaN;
        if (Number.isInteger(n)&&n>=0&&8+n*20<=length) model.moduleCount=n; // L excludes ID and L
      }
      models[id]=model; address+=2+length;
    }
    return { models };
  }
  return { models:{} };
}

/**
 * The Modbus function code of one planned read. A WAGO register image names its own
 * (`registerbilder[].funktionscode`, 3 or 4 - a parameter of the plant, AP-05 Befund 9), and so
 * does an Erzeuger image (`erzeugerbilder[].funktionscode`, EZ-5); every other source keeps the
 * rule it always had. Anything else is refused, never read as FC 3.
 */
function modbusFunktionscode(sourceKind, funktionscode) {
  if (sourceKind === 'wago_registerbild' || sourceKind === 'erzeuger_registerbild') {
    if (funktionscode === 3 || funktionscode === 4) return funktionscode;
    throw new Error('Registerbild ohne Funktionscode');
  }
  return sourceKind === 'modbus_input' ? 4 : 3;
}

module.exports = function (RED) {
  function VpMeasurements(config) {
    RED.nodes.createNode(this, config);
    const node = this; const core = RED.nodes.getNode(config.core);
    if (!core) { node.status({ fill:'red', shape:'ring', text:'kein vp-core' }); return; }
    const global = node.context().global;
    const Runtime = global.get('vpMeasurementRuntime');
    const modbus = global.get('vpMeasurementModbus');
    const deye = global.get('vpMeasurementDeye');
    const busArbiter = global.get('vpSharedBusArbiter');
    if (!Runtime || !Runtime.MeasurementRuntime || !modbus || !deye || !busArbiter) {
      node.status({ fill:'red', shape:'ring', text:'Messruntime fehlt' }); return;
    }
    let inverter = null; let txid = 0; let sequence = 0; let desired = null;
    const ocppPending = new Map();
    // The live binding context. It is MUTATED in place so every runtime.apply()
    // sees the current maps without re-wiring io.
    const bindingContext = { entities:{}, sources:{} };
    const discovered = new Map();
    let reconciling = Promise.resolve();

    // The read-time half of the binding lives in the pure module (it THROWS for
    // a bound component whose device this box does not publish - a gap in time,
    // never a read of the primary).
    const deviceFor = (target) =>
      binding.resolveDevice(target, { inverter, sources:bindingContext.sources });
    const io = {
      sourceStatus: (evidence) => {
        const pin = evidence.target && evidence.target.sourceId || binding.PRIMARY_PIN;
        const selection = desired && evidence.point_key && desired.selections.find(s => s.point_key === evidence.point_key);
        const entityID = evidence.entity_id || (selection && selection.entity_id);
        const matching = Object.values(bindingContext.entities).filter(e => entityID ? e.entity_id === entityID
          : e.edge_source_id === pin || (pin === binding.PRIMARY_PIN && !e.edge_source_id && binding.COMPOSED_TYPES.includes(e.entity_type)));
        // One physical request belongs to one source even if several components share it.
        const ids = evidence.target && evidence.target.dataSourceId
          ? new Set([evidence.target.dataSourceId])
          : new Set(matching.map(e => e.data_source_id).filter(Boolean));
        for (const id of ids) {
          const value = sourceStatus.event({ id, requests:evidence.requests, samples:evidence.samples,
            failed:evidence.failed, error_class:evidence.error_class });
          if (value) core.client.publish(sourceStatus.TOPIC, JSON.stringify(value), { qos:1, retain:false });
        }
      },
      // The setpoint lane announces control before the existing write flow
      // touches the device. Measurement requests yield a bounded exclusive
      // window, so control communication cannot queue behind catalog polling.
      runBusTask: async (_priority, run, target) => {
        let device = null;
        try { device = deviceFor(target); } catch (_) { device = null; }
        const conn=device&&device.connection||{};
        return busArbiter.runPoll(busArbiter.targetKey(conn,
          device&&device.communication==='solarman_v5'?8899:502),run);
      },
      readModbus: async ({ start, count, source_kind, target, funktionscode }) => {
        const device = deviceFor(target);
        const conn = device.connection || {};
        if (!conn.ip) throw new Error('keine Geräteverbindung');
        if (device.communication === 'solarman_v5') {
          const frame = deye.buildReadRequest({ loggerSerial:conn.serial,
            sequence:sequence++, slaveId:Number(conn.mb_slave_id) || 1, startReg:start, count });
          const response = await request(conn.ip, Number(conn.port) || 8899, frame,
            deye.expectedFrameLength, 4000);
          return deye.readRegistersFromResponse(response, { expectLoggerSerial:conn.serial,
            expectSlaveId:Number(conn.mb_slave_id) || 1 });
        }
        const fc = modbusFunktionscode(source_kind, funktionscode);
        const requestId = txid++ & 0xffff;
        const frame = modbus.buildReadRequest({ txid:requestId, unitId:Number(conn.unit_id) || 1,
          addr:start, count, fc });
        const response = await request(conn.ip, Number(conn.port) || 502, frame,
          modbus.expectedFrameLength, 3000,
          device.communication === 'huawei_modbus' ? HUAWEI_CONNECT_PAUSE_MS : 0);
        return modbus.parseReadResponse(response, { expectTxid:requestId,
          expectUnit:Number(conn.unit_id) || 1, expectFn:fc });
      },
      readJSON: async ({ filter, points, target }) => {
        const conn = deviceFor(target).connection || {};
        if (!conn.ip) throw new Error('keine Geräteverbindung');
        const source = points[0].source_kind;
        const endpoint=inverterJSONEndpoint(points[0].selector,conn.serial);
        const path = source === 'http_api_key' ? '/api/status'
          : source === 'rest_json' ? endpoint
          : endpoint.startsWith('Shelly.GetDeviceInfo') ? '/rpc/Shelly.GetDeviceInfo'
          : '/rpc/Shelly.GetStatus';
        const url = new URL((conn.insecure_tls ? 'https' : 'http') + '://' + conn.ip + ':'
          + (Number(conn.port) || (conn.insecure_tls ? 443 : 80)) + path);
        if (filter) url.searchParams.set('filter', filter);
        const payload=await getJSON(url);
        return source==='rpc_json'?shapeShellyStatus(points,payload):payload;
      },
      binding: bindingContext,
      discoveries: {},
      ocppCapability: { supported:true, readonly:false, maxLength:1024 },
      applyOcppConfiguration: ({ revision, configuration }) => new Promise((resolve) => {
        ocppPending.set(revision, resolve);
        core.client.publish(OCPP_CONFIG, JSON.stringify({ revision, values:configuration }),
          { qos:1, retain:true });
      }),
    };
    const runtime = new Runtime.MeasurementRuntime(io, (topic, payload, retained) => {
      core.client.publish(topic, JSON.stringify(payload), { qos:1, retain:!!retained });
    });
    const byteOrderOf = (device) => device && device.connection && device.connection.byte_order;
    const measurementOptions = () => {
      const byteOrders = {};
      for (const [id, source] of Object.entries(bindingContext.sources)) {
        byteOrders[binding.sourceTargetKey(id)] = byteOrderOf(source);
      }
      return { byteOrder:byteOrderOf(inverter), byteOrders };
    };
    // A (re)connect replays every retained document at once - one entity config
    // per component. Applying (and publishing a status the core forwards to the
    // cloud) once PER message would turn that burst into a status storm, so the
    // binding-driven re-applies coalesce into one. A new PLAN still applies
    // synchronously: its status is the acknowledgement the cloud waits for.
    let applyScheduled = null;
    const scheduleApply = () => {
      if (applyScheduled) return;
      applyScheduled = setTimeout(() => { applyScheduled = null; applyDesired(); }, 0);
      if (typeof applyScheduled.unref === 'function') applyScheduled.unref();
    };
    const applyDesired = () => {
      if (!desired) return;
      const plan = runtime.apply(desired, measurementOptions());
      node.status(plan.pending ? { fill:'blue',shape:'ring',text:'OCPP-Abgleich Revision ' + desired.revision }
        : plan.applied ? { fill:'green',shape:'dot',text:'Revision ' + desired.revision }
        : { fill:'yellow',shape:'ring',text:'Plan abgelehnt' });
    };
    // A SunSpec point's address is MODEL-RELATIVE, so every sunspec target needs
    // its OWN discovery walk. A target without one has no address: the planner
    // then refuses its sunspec points as driver_unavailable instead of reading
    // the PRIMARY's model base on a different device.
    const fingerprint = (device) => JSON.stringify([device.communication, device.connection]);
    const ensureDiscovery = async (targetKey, target, device) => {
      if (!SUNSPEC_COMMUNICATIONS.includes(device.communication)) {
        if (discovered.delete(targetKey)) delete io.discoveries[targetKey];
        if (targetKey === binding.TARGET_PRIMARY) io.discovery = undefined;
        return false;
      }
      if (discovered.get(targetKey) === fingerprint(device)) return false;
      const found = await discoverSunSpec((r) => io.readModbus(Object.assign({}, r, { target })));
      io.discoveries[targetKey] = found;
      if (targetKey === binding.TARGET_PRIMARY) io.discovery = found;
      discovered.set(targetKey, fingerprint(device));
      return true;
    };
    // Serialized: discovery walks share the one physical bus per target, and a
    // burst of retained messages on (re)connect must not start the same walk twice.
    const reconcile = () => {
      reconciling = reconciling.then(async () => {
        const seen = new Set();
        const targets = [];
        if (inverter && inverter.connection && inverter.connection.ip) {
          targets.push([binding.TARGET_PRIMARY, { key:binding.TARGET_PRIMARY, sourceId:null }, inverter]);
        }
        for (const [id, source] of Object.entries(bindingContext.sources)) {
          targets.push([binding.sourceTargetKey(id), { key:binding.sourceTargetKey(id), sourceId:id }, source]);
        }
        for (const [key, target, device] of targets) {
          seen.add(key);
          try { await ensureDiscovery(key, target, device); }
          catch (error) { node.warn('SunSpec-Erkennung (' + key + '): ' + error.message); }
        }
        for (const key of [...discovered.keys()]) {
          if (seen.has(key)) continue;
          discovered.delete(key); delete io.discoveries[key];
          if (key === binding.TARGET_PRIMARY) io.discovery = undefined;
        }
        applyDesired();
      }).catch((error) => node.warn('Messruntime: ' + error.message));
      return reconciling;
    };
    const subscribe = () => core.client.subscribe(
      [CONFIG, INVERTER, SOURCES, ENTITY_CONFIG, OCPP, OCPP_RESULT, CONTROL], { qos:1 });
    if (core.client.connected) subscribe();
    core.client.on('connect', subscribe);
    const onMessage = (topic, raw) => {
      try {
        if (topic === SOURCES) {
          // parse() returns null for an unusable payload (distinguished from a
          // cleared [] config) - keep the previous map rather than unbinding
          // every component on one malformed retained message.
          const list = sourcesConfig.parse(raw);
          if (list === null) { node.warn(SOURCES + ': unbrauchbare Quellen-Konfiguration verworfen'); return; }
          bindingContext.sources = binding.sourceMap(list);
          reconcile();
          return;
        }
        if (topic.startsWith(ENTITY_PREFIX) && topic.endsWith('/config')) {
          const id = topic.slice(ENTITY_PREFIX.length, -'/config'.length);
          const entity = binding.parseEntityConfig(raw);
          // An EMPTY retained payload is the core's "entity removed" clear.
          if (!entity) delete bindingContext.entities[id];
          else if (entity.entity_id === id) bindingContext.entities[id] = entity;
          else return; // identity rule: payload must match its own topic.
          scheduleApply();
          return;
        }
        // An empty retained payload on the inverter topic means "no selection".
        const value = topic === INVERTER && !raw.length ? null : JSON.parse(raw.toString());
        if (topic === OCPP_RESULT) {
          const resolve = ocppPending.get(value.revision);
          if (resolve) { ocppPending.delete(value.revision); resolve(value); }
          return;
        }
        if (topic === CONTROL) {
          // The actual control executors acquire the same process-wide lease
          // and keep it through readback; this signal only wakes the runtime's
          // own priority queue for backwards-compatible injected tasks.
          runtime.enqueueControl(async () => {});
          return;
        }
        if (topic === INVERTER) {
          inverter = value;
          reconcile();
          return;
        }
        if (topic === CONFIG) {
          desired = value;
          applyDesired();
        } else if (topic === OCPP) {
          const values = value.samples || value;
          runtime.onMeterValues(values, value.observed_at ? new Date(value.observed_at) : undefined);
        }
      } catch (error) { node.warn('Messruntime: ' + error.message); }
    };
    core.client.on('message', onMessage);
    const timer = setInterval(() => runtime.tick().catch((error) => node.warn(error.message)), 250);
    node.on('close', (done) => {
      clearInterval(timer); if (applyScheduled) clearTimeout(applyScheduled); core.client.removeListener('message', onMessage);
      core.client.removeListener('connect', subscribe); done();
    });
  }
  RED.nodes.registerType('vp-measurements', VpMeasurements);
};

module.exports.request = request;
module.exports.modbusFunktionscode = modbusFunktionscode;
module.exports.getJSON = getJSON;
module.exports.discoverSunSpec = discoverSunSpec;
module.exports.shapeShellyStatus = shapeShellyStatus;
module.exports.inverterJSONEndpoint = inverterJSONEndpoint;
module.exports.SOURCES = SOURCES;
module.exports.ENTITY_CONFIG = ENTITY_CONFIG;
