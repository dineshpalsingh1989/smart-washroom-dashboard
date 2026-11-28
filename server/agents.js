/* Washroom agents and the manager agent. Pure logic: no network, no files (the manager gets a db handle and a send function).
 * One agent per washroom watches the sensors assigned to it, learns the washroom's usual traffic, decides when it needs
 * cleaning (now, soon, or before the next rush), asks the manager for a cleaner, then checks the sensors to confirm the job.
 * The manager picks the best cleaner (who covers it, who is free, who is on that level, who usually answers fast),
 * escalates, calls in maintenance when cleaning does not help, keeps the records, messages people and writes a daily report. */

const MIN = 60e3, HOUR = 3600e3;
const CLEAN_TYPES = { ODOUR: 'Bad odour', ODOUR_RISING: 'Odour rising', TISSUE: 'Tissue low', TISSUE_SOON: 'Tissue running out', USAGE: 'Heavy use', PREP: 'Before the rush' };
const URGENT = ['ODOUR', 'TISSUE']; // real problems now; the others are warnings and can wait twice as long
const ACTIVE = ['assigned', 'accepted', 'cleaning', 'done'];
const pad = n => String(n).padStart(2, '0');

// Minutes until a straight-line trend through the last points reaches `target` (null if it never will).
export function minutesTo(series, target) {
  const pts = series.slice(-4);
  if (pts.length < 3) return null;
  const n = pts.length, mt = pts.reduce((a, p) => a + p[0], 0) / n, mv = pts.reduce((a, p) => a + p[1], 0) / n;
  let num = 0, den = 0;
  for (const [t, v] of pts) { num += (t - mt) * (v - mv); den += (t - mt) ** 2; }
  if (!den || !num) return null;
  const ms = (target - pts[n - 1][1]) / (num / den);
  return ms > 0 ? ms / MIN : null;
}

export class WashroomAgent {
  constructor(wr, site, mgr) {
    this.wr = wr; this.site = site; this.mgr = mgr;
    this.sensors = {};   // eui -> { model, position, data, t, rssi, snr, series, sig, same }
    // prev: last totals per people counter (a washroom can have several doors); recent: [t, visitors] of the last 2 h
    this.c = { day: null, todayIn: 0, todayOut: 0, sinceClean: 0, prev: {}, hourKey: null, hourIn: 0, recent: [], countSince: null, prepFor: null };
    this.learn = { hourly: Array(24).fill(null) }; // usual visitors per hour of the day, smoothed over the days
    this.health = {};    // 'eui:TYPE' -> text
    this.log = [];
  }

  say(t, text) { this.log.unshift({ t, text }); this.log.length = Math.min(this.log.length, 40); }
  get th() { return this.site.thresholds; }
  task() { return this.mgr.activeTask(this.wr.id); }
  lastHour(t) { return this.c.recent.filter(x => t - x[0] <= HOUR).reduce((a, x) => a + x[1], 0); }
  hasCounter() { return Object.values(this.sensors).some(s => s.model === 'VS350'); }

  // Visitors counted now: fold each finished hour into what the agent knows about that hour of the day.
  count(t, n) {
    const key = this.mgr.dayOf(t) + ' ' + pad(this.mgr.hourOf(t));
    if (this.c.hourKey && this.c.hourKey !== key) {
      const h = +this.c.hourKey.slice(-2), old = this.learn.hourly[h], v = this.c.hourIn;
      this.learn.hourly[h] = old == null ? v : Math.round((old * 0.7 + v * 0.3) * 10) / 10;
      this.c.hourIn = 0;
    }
    this.c.hourKey = key; this.c.hourIn += n;
    this.c.countSince ??= t;
    this.c.recent.push([t, n]); this.c.recent = this.c.recent.filter(x => t - x[0] <= 2 * HOUR);
  }

