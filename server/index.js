/* Plug-and-play washroom box: built-in MQTT broker (port 1883) + agents + manager + web dashboard (port 8080).
 * Point the Milesight gateway's MQTT uplink at this box. New sensors appear under "New devices"; assign them in the page.
 * Env: MQTT_PORT, HTTP_PORT, DATA_DIR, MQTT_USER/MQTT_PASS (gateway login), ADMIN_PASSWORD (web login, user "admin"),
 *      TELEGRAM_BOT_TOKEN (cleaners get messages when their Telegram chat id is set). */
import { createServer as tcp } from 'node:net';
import { createServer as http } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Aedes } from 'aedes';
import { WashroomAgent, Manager } from './agents.js';

const MS = createRequire(import.meta.url)('../js/codec.js');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = ['VS350', 'GS301', 'WS201'];

const DEFAULT_SITE = {
  tz: 8, ackMin: 10, cleanMin: 30,
  thresholds: { nh3: 5, h2s: 0.2, tissueLow: 25, tissueFull: 80, usageClean: 300, battery: 20, rssi: -115 },
  intervals: { VS350: 60, GS301: 300, WS201: 600 }, // must match the report interval set on each device, seconds
  cleaners: [{ name: 'Siti Aminah', telegram: '' }, { name: 'Kumar', telegram: '' }, { name: 'Mei Ling', telegram: '' }, { name: 'Rahman', telegram: '' }],
  washrooms: [
    { id: 'M1', name: 'L1 Male', gender: 'M', level: 1, cleaners: ['Kumar'] },
    { id: 'F1', name: 'L1 Female', gender: 'F', level: 1, cleaners: ['Siti Aminah'] },
    { id: 'M2', name: 'L2 Male', gender: 'M', level: 2, cleaners: ['Rahman'] },
    { id: 'F2', name: 'L2 Female', gender: 'F', level: 2, cleaners: ['Mei Ling'] }
  ],
  sensors: {} // devEUI -> { model, washroom, position }
};

// Pull devEUI, payload and radio info out of a gateway/network-server uplink (Milesight UG6x, ChirpStack v3/v4, TTN v3).
export function parseUplink(msg) {
  const um = msg.uplink_message || {};
  const eui = String(msg.devEUI || msg.deviceInfo?.devEui || msg.end_device_ids?.dev_eui || '').toUpperCase();
  const b64 = msg.data ?? um.frm_payload;
  const rx = msg.rxInfo?.[0] || um.rx_metadata?.[0] || {}, tx = msg.txInfo || um.settings || {};
  const sf = tx.modulation?.lora?.spreadingFactor ?? tx.loRaModulationInfo?.spreadingFactor ?? tx.data_rate?.lora?.spreading_factor ?? null;
  const hz = +tx.frequency || null;
  if (!/^[0-9A-F]{16}$/.test(eui) || typeof b64 !== 'string' || !b64) return null;
  return { eui, bytes: [...Buffer.from(b64, 'base64')], fPort: msg.fPort ?? um.f_port, fCnt: msg.fCnt ?? um.f_cnt, rssi: rx.rssi, snr: rx.loRaSNR ?? rx.snr, sf, freq: hz && hz / 1e6 };
}

// Guess the model from which channels the payload carries (the admin confirms when assigning).
export function guessModel(b) {
  const has = (c, t) => b.some((x, i) => x === c && b[i + 1] === t);
  return has(0x04, 0xcc) || has(0x05, 0xcc) ? 'VS350' : has(0x03, 0x82) || has(0x04, 0xd6) ? 'WS201' : has(0x04, 0x7d) || has(0x06, 0x7d) ? 'GS301' : null;
}

