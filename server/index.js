/* Plug-and-play washroom box: built-in MQTT broker (port 1883) + agents + manager + web dashboard (port 8080).
 * Point the Milesight gateway's MQTT uplink at this box. New sensors appear under "New devices"; assign them in the page.
 * Env: MQTT_PORT, HTTP_PORT, DATA_DIR, MQTT_USER/MQTT_PASS (gateway login), ADMIN_PASSWORD (web login, user "admin"),
 *      TELEGRAM_BOT_TOKEN (cleaners get messages when their Telegram chat id is set), KEEP_DAYS (history kept, default 90). */
import { createServer as tcp, connect as tcpConnect } from 'node:net';
import { createServer as http } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Aedes } from 'aedes';
import mqttPacket from 'mqtt-packet';
import { WashroomAgent, Manager } from './agents.js';
import { usage, drives, moveData, dataDirFor, rememberDataDir } from './storage.js';

const MS = createRequire(import.meta.url)('../js/codec.js');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = ['VS350', 'GS301', 'WS201'];
const VERSION = JSON.parse(readFileSync(join(ROOT, 'server', 'package.json'), 'utf8')).version;

const DEFAULT_SITE = {
  tz: 8, ackMin: 10, cleanMin: 30,
  hours: { open: 10, close: 22 },   // opening hours: rush cleaning only inside them, daily report 15 min after closing
  smart: { busyPerHour: 30 },       // an hour with at least this many visitors (learned) counts as a rush
  telegram: { token: '', supervisor: '', bot: '' }, // token can also come from TELEGRAM_BOT_TOKEN
  cloud: { host: '', port: 1883, user: '', pass: '', topic: '' }, // optional: subscribe to the customer's own broker (Beaver IoT, ChirpStack…)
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

const num = v => (v === null || v === undefined || v === '' || !isFinite(+v) ? null : +v);

// Pull devEUI, payload and radio info out of a gateway/network-server uplink (Milesight UG6x, ChirpStack v3/v4, TTN v3).
export function parseUplink(msg) {
  const um = msg.uplink_message || {};
  const eui = String(msg.devEUI || msg.deviceInfo?.devEui || msg.end_device_ids?.dev_eui || '').toUpperCase();
  const b64 = msg.data ?? um.frm_payload;
  const rx = msg.rxInfo?.[0] || um.rx_metadata?.[0] || {}, tx = msg.txInfo || um.settings || {};
  const sf = tx.modulation?.lora?.spreadingFactor ?? tx.loRaModulationInfo?.spreadingFactor ?? tx.data_rate?.lora?.spreading_factor ?? null;
  const hz = +tx.frequency || null;
  if (!/^[0-9A-F]{16}$/.test(eui) || typeof b64 !== 'string' || !b64) return null;
  return { eui, bytes: [...Buffer.from(b64, 'base64')], fPort: num(msg.fPort ?? um.f_port), rssi: num(rx.rssi), snr: num(rx.loRaSNR ?? rx.snr), sf: num(sf), freq: hz && hz / 1e6, fCnt: num(msg.fCnt ?? um.f_cnt) };
}

// Guess the model from which channels the payload carries (the admin confirms when assigning).
export function guessModel(b) {
  const has = (c, t) => b.some((x, i) => x === c && b[i + 1] === t);
  return has(0x04, 0xcc) || has(0x05, 0xcc) ? 'VS350' : has(0x03, 0x82) || has(0x04, 0xd6) ? 'WS201' : has(0x04, 0x7d) || has(0x06, 0x7d) ? 'GS301' : null;
}

export async function start({ mqttPort = 1883, httpPort = 8080, env = process.env, dataDir = dataDirFor(ROOT, env), now = Date.now } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const sitePath = join(dataDir, 'site.json');
  const saved = existsSync(sitePath) ? JSON.parse(readFileSync(sitePath, 'utf8')) : {};
  const site = { ...structuredClone(DEFAULT_SITE), ...saved,
    thresholds: { ...DEFAULT_SITE.thresholds, ...saved.thresholds }, intervals: { ...DEFAULT_SITE.intervals, ...saved.intervals },
    hours: { ...DEFAULT_SITE.hours, ...saved.hours }, smart: { ...DEFAULT_SITE.smart, ...saved.smart }, telegram: { ...DEFAULT_SITE.telegram, ...saved.telegram }, cloud: { ...DEFAULT_SITE.cloud, ...saved.cloud } };
  const saveSite = () => writeFileSync(sitePath, JSON.stringify(site, null, 2));
  saveSite();

  const db = new DatabaseSync(join(dataDir, 'washroom.db'));
  // Telegram: the token from the environment wins over the one saved on the setup page.
  const TG = env.TELEGRAM_API || 'https://api.telegram.org'; // a proxy or a test server can stand in
  const token = () => env.TELEGRAM_BOT_TOKEN || site.telegram.token;
  const tg = (method, body) => fetch(`${TG}/bot${token()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}), signal: AbortSignal.timeout(10000) }).then(r => r.json());
  const send = (chat, text) => !token() ? Promise.resolve({ ok: false, error: 'Telegram bot not set up' })
    : tg('sendMessage', { chat_id: chat, text }).then(r => ({ ok: !!r.ok, error: r.description }), e => ({ ok: false, error: e.message }));
  const mgr = new Manager(site, db, send);
  const kv = { get: k => JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v || 'null'), set: (k, v) => db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(k, JSON.stringify(v)) };
  const discovered = kv.get('discovered') || {}; // devEUI -> { first, last, count, hex, guess, rssi }
  const photoDir = join(dataDir, 'photos'); mkdirSync(photoDir, { recursive: true });
  const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const gw = { last: null, lastEui: null, count: 0, client: null }; // what the gateway connection page shows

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
    gw.last = t; gw.lastEui = u.eui; gw.count++;
    if (u.fPort != null && u.fPort !== MS.FPORT) return; // other ports carry device config replies, not readings
    if (!s) {
      const d = discovered[u.eui] ||= { first: t, count: 0 };
      Object.assign(d, { last: t, hex, guess: guessModel(u.bytes) || d.guess || null, rssi: u.rssi }); d.count++;
      const old = Object.keys(discovered).sort((a, b) => discovered[b].last - discovered[a].last);
      old.forEach((k, i) => { if (i >= 50 || t - discovered[k].last > 7 * 86400e3) delete discovered[k]; });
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
  const onMessage = (topic, payload, clientId) => {
    gw.client = clientId; gw.topic = topic;
    try { const u = parseUplink(JSON.parse(payload.toString())); if (u) handle(u); }
    catch (e) { if (!(e instanceof SyntaxError)) console.error('uplink:', e); }
  };
  broker.on('publish', (packet, client) => { if (client) onMessage(packet.topic, packet.payload, client.id); }); // no client: broker's own $SYS messages

  // ---------------- optional: connect out to the customer's broker and subscribe ----------------
  const cloud = { state: 'off', error: '', since: null, sock: null, retry: null, ping: null };
  function cloudStop() {
    clearTimeout(cloud.retry); clearInterval(cloud.ping);
    if (cloud.sock) { cloud.sock.removeAllListeners('close'); cloud.sock.destroy(); cloud.sock = null; }
    cloud.state = 'off';
  }
  function cloudStart() {
    cloudStop();
    const c = site.cloud;
    if (!c.host || !c.topic) return;
    cloud.state = 'connecting';
    const sock = cloud.sock = tcpConnect({ host: c.host, port: c.port, timeout: 20000 }), parser = mqttPacket.parser();
    const write = p => sock.writable && sock.write(mqttPacket.generate(p));
    sock.on('connect', () => write({ cmd: 'connect', protocolId: 'MQTT', protocolVersion: 4, clean: true, keepalive: 60,
      clientId: 'washroom-box-' + Math.random().toString(16).slice(2, 10), // never the gateway's own ID: that would kick the gateway off
      ...(c.user ? { username: c.user, password: Buffer.from(c.pass || '') } : {}) }));
    sock.on('timeout', () => sock.destroy(new Error('no answer from ' + c.host + ':' + c.port)));
    sock.on('data', d => parser.parse(d));
    sock.on('error', e => { cloud.error = e.message; });
    sock.on('close', () => { clearInterval(cloud.ping); cloud.sock = null; cloud.state = 'retrying'; cloud.retry = setTimeout(cloudStart, 15000); });
    parser.on('error', e => sock.destroy(e));
    parser.on('packet', p => {
      if (p.cmd === 'connack') {
        if (p.returnCode) { cloud.error = p.returnCode === 4 || p.returnCode === 5 ? 'login refused (user or password)' : 'refused, code ' + p.returnCode; return sock.destroy(); }
        sock.setTimeout(0);
        write({ cmd: 'subscribe', messageId: 1, subscriptions: [{ topic: c.topic, qos: 0 }] });
        cloud.ping = setInterval(() => write({ cmd: 'pingreq' }), 30e3);
      } else if (p.cmd === 'suback') {
        if (p.granted[0] === 128) { cloud.error = 'the broker does not allow this topic'; return sock.destroy(); }
        cloud.state = 'connected'; cloud.error = ''; cloud.since = now();
      } else if (p.cmd === 'publish') {
        if (p.qos === 1) write({ cmd: 'puback', messageId: p.messageId });
        onMessage(p.topic, p.payload, c.host);
      }
    });
  }
  cloudStart();
  const mqtt = tcp(broker.handle);
  await new Promise(res => mqtt.listen(mqttPort, res));

  const keepDays = +env.KEEP_DAYS || 90;
  let pruned = 0, spaceChecked = 0, lowSpace = false;
  const timer = setInterval(() => {
    const t = now();
    if (t - pruned > 86400e3) { pruned = t; mgr.prune(t, keepDays); oldest = null; }
    // Disk nearly full: keep less history and give the space back, and tell the supervisor once.
    if (t - spaceChecked > 3600e3) {
      spaceChecked = t;
      const u = usage(dataDir);
      const low = u.total && u.free < Math.max(0.05 * u.total, 300e6);
      if (low) {
        mgr.prune(t, Math.max(7, Math.floor(keepDays / 3))); db.exec('VACUUM');
        if (!lowSpace) {
          const msg = `Storage almost full (${Math.round(u.free / 1e6)} MB free on ${u.dir}). Older history was trimmed. Move the data to a bigger drive on the setup page.`;
          mgr.report('ALL', 'health', '⚠ ' + msg, t); mgr.toSupervisor('💾 ' + msg, t);
        }
      }
      lowSpace = low;
    }
    mgr.tick(t);
    for (const a of Object.values(mgr.agents)) { a.tick(t); kv.set('agent:' + a.wr.id, a.snapshot()); }
  }, 15e3);

  // ---------------- web: dashboard files + API ----------------
  const state = () => {
    const t = now();
    // The box's own addresses, for the gateway's "broker address" field.
    const ips = Object.values(networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
    if (!drivesCache || t - drivesCache.t > 60e3) drivesCache = { t, list: drives() };
    oldest ??= db.prepare('SELECT MIN(t) AS t FROM uplinks').get()?.t || null;
    return { now: t, open: !env.ADMIN_PASSWORD, version: VERSION,
      storage: { ...usage(dataDir, oldest, t), drives: drivesCache.list, fixed: !!env.DATA_DIR, keepDays },
      telegram: { configured: !!token(), fromEnv: !!env.TELEGRAM_BOT_TOKEN, bot: site.telegram.bot, supervisor: site.telegram.supervisor, messages: mgr.messages.slice(0, 40) },
      hours: site.hours, smart: site.smart,
      cloud: { host: site.cloud.host, port: site.cloud.port, user: site.cloud.user, hasPass: !!site.cloud.pass, topic: site.cloud.topic, // the password never leaves the box
        state: cloud.state, error: cloud.error, since: cloud.since },
      gateway: { ips, port: mqtt.address().port, login: !!env.MQTT_USER, user: env.MQTT_USER || '', last: gw.last, lastEui: gw.lastEui, count: gw.count, client: gw.client, topic: gw.topic },
      site: { washrooms: site.washrooms, cleaners: site.cleaners.map(c => ({ name: c.name, telegram: c.telegram || '' })), thresholds: site.thresholds, intervals: site.intervals, sensors: site.sensors },
      agents: site.washrooms.map(w => mgr.agents[w.id].status(t)), manager: { summary: mgr.summary(t), reports: mgr.reports.slice(0, 80) },
      tasks: mgr.tasks.slice(0, 60), discovered };
  };

  const fail = (msg) => ({ error: msg });
  let drivesCache = null, oldest = null;
  const routes = {
    'GET /api/state': () => state(),
    // Readings of assigned sensors after `since` (ms), oldest first. The animated floor replays these.
    // Paged by row id (after=<last id>) so readings with the same timestamp are never skipped; since=<ms> for the first page.
    'GET /api/uplinks': (b, q) => ({ rows: q.has('after')
      ? db.prepare('SELECT rowid AS id, t, eui, model, wr, fcnt, rssi, snr, sf, freq, hex FROM uplinks WHERE rowid > ? AND model IS NOT NULL ORDER BY rowid LIMIT 2000').all(+q.get('after') || 0)
      : db.prepare('SELECT rowid AS id, t, eui, model, wr, fcnt, rssi, snr, sf, freq, hex FROM uplinks WHERE t > ? AND model IS NOT NULL ORDER BY rowid LIMIT 2000').all(+q.get('since') || 0) }),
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
    // Where the sensor is drawn on the Live floor (dragged there by the user). spot: { dx, y, z } metres from the washroom's left wall, or null = default place.
    'POST /api/sensor': (b) => {
      const eui = String(b.eui || '').toUpperCase(), s = site.sensors[eui];
      if (!s) return fail('not assigned');
      if (b.spot === null) delete s.spot;
      else {
        const v = ['dx', 'y', 'z'].map(k => +b.spot?.[k]);
        if (v.some(x => !isFinite(x))) return fail('bad position');
        const clamp = (x, a, z) => Math.round(Math.min(z, Math.max(a, x)) * 100) / 100;
        s.spot = { dx: clamp(v[0], 0, 12), y: clamp(v[1], 0, 6.2), z: clamp(v[2], 0, 3) };
      }
      saveSite();
      return { ok: true };
    },
    'POST /api/unassign': (b) => {
      const eui = String(b.eui || '').toUpperCase(), s = site.sensors[eui];
      if (!s) return fail('not assigned');
      delete site.sensors[eui]; saveSite(); syncAgents();
      mgr.report(s.washroom, 'setup', `${s.model} ${eui} removed from agent ${s.washroom}.`, now());
      return { ok: true };
    },
    'POST /api/washroom': (b) => {
      const id = String(b.id || '').trim().slice(0, 12);
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return fail('ID: letters, numbers, - or _');
      const names = site.cleaners.map(c => c.name), w = site.washrooms.find(x => x.id === id);
      const same = site.washrooms.find(x => x.id.toLowerCase() === id.toLowerCase());
      if (b.add && same) return fail(`washroom ${same.id} already exists`);
      if (!w && same) return fail(`washroom ${same.id} already exists`);
      const level = +b.level;
      if (!Number.isInteger(level) || level < -5 || level > 200) return fail('level must be a whole number (0 = ground floor)');
      const v = { id, name: String(b.name || id).slice(0, 40), gender: b.gender === 'F' ? 'F' : b.gender === 'U' ? 'U' : 'M', level,
        cleaners: (Array.isArray(b.cleaners) ? b.cleaners : []).filter(n => names.includes(n)) };
      if (w) Object.assign(w, v); else site.washrooms.push(v);
      mgr.tasks.forEach(x => { if (x.wr === id) x.wrName = v.name; }); // open jobs show the new name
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
      const c = site.cleaners.find(x => x.name.toLowerCase() === name.toLowerCase()), chat = String(b.telegram || '').replace(/[^0-9-]/g, '').slice(0, 20);
      if (b.remove) {
        if (!c) return fail('no such cleaner');
        site.cleaners = site.cleaners.filter(x => x !== c); site.washrooms.forEach(w => { w.cleaners = w.cleaners.filter(n => n !== c.name); });
        mgr.cleanerRemoved(c.name, now());
      } else if (c) { if (chat || b.setTelegram) c.telegram = chat; } // a blank Telegram field keeps the link, unless it is cleared on purpose
      else site.cleaners.push({ name, telegram: chat });
      saveSite();
      return { ok: true };
    },
    // Telegram settings: bot token (checked with Telegram) and the supervisor's chat.
    'POST /api/telegram': async (b) => {
      if (b.token !== undefined) {
        const tok = String(b.token).trim();
        if (tok && !/^\d+:[\w-]{20,}$/.test(tok)) return fail('that does not look like a bot token (it is like 123456:ABC-…)');
        if (tok) {
          const me = await fetch(`${TG}/bot${tok}/getMe`, { signal: AbortSignal.timeout(10000) }).then(r => r.json()).catch(e => ({ description: e.message }));
          if (!me.ok) return fail('Telegram did not accept the token: ' + (me.description || 'no answer'));
          site.telegram.bot = me.result.username;
        } else site.telegram.bot = '';
        site.telegram.token = tok;
      }
      if (b.supervisor !== undefined) site.telegram.supervisor = String(b.supervisor).replace(/[^0-9-]/g, '').slice(0, 20);
      saveSite();
      return { ok: true };
    },
    // People who messaged the bot recently, so their chat ID can be picked instead of typed.
    'GET /api/telegram/chats': async () => {
      if (!token()) return fail('set the bot token first');
      const r = await tg('getUpdates', { limit: 100 }).catch(e => ({ description: e.message }));
      if (!r.ok) return fail('Telegram: ' + (r.description || 'no answer'));
      const chats = {};
      for (const u of r.result) { const c = (u.message || u.my_chat_member || u.edited_message || {}).chat; if (c) chats[c.id] = [c.first_name, c.last_name, c.title, c.username && '@' + c.username].filter(Boolean).join(' '); }
      return { chats: Object.entries(chats).map(([id, name]) => ({ id, name })) };
    },
    'POST /api/telegram/test': async (b) => {
      const c = b.to === 'Supervisor' ? { name: 'Supervisor', telegram: site.telegram.supervisor } : site.cleaners.find(x => x.name === b.to);
      if (!c) return fail('unknown person');
      const m = await mgr.send(c.name, c.telegram, `👋 Test from the washroom box: ${c.name}, you will get ${c.name === 'Supervisor' ? 'escalations, maintenance calls and the daily report' : 'your cleaning jobs'} here.`, now());
      return m.status === 'sent' ? { ok: true } : fail(m.status);
    },
    // Move all data to another drive of this device (only drives the box found itself).
    'POST /api/storage/move': (b) => {
      if (env.DATA_DIR) return fail('the data folder is set by DATA_DIR on this box: change it there');
      const target = drives().find(d => d.path === b.path);
      if (!target) return fail('pick one of the drives listed');
      let to;
      try { to = moveData(db, dataDir, target.path); } catch (e) { return fail(e.message); }
      rememberDataDir(ROOT, to);
      mgr.report('ALL', 'setup', `Data copied to ${to}. The box uses it after a restart.`, now());
      if (env.SERVICE === '1') setTimeout(() => process.exit(0), 1500); // installed as a service: it restarts itself on the new place
      return { ok: true, dir: to, restarting: env.SERVICE === '1' };
    },
    // The customer's own MQTT broker to subscribe to. A blank password keeps the saved one; a blank host disconnects.
    'POST /api/cloud': (b) => {
      const host = String(b.host || '').trim(), port = +b.port || 1883, topic = String(b.topic || '').trim();
      if (host && !/^[\w.-]{1,253}$/.test(host)) return fail('broker address: a host name or IP, without mqtt:// or a port');
      if (!Number.isInteger(port) || port < 1 || port > 65535) return fail('port must be 1-65535');
      if (host && !topic) return fail('topic required, e.g. the gateway uplink topic');
      site.cloud = { host, port, user: String(b.user || '').trim().slice(0, 200), pass: b.pass ? String(b.pass).slice(0, 500) : host ? site.cloud.pass : '', topic: topic.slice(0, 500) };
      saveSite(); cloudStart();
      mgr.report('ALL', 'setup', host ? `Connecting to the broker ${host}:${port}, topic ${topic}.` : 'Disconnected from the customer broker.', now());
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
    const url = new URL(req.url, 'http://x'), path = url.pathname, route = routes[`${req.method} ${path}`];
    // Installation photo of a sensor: POST /api/photo?eui=… with the image as the body (an image type, so another site cannot send it), GET /photos/<EUI>
    if (req.method === 'POST' && path === '/api/photo') {
      const eui = String(url.searchParams.get('eui') || '').toUpperCase(), ext = PHOTO_TYPES[(req.headers['content-type'] || '').split(';')[0]];
      if (!site.sensors[eui]) return send(400, JSON.stringify(fail('not assigned')));
      if (!ext) return send(415, JSON.stringify(fail('send a JPEG, PNG or WebP photo')));
      const parts = []; let size = 0, big = false;
      req.on('data', c => { size += c.length; if (size > 8e6) big = true; else parts.push(c); if (size > 3e7) req.destroy(); });
      req.on('end', () => {
        if (big) return send(413, JSON.stringify(fail('photo is bigger than 8 MB')));
        for (const e of Object.values(PHOTO_TYPES)) { try { unlinkSync(join(photoDir, eui + '.' + e)); } catch {} }
        writeFileSync(join(photoDir, eui + '.' + ext), Buffer.concat(parts));
        site.sensors[eui].photo = now(); saveSite();
        send(200, JSON.stringify({ ok: true }));
      });
      return;
    }
    if (req.method === 'GET' && path.startsWith('/photos/')) {
      const eui = path.slice(8).toUpperCase(), ext = /^[0-9A-F]{16}$/.test(eui) && Object.values(PHOTO_TYPES).find(e => existsSync(join(photoDir, eui + '.' + e)));
      if (!ext) return send(404, 'no photo', 'text/plain');
      return send(200, readFileSync(join(photoDir, eui + '.' + ext)), { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext]);
    }
    if (route) {
      // Changes need a JSON body: a web page on another site cannot send one without the browser asking first, so it cannot change the setup.
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return send(415, JSON.stringify(fail('send JSON')));
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', async () => {
        let b;
        try { b = body ? JSON.parse(body) : {}; } catch { return send(400, JSON.stringify(fail('bad JSON'))); }
        if (!b || typeof b !== 'object' || Array.isArray(b)) return send(400, JSON.stringify(fail('bad request')));
        try {
          const out = await route(b, url.searchParams);
          send(out.error ? 400 : 200, JSON.stringify(out));
        } catch (e) { console.error('api:', e); send(500, JSON.stringify(fail('server error'))); }
      });
      return;
    }
    if (req.method !== 'GET') return send(404, '{}');
    let rel;
    try { rel = decodeURIComponent(path); } catch { return send(400, 'bad path', 'text/plain'); }
    const file = normalize(join(ROOT, path === '/' ? 'ops.html' : rel));
    const ok = file.startsWith(ROOT) && /^(ops\.html|index\.html|js[\\/].+|assets[\\/].+|docs[\\/].+)$/.test(file.slice(ROOT.length + 1));
    if (!ok || !existsSync(file)) return send(404, 'not found', 'text/plain');
    send(200, readFileSync(file), TYPES[extname(file)] || 'application/octet-stream');
  });
  await new Promise(res => web.listen(httpPort, res));

  return { mgr, site, broker, dataDir, mqttPort: mqtt.address().port, httpPort: web.address().port,
    close: async () => { clearInterval(timer); cloudStop(); for (const a of Object.values(mgr.agents)) kv.set('agent:' + a.wr.id, a.snapshot()); web.close(); mqtt.close(); await new Promise(r => broker.close(r)); db.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env;
  const s = await start({ mqttPort: +e.MQTT_PORT || 1883, httpPort: +e.HTTP_PORT || 8080 });
  console.log(`Smart Washroom box v${VERSION} · MQTT broker on :${s.mqttPort} · dashboard on http://localhost:${s.httpPort} · data in ${s.dataDir}`);
  if (!e.MQTT_USER) console.warn('WARNING: MQTT_USER/MQTT_PASS not set: anyone on this network can send sensor data to the box.');
  if (!e.ADMIN_PASSWORD) console.warn('WARNING: ADMIN_PASSWORD not set: anyone on this network can open the pages and change the setup.');
  // docker stop / Ctrl+C: save and close cleanly
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => s.close().finally(() => process.exit(0)));
}
