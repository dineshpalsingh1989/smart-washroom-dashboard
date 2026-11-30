/* Self-check: agent/manager lifecycle with a fake clock, then a real MQTT publish through the built-in broker. Run: node test.js */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WashroomAgent, Manager, minutesTo } from './agents.js';
import { start, parseUplink, guessModel } from './index.js';
import { mqttClient, uplink } from './demo.js';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { usage, drives, moveData } from './storage.js';

const MIN = 60e3;
const site = {
  tz: 8, ackMin: 10, cleanMin: 30,
  thresholds: { nh3: 5, h2s: 0.2, tissueLow: 25, tissueFull: 80, usageClean: 10, battery: 20, rssi: -115 },
  intervals: { VS350: 60, GS301: 300, WS201: 600 },
  cleaners: [{ name: 'Ali' }, { name: 'Bala' }],
  washrooms: [{ id: 'M1', name: 'L1 Male', gender: 'M', level: 1, cleaners: ['Ali'] }]
};
const mgr = new Manager(site, new DatabaseSync(':memory:'));
const a = mgr.agents.M1 = new WashroomAgent(site.washrooms[0], site, mgr);
const GS = { model: 'GS301', position: 'Pillar' }, WS = { model: 'WS201', position: 'Cubicle 1' }, VS = { model: 'VS350', position: 'Entrance' };
let t = Date.UTC(2026, 10, 28, 4, 0);
const air = (nh3) => a.uplink('G', GS, { battery: 99, temperature: 26, humidity: 60, nh3, h2s: 0.01 }, { rssi: -80 }, t);

// trend helper
assert.equal(Math.round(minutesTo([[0, 1], [MIN, 2], [2 * MIN, 3]], 5)), 2);
assert.equal(minutesTo([[0, 3], [MIN, 2], [2 * MIN, 1]], 5), null);

// odour -> task to the washroom's own cleaner
air(1.0); assert.equal(mgr.activeTask('M1'), undefined);
t += 5 * MIN; air(6.2);
let task = mgr.activeTask('M1');
assert.equal(task.cleaner, 'Ali'); assert.equal(task.status, 'assigned'); assert.equal(task.reasons[0].type, 'ODOUR');
air(6.5); assert.equal(task.reasons.length, 1, 'same need is not duplicated');

assert.equal(mgr.request(a, { type: 'ODOUR_RISING', detail: 'x', eui: null }, t), false, 'warning adds nothing once the real problem is known');

// tissue warning joins the same visit, then upgrades in place when it really runs low
mgr.request(a, { type: 'TISSUE_SOON', detail: 'soon', eui: 'W' }, t);
a.uplink('W', WS, { battery: 90, distance: 120, remaining: 18 }, { rssi: -90 }, t);
assert.equal(task.reasons.length, 2); assert.equal(task.reasons[1].type, 'TISSUE');

// nobody responds -> escalated to the other cleaner
t += 11 * MIN; mgr.tick(t);
assert.equal(task.cleaner, 'Bala'); assert.equal(task.escalations, 1);

// done but air still bad -> sent back
mgr.action(task.id, 'accept', 'Bala', t); t += 5 * MIN; mgr.action(task.id, 'start', 'Bala', t); t += 10 * MIN;
mgr.action(task.id, 'done', 'Bala', t);
assert.equal(task.status, 'done');
t += 5 * MIN; air(5.8);
assert.equal(task.status, 'assigned'); assert.equal(task.attempts, 1);

// redo -> fresh readings prove it -> verified and reported
mgr.action(task.id, 'done', 'Bala', t); t += 5 * MIN; air(1.1);
assert.equal(task.status, 'done', 'still waiting for the tissue reading');
a.uplink('W', WS, { battery: 90, distance: 20, remaining: 98 }, { rssi: -90 }, t);
assert.equal(task.status, 'verified');
assert.match(mgr.reports[0].text, /verified clean/);
assert.equal(mgr.summary(t).verifiedToday, 1);