export async function start({ mqttPort = 1883, httpPort = 8080, dataDir = join(ROOT, 'data'), env = process.env, now = Date.now } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const sitePath = join(dataDir, 'site.json');
  const site = existsSync(sitePath) ? { ...DEFAULT_SITE, ...JSON.parse(readFileSync(sitePath, 'utf8')) } : structuredClone(DEFAULT_SITE);
  const saveSite = () => writeFileSync(sitePath, JSON.stringify(site, null, 2));
  saveSite();

  const db = new DatabaseSync(join(dataDir, 'washroom.db'));
  const notify = (cleaner, text) => {
    if (!env.TELEGRAM_BOT_TOKEN || !cleaner.telegram) return;
    fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: cleaner.telegram, text }) }).catch(e => console.error('telegram:', e.message));
  };
  const mgr = new Manager(site, db, notify);
  const kv = { get: k => JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v || 'null'), set: (k, v) => db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(k, JSON.stringify(v)) };
  const discovered = kv.get('discovered') || {}; // devEUI -> { first, last, count, hex, guess, rssi }

  // One agent per washroom; rebuilt when washrooms change, keeping what each agent already knew.
  function syncAgents() {
    for (const w of site.washrooms) {
      const a = mgr.agents[w.id] ||= new WashroomAgent(w, site, mgr);
      a.wr = w;
      if (!a.loaded) { a.restore(kv.get('agent:' + w.id)); a.loaded = true; }
      for (const eui of Object.keys(a.sensors)) if (site.sensors[eui]?.washroom !== w.id) delete a.sensors[eui];
    }
    for (const id of Object.keys(mgr.agents)) if (!site.washrooms.some(w => w.id === id)) delete mgr.agents[id];
  }
  syncAgents();

  function handle(u) {
    const t = now(), s = site.sensors[u.eui], hex = MS.toHex(u.bytes);
    if (u.fPort != null && u.fPort !== MS.FPORT) return; // other ports carry device config replies, not readings
    if (!s) {
      const d = discovered[u.eui] ||= { first: t, count: 0 };
      Object.assign(d, { last: t, hex, guess: guessModel(u.bytes) || d.guess || null, rssi: u.rssi ?? null }); d.count++;
      kv.set('discovered', discovered);
      mgr.storeUplink(t, u.eui, null, null, u, hex, null);
      return;
    }
    const data = MS.decode(s.model, u.bytes).data, agent = mgr.agents[s.washroom];
    mgr.storeUplink(t, u.eui, s.model, s.washroom, u, hex, data);
    if (agent && Object.keys(data).length) { agent.uplink(u.eui, s, data, u, t); kv.set('agent:' + s.washroom, agent.snapshot()); }
  }

  // ---------------- MQTT broker ----------------
  const broker = await Aedes.createBroker({ drainTimeout: 30000 });
  broker.authenticate = (client, user, pass, cb) => cb(null, !env.MQTT_USER || (user === env.MQTT_USER && String(pass) === env.MQTT_PASS));
  broker.on('publish', (packet, client) => {
    if (!client) return; // broker's own $SYS messages
    try { const u = parseUplink(JSON.parse(packet.payload.toString())); if (u) handle(u); }
    catch (e) { if (!(e instanceof SyntaxError)) console.error('uplink:', e); }
  });
  const mqtt = tcp(broker.handle);
  await new Promise(res => mqtt.listen(mqttPort, res));

  const timer = setInterval(() => {
    const t = now();
    mgr.tick(t);
    for (const a of Object.values(mgr.agents)) { a.tick(t); kv.set('agent:' + a.wr.id, a.snapshot()); }
  }, 15e3);

  // ---------------- web: dashboard files + API ----------------
  const state = () => {
    const t = now();
    return { now: t, site: { washrooms: site.washrooms, cleaners: site.cleaners.map(c => ({ name: c.name, telegram: !!c.telegram })), thresholds: site.thresholds, intervals: site.intervals, sensors: site.sensors },
      agents: site.washrooms.map(w => mgr.agents[w.id].status()), manager: { summary: mgr.summary(t), reports: mgr.reports.slice(0, 80) },
      tasks: mgr.tasks.slice(0, 60), discovered };
  };

  const fail = (msg) => ({ error: msg });
  const routes = {
    'GET /api/state': () => state(),
    // Readings of assigned sensors after `since` (ms), oldest first. The animated floor replays these.
    'GET /api/uplinks': (b, q) => ({ rows: db.prepare('SELECT t, eui, model, wr, fcnt, rssi, snr, sf, freq, hex FROM uplinks WHERE t > ? AND model IS NOT NULL ORDER BY t LIMIT 2000').all(+q.get('since') || 0) }),
    'POST /api/assign': (b) => {
      const eui = String(b.eui || '').toUpperCase();
      if (!/^[0-9A-F]{16}$/.test(eui)) return fail('DevEUI must be 16 hex characters');
      if (!MODELS.includes(b.model)) return fail('unknown model');
      if (!site.washrooms.some(w => w.id === b.washroom)) return fail('unknown washroom');
      site.sensors[eui] = { model: b.model, washroom: b.washroom, position: String(b.position || '').slice(0, 40) };
      delete discovered[eui]; kv.set('discovered', discovered); saveSite(); syncAgents();
      mgr.report(b.washroom, 'setup', `${b.model} ${eui} installed at ${site.sensors[eui].position || 'washroom'}. Agent ${b.washroom} now watches it.`, now());
      return { ok: true };
    },
    'POST /api/unassign': (b) => {
      const s = site.sensors[b.eui];
      if (!s) return fail('not assigned');
      delete site.sensors[b.eui]; saveSite(); syncAgents();
      mgr.report(s.washroom, 'setup', `${s.model} ${b.eui} removed from agent ${s.washroom}.`, now());
      return { ok: true };
    },
    'POST /api/washroom': (b) => {
      const id = String(b.id || '').trim().slice(0, 12);
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return fail('ID: letters, numbers, - or _');
      const names = site.cleaners.map(c => c.name), w = site.washrooms.find(x => x.id === id);
      const v = { id, name: String(b.name || id).slice(0, 40), gender: b.gender === 'F' ? 'F' : b.gender === 'U' ? 'U' : 'M', level: +b.level || 1,
        cleaners: (Array.isArray(b.cleaners) ? b.cleaners : []).filter(n => names.includes(n)) };
      if (w) Object.assign(w, v); else site.washrooms.push(v);
      saveSite(); syncAgents();
      return { ok: true };
    },
    'POST /api/washroom/delete': (b) => {
      if (Object.values(site.sensors).some(s => s.washroom === b.id)) return fail('move or remove its sensors first');
      if (mgr.activeTask(b.id)) return fail('it has an open task');
      site.washrooms = site.washrooms.filter(w => w.id !== b.id); saveSite(); syncAgents();
      return { ok: true };
    },
    'POST /api/cleaner': (b) => {
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) return fail('name required');
      const c = site.cleaners.find(x => x.name === name), tg = String(b.telegram || '').replace(/[^0-9-]/g, '').slice(0, 20);
      if (b.remove) { site.cleaners = site.cleaners.filter(x => x.name !== name); site.washrooms.forEach(w => { w.cleaners = w.cleaners.filter(n => n !== name); }); }
      else if (c) c.telegram = tg; else site.cleaners.push({ name, telegram: tg });
      saveSite();
      return { ok: true };
    },
    'POST /api/task': (b) => mgr.action(b.id, b.act, b.by && site.cleaners.some(c => c.name === b.by) ? b.by : null, now())
  };

  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const web = http((req, res) => {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (env.ADMIN_PASSWORD) {
      const [, b64 = ''] = (req.headers.authorization || '').split(' ');
      if (Buffer.from(b64, 'base64').toString() !== 'admin:' + env.ADMIN_PASSWORD) { res.writeHead(401, { 'www-authenticate': 'Basic realm="washroom"' }); return res.end(); }
    }
    const path = new URL(req.url, 'http://x').pathname, route = routes[`${req.method} ${path}`];
    if (route) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', () => {
        let b = {};
        try { b = body ? JSON.parse(body) : {}; } catch { return send(400, JSON.stringify(fail('bad JSON'))); }
        const out = route(b, new URL(req.url, 'http://x').searchParams);
        send(out.error ? 400 : 200, JSON.stringify(out));
      });
      return;
    }
    if (req.method !== 'GET') return send(404, '{}');
    const file = normalize(join(ROOT, path === '/' ? 'ops.html' : decodeURIComponent(path)));
    const ok = file.startsWith(ROOT) && /^(ops\.html|index\.html|js[\\/].+|assets[\\/].+|docs[\\/].+)$/.test(file.slice(ROOT.length + 1));
    if (!ok || !existsSync(file)) return send(404, 'not found', 'text/plain');
    send(200, readFileSync(file), TYPES[extname(file)] || 'application/octet-stream');
  });
  await new Promise(res => web.listen(httpPort, res));

  return { mgr, site, broker, mqttPort: mqtt.address().port, httpPort: web.address().port,
    close: async () => { clearInterval(timer); web.close(); mqtt.close(); await new Promise(r => broker.close(r)); db.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env;
  const s = await start({ mqttPort: +e.MQTT_PORT || 1883, httpPort: +e.HTTP_PORT || 8080, dataDir: e.DATA_DIR || undefined });
  console.log(`MQTT broker on :${s.mqttPort}  ·  dashboard on http://localhost:${s.httpPort}`);
}