  uplink(eui, s, data, meta, t) {
    const day = this.mgr.dayOf(t);
    if (this.c.day !== day) Object.assign(this.c, { day, todayIn: 0, todayOut: 0 });
    const sen = this.sensors[eui] ||= { series: [] };
    Object.assign(sen, { model: s.model, position: s.position, data, t, rssi: meta.rssi, snr: meta.snr });
    const th = this.th, where = s.position || eui.slice(-4);

    if (s.model === 'VS350' && data.total_in != null) {
      // Deltas of the device's running uint16 totals, so a lost uplink loses no counts.
      const p = (this.c.prev ||= {})[eui];
      let dIn = 0;
      if (p) {
        dIn = (data.total_in - p[0] + 65536) % 65536; const dOut = (data.total_out - p[1] + 65536) % 65536;
        if (dIn < 5000 && dOut < 5000) { this.c.todayIn += dIn; this.c.todayOut += dOut; this.c.sinceClean += dIn; } else dIn = 0; // bigger jump = counter reset, skip it
      }
      this.c.prev[eui] = [data.total_in, data.total_out];
      this.count(t, dIn);
      if (this.c.sinceClean >= th.usageClean) this.need(t, 'USAGE', `${this.c.sinceClean} visitors since last clean`);
    } else if (s.model === 'GS301' && data.nh3 != null) {
      const sig = [data.nh3, data.h2s, data.temperature, data.humidity].join();
      sen.same = sig === sen.sig ? (sen.same || 0) + 1 : 0; sen.sig = sig; // a stuck sensor repeats itself exactly
      sen.series.push([t, data.nh3]); sen.series = sen.series.slice(-12);
      const soon = minutesTo(sen.series, th.nh3);
      if (data.nh3 >= th.nh3 || data.h2s >= th.h2s) {
        // Smell with almost nobody using the room is not dirt: likely a drain, trap or leak.
        const quiet = this.hasCounter() && this.c.countSince != null && t - this.c.countSince > HOUR && this.lastHour(t) < 3;
        const what = data.nh3 >= th.nh3 ? `NH₃ ${data.nh3} ppm (limit ${th.nh3})` : `H₂S ${data.h2s} ppm (limit ${th.h2s})`;
        this.need(t, 'ODOUR', quiet ? `${what}, with only ${this.lastHour(t)} visitors in the last hour: may be a drain or leak` : what, null, quiet);
      } else if (soon != null && soon < 30) this.need(t, 'ODOUR_RISING', `NH₃ ${data.nh3} ppm and rising, will pass ${th.nh3} in ~${Math.max(1, Math.round(soon))} min`);
    } else if (s.model === 'WS201' && data.remaining != null) {
      const last = sen.series.at(-1);
      if (last && data.remaining > last[1] + 20) sen.series = []; // new roll fitted
      sen.series.push([t, data.remaining]); sen.series = sen.series.slice(-12);
      const soon = minutesTo(sen.series, th.tissueLow);
      if (data.remaining < th.tissueLow) this.need(t, 'TISSUE', `${where} at ${data.remaining}%`, eui);
      else if (soon != null && soon < 45) this.need(t, 'TISSUE_SOON', `${where} at ${data.remaining}%, low in ~${Math.max(1, Math.round(soon))} min`, eui);
    }
    this.verify(t);
  }

  need(t, type, detail, eui = null, maint = false) {
    if (this.mgr.request(this, { type, detail, eui, ...(maint ? { maint: true } : {}) }, t)) this.say(t, `${CLEAN_TYPES[type]}: ${detail}. Asked the manager for a cleaner.`);
  }

  // Half an hour before a usually busy hour, clean now if the room is already part-way there.
  prepare(t) {
    const h = this.mgr.hourOf(t), next = (h + 1) % 24, exp = this.learn.hourly[next], key = this.mgr.dayOf(t) + ' ' + pad(next);
    const hrs = this.site.hours || { open: 0, close: 24 };
    if (this.task() || this.mgr.minuteOf(t) < 30 || exp == null || exp < (this.site.smart?.busyPerHour ?? 30) || this.c.prepFor === key) return;
    if (next < hrs.open || next >= hrs.close) return;
    const th = this.th, s = Object.values(this.sensors), why = [];
    const g = s.find(x => x.model === 'GS301' && x.data.nh3 != null);
    if (g && g.data.nh3 >= th.nh3 * 0.6) why.push(`NH₃ already ${g.data.nh3} ppm`);
    const low = s.filter(x => x.model === 'WS201' && x.data.remaining != null && x.data.remaining < 40);
    if (low.length) why.push(`${low.map(x => (x.position || 'a roll') + ' ' + x.data.remaining + '%').join(', ')}`);
    if (this.c.sinceClean >= th.usageClean * 0.5) why.push(`${this.c.sinceClean} visitors since the last clean`);
    if (!why.length) return;
    this.c.prepFor = key;
    this.need(t, 'PREP', `busy hour at ${pad(next)}:00 (usually ~${Math.round(exp)} visitors) and ${why.join(', ')}: clean before it`);
  }

