/* Fake gateway for trying the box without hardware: publishes Milesight-format uplinks (UG6x JSON) to the broker.
 * Usage: node demo.js [host] [mqttPort] [--http=8080] [--assign=M1,F1,M2]   (MQTT_USER / MQTT_PASS and ADMIN_PASSWORD env if the box has logins)
 * Sensors not in --assign show up under "New devices" for you to assign. When a job is "cleaning", that washroom's fake air clears and rolls refill. */
import { connect } from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const MS = createRequire(import.meta.url)('../js/codec.js');

// Minimal MQTT 3.1.1 client: CONNECT + QoS 0 PUBLISH. Enough for a fake gateway and tests.
const str = s => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
const len = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return Buffer.from(o); };
const pkt = (type, body) => Buffer.concat([Buffer.from([type]), len(body.length), body]);

export function mqttClient(host, port, { user, pass } = {}) {
  return new Promise((res, rej) => {
    const sock = connect(port, host);
    sock.once('error', rej);
    sock.once('connect', () => {
      const flags = 0x02 | (user ? 0xc0 : 0);
      sock.write(pkt(0x10, Buffer.concat([str('MQTT'), Buffer.from([4, flags, 0, 60]), str('demo-gw-' + process.pid), user ? str(user) : Buffer.alloc(0), user ? str(pass || '') : Buffer.alloc(0)])));
    });
    sock.once('data', d => d[0] === 0x20 && d[3] === 0 ? res({
      publish: (topic, obj) => new Promise(r => sock.write(pkt(0x30, Buffer.concat([str(topic), Buffer.from(JSON.stringify(obj))])), r)),
      end: () => sock.end()
    }) : rej(new Error('MQTT login refused')));
  });
}

let fCnt = 0;
export function uplink(eui, model, readings, rssi = -82) {
  return { devEUI: eui.toLowerCase(), fPort: MS.FPORT, fCnt: ++fCnt, data: Buffer.from(MS.encode(model, readings)).toString('base64'),
    rxInfo: [{ gatewayID: '24e124fffef4a1c2', rssi, loRaSNR: 9.5 }], txInfo: { frequency: 923200000, loRaModulationInfo: { spreadingFactor: 7, bandwidth: 125 } } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), opt = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
  const [host = 'localhost', port = 1883] = args.filter(a => !a.startsWith('--'));
  const web = `http://${host}:${opt.http || 8080}`;
  const c = await mqttClient(host, +port, { user: process.env.MQTT_USER, pass: process.env.MQTT_PASS });

  // 4 washrooms × (people counter, odour sensor, 2 tissue sensors). EUI ends with washroom number + sensor number.
  const WR = ['M1', 'F1', 'M2', 'F2'].map((id, n) => ({ id, nh3: 0.8 + Math.random(), rolls: [30 + Math.random() * 40, 40 + Math.random() * 50], tin: 1000 * (n + 1), tout: 1000 * (n + 1),
    eui: { VS350: `24E124D3500000${n + 1}1`, GS301: `24E1245A300000${n + 1}2`, WS1: `24E1246B100000${n + 1}3`, WS2: `24E1246B100000${n + 1}4` } }));
  // same login as the web page when the box has ADMIN_PASSWORD set
  const headers = { 'content-type': 'application/json', ...(process.env.ADMIN_PASSWORD ? { authorization: 'Basic ' + Buffer.from('admin:' + process.env.ADMIN_PASSWORD).toString('base64') } : {}) };
  const api = (p, body) => fetch(web + p, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers }).then(r => r.json());

  // --assign=M1,F1  : install those washrooms' sensors straight away (others wait in "New devices" for you to assign).
  for (const w of WR.filter(w => (opt.assign || '').split(',').includes(w.id))) {
    for (const [k, eui] of Object.entries(w.eui)) {
      const model = k.startsWith('WS') ? 'WS201' : k, position = { VS350: 'Entrance ceiling', GS301: 'Pillar', WS1: 'Cubicle 1', WS2: 'Cubicle 2' }[k];
      await api('/api/assign', { eui, model, washroom: w.id, position }).catch(() => {});
    }
  }
  console.log('Fake gateway publishing for', WR.map(w => w.id).join(', '));

  const topic = eui => `application/1/device/${eui.toLowerCase()}/event/up`;
  let k = 0;
  setInterval(async () => {
    k++;
    // When a real cleaner is cleaning a washroom, its fake sensors "see" it: air clears, rolls are refilled.
    const st = await api('/api/state').catch(() => null);
    const cleaning = new Set((st?.tasks || []).filter(t => t.status === 'cleaning' || t.status === 'done').map(t => t.wr));
    for (const w of WR) {
      const inn = Math.random() < 0.3 ? 1 + (Math.random() < 0.2) : 0, out = Math.random() < 0.3 ? 1 : 0;
      w.tin += inn; w.tout = Math.min(w.tin, w.tout + out);
      if (cleaning.has(w.id)) { w.nh3 = Math.max(0.5, w.nh3 * 0.6); w.rolls = w.rolls.map(() => 100); }
      else { w.nh3 = Math.min(9, w.nh3 + inn * (0.15 + Math.random() * 0.2) - 0.01); if (inn) w.rolls[k % 2] = Math.max(0, w.rolls[k % 2] - 3 * inn); }
      const send = (key, model, r) => c.publish(topic(w.eui[key]), uplink(w.eui[key], model, r, -78 - Math.round(Math.random() * 12)));
      await send('VS350', 'VS350', { battery: 97, temperature: 26.1, total_in: w.tin % 65536, total_out: w.tout % 65536, period_in: inn, period_out: out });
      if (k % 2) await send('GS301', 'GS301', { battery: 98, temperature: 26.4, humidity: 64, nh3: +w.nh3.toFixed(2), h2s: 0.02 });
      if (k % 3 === 0) w.rolls.forEach((r, j) => send('WS' + (j + 1), 'WS201', { battery: 96, distance: Math.round(147 - r * 1.29), remaining: Math.round(r) }));
    }
  }, 5000);
}
