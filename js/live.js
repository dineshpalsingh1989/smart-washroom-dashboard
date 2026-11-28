/* Live mode (index.html?live=1, served by the box): the floor and Data centre run on the real sensors.
 * - Readings: real uplinks from the box replace the simulated ones (same decoder, same Platform).
 * - People: each +N on a real VS350 sends N visitors into that washroom.
 * - Cleaners: a job appears when a washroom agent opens it; the cleaner walks over when the real cleaner accepts,
 *   and the job turns Resolved only when the agent has verified it with the sensors.
 * - Floor plan: the washrooms and cleaners set up on the box (any number, any level). The page reloads when they change.
 * - Data centre: each desk is a washroom agent saying what it is doing; the walking supervisor is the manager reporting to you.
 * - Move sensors: drag any sensor on the Live floor to where it really is; the box remembers it. */
(function () {
  'use strict';
  if (!new URLSearchParams(location.search).has('live')) return;
  var Sim = window.Sim, Pf = Sim.Platform, S = Sim.S;
  var STATUS = { assigned: 'Open', accepted: 'Dispatched', cleaning: 'In progress', done: 'In progress', verified: 'Resolved' };
  var since = 0, lastId = null, first = true, prevVs = {}, byEui = {}, ordersById = {}, drag = null, moving = false;

  // The box decides alerts and statuses; the page only mirrors them.
  var update = Pf.update.bind(Pf);
  Pf.raise = function () {};
  Pf.update = function () {};

  function get(path) { return fetch(path, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }

  // ---------- floor plan from the box, before the page boots ----------
  var siteSig = null;
  function sig(site) { return JSON.stringify(site.washrooms.map(function (w) { return [w.id, w.gender, w.level, w.cleaners]; }).concat(site.cleaners.map(function (c) { return c.name; }))); }
  function applySite(site) {
    siteSig = sig(site);
    if (!site.washrooms.length) return; // nothing set up yet: keep the demo floor
    var byLevel = {};
    site.washrooms.forEach(function (w) { (byLevel[w.level] = byLevel[w.level] || []).push({ id: w.id, gender: w.gender }); });
    var nos = Object.keys(byLevel).map(Number).sort(function (a, b) { return a - b; });
    window.liveLayout = nos.map(function (n) { return { no: n, washrooms: byLevel[n] }; });
    // Each cleaner waits in the janitor room of the first level they cover (3 fit per room); a level with nobody gets a stand-in.
    var list = [], per = {};
    site.cleaners.forEach(function (c, i) {
      var w = site.washrooms.filter(function (x) { return x.cleaners.indexOf(c.name) >= 0; })[0], idx = w ? nos.indexOf(w.level) : -1;
      if (idx < 0 || (per[idx] = (per[idx] || 0) + 1) > 3) return;
      list.push([c.name, idx, i % 2 ? 'M' : 'F']);
    });
    nos.forEach(function (n, idx) { if (!per[idx]) list.push(['Cleaner L' + n, idx, 'F']); });
    World.CONFIG.cleaners = list;
  }
  window.liveSetup = get('/api/state').then(function (st) { applySite(st.site); }).catch(function () {});

  // Box sensor (washroom + model + spot) -> the matching device drawn on the floor.
  function mapSensors(sensors) {
    byEui = {};
    var used = {};
    S.devices.forEach(function (d) { d.mapped = false; }); // only devices with a real sensor count as installed
    Object.keys(sensors).sort().forEach(function (eui) {
      var s = sensors[eui], w = S.washrooms.filter(function (x) { return x.id === s.washroom; })[0];
      if (!w) return; // washroom not on the drawn floor plan: it still works on the agents page
      var free = w.devices.filter(function (d) { return d.model === s.model && !used[d.id]; });
      var n = /(\d+)/.exec(s.position || ''), want = s.model === 'WS201' && n ? free.filter(function (d) { return d.cubIdx === +n[1] - 1; })[0] : null;
      var d = want || free[0];
      if (!d) return;
      used[d.id] = true; d.devEUI = eui; d.mapped = true; byEui[eui] = d;
      d.loc = w.id + ' · ' + (s.position || 'washroom'); d.photo = s.photo || 0;
      if (!drag || drag.d !== d) d.pos = s.spot ? { x: w.ox + s.spot.dx, y: s.spot.y, z: s.spot.z } : null;
    });
  }

  function ingest(row) {
    var d = byEui[row.eui];
    if (!d || d.model !== row.model) return;
    var bytes = row.hex.match(/../g).map(function (h) { return parseInt(h, 16); });
    var up = { seq: ++S.upSeq, t: row.t, dev: d, fPort: MSCodec.FPORT, fCnt: row.fcnt, bytes: bytes, hex: row.hex,
      rssi: row.rssi, snr: row.snr, sf: row.sf || '?', freq: row.freq, kind: 'periodic' };
    d.fCnt = row.fcnt;
    Pf.ingest(up);
    var dec = up.decoded;
    if (d.model === 'WS201' && dec.remaining != null) d.disp.len = World.CONFIG.rollLengthM * dec.remaining / 100; // cleaner refills what is really low
    if (d.model === 'VS350' && dec.total_in != null) {
      var p = prevVs[row.eui], n = p == null ? 0 : (dec.total_in - p + 65536) % 65536;
      prevVs[row.eui] = dec.total_in;
      if (!first && !document.hidden && n > 0 && n < 50) for (var i = 0; i < n; i++) setTimeout(spawn, i * 1500 + Math.random() * 1000, d.wr);
    }
    if (!first) S.pulses.push({ dev: d, t0: performance.now() });
  }

  function spawn(w) { if (!document.hidden && w.queueList.length < 6) Sim.spawnVisitor(w); } // long queue: people go elsewhere

  function syncTask(t) {
    var w = S.washrooms.filter(function (x) { return x.id === t.wr; })[0];
    if (!w) return;
    var type = t.reasons[0].type.replace(/_RISING|_SOON/, ''), status = STATUS[t.status] || 'Open';
    var o = ordersById[t.id], detail = t.reasons.map(function (x) { return x.detail; }).join(' · ') + (t.status === 'done' ? ' · agent checking sensors' : '');
    if (!o) {
      o = ordersById[t.id] = { id: t.id, wr: w, type: type, dev: w.devices[0], tCreated: t.tCreated, status: status, cleaner: t.cleaner, detail: detail, live: true,
        tDispatched: 0, tOnSite: 0, tResolved: 0 };
      Pf.orders.unshift(o);
      Pf.orders.sort(function (a, b) { return b.tCreated - a.tCreated; });
      if (!first) Pf.emit('order', o); // toast + red beacon in the Data centre
    }
    o.detail = detail;
    o.tDispatched = t.tAccepted || 0; o.tOnSite = t.tStart || 0; o.tResolved = t.tVerified || 0;
    // Walk the cleaner over once the real cleaner accepts; again if the agent sends the job back.
    if (t.status === 'assigned') o.sent = false;
    if (/^(accepted|cleaning|done)$/.test(t.status) && !o.sent) o.sent = Sim.sendCleaner(o, t.cleaner);
    o.cleaner = t.cleaner;
    if (o.status !== status) update(o, status);
  }

  function poll() {
    return Promise.all([get('/api/state'), get(lastId == null ? '/api/uplinks?since=' + since : '/api/uplinks?after=' + lastId)]).then(function (r) {
      var st = r[0], rows = r[1].rows;
      if (sig(st.site) !== siteSig) return location.reload(); // washrooms or cleaners changed in setup, or the box was offline at load
      mapSensors(st.site.sensors);
      if (Math.abs(S.t - st.now) > 3000) S.t = st.now; // follow the box's clock (tab in background, slow frames, a screen with the wrong time)
      rows.forEach(function (row) { ingest(row); lastId = row.id; });
      st.tasks.slice().reverse().forEach(syncTask);
      // a screen left on for weeks keeps only the newest 120 jobs
      Pf.orders.sort(function (a, b) { return b.tCreated - a.tCreated; });
      if (Pf.orders.length > 120) Pf.orders.length = 120;
      var keep = {}; Pf.orders.forEach(function (o) { keep[o.id] = 1; });
      Object.keys(ordersById).forEach(function (id) { if (!keep[id]) delete ordersById[id]; });
      first = rows.length >= 2000; // still catching up on today's history (or on a box outage)
      setBadge('LIVE · ' + Object.keys(byEui).length + ' SENSORS', true);
      memory(st.storage);
      if (window.Office && Office.setAgents) Office.setAgents(st.agents, st.manager.reports);
    }).catch(function () { setBadge('BOX OFFLINE', false); });
  }

  // ---------- drag sensors on the Live floor ----------
  function post(path, body) { return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  function wireMove() {
    var cv = document.getElementById('scene'), ph = cv && cv.closest('section') && cv.closest('section').querySelector('.ph');
    if (!ph) return;
    var btn = document.createElement('button');
    btn.className = 'btn'; btn.type = 'button'; btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '✥ Move sensors'; btn.title = 'Drag a sensor to where it is installed. Double-click a sensor to put it back.';
    btn.onclick = function () { moving = !moving; btn.setAttribute('aria-pressed', String(moving)); btn.textContent = moving ? '✓ Done moving' : '✥ Move sensors'; cv.style.cursor = moving ? 'grab' : ''; };
    ph.appendChild(btn);
    var at = function (e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', function (e) {
      if (!moving) return;
      var p = at(e), d = Render.pick(p.x, p.y);
      if (!d || !d.mapped) return;
      var a = Render.anchor(d), u = Render.unproject(p.x, p.y, d.wr.level, a.y);
      drag = { d: d, y: a.y, offX: a.x - u.x, offZ: a.z - u.z, moved: false };
      cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; e.preventDefault();
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var p = at(e), u = Render.unproject(p.x, p.y, drag.d.wr.level, drag.y), w = drag.d.wr;
      if (!u) return;
      // stay inside this washroom, between the floor and the ceiling
      drag.d.pos = { x: Math.min(w.ox + w.w - 0.1, Math.max(w.ox + 0.1, u.x + drag.offX)), y: drag.y, z: Math.min(2.8, Math.max(0.1, u.z + drag.offZ)) };
      drag.moved = true;
    });
    cv.addEventListener('pointerup', function () {
      if (!drag) return;
      var d = drag.d, moved = drag.moved;
      drag = null; cv.style.cursor = moving ? 'grab' : '';
      if (moved) post('/api/sensor', { eui: d.devEUI, spot: { dx: d.pos.x - d.wr.ox, y: d.pos.y, z: d.pos.z } });
    });
    cv.addEventListener('dblclick', function (e) {
      if (!moving) return;
      var p = at(e), d = Render.pick(p.x, p.y);
      if (d && d.mapped) { d.pos = null; post('/api/sensor', { eui: d.devEUI, spot: null }); }
    });
    // while moving, a click must not open the sensor panel
    cv.parentNode.addEventListener('click', function (e) { if (moving && e.target === cv) e.stopPropagation(); }, true);
  }

  // Memory bar in the header: how full the disk holding the washroom data is.
  function memory(s) {
    var b = document.querySelector('.badge-sim'), el = document.getElementById('memBar');
    if (!b || !s || !s.total) return;
    if (!el) {
      el = document.createElement('a'); el.id = 'memBar'; el.href = '/#storage'; el.target = 'washroom-agents'; el.className = 'pill';
      el.style.cssText = 'color:#e3ebf5;text-decoration:none;gap:6px';
      el.innerHTML = '<span>💾</span><span style="width:60px;height:8px;border-radius:4px;background:#0d141c;border:1px solid #2a3a4b;overflow:hidden;display:inline-block"><i style="display:block;height:100%"></i></span><span class="t"></span>';
      b.parentNode.insertBefore(el, b);
    }
    var pct = Math.round(100 * (s.total - s.free) / s.total), col = pct >= 95 ? '#dc3c3d' : pct >= 85 ? '#fbb315' : '#0aac23';
    el.querySelector('i').style.cssText = 'display:block;height:100%;width:' + pct + '%;background:' + col;
    el.querySelector('.t').textContent = pct + '%';
    el.title = 'Storage: ' + pct + '% used, ' + (s.free / 1e9).toFixed(1) + ' GB free · data in ' + s.dir + (s.daysLeft != null ? ' · lasts ~' + s.daysLeft + ' days at this rate' : '');
  }

  function setBadge(text, ok) {
    var b = document.querySelector('.badge-sim');
    if (!b) return;
    b.textContent = text; b.title = 'Readings, people counts and cleaning jobs come from the washroom box (real sensors).';
    b.style.color = ok ? '#53c556' : '#ff6b6b'; b.style.borderColor = ok ? '#23713f' : '#8a2a2a';
  }

  function start() {
    if (!S.devices.length) return setTimeout(start, 100); // wait for the page to boot
    ['speed', 'jump'].forEach(function (id) { var el = document.getElementById(id); if (el) el.style.display = 'none'; });
    var b = document.querySelector('.badge-sim');
    if (b && !document.getElementById('setupBtn')) {
      var a = document.createElement('a');
      a.id = 'setupBtn'; a.href = '/'; a.target = 'washroom-agents'; a.className = 'pill'; a.textContent = '⚙ Setup & agents';
      a.title = 'Washrooms, sensors, cleaners, agents and manager reports';
      a.style.cssText = 'color:#e3ebf5;text-decoration:none;background:#17324a;border-color:#24506f;font-weight:600';
      b.parentNode.insertBefore(a, b);
    }
    wireMove();
    since = Sim.mytMidnight(Date.now()); // today's history fills the charts; only new counts send people in
    poll().then(function () { setInterval(poll, 2000); }); // shortcut: polling; switch to server-sent events if many screens are open
  }
  start();
})();