  cleanerDone(task, t) {
    this.say(t, `${task.cleaner} says done. Checking the sensors to confirm.`);
    this.verify(t);
  }

  // After the cleaner presses Done, wait for fresh readings that prove the problem is gone.
  verify(t) {
    const task = this.task();
    if (!task || task.status !== 'done') return;
    const th = this.th, fresh = Object.entries(this.sensors).filter(([, s]) => s.t > task.tDone);
    const open = [], notes = [];
    for (const x of task.reasons) {
      if (x.type === 'ODOUR' || x.type === 'ODOUR_RISING') {
        const g = fresh.find(([, s]) => s.model === 'GS301' && s.data.nh3 != null);
        const hasGs = Object.values(this.sensors).some(s => s.model === 'GS301');
        if (!hasGs) notes.push('no odour sensor to confirm');
        else if (!g) open.push('waiting for odour reading');
        else if (!(g[1].data.nh3 >= th.nh3 * 0.7) && !(g[1].data.h2s >= th.h2s)) notes.push(`air OK (NH₃ ${g[1].data.nh3} ppm)`);
        else open.push(`NH₃ still ${g[1].data.nh3} ppm`);
      } else if (x.type === 'TISSUE' || x.type === 'TISSUE_SOON') {
        const s = this.sensors[x.eui];
        if (!s) notes.push('tissue sensor removed');
        else if (s.t <= task.tDone) open.push(`waiting for ${s.position || 'tissue'} reading`);
        else if (s.data.remaining >= th.tissueFull) notes.push(`${s.position || 'roll'} refilled (${s.data.remaining}%)`);
        else open.push(`${s.position || 'roll'} still ${s.data.remaining}%`);
      } else if (x.type === 'PREP') notes.push('ready for the rush');
      else notes.push('usage counter reset');
    }
    if (!open.length) {
      this.c.sinceClean = 0; // a verified clean starts the usage count again
      this.say(t, `Verified clean: ${notes.join(', ')}. Reported to manager.`);
      return this.mgr.verified(task, notes, t);
    }
    const waiting = open.every(o => o.startsWith('waiting'));
    const window = 2.5 * Math.max(...Object.values(this.sensors).map(s => this.site.intervals[s.model] || 600)) * 1000 + 2 * MIN;
    if (!waiting || t - task.tDone > window) {
      this.say(t, `Not clean yet: ${open.join(', ')}. Sent back to the cleaner.`);
      this.mgr.failed(task, open, t);
    }
  }

  // Sensor health: silent, low battery, weak radio, a counter that counts nobody at a busy time, a sensor stuck on one value.
  tick(t) {
    const th = this.th, now = {}, h = this.mgr.hourOf(t), hrs = this.site.hours || { open: 0, close: 24 };
    for (const [eui, s] of Object.entries(this.sensors)) {
      const name = `${s.model} ${s.position || eui}`, every = this.site.intervals[s.model] || 600, silent = t - s.t > 2.5 * every * 1000;
      if (silent) now[eui + ':OFFLINE'] = `${name} silent for ${Math.round((t - s.t) / MIN)} min`;
      if (s.data.battery != null && s.data.battery < th.battery) now[eui + ':BATTERY'] = `${name} battery ${s.data.battery}%`;
      if (s.rssi != null && s.rssi < th.rssi) now[eui + ':SIGNAL'] = `${name} weak signal (RSSI ${s.rssi} dBm)`;
      const usual = this.learn.hourly[h];
      if (s.model === 'VS350' && !silent && h >= hrs.open && h < hrs.close && usual >= 10 && t - this.c.countSince > HOUR && this.lastHour(t) === 0)
        now[eui + ':NOCOUNT'] = `${name} counted nobody in the last hour (usually ~${Math.round(usual)} at this time): check it is not blocked or moved`;
      if (s.model === 'GS301' && s.same >= 23) now[eui + ':STUCK'] = `${name} sent exactly the same reading ${s.same + 1} times in a row: it may be stuck`;
    }
    for (const k of Object.keys(now)) if (!this.health[k]) {
      this.say(t, `Sensor problem: ${now[k]}.`);
      this.mgr.report(this.wr.id, 'health', `⚠ ${now[k]}`, t);
      this.mgr.toSupervisor(`⚠ ${this.wr.name}: ${now[k]}.`, t);
    }
    for (const k of Object.keys(this.health)) if (!now[k]) { this.say(t, `Sensor back to normal: ${this.health[k]}.`); this.mgr.report(this.wr.id, 'health', `✓ fixed: ${this.health[k]}`, t); }
    this.health = now;
    this.prepare(t);
    this.verify(t);
  }

