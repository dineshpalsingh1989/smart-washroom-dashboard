/* Dashboard UI: reads only Platform state (built from decoded uplinks) plus the animated scene. */
(function () {
  'use strict';
  var C = World.CONFIG, Sim = window.Sim, Pf = Sim.Platform, $ = function (id) { return document.getElementById(id); };
  var diag = { errors: [] };
  window.addEventListener('error', function (e) { diag.errors.push(String(e.message) + ' @' + (e.lineno || '')); writeDiag(); });
  function writeDiag(extra) { var el = $('__diag'); if (el) el.textContent = JSON.stringify(Object.assign({}, diag, extra || {})); }

  var qs = new URLSearchParams(location.search);
  var WR_HEX = World.WR_HEX, WR_COL = WR_HEX; // per-washroom colours (any number of washrooms)
  var speed = qs.has('speed') ? +qs.get('speed') : 1;
  if (C.speeds.indexOf(speed) < 0) speed = 1;
  var PHOTOS = {
    GS301: [['assets/gs301-pillar.jpg', 'GS301 on the vanity pillar'], ['assets/gs301-cubicles.jpg', 'Mounted between cubicles']],
    WS201: [['assets/ws201-dispenser.jpg', 'WS201 inside the jumbo-roll dispenser'], ['assets/ws201-label.jpg', 'Asset label for tracking']],
    VS350: [['assets/vs350-entrance.jpg', 'Above the washroom entrance'], ['assets/vs350-ceiling.jpg', 'Discreet ceiling mounting']]
  };
  var DESC = {
    GS301: 'Bathroom odour detector. Electrochemical NH₃ and H₂S sensing plus temperature and humidity, reported periodically over LoRaWAN.',
    WS201: 'Smart fill-level sensor. Sits in the jumbo-roll dispenser and measures the distance to the roll with time-of-flight; remaining % is derived from that distance.',
    VS350: 'Passage people counter. Ceiling-mounted ToF sensor counting people in and out across a virtual line. No images are captured.'
  };

  // ---------- formatting ----------
  function myt(t) { return new Date(t + C.tz * 3600e3); }
  function hms(t) { var d = myt(t); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()); }
  function hm(t) { var d = myt(t); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dur(ms) { var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + pad(s % 60) + 's' : Math.floor(s / 3600) + 'h ' + pad(Math.floor(s % 3600 / 60)) + 'm'; }
  function ago(t) { return dur(Sim.S.t - t) + ' ago'; }
  function num(n) { return n == null ? '–' : n.toLocaleString('en-MY'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function gIcon(g, size) {
    var c = g === 'M' ? '#4ea1ff' : '#ff6fa8', s = size || 14;
    return g === 'M'
      ? '<svg width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="' + c + '" aria-hidden="true"><circle cx="8" cy="2.6" r="2"/><rect x="5" y="5.2" width="6" height="5.3" rx="1"/><rect x="5.4" y="10" width="2.2" height="5.5" rx=".8"/><rect x="8.4" y="10" width="2.2" height="5.5" rx=".8"/></svg>'
      : '<svg width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="' + c + '" aria-hidden="true"><circle cx="8" cy="2.6" r="2"/><path d="M6 5.2h4l2.6 6.6H3.4z"/><rect x="5.8" y="11" width="1.8" height="4.5" rx=".8"/><rect x="8.4" y="11" width="1.8" height="4.5" rx=".8"/></svg>';
  }
  var TYPE = {
    ODOUR: ['Odour high', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3fd0b0" stroke-width="2" stroke-linecap="round"><path d="M4 8h10a3 3 0 1 0-3-3"/><path d="M4 12h14a3 3 0 1 1-3 3"/><path d="M4 16h6"/></svg>'],
    TISSUE: ['Tissue low', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffd27a" stroke-width="2"><ellipse cx="16" cy="11" rx="4" ry="6"/><path d="M16 5H7C5 5 4 8 4 11s1 6 3 6h9"/><circle cx="16" cy="11" r="1.4"/></svg>'],
    USAGE: ['Usage-based clean due', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7fdcff" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="6" r="2.5"/><circle cx="16" cy="6" r="2.5"/><path d="M4 20v-5a4 4 0 0 1 8 0v5M12 20v-5a4 4 0 0 1 8 0v5"/></svg>']
  };

  // ---------- boot ----------
  function startTime() {
    var now = Date.now(), mid = Sim.mytMidnight(now), t = qs.get('t');
    if (t && /^\d{1,2}:\d{2}$/.test(t)) { var p = t.split(':'); return mid + (+p[0]) * 3600e3 + (+p[1]) * 60e3; }
    var hf = Sim.tod(now).hf;
    if (t === 'live' || qs.has('live') || (hf >= C.mallOpen && hf < C.mallClose - 0.25)) return now;
    var d = C.demoStart.split(':');
    return mid + (+d[0]) * 3600e3 + (+d[1]) * 60e3;
  }

  function boot() {
    Sim.init({ seed: +(qs.get('seed') || 20261127), startT: startTime(), live: qs.has('live'), layout: window.liveLayout });
    if (qs.has('selftest')) { diag.selftest = MSCodec.selfTest(); console.log('[selftest]', diag.selftest.ok ? 'PASS' : 'FAIL', diag.selftest.results); }
    $('loading').remove();
    Render.init($('scene'));
    buildSpeed(); buildKpis(); buildCards(); buildCharts();
    wireScene(); wireNet(); wireDrawer();
    $('views').innerHTML = '<button role="tab" data-v="ALL" aria-selected="true">' + (Sim.S.levels.length > 1 ? 'All levels' : 'Whole floor') + '</button>' +
      (Sim.S.levels.length > 1 ? Sim.S.levels.map(function (L) { return '<button role="tab" data-v="' + L.short + '" aria-selected="false">' + L.name + '</button>'; }).join('') : '');
    [].forEach.call($('views').children, function (b) { b.onclick = function () { setView(b.dataset.v); }; });
    if (Sim.S.levels.some(function (L) { return L.short === qs.get('view'); })) setView(qs.get('view'));
    $('fWr').innerHTML = '<option value="">All</option>' + Sim.S.washrooms.map(function (w) { return '<option>' + w.id + '</option>'; }).join('');
    var nWr = Sim.S.washrooms.length, sub = document.querySelector('.brand .sub');
    if (sub) sub.textContent = C.city + ' · ' + nWr + ' washroom' + (nWr === 1 ? '' : 's') + ' · ' + (Sim.S.live ? 'Milesight' : devs().length + ' Milesight sensors') + ' (GS301 · WS201 · VS350) · LoRaWAN AS923'; // live: the LIVE badge counts the installed sensors
    Office.init($('officeCv'), $('scene'), openScreen);
    setMode(qs.get('mode') === 'live' ? 'live' : 'data');
    if (SCREENS[qs.get('screen')]) openScreen(qs.get('screen'));
    openWr(Sim.S.washrooms.filter(function (w) { return w.id === qs.get('wr'); })[0]);
    var dq = Sim.S.devices.filter(function (d) { return d.id === qs.get('device'); })[0];
    if (dq) openDrawer(dq);
    rebuildStream();
    Pf.on('uplink', onUplink);
    Pf.on('order', function (o) { toast(o); woDirty = true; Office.alert(); });
    Pf.on('orderUpdate', function (o) { woDirty = true; if (o.status === 'Resolved' && speed <= 10) toastResolved(o); });
    updateUi(); renderOrders(); drawCharts();
    writeDiag({ ffMs: Math.round(Sim.S.ffMs) });
    requestAnimationFrame(loop);
  }

  // ---------- loop ----------
  var last = performance.now(), lastUi = 0, lastCharts = 0, lastDiag = 0, woDirty = true, frames = 0, fps = 0, fpsT = performance.now();
  function loop(now) {
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (speed > 0) Sim.advance(dt * speed);
    Render.frame(now);
    if (mode === 'data') Office.frame(now);
    flushRows();
    frames++; if (now - fpsT > 1000) { fps = frames; frames = 0; fpsT = now; }
    if (now - lastUi > 250) { updateUi(); lastUi = now; if (woDirty) { renderOrders(); woDirty = false; } }
    if (now - lastCharts > 2000) { drawCharts(); lastCharts = now; if (!$('devs').hidden) renderDevices(); refreshOrderTimes(); }
    if (qs.has('diag') && now - lastDiag > 1000) { lastDiag = now; writeDiag(state()); }
    requestAnimationFrame(loop);
  }

  function state() {
    var S = Sim.S;
    return { t: hms(S.t), fps: fps, people: S.people.length, uplinks: S.upSeq, orders: Pf.orders.length,
      wr: S.washrooms.map(function (w) { var W = Pf.wr[w.id]; return { id: w.id, in: W.todayIn, out: W.todayOut, phys: w.env.inside, q: w.queueList.length, nh3: W.nh3 }; }),
      nan: S.people.some(function (p) { return !isFinite(p.x) || !isFinite(p.y); }) };
  }

  // ---------- header ----------
  function buildSpeed() {
    var box = $('speed');
    C.speeds.forEach(function (s) {
      var b = document.createElement('button');
      b.textContent = s === 0 ? '❚❚' : s + '×'; b.dataset.s = s; b.setAttribute('aria-label', s === 0 ? 'Pause' : 'Speed ' + s + ' times');
      b.onclick = function () { setSpeed(s); };
      box.appendChild(b);
    });
    setSpeed(speed);
    $('jump').onchange = function () { var v = this.value; if (!v) return; qs.set('t', v); qs.set('speed', speed || 1); location.search = qs.toString(); };
    document.addEventListener('keydown', function (e) { if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); setSpeed(speed ? 0 : 1); } if (e.key === 'Escape') { if ($('drawer').classList.contains('open')) closeDrawer(); else if (wrOpen) closeWr(); else closePanels(); } });
  }
  function setSpeed(s) { speed = s; [].forEach.call($('speed').children, function (b) { b.setAttribute('aria-pressed', String(+b.dataset.s === s)); }); }

  // ---------- KPIs ----------
  var KPI = [['visitors', 'Visitors today'], ['inside', 'People inside now'], ['hour', 'This hour'], ['air', 'Air quality (worst)'], ['tissue', 'Dispensers < ' + C.thresholds.tissueLow + '%'], ['wo', 'Open work orders'], ['resp', 'Avg response today'], ['online', 'Sensors online']];
  function buildKpis() {
    $('kpis').innerHTML = KPI.map(function (k) { return '<div class="kpi" id="k-' + k[0] + '"><div class="l">' + k[1] + '</div><div class="v">–</div><div class="s">&nbsp;</div></div>'; }).join('');
  }
  function setKpi(id, v, s) { var el = $('k-' + id); setHtml(el.children[1], v); el.children[2].innerHTML = s; }
  // update a value and flash it when it changed, so live changes are visible
  function setHtml(el, v) { v = String(v); if (el.innerHTML === v) return; var first = !el.dataset.seen; el.innerHTML = v; el.dataset.seen = 1; if (first) return; el.classList.remove('chg'); void el.offsetWidth; el.classList.add('chg'); }

  function devs() { return Sim.S.devices.filter(function (d) { return !Sim.S.live || d.mapped; }); }
  function todayOrders() { var mid = Sim.mytMidnight(Sim.S.t); return Pf.orders.filter(function (o) { return o.tCreated >= mid; }); }

  function updateUi() {
    var S = Sim.S, T = Sim.tod(S.t), th = C.thresholds;
    var d = myt(S.t);
    $('clk').textContent = hms(S.t);
    $('date').textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + ' · MYT (UTC+8)';
    $('gw').textContent = C.gateway.id + ' online · ' + Pf.upTimes.length + ' uplinks/min';
    var W = S.washrooms.map(function (w) { return Pf.wr[w.id]; });
    var tin = 0, m = 0, f = 0, u = 0, inside = [], hr = 0, prevHr = 0;
    W.forEach(function (x) { tin += x.todayIn; if (x.w.gender === 'M') m += x.todayIn; else if (x.w.gender === 'U') u += x.todayIn; else f += x.todayIn; inside.push(Math.max(0, x.todayIn - x.todayOut)); hr += x.hourIn[T.h]; prevHr += x.hourIn[(T.h + 23) % 24]; });
    setKpi('visitors', num(tin), 'Male ' + num(m) + ' · Female ' + num(f) + (u ? ' · Unisex ' + num(u) : ''));
    setKpi('inside', inside.reduce(function (a, b) { return a + b; }, 0), S.washrooms.map(function (w, i) { return w.id + ' ' + inside[i]; }).join(' · '));
    setKpi('hour', num(hr), pad(T.h) + ':00 – now · last hour ' + num(prevHr));
    var worst = W.filter(function (x) { return x.nh3 != null; }).sort(function (a, b) { return b.nh3 - a.nh3; })[0];
    var h2s = Math.max.apply(null, W.map(function (x) { return x.h2s || 0; }));
    if (worst) {
      var cls = worst.nh3 >= th.nh3 ? 'bad' : worst.nh3 >= th.nh3 * 0.75 ? 'warn' : 'ok', lab = cls === 'bad' ? 'Alert' : cls === 'warn' ? 'Elevated' : 'Good';
      setKpi('air', worst.nh3.toFixed(2) + '<small>ppm NH₃</small>', '<span class="st ' + cls + '">' + lab + '</span> · ' + worst.w.id + ' · H₂S max ' + h2s.toFixed(3));
    }
    var low = 0, lowest = null;
    W.forEach(function (x) { Object.keys(x.tissue).forEach(function (k) { var v = x.tissue[k]; if (v < th.tissueLow) low++; if (!lowest || v < lowest.v) lowest = { v: v, w: x.w.id, d: k }; }); });
    setKpi('tissue', low + '<small>/ ' + devs().filter(function (dv) { return dv.model === 'WS201'; }).length + '</small>', lowest ? 'Lowest ' + lowest.v + '% · ' + lowest.w + ' · ' + lowest.d : '&nbsp;');
    var tod = todayOrders(), open = Pf.orders.filter(function (o) { return o.status !== 'Resolved'; });
    setKpi('wo', open.length, open.filter(function (o) { return o.status === 'Open'; }).length + ' unassigned · ' + tod.filter(function (o) { return o.status === 'Resolved'; }).length + ' resolved today');
    var rs = tod.filter(function (o) { return o.tOnSite; });
    setKpi('resp', rs.length ? dur(rs.reduce(function (a, o) { return a + o.tOnSite - o.tCreated; }, 0) / rs.length) : '–', 'alert → cleaner on site · ' + rs.length + ' jobs');
    var online = devs().filter(function (dv) { return S.t - Pf.dev[dv.id].lastSeen < dv.interval * 2500; }).length;
    var rssi = S.devices.map(function (dv) { var u = Pf.dev[dv.id].lastUp; return u ? u.rssi : null; }).filter(function (x) { return x != null; });
    setKpi('online', online + '<small>/ ' + devs().length + '</small>', 'avg RSSI ' + Math.round(rssi.reduce(function (a, b) { return a + b; }, 0) / (rssi.length || 1)) + ' dBm · ' + Pf.upTimes.length + '/min');
    updateCards();
    if (wrOpen) fillWr();
  }

  // ---------- washroom cards ----------
  function buildCards() {
    $('cards').innerHTML = Sim.S.washrooms.map(function (w) {
      var g = w.gender;
      return '<article class="wr" data-wr="' + w.id + '" tabindex="0" aria-label="Washroom ' + w.id + '">' +
        '<div class="wr-h"><span class="gic ' + g.toLowerCase() + '">' + gIcon(g) + '</span><b>' + w.id + '</b><span class="sub">Level ' + w.levelNo + ' · ' + w.sign + ' / ' + w.signEn + '</span><span class="st" data-k="st">–</span></div>' +
        '<div class="wr-b"><div class="big"><div class="v" data-k="in">0</div><div class="l">inside now</div></div>' +
        '<div class="kv"><span>In / Out today</span><b data-k="io">–</b></div>' +
        '<div class="kv"><span>NH₃ · H₂S</span><b data-k="air">–</b></div>' +
        '<div class="kv"><span>Temp · RH</span><b data-k="th">–</b></div></div>' +
        '<div class="tis">' + w.devices.filter(function (d) { return d.model === 'WS201'; }).map(function (d) {
          return '<div class="t" title="' + d.id + ' · cubicle ' + (d.cubIdx + 1) + '"><div class="bar"><i data-d="' + d.id + '"></i></div><div class="n" data-n="' + d.id + '">–</div></div>';
        }).join('') + '</div></article>';
    }).join('');
    [].forEach.call(document.querySelectorAll('.wr'), function (el) {
      var go = function () { openWr(Sim.S.washrooms.filter(function (w) { return w.id === el.dataset.wr; })[0]); };
      el.onclick = go; el.onkeydown = function (e) { if (e.key === 'Enter') go(); };
    });
  }
  function updateCards() {
    var th = C.thresholds;
    Sim.S.washrooms.forEach(function (w) {
      var W = Pf.wr[w.id], el = document.querySelector('.wr[data-wr="' + w.id + '"]'), q = function (k) { return el.querySelector('[data-k="' + k + '"]'); };
      setHtml(q('in'), Math.max(0, W.todayIn - W.todayOut));
      setHtml(q('io'), num(W.todayIn) + ' / ' + num(W.todayOut));
      setHtml(q('air'), W.nh3 == null ? '–' : W.nh3.toFixed(2) + ' · ' + (W.h2s == null ? '–' : W.h2s.toFixed(3)) + ' ppm');
      setHtml(q('th'), W.temp == null ? '–' : W.temp.toFixed(1) + ' °C · ' + W.rh + ' %');
      var low = false;
      w.devices.forEach(function (d) {
        if (d.model !== 'WS201') return;
        var v = W.tissue[d.id], bar = el.querySelector('[data-d="' + d.id + '"]');
        if (v == null) return;
        if (v < th.tissueLow) low = true;
        bar.style.width = v + '%'; bar.style.background = v < th.tissueLow ? 'var(--crit)' : v < 45 ? 'var(--warn)' : 'var(--good)';
        el.querySelector('[data-n="' + d.id + '"]').textContent = 'C' + (d.cubIdx + 1) + ' ' + v + '%';
      });
      var st = q('st'), cleaning = !!w.wetSign, odour = W.nh3 != null && (W.nh3 >= th.nh3 || W.h2s >= th.h2s);
      st.className = 'st ' + (cleaning ? 'info' : odour || low ? 'warn' : 'ok');
      st.textContent = cleaning ? 'Cleaning' : odour ? 'Odour' : low ? 'Refill' : 'OK';
    });
  }

  // ---------- scene ----------
  function setView(v) {
    Render.setView(v);
    [].forEach.call($('views').children, function (b) { b.setAttribute('aria-selected', String(b.dataset.v === v)); });
  }
  function wireScene() {
    var cv = $('scene'), tip = $('tip');
    cv.addEventListener('mousemove', function (e) {
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, d = Render.pick(x, y);
      Render.RD.hover = d; cv.style.cursor = d ? 'pointer' : 'default';
      if (!d) { tip.style.display = 'none'; return; }
      var st = Pf.dev[d.id], v = st.last;
      tip.innerHTML = '<b>' + d.id + '</b> · <span class="mb ' + d.model + '">' + d.model + '</span><br>' + esc(d.loc) + '<br>' + (v ? summary(d.model, v) : 'waiting for first uplink') + '<br><span style="color:var(--dim)">' + (st.lastSeen ? 'last uplink ' + ago(st.lastSeen) : '') + ' · click for payload</span>';
      tip.style.display = 'block';
      var tx = Math.min(x + 14, r.width - tip.offsetWidth - 6), ty = y + 14 + tip.offsetHeight > r.height ? y - tip.offsetHeight - 10 : y + 14;
      tip.style.left = Math.max(4, tx) + 'px'; tip.style.top = Math.max(4, ty) + 'px';
    });
    cv.addEventListener('mouseleave', function () { tip.style.display = 'none'; Render.RD.hover = null; });
    // a sensor opens its payload; anywhere else on the small preview opens the full live floor
    cv.addEventListener('click', function (e) { var r = cv.getBoundingClientRect(), d = Render.pick(e.clientX - r.left, e.clientY - r.top); if (d) return openDrawer(d); var w = Render.pickWashroom(e.clientX - r.left, e.clientY - r.top); if (w) openWr(w); });
    $('pnClose').onclick = closePanels; $('pnModal').onclick = function (e) { if (e.target === this) closePanels(); };
    [].forEach.call($('modes').children, function (b) { b.onclick = function () { setMode(b.dataset.mode); }; });
  }

  var mode = 'data';
  function setMode(m) {
    mode = m;
    document.body.dataset.mode = m;
    Render.setClean(true); // floor views look like the real place; data lives on the screens and pop-ups
    closePanels();
    if (m === 'data') $('dock').appendChild(scenePanel()); else document.querySelector('main.grid').prepend(scenePanel());
    [].forEach.call($('modes').children, function (b) { b.setAttribute('aria-selected', String(b.dataset.mode === m)); });
    if (m === 'data') { qs.delete('mode'); } else qs.set('mode', m);
    history.replaceState(null, '', '?' + qs.toString());
    requestAnimationFrame(drawCharts); // charts were hidden in live mode, redraw at their new size
  }
  function scenePanel() { return document.querySelector('section.scene'); }

  // ---------- screen pop-up: moves the real panels into a modal and back ----------
  var SCREENS = {
    kpi: ['Key indicators', 'All washrooms · from VS350, GS301 and WS201 uplinks', ['#kpis', '#cards']],
    wr: ['Washroom status', 'Click a washroom for every live value', ['#cards', '#kpis']],
    foot: ['Footfall today', 'VS350 people IN per hour, male vs female', ['section.foot']],
    nh3: ['Odour · NH₃ today', 'GS301 ammonia per washroom with the alert threshold', ['section.nh3']],
    net: ['LoRaWAN uplinks', 'Live frames from every sensor via ' + C.gateway.id, ['section.net']],
    wo: ['Alerts & work orders', 'Raised by sensor thresholds, handled by the cleaning team', ['section.orders']],
    live: ['Live floor · digital twin', 'Tap a washroom for its live values, or a sensor for its payload', ['section.scene']]
  };
  var moved = [];
  function openScreen(key) {
    closePanels();
    var sc = SCREENS[key];
    $('pnTitle').textContent = sc[0]; $('pnSub').textContent = sc[1];
    sc[2].forEach(function (sel) { var el = document.querySelector(sel); moved.push([el, el.parentNode, el.nextSibling]); $('pnBody').appendChild(el); });
    $('pnModal').classList.add('open'); $('pnClose').focus();
    requestAnimationFrame(drawCharts);
  }
  function closePanels() {
    moved.reverse().forEach(function (m) { m[1].insertBefore(m[0], m[2]); });
    moved = [];
    $('pnModal').classList.remove('open');
  }

  // ---------- uplink stream ----------
  var pending = [], paused = false, MAX_ROWS = 250;
  function summary(model, v) {
    if (model === 'VS350') return 'in +' + v.period_in + ' · out +' + v.period_out + ' · total ' + v.total_in + '/' + v.total_out + ' · ' + v.temperature + ' °C';
    if (model === 'GS301') return 'NH₃ ' + v.nh3 + ' ppm · H₂S ' + v.h2s + ' ppm · ' + v.temperature + ' °C · ' + v.humidity + ' %RH';
    return 'remaining ' + v.remaining + '% · distance ' + v.distance + ' mm · battery ' + v.battery + '%';
  }
  function hexHtml(up) {
    var segs = MSCodec.decode(up.dev.model, up.bytes).segments;
    return segs.map(function (s, i) { return '<span class="c' + (i % 6) + '">' + up.bytes.slice(s.start, s.start + s.len).map(MSCodec.hex2).join(' ') + '</span>'; }).join(' ');
  }
  function passes(up) {
    var w = $('fWr').value, m = $('fModel').value;
    return (!w || up.dev.wr.id === w) && (!m || up.dev.model === m) && (!$('fThr').checked || up.kind === 'threshold');
  }
  function rowEl(up) {
    var d = up.dev, el = document.createElement('div');
    el.className = 'up' + (up.kind === 'threshold' ? ' thr' : '');
    el.innerHTML = '<div class="r1"><time>' + hms(up.t) + '</time><span class="mb ' + d.model + '">' + d.model + '</span><span class="tag">' + d.id + '</span><span class="wrb">' + d.wr.id +
      (up.kind === 'threshold' ? ' · <span class="thrl">threshold report</span>' : '') + '</span><span class="meta">fCnt ' + up.fCnt + ' · ' + up.rssi + ' dBm / ' + up.snr + ' dB · SF' + up.sf + ' · ' + (up.freq ? up.freq.toFixed(1) : '–') + '</span></div>' +
      '<div class="hex">' + hexHtml(up) + '</div><div class="sum">' + summary(d.model, up.decoded) + '</div>';
    el.onclick = function (e) {
      if (e.target.closest('pre')) return;
      var pre = el.querySelector('pre');
      if (pre) { pre.remove(); return; }
      pre = document.createElement('pre'); pre.className = 'json'; pre.innerHTML = jsonHtml(event(up)); el.appendChild(pre);
    };
    return el;
  }
  function b64(bytes) { return btoa(String.fromCharCode.apply(null, bytes)); }
  function event(up) {
    var d = up.dev;
    return { time: new Date(up.t).toISOString(), deviceInfo: { deviceName: d.id, devEui: d.devEUI.toLowerCase(), deviceProfileName: 'Milesight ' + d.model, tags: { washroom: d.wr.id, level: 'L' + d.wr.levelNo } },
      fCnt: up.fCnt, fPort: up.fPort, data: b64(up.bytes), object: up.decoded,
      rxInfo: [{ gatewayId: C.gateway.eui.toLowerCase(), rssi: up.rssi, snr: up.snr, location: {} }],
      txInfo: { frequency: Math.round(up.freq * 1e6), modulation: { lora: { bandwidth: 125000, spreadingFactor: up.sf, codeRate: 'CR_4_5' } } } };
  }
  function jsonHtml(o) {
    return esc(JSON.stringify(o, null, 2)).replace(/(&quot;[^&]*?&quot;)(\s*:)?|\b(-?\d+(?:\.\d+)?)\b/g, function (m, s, colon, n) {
      if (s) return colon ? '<span class="jk">' + s + '</span>' + colon : '<span class="js">' + s + '</span>';
      return '<span class="jn">' + n + '</span>';
    });
  }
  function onUplink(up) { if (!paused && passes(up)) pending.push(up); if (drawerDev === up.dev) fillDrawer(); }
  function flushRows() {
    if (!pending.length) return;
    var box = $('stream'), frag = document.createDocumentFragment();
    pending.splice(0, pending.length - 60).length;
    for (var i = pending.length - 1; i >= 0; i--) frag.appendChild(rowEl(pending[i]));
    pending = [];
    box.insertBefore(frag, box.firstChild);
    while (box.children.length > MAX_ROWS) box.removeChild(box.lastChild);
  }
  function rebuildStream() {
    var box = $('stream'); box.innerHTML = ''; pending = [];
    var list = Pf.log.filter(passes).slice(-80), frag = document.createDocumentFragment();
    for (var i = list.length - 1; i >= 0; i--) { var r = rowEl(list[i]); r.style.animation = 'none'; frag.appendChild(r); }
    box.appendChild(frag);
  }
  function wireNet() {
    ['fWr', 'fModel', 'fThr'].forEach(function (id) { $(id).onchange = rebuildStream; });
    $('pause').onclick = function () { paused = !paused; this.setAttribute('aria-pressed', String(paused)); this.textContent = paused ? 'Resume stream' : 'Pause stream'; if (!paused) rebuildStream(); };
    [].forEach.call($('netTabs').children, function (b) {
      b.onclick = function () {
        [].forEach.call($('netTabs').children, function (x) { x.setAttribute('aria-selected', String(x === b)); });
        var devs = b.dataset.t === 'devs';
        $('devs').hidden = !devs; $('stream').hidden = devs; $('filters').style.display = devs ? 'none' : '';
        if (devs) renderDevices();
      };
    });
  }
  function renderDevices() {
    var S = Sim.S;
    $('devs').innerHTML = '<table class="dt"><thead><tr><th>Asset tag</th><th>Model</th><th>Location</th><th>Batt.</th><th>RSSI / SNR</th><th>fCnt</th><th>Last seen</th></tr></thead><tbody>' +
      S.devices.map(function (d) {
        var st = Pf.dev[d.id], u = st.lastUp, on = S.t - st.lastSeen < d.interval * 2500;
        return '<tr class="click" data-id="' + d.id + '"><td><span class="st ' + (on ? 'ok' : 'bad') + '"></span> <b>' + d.id + '</b></td><td><span class="mb ' + d.model + '">' + d.model + '</span></td><td>' + esc(d.loc.split(' · ').slice(0, 2).join(' · ')) + '</td><td>' + Math.round(d.battery) + '%</td><td>' + (u ? u.rssi + ' / ' + u.snr : '–') + '</td><td>' + d.fCnt + '</td><td>' + (st.lastSeen ? ago(st.lastSeen) : '–') + '</td></tr>';
      }).join('') + '</tbody></table>';
    [].forEach.call($('devs').querySelectorAll('tr.click'), function (tr) { tr.onclick = function () { openDrawer(S.devices.filter(function (d) { return d.id === tr.dataset.id; })[0]); }; });
  }

  // ---------- washroom pop-up: every live value for one washroom ----------
  var wrOpen = null;
  function openWr(w) { if (!w) return; wrOpen = w; fillWr(); $('wrModal').classList.add('open'); $('wrClose').focus(); }
  function closeWr() { wrOpen = null; $('wrModal').classList.remove('open'); }
  function tile(k, label) { return '<div class="tile"><div class="l">' + label + '</div><div class="v" data-t="' + k + '"></div><div class="s" data-s="' + k + '"></div></div>'; }
  function fillWr() {
    var w = wrOpen, W = Pf.wr[w.id], th = C.thresholds, T = Sim.tod(Sim.S.t), body = $('wrBody');
    var inside = Math.max(0, W.todayIn - W.todayOut), cleaning = !!w.wetSign;
    var air = W.nh3 == null ? 'ok' : W.nh3 >= th.nh3 || W.h2s >= th.h2s ? 'bad' : W.nh3 >= th.nh3 * 0.75 ? 'warn' : 'ok';
    var low = w.devices.filter(function (d) { return d.model === 'WS201' && W.tissue[d.id] < th.tissueLow; }).length;
    var st = cleaning ? ['info', 'Cleaning in progress'] : air === 'bad' ? ['bad', 'Odour alert'] : low ? ['warn', 'Refill needed'] : ['ok', 'All good'];
    $('wrIcon').className = 'gic ' + w.gender.toLowerCase(); $('wrIcon').innerHTML = gIcon(w.gender, 16);
    $('wrTitle').textContent = w.id; $('wrSub').textContent = 'Level ' + w.levelNo + ' · ' + w.sign + ' / ' + w.signEn + ' · ' + hms(Sim.S.t) + ' MYT';
    $('wrSt').className = 'st ' + st[0]; $('wrSt').textContent = st[1];
    var vals = {
      inside: [inside, 'VS350 in − out'],
      in: [num(W.todayIn), 'out ' + num(W.todayOut)],
      hour: [num(W.hourIn[T.h]), pad(T.h) + ':00 – now · last hour ' + num(W.hourIn[(T.h + 23) % 24])],
      since: [num(W.inSinceClean), 'usage clean due at ' + th.usageClean],
      nh3: [W.nh3 == null ? '–' : W.nh3.toFixed(2) + '<small>ppm</small>', '<span class="st ' + air + '">alert at ' + th.nh3 + ' ppm</span>'],
      h2s: [W.h2s == null ? '–' : W.h2s.toFixed(3) + '<small>ppm</small>', 'alert at ' + th.h2s + ' ppm'],
      temp: [W.temp == null ? '–' : W.temp.toFixed(1) + '<small>°C</small>', 'GS301'],
      rh: [W.rh == null ? '–' : W.rh + '<small>%RH</small>', 'GS301']
    };
    if (body.dataset.w !== w.id) {
      body.dataset.w = w.id;
      var ws = w.devices.filter(function (d) { return d.model === 'WS201'; });
      body.innerHTML =
        '<div class="tiles">' + tile('inside', 'People inside now') + tile('in', 'Visitors today') + tile('hour', 'This hour') + tile('since', 'Visitors since last clean') +
        tile('nh3', 'Ammonia (NH₃)') + tile('h2s', 'Hydrogen sulphide (H₂S)') + tile('temp', 'Temperature') + tile('rh', 'Humidity') + '</div>' +
        '<div class="msec"><h4>Tissue level per cubicle · WS201</h4><div class="cubs">' + ws.map(function (d) {
          return '<div class="cub" data-dev="' + d.id + '"><div class="ctop"><span>Cubicle ' + (d.cubIdx + 1) + '</span><span>' + d.id + '</span></div><div class="pct" data-p="' + d.id + '">–</div><div class="bar"><i data-b="' + d.id + '"></i></div></div>';
        }).join('') + '</div></div>' +
        '<div class="mcols"><div class="msec"><h4>Sensors · latest uplink (click for payload)</h4><div class="srows">' + w.devices.map(function (d) {
          return '<div class="srow" data-dev="' + d.id + '"><b>' + d.id + '</b><span class="mb ' + d.model + '">' + d.model + '</span><span class="v" data-v="' + d.id + '"></span><span class="ago" data-a="' + d.id + '"></span></div>';
        }).join('') + '</div></div><div class="msec"><h4>Work orders</h4><div id="wrOrders"></div><h4 style="margin-top:12px">NH₃ today (ppm)</h4><div id="wrSpark"></div></div></div>';
      [].forEach.call(body.querySelectorAll('[data-dev]'), function (el) { el.onclick = function () { openDrawer(Sim.S.devices.filter(function (d) { return d.id === el.dataset.dev; })[0]); }; });
    }
    Object.keys(vals).forEach(function (k) { setHtml(body.querySelector('[data-t="' + k + '"]'), vals[k][0]); body.querySelector('[data-s="' + k + '"]').innerHTML = vals[k][1]; });
    w.devices.forEach(function (d) {
      var stt = Pf.dev[d.id];
      setHtml(body.querySelector('[data-v="' + d.id + '"]'), stt.last ? summary(d.model, stt.last) : 'waiting…');
      body.querySelector('[data-a="' + d.id + '"]').textContent = stt.lastSeen ? ago(stt.lastSeen) + ' · ' + stt.lastUp.rssi + ' dBm' : '';
      if (d.model !== 'WS201') return;
      var v = W.tissue[d.id];
      if (v == null) return;
      setHtml(body.querySelector('[data-p="' + d.id + '"]'), v + '%');
      var b = body.querySelector('[data-b="' + d.id + '"]');
      b.style.width = v + '%'; b.style.background = v < th.tissueLow ? 'var(--crit)' : v < 45 ? 'var(--warn)' : 'var(--good)';
    });
    var os = Pf.orders.filter(function (o) { return o.wr === w; }).slice(0, 4);
    $('wrOrders').innerHTML = os.length ? os.map(function (o) {
      return '<div class="wo" style="padding:6px 0"><div class="ic ' + o.type + '">' + TYPE[o.type][1] + '</div><div><div class="t"><b>' + TYPE[o.type][0] + '</b></div><div class="m">' + orderMeta(o) + '</div></div><span class="sp-pill ' + o.status.replace(/\s/g, '') + '">' + o.status + '</span></div>';
    }).join('') : '<p class="desc">No work orders today.</p>';
    $('wrSpark').innerHTML = spark(W.nh3Series.slice(-120), th.nh3);
  }

  // ---------- drawer ----------
  var drawerDev = null;
  function wireDrawer() { $('drClose').onclick = closeDrawer; $('wrClose').onclick = closeWr; $('wrModal').onclick = function (e) { if (e.target === this) closeWr(); }; }
  function openDrawer(d) { drawerDev = d; fillDrawer(); $('drawer').classList.add('open'); $('drawer').setAttribute('aria-hidden', 'false'); $('drClose').focus(); }
  function closeDrawer() { drawerDev = null; $('drawer').classList.remove('open'); $('drawer').setAttribute('aria-hidden', 'true'); }
  var UNITS = { battery: '%', temperature: '°C', humidity: '%RH', nh3: 'ppm', h2s: 'ppm', distance: 'mm', remaining: '%', total_in: '', total_out: '', period_in: '', period_out: '' };
  function fillDrawer() {
    var d = drawerDev; if (!d) return;
    var st = Pf.dev[d.id], up = st.lastUp, v = st.last;
    $('drModel').className = 'mb ' + d.model; $('drModel').textContent = d.model; $('drTitle').textContent = d.id;
    // live mode: the photo taken where this sensor is installed comes first
    var ph = (d.photo ? [['/photos/' + d.devEUI + '?v=' + d.photo, 'Installed here (site photo)']] : []).concat(PHOTOS[d.model]);
    var html = '<div class="ph2">' + ph.map(function (p) { return '<figure><img src="' + p[0] + '" alt="' + esc(p[1]) + '" loading="lazy"><figcaption>' + esc(p[1]) + '</figcaption></figure>'; }).join('') + '</div>' +
      '<p class="desc">' + DESC[d.model] + '</p>' +
      '<dl class="meta"><dt>Location</dt><dd>' + esc(d.loc) + '</dd><dt>DevEUI</dt><dd style="font-family:var(--mono)">' + d.devEUI + '</dd>' +
      '<dt>Network</dt><dd>LoRaWAN Class A · ' + C.region + ' · fPort ' + MSCodec.FPORT + ' · via ' + C.gateway.id + ' (' + C.gateway.model + ')</dd>' +
      '<dt>Report interval</dt><dd>' + (d.interval >= 60 ? d.interval / 60 + ' min' : d.interval + ' s') + (d.model === 'WS201' ? ' + immediate report below ' + C.thresholds.tissueLow + '%' : '') + '</dd>' +
      '<dt>Battery</dt><dd>' + (v && v.battery != null ? v.battery : Math.round(d.battery)) + '%</dd>' +
      '<dt>Last uplink</dt><dd>' + (up ? hms(up.t) + ' (' + ago(up.t) + ') · fCnt ' + up.fCnt : '–') + '</dd>' +
      '<dt>Radio</dt><dd>' + (up ? up.rssi + ' dBm · SNR ' + up.snr + ' dB · SF' + up.sf + 'BW125 · ' + (up.freq ? up.freq.toFixed(1) + ' MHz' : '–') : '–') + '</dd></dl>';
    if (v) {
      html += '<h4>Latest reading</h4><div class="vals">' + Object.keys(v).map(function (k) { return '<div><span>' + k + '</span><b>' + v[k] + '</b> ' + (UNITS[k] || '') + '</div>'; }).join('') + '</div>';
      html += '<h4>' + (d.model === 'VS350' ? 'People in per report' : d.model === 'GS301' ? 'NH₃ (ppm)' : 'Remaining tissue (%)') + ' · last ' + Math.min(st.series.length, 120) + ' reports</h4>' + spark(st.series.slice(-120), d.model === 'GS301' ? C.thresholds.nh3 : d.model === 'WS201' ? C.thresholds.tissueLow : null);
      var segs = MSCodec.decode(d.model, up.bytes).segments;
      html += '<h4>Payload anatomy · last uplink (' + up.bytes.length + ' bytes)</h4><div class="bytes">' + segs.map(function (s, i) {
        var b = up.bytes.slice(s.start, s.start + s.len).map(MSCodec.hex2);
        return '<span class="grp c' + (i % 6) + '"><span class="id">' + b[0] + '</span><span class="ty">' + b[1] + '</span><span>' + b.slice(2).join(' ') + '</span></span>';
      }).join('') + '</div><table class="anat">' + segs.map(function (s, i) {
        return '<tr><td class="c' + (i % 6) + '">' + MSCodec.hex2(s.ch) + ' ' + MSCodec.hex2(s.ty) + '</td><td><b>' + s.name + '</b><br><span style="color:var(--muted)">' + esc(s.explain) + '</span></td></tr>';
      }).join('') + '</table><p class="desc" style="font-size:12px">Each channel is [channel id][channel type][value, little-endian], exactly as in the official Milesight decoder (github.com/Milesight-IoT/SensorDecoders).</p>';
      html += '<h4>Network server event (JSON)</h4><pre class="json">' + jsonHtml(event(up)) + '</pre>';
    } else html += '<p class="desc">Waiting for the first uplink…</p>';
    $('drBody').innerHTML = html;
  }
  function spark(series, thr) {
    if (series.length < 2) return '<p class="desc">Collecting…</p>';
    var W = 460, H = 70, vals = series.map(function (p) { return p[1]; }), max = Math.max.apply(null, vals.concat(thr || 0)) * 1.1 || 1, min = 0;
    var x = function (i) { return 4 + i / (series.length - 1) * (W - 8); }, y = function (v) { return H - 4 - (v - min) / (max - min) * (H - 10); };
    var path = series.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[1]).toFixed(1); }).join('');
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="History sparkline">' +
      (thr != null ? '<line x1="0" x2="' + W + '" y1="' + y(thr) + '" y2="' + y(thr) + '" stroke="#dc3c3d" stroke-dasharray="4 4" stroke-width="1"/>' : '') +
      '<path d="' + path + '" fill="none" stroke="#35c6f4" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
  }

  // ---------- charts ----------
  var tableMode = { foot: false, nh3: false };
  function buildCharts() {
    $('nh3Lgd').innerHTML = Sim.S.washrooms.map(function (w) { return '<span><i style="background:' + WR_COL[w.id] + ';height:3px;width:12px;border-radius:2px"></i>' + w.id + '</span>'; }).join('') + '<span><i style="background:none;border-top:2px dashed var(--crit);height:0;width:12px;border-radius:0"></i>Alert ' + C.thresholds.nh3 + '</span>';
    [].forEach.call(document.querySelectorAll('[data-table]'), function (b) { b.onclick = function () { var k = b.dataset.table; tableMode[k] = !tableMode[k]; b.setAttribute('aria-pressed', String(tableMode[k])); drawCharts(); }; });
    new ResizeObserver(function () { drawCharts(); }).observe($('footChart'));
  }
  var ctip = function () { return $('ctip'); };
  function showTip(e, html) { var t = ctip(); t.innerHTML = html; t.style.display = 'block'; var x = e.clientX + 14, y = e.clientY + 14; if (x + t.offsetWidth > innerWidth - 8) x = e.clientX - t.offsetWidth - 14; if (y + t.offsetHeight > innerHeight - 8) y = e.clientY - t.offsetHeight - 14; t.style.left = x + 'px'; t.style.top = y + 'px'; }
  function hideTip() { ctip().style.display = 'none'; }

  function drawCharts() { drawFoot(); drawNh3(); }
  function niceMax(v) { var p = Math.pow(10, Math.floor(Math.log10(Math.max(1, v)))), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

  function drawFoot() {
    var box = $('footChart'), W = box.clientWidth - 20, H = box.clientHeight - 10;
    if (W < 50 || H < 50) return;
    var T = Sim.tod(Sim.S.t), hours = []; for (var h = C.mallOpen; h <= C.mallClose; h++) hours.push(h);
    var data = hours.map(function (h) {
      var m = 0, f = 0, u = 0; Sim.S.washrooms.forEach(function (w) { var v = Pf.wr[w.id].hourIn[h]; if (w.gender === 'M') m += v; else if (w.gender === 'U') u += v; else f += v; });
      return { h: h, m: m, f: f, u: u, now: h === T.h };
    });
    if (tableMode.foot) { box.innerHTML = '<div class="tblwrap"><table class="dt"><thead><tr><th>Hour</th><th>Male IN</th><th>Female IN</th><th>Total</th></tr></thead><tbody>' + data.map(function (r) { return '<tr><td>' + pad(r.h) + ':00</td><td>' + r.m + '</td><td>' + r.f + '</td><td>' + (r.m + r.f + r.u) + '</td></tr>'; }).join('') + '</tbody></table></div>'; return; }
    var ml = 34, mb = 20, mt = 8, pw = W - ml - 4, phh = H - mb - mt;
    var max = niceMax(Math.max(10, Math.max.apply(null, data.map(function (r) { return Math.max(r.m, r.f); }))));
    var gw = pw / data.length, bw = Math.max(3, Math.min(18, (gw - 8) / 2));
    var y = function (v) { return mt + phh - v / max * phh; };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Visitors entering per hour, male and female">';
    for (var k = 0; k <= 4; k++) { var gv = max * k / 4; s += '<line x1="' + ml + '" x2="' + (W - 4) + '" y1="' + y(gv) + '" y2="' + y(gv) + '" stroke="' + (k ? 'var(--grid)' : 'var(--axis)') + '" stroke-width="1"/><text x="' + (ml - 6) + '" y="' + (y(gv) + 4) + '" text-anchor="end">' + gv + '</text>'; }
    data.forEach(function (r, i) {
      var cx = ml + gw * i + gw / 2, op = r.h > T.h ? 0 : 1;
      [['m', 'var(--male)', -1], ['f', 'var(--female)', 1]].forEach(function (q) {
        var v = r[q[0]], x0 = q[2] < 0 ? cx - bw - 1 : cx + 1, top = y(v), hgt = Math.max(0, mt + phh - top);
        if (hgt > 0 && op) s += '<path d="' + barPath(x0, top, bw, hgt) + '" fill="' + q[1] + '"' + (r.now ? ' fill-opacity=".6"' : '') + '/>';
      });
      if (i % (gw < 30 ? 2 : 1) === 0) s += '<text x="' + cx + '" y="' + (H - 4) + '" text-anchor="middle">' + pad(r.h) + '</text>';
      s += '<rect x="' + (cx - gw / 2) + '" y="' + mt + '" width="' + gw + '" height="' + phh + '" fill="transparent" data-i="' + i + '"/>';
    });
    s += '</svg>';
    box.innerHTML = s;
    [].forEach.call(box.querySelectorAll('rect[data-i]'), function (rc) {
      var r = data[+rc.dataset.i];
      rc.onmousemove = function (e) { showTip(e, '<b>' + pad(r.h) + ':00–' + pad(r.h + 1) + ':00' + (r.now ? ' (so far)' : '') + '</b><div class="r"><span><i style="background:var(--male)"></i> Male</span><b>' + r.m + '</b></div><div class="r"><span><i style="background:var(--female)"></i> Female</span><b>' + r.f + '</b></div>'); };
      rc.onmouseleave = hideTip;
    });
  }
  function barPath(x, y, w, h) { var r = Math.min(4, w / 2, h); return 'M' + x + ' ' + (y + h) + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h) + 'Z'; }

  function drawNh3() {
    var box = $('nh3Chart'), W = box.clientWidth - 20, H = box.clientHeight - 10;
    if (W < 50 || H < 50) return;
    var mid = Sim.mytMidnight(Sim.S.t), t0 = mid + C.mallOpen * 3600e3, t1 = Math.max(mid + (C.mallClose + 0.5) * 3600e3, Math.min(mid + 24 * 3600e3, Sim.S.t + 1800e3));
    var series = Sim.S.washrooms.map(function (w) { return { id: w.id, pts: Pf.wr[w.id].nh3Series.filter(function (p) { return p[0] >= t0; }) }; });
    if (tableMode.nh3) {
      var rows = series[0].pts.map(function (p, i) { return '<tr><td>' + hm(p[0]) + '</td>' + series.map(function (s) { var q = s.pts[i]; return '<td>' + (q ? q[1].toFixed(2) : '–') + '</td>'; }).join('') + '</tr>'; }).reverse();
      box.innerHTML = '<div class="tblwrap"><table class="dt"><thead><tr><th>Time</th>' + series.map(function (s) { return '<th>' + s.id + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
      return;
    }
    var ml = 34, mb = 20, mt = 8, mr = 34, pw = W - ml - mr, phh = H - mb - mt;
    var maxV = Math.max(C.thresholds.nh3 + 1, Math.max.apply(null, series.map(function (s) { return Math.max.apply(null, s.pts.map(function (p) { return p[1]; }).concat(0)); }))) ;
    var max = Math.ceil(maxV);
    var x = function (t) { return ml + (t - t0) / (t1 - t0) * pw; }, y = function (v) { return mt + phh - v / max * phh; };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Ammonia concentration today per washroom">';
    for (var k = 0; k <= max; k += max > 8 ? 2 : 1) s += '<line x1="' + ml + '" x2="' + (ml + pw) + '" y1="' + y(k) + '" y2="' + y(k) + '" stroke="' + (k ? 'var(--grid)' : 'var(--axis)') + '"/><text x="' + (ml - 6) + '" y="' + (y(k) + 4) + '" text-anchor="end">' + k + '</text>';
    for (var hh = C.mallOpen; mid + hh * 3600e3 <= t1; hh += 2) s += '<text x="' + x(mid + hh * 3600e3) + '" y="' + (H - 4) + '" text-anchor="middle">' + pad(hh % 24) + ':00</text>';
    s += '<line x1="' + ml + '" x2="' + (ml + pw) + '" y1="' + y(C.thresholds.nh3) + '" y2="' + y(C.thresholds.nh3) + '" stroke="var(--crit)" stroke-dasharray="5 4" stroke-width="1.5"/>';
    series.forEach(function (sr) {
      if (sr.pts.length < 2) return;
      s += '<path d="' + sr.pts.map(function (p, i) { return (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1); }).join('') + '" fill="none" stroke="' + WR_HEX[sr.id] + '" stroke-width="2" stroke-linejoin="round"/>';
      var lp = sr.pts[sr.pts.length - 1];
      s += '<circle cx="' + x(lp[0]) + '" cy="' + y(lp[1]) + '" r="3.5" fill="' + WR_HEX[sr.id] + '" stroke="var(--panel)" stroke-width="2"/>';
    });
    // direct end labels, nudged apart
    var ends = series.filter(function (sr) { return sr.pts.length; }).map(function (sr) { var lp = sr.pts[sr.pts.length - 1]; return { id: sr.id, x: x(lp[0]), y: y(lp[1]) }; }).sort(function (a, b) { return a.y - b.y; });
    for (var e = 1; e < ends.length; e++) if (ends[e].y - ends[e - 1].y < 13) ends[e].y = ends[e - 1].y + 13;
    ends.forEach(function (en) { s += '<text x="' + (en.x + 6) + '" y="' + (en.y + 4) + '" style="fill:var(--text)">' + en.id + '</text>'; });
    s += '<line id="xh" x1="0" x2="0" y1="' + mt + '" y2="' + (mt + phh) + '" stroke="var(--axis)" visibility="hidden"/><rect x="' + ml + '" y="' + mt + '" width="' + pw + '" height="' + phh + '" fill="transparent" id="nh3Hit"/></svg>';
    box.innerHTML = s;
    var hitR = box.querySelector('#nh3Hit'), xh = box.querySelector('#xh'), svg = box.querySelector('svg');
    hitR.onmousemove = function (ev) {
      var r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width, t = t0 + (px - ml) / pw * (t1 - t0);
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
      var rows = series.map(function (sr) {
        var best = null; sr.pts.forEach(function (p) { if (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p; });
        return best && Math.abs(best[0] - t) < 900e3 ? '<div class="r"><span><i style="background:' + WR_HEX[sr.id] + '"></i> ' + sr.id + '</span><b>' + best[1].toFixed(2) + ' ppm</b></div>' : '';
      }).join('');
      if (rows) showTip(ev, '<b>' + hm(t) + '</b>' + rows); else hideTip();
    };
    hitR.onmouseleave = function () { hideTip(); xh.setAttribute('visibility', 'hidden'); };
  }

  // ---------- work orders ----------
  function orderMeta(o) {
    var parts = ['Raised ' + hm(o.tCreated)];
    if (o.cleaner) parts.push(esc(o.cleaner));
    if (o.tOnSite) parts.push('on site in ' + dur(o.tOnSite - o.tCreated));
    else if (o.status === 'Open') parts.push('waiting ' + dur(Sim.S.t - o.tCreated));
    if (o.tResolved) parts.push('resolved in ' + dur(o.tResolved - o.tCreated));
    return parts.join(' · ');
  }
  function renderOrders() {
    var list = Pf.orders.slice(0, 40);
    $('wol').innerHTML = list.length ? list.map(function (o) {
      return '<div class="wo" data-id="' + o.id + '"><div class="ic ' + o.type + '">' + TYPE[o.type][1] + '</div><div><div class="t"><b>' + TYPE[o.type][0] + '</b> · ' + o.wr.id + '<span class="id">' + o.id + '</span></div><div class="d">' + esc(o.detail) + '</div><div class="m">' + orderMeta(o) + '</div></div><span class="sp-pill ' + o.status.replace(/\s/g, '') + '">' + o.status + '</span></div>';
    }).join('') : '<p class="desc" style="padding:12px">No alerts yet today.</p>';
    var tod = todayOrders();
    $('woCounts').innerHTML = '<span>Open <b>' + tod.filter(function (o) { return o.status === 'Open'; }).length + '</b></span><span>Active <b>' + tod.filter(function (o) { return o.status === 'Dispatched' || o.status === 'In progress'; }).length + '</b></span><span>Resolved today <b>' + tod.filter(function (o) { return o.status === 'Resolved'; }).length + '</b></span>';
  }
  function refreshOrderTimes() {
    [].forEach.call($('wol').querySelectorAll('.wo'), function (el) {
      var o = Pf.orders.filter(function (x) { return x.id === el.dataset.id; })[0]; if (o) el.querySelector('.m').innerHTML = orderMeta(o);
    });
  }

  // ---------- toasts ----------
  function pushToast(cls, title, body) {
    var box = $('toasts'), el = document.createElement('div');
    el.className = 'toast ' + cls; el.innerHTML = '<b>' + title + '</b><span>' + body + '</span>';
    box.insertBefore(el, box.firstChild);
    while (box.children.length > 3) box.removeChild(box.lastChild);
    setTimeout(function () { el.remove(); }, 6500);
  }
  function toast(o) { pushToast(o.type, TYPE[o.type][0] + ' — ' + o.wr.id + ' (' + o.wr.sign.toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); }) + ')', esc(o.detail) + ' · ' + o.id); }
  function toastResolved(o) { pushToast('ok', 'Resolved — ' + o.wr.id, TYPE[o.type][0] + ' handled by ' + esc(o.cleaner || '–') + ' in ' + dur(o.tResolved - o.tCreated)); }

  // live mode waits for the box's floor plan (window.liveSetup, js/live.js)
  setTimeout(function () { (window.liveSetup || Promise.resolve()).then(function () { try { boot(); } catch (e) { diag.errors.push('boot: ' + e.message + ' ' + (e.stack || '').split('\n')[1]); writeDiag(); throw e; } }); }, 30);
})();