// usage: VS350 deltas across the uint16 wrap
a.uplink('V', VS, { total_in: 65530, total_out: 65530 }, {}, t);
a.uplink('V', VS, { total_in: 6, total_out: 2 }, {}, t + MIN);
assert.equal(a.c.todayIn, 12); assert.equal(mgr.activeTask('M1').reasons[0].type, 'USAGE');
a.uplink('V2', { model: 'VS350', position: 'Back door' }, { total_in: 40000, total_out: 40000 }, {}, t + MIN); a.uplink('V2', { model: 'VS350', position: 'Back door' }, { total_in: 40003, total_out: 40001 }, {}, t + 2 * MIN);
assert.equal(a.c.todayIn, 15, 'a second door counter adds its own counts');

// health: sensor goes silent -> reported once, then cleared
t += 20 * MIN; a.tick(t); a.tick(t + MIN);
assert.equal(mgr.reports.filter(x => /silent/.test(x.text) && x.text.includes('Cubicle 1')).length, 0, 'WS201 still within its 25 min window');
assert.equal(mgr.reports.filter(x => /VS350 Entrance silent/.test(x.text)).length, 1);
a.uplink('V', VS, { total_in: 7, total_out: 3 }, {}, t + 2 * MIN); a.tick(t + 2 * MIN);
assert.match(mgr.reports[0].text, /fixed: VS350 Entrance/);

// a clean that was verified starts the usage count again (no new "heavy use" job a minute later)
{
  const s2 = structuredClone(site); s2.cleaners = [{ name: 'Ali' }]; s2.washrooms = [{ id: 'X', name: 'X', gender: 'F', level: 1, cleaners: ['Ali'] }];
  const m2 = new Manager(s2, new DatabaseSync(':memory:')), b = m2.agents.X = new WashroomAgent(s2.washrooms[0], s2, m2);
  const G = { model: 'GS301', position: 'Pillar' };
  let u = t;
  b.uplink('V', VS, { total_in: 100, total_out: 100 }, {}, u); b.uplink('V', VS, { total_in: 104, total_out: 104 }, {}, u);
  b.uplink('G', G, { nh3: 6, h2s: 0.01 }, {}, u);
  const job = m2.activeTask('X');
  b.uplink('V', VS, { total_in: 111, total_out: 111 }, {}, u); // usage passes the limit while the odour job is open
  m2.action(job.id, 'done', 'Ali', u += MIN);
  // a GS301 frame with H2S "polarizing" has no h2s value: NH3 is fine, so that is not a reason to send it back
  b.uplink('G', G, { nh3: 0.5, h2s_sensor_status: 'polarizing' }, {}, u += MIN);
  assert.equal(job.status, 'verified', 'missing H2S value does not block verification');
  assert.equal(b.c.sinceClean, 0, 'usage count restarts after a verified clean');
  b.uplink('V', VS, { total_in: 112, total_out: 112 }, {}, u += MIN);
  assert.equal(m2.activeTask('X'), undefined, 'no new heavy-use job straight after a clean');

  // done with no fresh reading at all: after the waiting window it goes back to the cleaner
  b.uplink('G', G, { nh3: 7, h2s: 0.01 }, {}, u += MIN);
  const j2 = m2.activeTask('X');
  m2.action(j2.id, 'done', 'Ali', u += MIN);
  b.tick(u + 5 * MIN); assert.equal(j2.status, 'done', 'still waiting inside the window');
  b.tick(u + 20 * MIN); assert.equal(j2.status, 'assigned', 'no reading in time -> back to the cleaner'); assert.equal(j2.attempts, 1);

  // steps only go forward; the manager can close a job by hand
  m2.action(j2.id, 'start', 'Ali', u + 21 * MIN);
  assert.match(m2.action(j2.id, 'accept', 'Ali', u + 22 * MIN).error, /already cleaning/);
  assert.equal(j2.status, 'cleaning');
  assert.equal(m2.action(j2.id, 'close', null, u + 23 * MIN).ok, true); assert.equal(j2.status, 'verified');

  // only one cleaner and they never answer: one round, then "needs a supervisor", then silence
  b.uplink('G', G, { nh3: 8, h2s: 0.01 }, {}, u += 30 * MIN);
  const j3 = m2.activeTask('X');
  for (let k = 1; k <= 12; k++) m2.tick(u + k * 11 * MIN);
  assert.equal(j3.stuck, true); assert.equal(j3.escalations, 0, 'never "reassigned" to the same person');
  assert.equal(m2.reports.filter(x => x.kind === 'escalation').length, 1, 'the supervisor is told once');

  // removing a cleaner hands their open job to someone else
  s2.cleaners.push({ name: 'Bala' });
  m2.cleanerRemoved('Ali', u + 200 * MIN);
  assert.equal(j3.cleaner, 'Bala'); assert.equal(j3.stuck, undefined);
}