  // What the agent has learned, in one line for people.
  insight(t) {
    const L = this.learn.hourly, known = L.map((v, h) => [h, v]).filter(x => x[1] != null);
    if (!this.hasCounter()) return 'No people counter: cleans by odour and tissue only.';
    if (known.length < 3) return `Learning this washroom's usual traffic (${known.length} of 24 hours known so far). Last hour: ${this.lastHour(t)} visitors.`;
    const top = known.sort((a, b) => b[1] - a[1])[0], next = L[(this.mgr.hourOf(t) + 1) % 24];
    return `Busiest around ${pad(top[0])}:00 (~${Math.round(top[1])}/h). Last hour ${this.lastHour(t)} visitors` + (next != null ? `, next hour usually ~${Math.round(next)}.` : '.');
  }

  status(t = Date.now()) {
    const task = this.task(), issues = Object.values(this.health);
    const g = Object.values(this.sensors).find(s => s.model === 'GS301');
    return {
      id: this.wr.id, name: this.wr.name, gender: this.wr.gender, level: this.wr.level, cleaners: this.wr.cleaners || [],
      state: task ? (task.status === 'done' ? 'verifying' : 'cleaning') : issues.length ? 'attention' : 'ok',
      doing: task ? `${task.reasons.map(x => CLEAN_TYPES[x.type]).join(' + ')} · ${task.cleaner || 'no cleaner'} · ${task.stuck ? 'nobody responded, needs a supervisor' : task.status}` :
        issues.length ? issues[0] : 'All good. Watching sensors.',
      insight: this.insight(t), learned: this.learn.hourly,
      visitorsToday: this.c.todayIn, insideNow: Math.max(0, this.c.todayIn - this.c.todayOut), sinceClean: this.c.sinceClean, lastHour: this.lastHour(t),
      air: g ? { nh3: g.data.nh3, h2s: g.data.h2s, temp: g.data.temperature, rh: g.data.humidity } : null,
      sensors: Object.entries(this.sensors).map(([eui, s]) => ({ eui, model: s.model, position: s.position, data: s.data, t: s.t, rssi: s.rssi, snr: s.snr })),
      issues, log: this.log.slice(0, 12)
    };
  }

  snapshot() { return { sensors: this.sensors, c: this.c, learn: this.learn, health: this.health, log: this.log }; }
  restore(s) { if (s) { Object.assign(this, s); this.c = { recent: [], prev: {}, hourIn: 0, ...this.c }; this.learn ||= { hourly: Array(24).fill(null) }; } }
}

export class Manager {
  // send(chatId, text) -> Promise<{ ok, error }>: delivers a Telegram message (the box provides it).
  constructor(site, db, send = async () => ({ ok: false, error: 'messaging not set up' })) {
    this.site = site; this.db = db; this.sendFn = send; this.agents = {}; this.reports = []; this.tasks = []; this.messages = [];
    db.exec(`CREATE TABLE IF NOT EXISTS uplinks (t INTEGER, eui TEXT, model TEXT, wr TEXT, fcnt INTEGER, rssi REAL, snr REAL, sf INTEGER, freq REAL, hex TEXT, data TEXT);
      CREATE TABLE IF NOT EXISTS reports (t INTEGER, wr TEXT, kind TEXT, text TEXT);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, wr TEXT, status TEXT, t INTEGER, json TEXT);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS messages (t INTEGER, recipient TEXT, text TEXT, status TEXT);
      CREATE INDEX IF NOT EXISTS up_t ON uplinks(t);`);
    this.tasks = db.prepare(`SELECT json FROM tasks WHERE status IN ('assigned','accepted','cleaning','done') OR t > ? ORDER BY t DESC LIMIT 500`).all(Date.now() - 7 * 86400e3).map(x => JSON.parse(x.json));
    this.seq = db.prepare(`SELECT id FROM tasks`).all().reduce((m, x) => Math.max(m, +x.id.split('-').pop() || 0), 0);
    this.reports = db.prepare(`SELECT * FROM reports ORDER BY t DESC LIMIT 200`).all().map(x => ({ ...x }));
    this.messages = db.prepare(`SELECT t, recipient AS "to", text, status FROM messages ORDER BY t DESC LIMIT 50`).all().map(x => ({ ...x }));
    this.summaryDay = db.prepare(`SELECT v FROM kv WHERE k = 'summaryDay'`).get()?.v || null;
  }