// ---------- smart agents and manager ----------
{
  const sent = [];
  const s3 = { ...structuredClone(site), thresholds: { ...site.thresholds, usageClean: 1e6 }, hours: { open: 10, close: 22 }, smart: { busyPerHour: 30 }, telegram: { supervisor: '999' },
    cleaners: [{ name: 'Ali', telegram: '111' }, { name: 'Bala', telegram: '' }, { name: 'Chen', telegram: '333' }],
    washrooms: [{ id: 'A', name: 'L1 A', gender: 'M', level: 1, cleaners: ['Ali', 'Bala'] }, { id: 'B', name: 'L2 B', gender: 'F', level: 2, cleaners: ['Chen'] }] };
  const m3 = new Manager(s3, new DatabaseSync(':memory:'), async (chat, text) => { sent.push([chat, text]); return { ok: true }; });
  const A = m3.agents.A = new WashroomAgent(s3.washrooms[0], s3, m3), B = m3.agents.B = new WashroomAgent(s3.washrooms[1], s3, m3);
  const G = { model: 'GS301', position: 'Pillar' }, W1 = { model: 'WS201', position: 'Cubicle 1' };
  const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h - 8, m); // local time (UTC+8)
  const flush = () => new Promise(r => setTimeout(r, 0));

  // learns the usual traffic: 40 visitors every day between 12:00 and 13:00
  let tot = 0;
  for (let d = 20; d <= 26; d++) {
    A.uplink('V', VS, { total_in: tot, total_out: tot }, {}, at(d, 11, 59));
    for (let k = 1; k <= 4; k++) { tot += 10; A.uplink('V', VS, { total_in: tot, total_out: tot }, {}, at(d, 12, k * 12)); }
    A.uplink('V', VS, { total_in: tot, total_out: tot }, {}, at(d, 13, 5));
  }
  assert.equal(Math.round(A.learn.hourly[12]), 40, 'learned the lunch rush');
  assert.match(A.insight(at(26, 13, 10)), /Busiest around 12:00 \(~40\/h\)/);

  // half an hour before the rush, with the air already half-way to the limit: clean now
  A.uplink('G', G, { nh3: 3.4, h2s: 0.01, temperature: 25, humidity: 60 }, {}, at(27, 11, 20));
  A.tick(at(27, 11, 20)); assert.equal(m3.activeTask('A'), undefined, 'too early to prepare');
  A.tick(at(27, 11, 35));
  const prep = m3.activeTask('A');
  assert.equal(prep.reasons[0].type, 'PREP'); assert.match(prep.reasons[0].detail, /busy hour at 12:00.*NH₃ already 3.4/);

  // dispatch: covers this washroom, free, same level -> Ali; the reason is recorded
  assert.equal(prep.cleaner, 'Ali'); assert.match(prep.history[0].note, /covers A, free/);
  await flush();
  assert.deepEqual(sent.at(-1)[0], '111'); assert.match(sent.at(-1)[1], /🟡 Please clean L1 A/);
  // Ali is busy now: the next job in A goes to Bala (also covers A), not to Chen from the other level
  assert.equal(m3.pick(s3.washrooms[0]), 'Bala');
  // Bala has no Telegram chat: the message is logged as not sent
  await m3.send('Bala', '', 'hello');
  assert.equal(m3.messages[0].status, 'not sent: no Telegram chat ID');
  m3.action(prep.id, 'close', null, at(27, 11, 40));

  // the counter counts nobody during the usual rush -> sensor problem, supervisor told
  A.uplink('V', VS, { total_in: tot, total_out: tot }, {}, at(27, 11, 59));
  for (let k = 1; k <= 5; k++) A.uplink('V', VS, { total_in: tot, total_out: tot }, {}, at(27, 12, k * 10));
  A.tick(at(27, 12, 51));
  assert.ok(Object.keys(A.health).some(k => k.endsWith(':NOCOUNT')), 'notices a blocked counter');
  await flush();
  assert.ok(sent.some(x => x[0] === '999' && /counted nobody/.test(x[1])), 'supervisor hears about it');

  // odour with nobody using the room: flagged as a possible drain or leak; one failed clean -> maintenance
  A.uplink('G', G, { nh3: 6.5, h2s: 0.01, temperature: 25, humidity: 60 }, {}, at(27, 13, 0));
  const leak = m3.activeTask('A');
  assert.match(leak.reasons[0].detail, /may be a drain or leak/); assert.equal(leak.reasons[0].maint, true);
  m3.action(leak.id, 'done', 'Ali', at(27, 13, 10));
  A.uplink('G', G, { nh3: 6.2, h2s: 0.01, temperature: 25, humidity: 60 }, {}, at(27, 13, 15));
  assert.equal(leak.status, 'assigned'); assert.equal(leak.maint, true);
  await flush();
  assert.ok(sent.some(x => x[0] === '999' && /call maintenance/.test(x[1])), 'maintenance is called');

  // a sensor stuck on one value for 24 readings
  for (let k = 0; k < 24; k++) B.uplink('G2', G, { nh3: 1.11, h2s: 0.01, temperature: 25, humidity: 60 }, {}, at(27, 14, k));
  B.tick(at(27, 14, 30));
  assert.ok(Object.keys(B.health).some(k => k.endsWith(':STUCK')), 'notices a stuck sensor');

  // the daily report goes out once, 15 minutes after closing
  m3.tick(at(27, 22, 10)); assert.equal(m3.reports.filter(r => r.kind === 'summary').length, 0);
  m3.tick(at(27, 22, 16)); m3.tick(at(27, 22, 30));
  assert.equal(m3.reports.filter(r => r.kind === 'summary').length, 1);
  assert.match(m3.reports.find(r => r.kind === 'summary').text, /Daily report 2026-11-27[\s\S]*Still open: L1 A/);
}

// uplink parsing for the three common formats + model guess
const b64 = Buffer.from([0x01, 0x75, 0x64, 0x03, 0x82, 0x3e, 0x00, 0x04, 0xd6, 0x45]).toString('base64');
assert.equal(parseUplink({ devEUI: '24e1246b10000001', data: b64, fPort: 85 }).eui, '24E1246B10000001');
assert.equal(parseUplink({ deviceInfo: { devEui: '24e1246b10000001' }, data: b64, rxInfo: [{ rssi: -70, snr: 8 }] }).snr, 8);
assert.equal(parseUplink({ end_device_ids: { dev_eui: '24E1246B10000001' }, uplink_message: { frm_payload: b64, f_port: 85 } }).fPort, 85);
assert.equal(parseUplink({ devEUI: 'nope', data: b64 }), null);
assert.equal(parseUplink({ devEUI: '24e1246b10000001', data: b64, rxInfo: [{ rssi: '<img src=x onerror=alert(1)>' }] }).rssi, null, 'radio values are numbers only');
assert.equal(guessModel([...Buffer.from(b64, 'base64')]), 'WS201');

// end to end: fake gateway -> built-in broker -> discovered -> assigned -> agent reads it
const dir = mkdtempSync(join(tmpdir(), 'wr-'));
const box = await start({ mqttPort: 0, httpPort: 0, dataDir: dir, env: { MQTT_USER: 'gw', MQTT_PASS: 'pw' } });
await assert.rejects(mqttClient('127.0.0.1', box.mqttPort, { user: 'gw', pass: 'wrong' }));
const gw = await mqttClient('127.0.0.1', box.mqttPort, { user: 'gw', pass: 'pw' });
const api = async (p, body) => (await fetch(`http://127.0.0.1:${box.httpPort}${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
const wait = () => new Promise(r => setTimeout(r, 150));
await gw.publish('up', uplink('24E1245A30000009', 'GS301', { battery: 97, temperature: 25, humidity: 60, nh3: 7.5, h2s: 0.01 })); await wait();
let st = await api('/api/state');
assert.equal(st.discovered['24E1245A30000009'].guess, 'GS301');
assert.equal((await api('/api/assign', { eui: '24E1245A30000009', model: 'GS301', washroom: 'F1', position: 'Pillar' })).ok, true);
assert.match((await api('/api/assign', { eui: 'x', model: 'GS301', washroom: 'F1' })).error, /16 hex/);
await gw.publish('up', uplink('24E1245A30000009', 'GS301', { battery: 97, temperature: 25, humidity: 60, nh3: 7.5, h2s: 0.01 })); await wait();
st = await api('/api/state');
const f1 = st.agents.find(x => x.id === 'F1');
assert.equal(f1.air.nh3, 7.5); assert.equal(f1.state, 'cleaning');
assert.equal(st.tasks[0].cleaner, 'Siti Aminah');
assert.equal((await fetch(`http://127.0.0.1:${box.httpPort}/server/index.js`)).status, 404, 'server code is not served');
assert.equal((await fetch(`http://127.0.0.1:${box.httpPort}/`)).status, 200);

// bad requests get an error and the box keeps running
const raw = (p, o) => fetch(`http://127.0.0.1:${box.httpPort}${p}`, o);
assert.equal((await raw('/%E0%A4%A')).status, 400);
assert.equal((await raw('/api/task', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' })).status, 400);
assert.equal((await raw('/api/cleaner', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"name":"x"}' })).status, 415, 'another web page cannot post plain text');
assert.match((await api('/api/washroom', { id: 'f1', name: 'dup', gender: 'F', level: 1, add: true })).error, /already exists/);
assert.match((await api('/api/washroom', { id: 'Z1', name: 'Z', gender: 'F', level: 1.5 })).error, /whole number/);
assert.equal((await api('/api/washroom', { id: 'G0', name: 'Ground', gender: 'U', level: 0 })).ok, true);
assert.equal((await api('/api/state')).site.washrooms.find(w => w.id === 'G0').level, 0, 'ground floor is level 0');

// gateway connection info, sensor photo, dragged sensor position
const g0 = (await api('/api/state')).gateway;
assert.equal(g0.port, box.mqttPort); assert.equal(g0.login, true); assert.ok(g0.count >= 2 && g0.last, 'counts gateway messages');
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a2c30000000049454e44ae426082', 'hex');
assert.equal((await raw('/api/photo?eui=24E1245A30000009', { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })).status, 200);
assert.equal((await raw('/api/photo?eui=24E1245A30000009', { method: 'POST', headers: { 'content-type': 'text/html' }, body: '<script>' })).status, 415, 'only images');
assert.equal((await raw('/api/photo?eui=0000000000000000', { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })).status, 400, 'only installed sensors');
const pic = await raw('/photos/24e1245a30000009');
assert.equal(pic.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await pic.arrayBuffer()).length, png.length);
assert.equal((await raw('/photos/..%2F..%2Fsite.json')).status, 404);
assert.equal((await api('/api/sensor', { eui: '24E1245A30000009', spot: { dx: 2.5, y: 0.46, z: 99 } })).ok, true);
assert.deepEqual((await api('/api/state')).site.sensors['24E1245A30000009'].spot, { dx: 2.5, y: 0.46, z: 3 }, 'position kept inside the room');
assert.equal((await api('/api/sensor', { eui: '24E1245A30000009', spot: null })).ok, true);
assert.equal((await api('/api/state')).site.sensors['24E1245A30000009'].spot, undefined, 'double-click puts it back');

// Telegram settings against a stand-in Telegram server
{
  const calls = [];
  const fake = createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const [, tok, method] = req.url.match(/^\/bot([^/]+)\/(\w+)/) || [];
      calls.push([method, body]);
      const out = tok !== '123456:abcdefghijklmnopqrstuvwxyz' ? { ok: false, description: 'Unauthorized' }
        : method === 'getMe' ? { ok: true, result: { username: 'washroom_bot' } }
        : method === 'getUpdates' ? { ok: true, result: [{ message: { chat: { id: 4242, first_name: 'Kumar' } } }] }
        : JSON.parse(body).chat_id === '0' ? { ok: false, description: 'Bad Request: chat not found' } : { ok: true };
      res.end(JSON.stringify(out));
    });
  });
  await new Promise(r => fake.listen(0, r));
  const dir2 = mkdtempSync(join(tmpdir(), 'wr-'));
  const tb = await start({ mqttPort: 0, httpPort: 0, dataDir: dir2, env: { TELEGRAM_API: `http://127.0.0.1:${fake.address().port}` } });
  const tapi = async (p, body) => (await fetch(`http://127.0.0.1:${tb.httpPort}${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  assert.match((await tapi('/api/telegram', { token: 'nonsense' })).error, /does not look like/);
  assert.match((await tapi('/api/telegram', { token: '999999:abcdefghijklmnopqrstuvwxyz' })).error, /did not accept/);
  assert.equal((await tapi('/api/telegram', { token: '123456:abcdefghijklmnopqrstuvwxyz', supervisor: '777' })).ok, true);
  let ts = (await tapi('/api/state')).telegram;
  assert.equal(ts.configured, true); assert.equal(ts.bot, 'washroom_bot'); assert.equal(ts.supervisor, '777');
  assert.equal(JSON.stringify(await tapi('/api/state')).includes('abcdefghijklmnopqrstuvwxyz'), false, 'the token never leaves the box');
  assert.deepEqual((await tapi('/api/telegram/chats')).chats, [{ id: '4242', name: 'Kumar' }]);
  assert.equal((await tapi('/api/cleaner', { name: 'Kumar', telegram: '4242', setTelegram: true })).ok, true);
  assert.equal((await tapi('/api/telegram/test', { to: 'Kumar' })).ok, true);
  assert.equal(JSON.parse(calls.at(-1)[1]).chat_id, '4242');
  assert.equal((await tapi('/api/cleaner', { name: 'Kumar', telegram: '0', setTelegram: true })).ok, true);
  assert.match((await tapi('/api/telegram/test', { to: 'Kumar' })).error, /chat not found/);
  ts = (await tapi('/api/state')).telegram;
  assert.match(ts.messages[0].status, /failed: Bad Request: chat not found/); assert.equal(ts.messages[1].status, 'sent');
  assert.equal((await tapi('/api/cleaner', { name: 'Kumar', telegram: '', setTelegram: true })).ok, true);
  assert.equal((await tapi('/api/state')).site.cleaners.find(c => c.name === 'Kumar').telegram, '', 'a chat ID can be cleared on purpose');
  await tb.close(); fake.close(); rmSync(dir2, { recursive: true, force: true });
}

// storage: the memory bar numbers, the drives found, moving the data to another drive
{
  const sx = (await api('/api/state')).storage;
  assert.ok(sx.db > 0 && sx.total > 0 && sx.free > 0 && sx.dir, 'reports database size and disk space');
  assert.ok(sx.drives.length >= 1, 'finds at least the main drive');
  assert.ok(drives().every(d => d.total >= d.free), 'drive numbers make sense');
  const target = mkdtempSync(join(tmpdir(), 'usb-'));
  const src = new DatabaseSync(join(dir, 'washroom.db')), to = moveData(src, dir, target);
  assert.ok(existsSync(join(to, 'washroom.db')) && existsSync(join(to, 'site.json')) && existsSync(join(to, 'photos')), 'everything copied');
  const cp = new DatabaseSync(join(to, 'washroom.db'));
  assert.ok(cp.prepare('SELECT COUNT(*) AS n FROM uplinks').get().n > 0, 'the copy holds the readings'); cp.close();
  assert.throws(() => moveData(src, dir, target), /already has washroom data/); src.close();
  assert.match((await api('/api/storage/move', { path: '/not/a/drive' })).error, /pick one of the drives/);
  assert.ok(usage(to).db > 0);
  rmSync(target, { recursive: true, force: true });
}

// customer broker: box2 subscribes to box's broker (stands in for Beaver IoT) and sees the gateway's uplinks
{
  const dir3 = mkdtempSync(join(tmpdir(), 'wr-cloud-'));
  const cb = await start({ mqttPort: 0, httpPort: 0, dataDir: dir3, env: {} });
  const capi = async (p, body) => (await fetch(`http://127.0.0.1:${cb.httpPort}${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  const topic = 'beaver-iot/mqtt@default/milesight-gateway/24E124FFFEF4A1C2/uplink';
  assert.match((await capi('/api/cloud', { host: 'mqtt://x', topic })).error, /host name/);
  assert.match((await capi('/api/cloud', { host: '127.0.0.1', port: box.mqttPort, user: 'gw', pass: 'wrong', topic })).error ?? '', /^$/);
  for (let i = 0; i < 50 && !(await capi('/api/state')).cloud.error; i++) await new Promise(r => setTimeout(r, 50));
  assert.match((await capi('/api/state')).cloud.error, /login refused/);
  await capi('/api/cloud', { host: '127.0.0.1', port: box.mqttPort, user: 'gw', pass: 'pw', topic });
  for (let i = 0; i < 50 && (await capi('/api/state')).cloud.state !== 'connected'; i++) await new Promise(r => setTimeout(r, 50));
  const cs = await capi('/api/state');
  assert.equal(cs.cloud.state, 'connected'); assert.equal(cs.cloud.hasPass, true); assert.ok(!JSON.stringify(cs).includes('"pw"'), 'password never sent to the page');
  await gw.publish('other/topic', uplink('24E124D350000999', 'VS350', { battery: 90, total_in: 1, total_out: 0 }));
  await gw.publish(topic, uplink('24E124D350000888', 'VS350', { battery: 90, total_in: 1, total_out: 0 }));
  let d;
  for (let i = 0; i < 50 && !(d = (await capi('/api/state')).discovered)['24E124D350000888']; i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(d['24E124D350000888'] && !d['24E124D350000999'], 'only the subscribed topic arrives');
  await capi('/api/cloud', { host: '' });
  assert.equal((await capi('/api/state')).cloud.state, 'off');
  await cb.close(); rmSync(dir3, { recursive: true, force: true });
}

// restart on the same data: the open job, the agent's numbers and the job numbering carry on
const jobId = st.tasks[0].id;
gw.end(); await box.close();
const box2 = await start({ mqttPort: 0, httpPort: 0, dataDir: dir, env: {} });
const st2 = await (await fetch(`http://127.0.0.1:${box2.httpPort}/api/state`)).json();
assert.equal(st2.tasks.find(x => x.id === jobId)?.status, 'assigned', 'open job survives a restart');
assert.equal(st2.agents.find(x => x.id === 'F1').air.nh3, 7.5, 'agent remembers its sensors');
assert.ok(box2.mgr.seq >= +jobId.split('-').pop(), 'job numbers do not restart');
await box2.close(); rmSync(dir, { recursive: true, force: true });

console.log('all checks passed');