  local(t) { return new Date(t + this.site.tz * HOUR); }
  dayOf(t) { return this.local(t).toISOString().slice(0, 10); }
  hourOf(t) { return this.local(t).getUTCHours(); }
  minuteOf(t) { return this.local(t).getUTCMinutes(); }
  activeTask(wr) { return this.tasks.find(x => x.wr === wr && ACTIVE.includes(x.status)); }
  cleaner(name) { return this.site.cleaners.find(c => c.name === name); }

  report(wr, kind, text, t) {
    const rep = { t, wr, kind, text };
    this.reports.unshift(rep); this.reports.length = Math.min(this.reports.length, 200);
    this.db.prepare(`INSERT INTO reports VALUES (?,?,?,?)`).run(t, wr, kind, text);
  }

  // Every message is logged with what happened to it, so the Telegram page can show it.
  send(to, chat, text, t = Date.now()) {
    const msg = { t, to, text, status: 'sending' };
    this.messages.unshift(msg); this.messages.length = Math.min(this.messages.length, 50);
    const done = status => { msg.status = status; this.db.prepare(`INSERT INTO messages VALUES (?,?,?,?)`).run(t, to, text, status); };
    if (!chat) { done('not sent: no Telegram chat ID'); return Promise.resolve(msg); }
    return Promise.resolve(this.sendFn(chat, text)).then(r => done(r && r.ok ? 'sent' : 'failed: ' + ((r && r.error) || 'unknown error')),
      e => done('failed: ' + e.message)).then(() => msg);
  }
  tell(task, text, t) { const c = this.cleaner(task.cleaner); if (c) this.send(c.name, c.telegram, text, t); }
  toSupervisor(text, t) { return this.send('Supervisor', this.site.telegram?.supervisor, text, t); }

  save(task) {
    this.db.prepare(`INSERT OR REPLACE INTO tasks VALUES (?,?,?,?,?)`).run(task.id, task.wr, task.status, task.tCreated, JSON.stringify(task));
  }

  storeUplink(t, eui, model, wr, meta, hex, data) {
    this.db.prepare(`INSERT INTO uplinks VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(t, eui, model, wr, meta.fCnt ?? null, meta.rssi ?? null, meta.snr ?? null, meta.sf ?? null, meta.freq ?? null, hex, JSON.stringify(data));
  }

  // What the manager has learned about a cleaner from their recent jobs.
  stats(name) {
    const jobs = this.tasks.filter(x => x.cleaner === name && x.tAccepted && x.tAssigned).slice(0, 20);
    const avg = a => a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length / MIN) : null;
    return { resp: avg(jobs.map(x => Math.max(0, x.tAccepted - x.tAssigned))), clean: avg(jobs.filter(x => x.tStart && x.tDone).map(x => x.tDone - x.tStart)), jobs: jobs.length };
  }
  busy(name) { return this.tasks.filter(x => x.cleaner === name && ACTIVE.includes(x.status)).length; }

  // Best cleaner for this washroom: free > covers this washroom > works on this level > usually answers fast.
  pick(wr, exclude = []) {
    const levels = n => this.site.washrooms.filter(w => (w.cleaners || []).includes(n)).map(w => w.level);
    const score = n => {
      const s = this.stats(n);
      return this.busy(n) * 10 + ((wr.cleaners || []).includes(n) ? 0 : 4) + (levels(n).includes(wr.level) ? 0 : 3) + Math.min(s.resp ?? 5, 20) / 4;
    };
    const best = this.site.cleaners.map(c => c.name).filter(n => !exclude.includes(n)).sort((a, b) => score(a) - score(b))[0] || null;
    if (best) {
      const s = this.stats(best), b = this.busy(best);
      this.why = [(wr.cleaners || []).includes(best) ? `covers ${wr.id}` : 'helping out', b ? `has ${b} other job${b > 1 ? 's' : ''}` : 'free',
        s.resp != null ? `usually answers in ~${s.resp} min` : null].filter(Boolean).join(', ');
    } else this.why = 'no cleaner available';
    return best;
  }

  waitMin(task) { return this.site.ackMin * (task.reasons.some(r => URGENT.includes(r.type)) ? 1 : 2); }

  // Agent asks for cleaning. Returns true if this is a new need (new task or new reason on the open one).
  request(agent, reason, t) {
    const wr = agent.wr;
    let task = this.activeTask(wr.id);
    if (task) {
      // A warning (rising / soon) and the real problem for the same thing are one need: upgrade instead of adding.
      const fam = x => x.type.replace(/_RISING|_SOON/, ''), same = task.reasons.find(x => fam(x) === fam(reason) && x.eui === reason.eui);
      if (same && (same.type === reason.type || same.type === fam(same))) return false;
      if (same) Object.assign(same, reason); else task.reasons.push(reason);
      this.save(task);
      this.report(wr.id, 'task', `${task.id}: also ${reason.detail}`, t);
      this.tell(task, `${wr.name}: also ${reason.detail}`, t);
      return true;
    }
    const cleaner = this.pick(wr);
    task = { id: `WO-${this.dayOf(t).slice(2).replace(/-/g, '')}-${String(++this.seq).padStart(3, '0')}`, wr: wr.id, wrName: wr.name,
      reasons: [reason], status: 'assigned', cleaner, tCreated: t, tAssigned: t, attempts: 0, escalations: 0, history: [] };
    this.step(task, 'assigned', t, `to ${cleaner || 'nobody (no cleaners set up)'} (${this.why})`);
    this.tasks.unshift(task); this.trim(); this.save(task);
    this.report(wr.id, 'task', `${task.id} opened: ${reason.detail}. Sent to ${cleaner || 'nobody'} (${this.why}).`, t);
    const urgent = URGENT.includes(reason.type);
    this.tell(task, `${urgent ? '🔴' : '🟡'} Please clean ${wr.name}: ${reason.detail}. Task ${task.id}.`, t);
    return true;
  }

  // Keep every open task; keep only the newest 200 finished ones in memory (all stay in the database).
  trim() {
    let closed = 0;
    this.tasks = this.tasks.filter(x => ACTIVE.includes(x.status) || ++closed <= 200);
  }

  // Housekeeping once a day: readings, reports and messages older than `days` are deleted.
  prune(t, days) {
    const cut = t - days * 86400e3;
    for (const table of ['uplinks', 'reports', 'messages']) this.db.prepare(`DELETE FROM ${table} WHERE t < ?`).run(cut);
  }

  step(task, status, t, note = '') { task.status = status; task.history.push({ t, status, note }); }

  // A button press: accept, start, done (cleaner or manager), close (manager only, ends a job the sensors cannot confirm).
  // Steps only go forward, so a stale page cannot move a job back. `by` empty = the manager pressed it on the agents page.
  action(id, act, by, t) {
    const task = this.tasks.find(x => x.id === id), next = { accept: 'accepted', start: 'cleaning', done: 'done', close: 'verified' }[act];
    if (!task || !next || !ACTIVE.includes(task.status)) return { error: 'this job is already finished' };
    if (act === 'close') {
      task.tVerified = t; this.step(task, 'verified', t, 'closed by manager');
      this.report(task.wr, 'done', `${task.id} closed by the manager without sensor confirmation.`, t);
      this.save(task);
      return { ok: true, task };
    }
    if (ACTIVE.indexOf(next) <= ACTIVE.indexOf(task.status)) return { error: `already ${task.status === 'done' ? 'done, the agent is checking the sensors' : task.status}` };
    if (by && by !== task.cleaner) { task.cleaner = by; } // another cleaner took it over
    delete task.stuck;
    if (act === 'accept') task.tAccepted = t;
    if (act === 'start') { task.tAccepted ||= t; task.tStart = t; }
    if (act === 'done') { task.tAccepted ||= t; task.tStart ||= t; task.tDone = t; }
    this.step(task, next, t, by || 'by manager');
    this.report(task.wr, 'task', `${task.id}: ${by ? task.cleaner : 'manager (for ' + task.cleaner + ')'} ${{ accept: 'accepted', start: 'started cleaning', done: 'finished, agent is checking sensors' }[act]}`, t);
    this.save(task);
    if (act === 'done') this.agents[task.wr]?.cleanerDone(task, t);
    return { ok: true, task };
  }

  verified(task, notes, t) {
    task.tVerified = t; this.step(task, 'verified', t, notes.join(', '));
    const mins = (a, b) => b && a ? Math.round((b - a) / MIN) : '?';
    this.report(task.wr, 'done', `${task.id} verified clean by sensors (${notes.join(', ')}). Response ${mins(task.tCreated, task.tAccepted)} min, cleaning ${mins(task.tStart, task.tDone)} min, by ${task.cleaner}.`, t);
    this.tell(task, `✅ ${task.wrName} confirmed clean by the sensors. Thank you! (${task.id})`, t);
    this.save(task);
  }

  failed(task, open, t) {
    task.attempts++; task.tAssigned = t; task.tried = [task.cleaner]; delete task.tDone;
    this.step(task, 'assigned', t, `recheck: ${open.join(', ')}`);
    this.report(task.wr, 'task', `${task.id} NOT clean yet (${open.join(', ')}). Sent back to ${task.cleaner}.`, t);
    this.tell(task, `${task.wrName} is not clean yet: ${open.join(', ')}. Please recheck. Task ${task.id}.`, t);
    // Cleaning twice did not fix the smell, or it smells with nobody using the room: this is a job for maintenance.
    const smell = task.reasons.find(r => r.type === 'ODOUR' || r.type === 'ODOUR_RISING');
    if (smell && !task.maint && (task.attempts >= 2 || smell.maint)) {
      task.maint = true;
      const msg = `${task.wrName}: the odour came back after ${task.attempts} clean${task.attempts > 1 ? 's' : ''}${smell.maint ? ' and the room is hardly used' : ''}. Likely a drain, trap or leak: please call maintenance. (${task.id})`;
      this.report(task.wr, 'escalation', msg, t);
      this.toSupervisor('🔧 ' + msg, t);
    }
    this.save(task);
  }

  // Escalation: nobody accepted in time -> next best cleaner; everyone asked -> supervisor; cleaning too long -> flag it once.
  tick(t) {
    for (const task of this.tasks) {
      if (task.status === 'assigned' && !task.stuck && t - task.tAssigned > this.waitMin(task) * MIN) {
        const wr = this.site.washrooms.find(w => w.id === task.wr) || { cleaners: [] };
        const prev = task.cleaner, tried = task.tried = [...new Set([...(task.tried || []), prev].filter(Boolean))], next = this.pick(wr, tried);
        if (!next) { // everyone was asked: tell the supervisor once and stop chasing
          task.stuck = true;
          const msg = `${task.id} at ${task.wrName}: nobody responded (${tried.join(', ') || 'no cleaners set up'}). Needs a supervisor.`;
          this.report(task.wr, 'escalation', msg, t);
          this.toSupervisor('🚨 ' + msg, t);
          this.save(task);
          continue;
        }
        task.cleaner = next; task.tAssigned = t; task.escalations++;
        this.step(task, 'assigned', t, `escalated from ${prev}`);
        this.report(task.wr, 'escalation', `${task.id}: ${prev} did not respond in ${this.waitMin(task)} min. Reassigned to ${next} (${this.why}).`, t);
        this.tell(task, `🔴 URGENT: please clean ${task.wrName}: ${task.reasons.map(x => x.detail).join('; ')}. Task ${task.id}.`, t);
        this.save(task);
      } else if (['accepted', 'cleaning'].includes(task.status) && !task.overdue && t - (task.tStart || task.tAccepted) > this.site.cleanMin * MIN) {
        task.overdue = true;
        this.report(task.wr, 'escalation', `${task.id}: ${task.cleaner} has been on it over ${this.site.cleanMin} min.`, t);
        this.save(task);
      }
    }
    // Daily report a quarter of an hour after closing time, once a day.
    const close = (this.site.hours || {}).close ?? 22, day = this.dayOf(t);
    if (this.hourOf(t) === close % 24 && this.minuteOf(t) >= 15 && this.summaryDay !== day) {
      this.summaryDay = day;
      this.db.prepare(`INSERT OR REPLACE INTO kv VALUES ('summaryDay', ?)`).run(day);
      const text = this.dailyReport(t);
      this.report('ALL', 'summary', text, t);
      this.toSupervisor(text, t);
    }
  }

  dailyReport(t) {
    const s = this.summary(t), A = Object.values(this.agents);
    const busiest = A.slice().sort((a, b) => b.c.todayIn - a.c.todayIn)[0];
    const best = s.byCleaner.slice().sort((a, b) => b.done - a.done)[0];
    const issues = A.flatMap(a => Object.values(a.health).map(h => `${a.wr.id}: ${h}`));
    const open = this.tasks.filter(x => ACTIVE.includes(x.status));
    return [`📋 Daily report ${this.dayOf(t)}`,
      `Visitors: ${s.visitorsToday}${busiest && busiest.c.todayIn ? ` (busiest ${busiest.wr.name}, ${busiest.c.todayIn})` : ''}`,
      `Jobs: ${s.tasksToday} opened, ${s.verifiedToday} verified clean, ${open.length} still open`,
      `Average response ${s.avgResponseMin ?? '–'} min, cleaning ${s.avgCleanMin ?? '–'} min, first-time right ${s.firstTimeRight ?? '–'}%, escalations ${s.escalations}`,
      best && best.done ? `Most jobs: ${best.name} (${best.done})` : null,
      issues.length ? `Sensor problems: ${issues.join('; ')}` : 'All sensors healthy',
      open.length ? `Still open: ${open.map(x => `${x.wrName} (${x.status}${x.stuck ? ', needs a supervisor' : ''})`).join(', ')}` : null
    ].filter(Boolean).join('\n');
  }

  // A cleaner was removed: their jobs that are not yet done go to someone else.
  cleanerRemoved(name, t) {
    for (const task of this.tasks) {
      if (task.cleaner !== name || !['assigned', 'accepted', 'cleaning'].includes(task.status)) continue;
      const wr = this.site.washrooms.find(w => w.id === task.wr) || { cleaners: [] };
      task.cleaner = this.pick(wr, [name]); task.tAssigned = t; task.tried = [name]; delete task.stuck; delete task.overdue;
      this.step(task, 'assigned', t, `${name} removed`);
      this.report(task.wr, 'task', `${task.id}: ${name} was removed. Sent to ${task.cleaner || 'nobody'}.`, t);
      this.tell(task, `Please clean ${task.wrName}: ${task.reasons.map(x => x.detail).join('; ')}. Task ${task.id}.`, t);
      this.save(task);
    }
  }

  summary(t) {
    const day = this.dayOf(t), today = this.tasks.filter(x => this.dayOf(x.tCreated) === day), done = today.filter(x => x.status === 'verified');
    const avg = arr => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length / MIN) : null;
    return {
      tasksToday: today.length, verifiedToday: done.length, open: this.tasks.filter(x => ACTIVE.includes(x.status)).length,
      avgResponseMin: avg(today.filter(x => x.tAccepted).map(x => x.tAccepted - x.tCreated)),
      avgCleanMin: avg(done.filter(x => x.tStart).map(x => x.tDone ? x.tDone - x.tStart : x.tVerified - x.tStart)),
      firstTimeRight: done.length ? Math.round(100 * done.filter(x => !x.attempts).length / done.length) : null,
      escalations: today.reduce((a, x) => a + x.escalations, 0),
      visitorsToday: Object.values(this.agents).reduce((a, g) => a + g.c.todayIn, 0),
      byCleaner: this.site.cleaners.map(c => ({ name: c.name, done: done.filter(x => x.cleaner === c.name).length, active: this.busy(c.name), ...this.stats(c.name) }))
    };
  }
}

export { CLEAN_TYPES };
