/* Simulation: visitors, cleaners, washroom environment, Milesight devices and the platform (data + alert rules).
 * The dashboard only reads Platform state, which is built purely from decoded uplinks. */
(function () {
  'use strict';
  var C = World.CONFIG, MS = MSCodec;
  var HOUR_CURVE = { 9: 0.25, 10: 0.45, 11: 0.85, 12: 1.6, 13: 1.9, 14: 1.45, 15: 1.15, 16: 1.2, 17: 1.4, 18: 1.8, 19: 2.1, 20: 1.85, 21: 1.2, 22: 0.1 };
  var HOUR_MS = 3600e3, TZ_MS = C.tz * HOUR_MS;

  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  var R = mulberry32(1);
  function gauss() { var u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function pick(a) { return a[(R() * a.length) | 0]; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function P(x, y) { return { x: x, y: y }; }
  function r1(v) { return Math.round(v * 10) / 10; }

  function tod(t) {
    var d = new Date(t + TZ_MS);
    return { h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), hf: d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600,
      dow: d.getUTCDay(), day: d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate() };
  }
  function mytMidnight(t) { var d = new Date(t + TZ_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - TZ_MS; }

  function curve(hf) {
    if (hf < C.mallOpen || hf >= C.mallClose + 0.5) return 0;
    var x = hf - 0.5, h0 = Math.floor(x), f = x - h0, s = f * f * (3 - 2 * f);
    return (HOUR_CURVE[h0] || 0) * (1 - s) + (HOUR_CURVE[h0 + 1] || 0) * s;
  }
  function dayFactor(dow) { return dow === 0 || dow === 6 ? 1.35 : dow === 5 ? 1.1 : 1; }
  function arrivalRate(w, T) { return curve(T.hf) * dayFactor(T.dow) * (w.gender === 'F' ? 1.12 : 1) * (w.level ? 0.8 : 1); }

  var S = { t: 0, startT: 0, ff: false, levels: null, washrooms: [], people: [], devices: [], cleaners: [], fx: [], pulses: [], wet: [], nextId: 1, upSeq: 0 };

  // ---------------- Platform: everything the dashboard shows comes from here ----------------
  var Platform = {
    dev: {}, wr: {}, orders: [], log: [], upTimes: [], woSeq: 0, day: 0, listeners: {},
    on: function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    emit: function (ev, x) { (this.listeners[ev] || []).forEach(function (fn) { fn(x); }); },
    init: function () {
      var self = this;
      S.devices.forEach(function (d) { self.dev[d.id] = { d: d, last: null, lastUp: null, lastSeen: 0, series: [] }; });
      S.washrooms.forEach(function (w) {
        self.wr[w.id] = { w: w, todayIn: 0, todayOut: 0, hourIn: new Array(24).fill(0), hourOut: new Array(24).fill(0),
          inSinceClean: 0, base: null, prevIn: null, prevOut: null, nh3: null, h2s: null, temp: null, rh: null, nh3Series: [], tissue: {}, lastVS: 0 };
      });
    },
    newDay: function (day) {
      var self = this;
      this.day = day;
      Object.keys(this.wr).forEach(function (k) {
        var W = self.wr[k]; W.todayIn = W.todayOut = 0; W.hourIn.fill(0); W.hourOut.fill(0); W.base = null; W.nh3Series = [];
      });
    },
    ingest: function (up) {
      var d = up.dev, dec = MS.decode(d.model, up.bytes).data, T = tod(up.t);
      if (T.day !== this.day) this.newDay(T.day);
      up.decoded = dec;
      var st = this.dev[d.id], W = this.wr[d.wr.id], th = C.thresholds;
      st.last = dec; st.lastUp = up; st.lastSeen = up.t;
      if (d.model === 'VS350' && dec.total_in != null) {
        // Daily counts from the device's running totals (uint16, wraps) so a lost uplink costs no counts.
        if (!W.base) W.base = { inn: (dec.total_in - dec.period_in + 65536) % 65536, out: (dec.total_out - dec.period_out + 65536) % 65536 };
        if (W.prevIn == null) { W.prevIn = W.base.inn; W.prevOut = W.base.out; }
        var dIn = (dec.total_in - W.prevIn + 65536) % 65536, dOut = (dec.total_out - W.prevOut + 65536) % 65536;
        W.prevIn = dec.total_in; W.prevOut = dec.total_out;
        var hb = tod(up.t - 1000).h;
        W.hourIn[hb] += dIn; W.hourOut[hb] += dOut;
        W.todayIn = (dec.total_in - W.base.inn + 65536) % 65536;
        W.todayOut = (dec.total_out - W.base.out + 65536) % 65536;
        W.inSinceClean += dIn; W.lastVS = up.t;
        st.series.push([up.t, dec.period_in]);
        if (W.inSinceClean >= th.usageClean) this.raise(d.wr, 'USAGE', W.inSinceClean + ' visitors since last clean (VS350 · ' + d.id + ')', d);
      } else if (d.model === 'GS301' && dec.nh3 != null) {
        W.nh3 = dec.nh3; if (dec.h2s != null) W.h2s = dec.h2s; W.temp = dec.temperature; W.rh = dec.humidity;
        W.nh3Series.push([up.t, dec.nh3, W.h2s]);
        st.series.push([up.t, dec.nh3]);
        if (dec.nh3 >= th.nh3) this.raise(d.wr, 'ODOUR', 'NH₃ ' + dec.nh3.toFixed(2) + ' ppm ≥ ' + th.nh3 + ' (GS301 · ' + d.id + ')', d);
        else if (dec.h2s >= th.h2s) this.raise(d.wr, 'ODOUR', 'H₂S ' + dec.h2s.toFixed(3) + ' ppm ≥ ' + th.h2s + ' (GS301 · ' + d.id + ')', d);
      } else if (d.model === 'WS201' && dec.remaining != null) {
        W.tissue[d.id] = dec.remaining;
        st.series.push([up.t, dec.remaining]);
        if (dec.remaining < th.tissueLow) this.raise(d.wr, 'TISSUE', 'Cubicle ' + (d.cubIdx + 1) + ' at ' + dec.remaining + '% (WS201 · ' + d.id + ')', d);
      }
      if (st.series.length > 720) st.series.splice(0, st.series.length - 720);
      this.log.push(up);
      if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
      this.upTimes.push(up.t);
      while (this.upTimes.length && this.upTimes[0] < up.t - 60000) this.upTimes.shift();
      this.emit('uplink', up);
    },
    raise: function (w, type, detail, d) {
      if (this.orders.some(function (o) { return o.wr === w && o.type === type && o.status !== 'Resolved'; })) return;
      var T = tod(S.t);
      var o = { id: 'WO-' + String(T.day).slice(2) + '-' + String(++this.woSeq).padStart(3, '0'), wr: w, type: type, detail: detail, dev: d,
        tCreated: S.t, status: 'Open', cleaner: null, tDispatched: 0, tOnSite: 0, tResolved: 0, ackAt: S.t + (60 + R() * 180) * 1000 };
      this.orders.unshift(o);
      if (this.orders.length > 120) this.orders.length = 120;
      this.emit('order', o);
    },
    update: function (o, status) { o.status = status; this.emit('orderUpdate', o); },
    cleaned: function (w) { this.wr[w.id].inSinceClean = 0; }
  };

  // ---------------- devices ----------------
  function makeDevices() {
    var idR = mulberry32(5150);
    var hex = function (n) { var s = ''; for (var i = 0; i < n; i++) s += '0123456789ABCDEF'[(idR() * 16) | 0]; return s; };
    var prefix = { VS350: '24E124D35', GS301: '24E1245A3', WS201: '24E1246B1' };
    var order = { M: ['VS', 'WS0', 'GS', 'WS1', 'WS2'], F: ['VS', 'GS', 'WS0', 'WS1', 'WS2', 'WS3', 'WS4'] };
    var tag = 1;
    S.washrooms.forEach(function (w) {
      order[w.gender === 'M' ? 'M' : 'F'].forEach(function (code) {
        var model = code === 'VS' ? 'VS350' : code === 'GS' ? 'GS301' : 'WS201';
        var d = { id: 'PSENSOR-' + String(tag++).padStart(3, '0'), model: model, wr: w, devEUI: prefix[model] + hex(7), interval: C.intervals[model], fCnt: 0 };
        if (model === 'WS201') {
          d.cubIdx = +code.slice(2); d.disp = w.dispensers[d.cubIdx]; d.cub = w.cubicles[d.cubIdx];
          d.loc = w.id + ' · cubicle ' + (d.cubIdx + 1) + ' · inside jumbo-roll dispenser';
        } else if (model === 'GS301') d.loc = w.id + ' · ' + (w.gender === 'M' ? 'pillar between cubicles and urinals' : 'pillar beside cubicle 5') + ' · 1.75 m';
        else d.loc = w.id + ' · ceiling above entrance · 2.75 m';
        d.battery = model === 'WS201' ? 95 + idR() * 5 : 97 + idR() * 3;
        d.rssiBase = -76 - idR() * 14 - (w.level ? 9 : 0) - (model === 'WS201' ? 5 : 0);
        d.snrBase = clamp(9.5 + (d.rssiBase + 80) * 0.42, -6, 10.5);
        d.sf = d.rssiBase > -92 ? 7 : d.rssiBase > -100 ? 8 : 9;
        if (model === 'VS350') d.vs = { totalIn: 0, totalOut: 0, periodIn: 0, periodOut: 0 };
        w.devices = w.devices || [];
        w.devices.push(d);
        S.devices.push(d);
      });
    });
  }

  function seedDevices(t0) {
    var days = Math.max(1, (t0 - C.commissioned) / 86400e3);
    S.devices.forEach(function (d) {
      d.fCnt = Math.floor(days * 86400 / d.interval + R() * 40);
      d.next = t0 + R() * d.interval * 1000;
      if (d.vs) {
        var avg = (d.wr.gender === 'F' ? 1150 : 1000) * (d.wr.level ? 0.8 : 1);
        d.vs.totalIn = Math.floor(days * avg + R() * 500) % 65536;
        d.vs.totalOut = (d.vs.totalIn - Math.floor(days * 2.5) + 65536) % 65536; // small long-run counting drift, as on real counters
      }
      if (d.model === 'WS201') { var m = wsMeasure(d.disp); d.lastRemaining = m.remaining; d.thrSent = m.remaining < C.thresholds.tissueLow; }
    });
  }

  // WS201 above a jumbo roll: distance grows as the roll radius shrinks; remaining % is derived from distance.
  var ROLL = { Rf: 125, rc: 40, gap: 18 };
  function wsMeasure(disp) {
    var frac = clamp(disp.len / C.rollLengthM, 0, 1);
    var Rr = Math.sqrt(ROLL.rc * ROLL.rc + (ROLL.Rf * ROLL.Rf - ROLL.rc * ROLL.rc) * frac);
    var dist = Math.max(0, Math.round(ROLL.gap + (ROLL.Rf - Rr) + gauss() * 1.0));
    var empty = ROLL.gap + ROLL.Rf - ROLL.rc;
    return { distance: dist, remaining: clamp(Math.round(100 * (empty - dist) / (empty - ROLL.gap)), 0, 100) };
  }

  function envTemp(w, T) { return 24.9 + 0.55 * Math.sin((T.hf - 10) / 24 * 2 * Math.PI) + 0.05 * Math.min(w.env.inside, 12) + (w.level ? 0.3 : 0); }
  function envRH(w, T) { return clamp(57.5 + 3 * Math.sin((T.hf - 4) / 24 * 2 * Math.PI) + w.env.rhBoost, 35, 92); }

  function uplink(d, kind) {
    if (S.live) return; // live mode: readings come from the real sensors (js/live.js)
    var w = d.wr, T = tod(S.t), r;
    if (d.model === 'VS350') {
      r = { battery: Math.round(d.battery), temperature: r1(envTemp(w, T) + 0.7 + gauss() * 0.08), total_in: d.vs.totalIn, total_out: d.vs.totalOut, period_in: d.vs.periodIn, period_out: d.vs.periodOut };
      d.vs.periodIn = d.vs.periodOut = 0;
    } else if (d.model === 'GS301') {
      r = { battery: Math.round(d.battery), temperature: r1(envTemp(w, T) + gauss() * 0.08), humidity: Math.round(envRH(w, T) * 2) / 2,
        nh3: Math.max(0, Math.round((w.env.nh3 + gauss() * 0.04) * 100) / 100), h2s: Math.max(0, Math.round((w.env.h2s + gauss() * 0.0012) * 1000) / 1000) };
    } else {
      var m = wsMeasure(d.disp);
      r = { battery: Math.round(d.battery), distance: m.distance, remaining: m.remaining };
      d.lastRemaining = m.remaining;
      if (m.remaining > C.thresholds.tissueLow + 10) d.thrSent = false;
    }
    d.fCnt++;
    d.battery = Math.max(1, d.battery - 0.00004);
    var bytes = MS.encode(d.model, r);
    var up = { seq: ++S.upSeq, t: S.t, dev: d, fPort: MS.FPORT, fCnt: d.fCnt, bytes: bytes, hex: MS.toHex(bytes),
      rssi: Math.round(d.rssiBase + gauss() * 2.2), snr: r1(d.snrBase + gauss() * 0.9), sf: d.sf, freq: pick(C.freqs), kind: kind };
    if (!S.ff) S.pulses.push({ dev: d, t0: performance.now() });
    if (S.pulses.length > 200) S.pulses.shift();
    if (R() < 0.006) { up.lost = true; return; } // occasional radio loss: fCnt gap, never reaches the network server
    Platform.ingest(up);
  }

  // ---------------- people ----------------
  function newPerson(kind, lvl, look) {
    return { id: S.nextId++, kind: kind, lvl: lvl, look: look, x: 0, y: 0, path: [], pi: 0,
      speed: (look.elderly ? 0.8 : 1.12 + R() * 0.3) * (look.child ? 0.95 : 1), v: 0, face: 'S', phase: R() * 6.28,
      moving: false, state: '', timer: 0, fix: null, wr: null, act: 'walk', dead: false };
  }

  function setPath(p, pts) { p.path = pts; p.pi = 0; }

  function move(p, dt) {
    if (p.pi >= p.path.length) { p.moving = false; p.v = 0; return true; }
    var tg = p.path[p.pi], dx = tg.x - p.x, dy = tg.y - p.y, dist = Math.hypot(dx, dy);
    p.v = Math.min(p.speed, p.v + dt * 2.5);
    var step = p.v * dt;
    if (Math.abs(dx) > Math.abs(dy) * 0.9) p.face = dx > 0 ? 'E' : 'W'; else if (dist > 0.01) p.face = dy > 0 ? 'S' : 'N';
    if (dist <= step) { p.x = tg.x; p.y = tg.y; p.pi++; step = dist; } else { p.x += dx / dist * step; p.y += dy / dist * step; }
    p.phase += step / 0.7 * Math.PI;
    p.moving = true;
    if (p.pi >= p.path.length) { p.moving = false; p.v = 0; return true; }
    return false;
  }

  // VS350 counting line: any person (visitor, child, cleaner) crossing it is counted in or out.
  function checkLine(p, px, py) {
    var L = S.levels[p.lvl];
    for (var i = 0; i < L.washrooms.length; i++) {
      var w = L.washrooms[i], v = w.vs;
      var down = py > v.y && p.y <= v.y, up = py < v.y && p.y >= v.y;
      if (!down && !up) continue;
      var f = (v.y - py) / (p.y - py), cx = px + (p.x - px) * f;
      if (cx < v.lx0 || cx > v.lx1) continue;
      var d = w.devices[0];
      if (down) { d.vs.totalIn = (d.vs.totalIn + 1) % 65536; d.vs.periodIn++; w.env.inside++; }
      else { d.vs.totalOut = (d.vs.totalOut + 1) % 65536; d.vs.periodOut++; w.env.inside = Math.max(0, w.env.inside - 1); }
      if (!S.ff) S.fx.push({ w: w, x: cx, dir: down ? 'in' : 'out', t0: performance.now() });
      if (S.fx.length > 200) S.fx.shift();
    }
  }

  function spawnVisitor(w) {
    var p = newPerson('visitor', w.level, World.makeLook(R, w.gender === 'U' ? (R() < 0.5 ? 'M' : 'F') : w.gender, 'adult'));
    var left = R() < 0.5;
    p.x = left ? -0.6 : World.LEVEL_W + 0.6; p.y = 6.9 + R() * 1.9;
    p.exitX = R() < 0.5 ? -0.8 : World.LEVEL_W + 0.8; p.exitLane = 6.9 + R() * 1.9;
    p.wr = w; p.state = 'enter';
    var n = w.nav;
    setPath(p, [P(n.out.x + (R() - 0.5) * 0.3, n.out.y + 0.15), n.door, n.vest, n.gap, n.pre]);
    S.people.push(p);
    if (R() < 0.07) {
      var ch = newPerson('child', w.level, World.makeLook(R, p.look.gender, 'child'));
      ch.parent = p; p.child = ch; ch.x = p.x; ch.y = p.y + 0.3; p.speed = Math.min(p.speed, 1.05);
      S.people.push(ch);
    }
  }

  function spawnPasser(lv) {
    var n = R() < 0.6 ? 1 : R() < 0.75 ? 2 : 3, left = R() < 0.5, lane = 6.95 + R() * 1.5, sp = 1.0 + R() * 0.4;
    for (var k = 0; k < n; k++) {
      var kid = n === 3 && k === 2;
      var p = newPerson('passer', lv, World.makeLook(R, R() < 0.5 ? 'M' : 'F', kid ? 'child' : 'adult'));
      p.x = (left ? -0.7 : World.LEVEL_W + 0.7) - (left ? 1 : -1) * k * 0.15; p.y = lane + k * 0.42; p.speed = sp;
      setPath(p, [P(left ? World.LEVEL_W + 0.8 : -0.8, p.y + (R() - 0.5) * 0.4)]);
      p.state = 'pass';
      S.people.push(p);
    }
  }

  function freeOf(list) { var f = list.filter(function (x) { return !x.occupant && !x.reserved; }); return f.length ? f[(R() * f.length) | 0] : null; }
  function release(f, p) {
    if (f.occupant !== p) return;
    f.occupant = null;
    if (f.reserved) { f.occupant = f.reserved; f.reserved = null; }
  }

  function tryClaim(p) {
    var w = p.wr, f = freeOf(p.want === 'urinal' ? w.urinals : w.cubicles);
    if (!f) return false;
    f.occupant = p; p.fix = f; p.act = 'walk';
    setPath(p, f.type === 'urinal' ? [P(f.ax, f.ay), P(f.sx + (R() - 0.5) * 0.04, f.sy)] : [P(f.ax, f.ay)]);
    p.state = 'toFix';
    return true;
  }

  function requeue(w) {
    w.queueList.forEach(function (q, i) {
      var spot = w.queue[Math.min(i, w.queue.length - 1)];
      setPath(q, [P(spot.x, spot.y + (i >= w.queue.length ? 0.3 : 0))]);
    });
  }

  function firstWaiting(w, want) { for (var i = 0; i < w.queueList.length; i++) if (w.queueList[i].want === want) return w.queueList[i]; return null; }

  function choose(p) {
    var w = p.wr;
    p.want = w.gender === 'M' && !p.child && R() < 0.75 ? 'urinal' : 'cubicle';
    if (!firstWaiting(w, p.want) && tryClaim(p)) return;
    w.queueList.push(p); p.state = 'queue'; p.act = 'walk'; requeue(w);
  }

  function emit(w, type) {
    var e = w.env, m = 1 + e.soil / 70; // residue since last clean raises emissions
    e.soil += 1;
    if (type === 'urinal') e.nh3 += 0.05 * m;
    else { e.nh3 += (w.gender === 'M' ? 0.025 : 0.03) * m; e.h2s += (w.gender === 'M' ? 0.003 : 0.0008) * m * (R() < 0.06 ? 4 : 1); }
  }

  function useTissue(p) {
    var w = p.wr, i = w.cubicles.indexOf(p.fix), disp = w.dispensers[i];
    disp.len = Math.max(0, disp.len - (w.gender === 'F' ? 0.6 + R() * 1.0 : 1.2 + R() * 1.8) - (p.child ? 0.6 : 0));
    var d = w.devices.filter(function (x) { return x.disp === disp; })[0];
    if (d && !d.thrSent && wsMeasure(disp).remaining < C.thresholds.tissueLow) { d.thrSent = true; uplink(d, 'threshold'); }
  }

  function leave(p) {
    var n = p.wr.nav, pts = [];
    if (p.y < 1.6) pts.push(P(p.x, 1.95));
    pts.push(n.pre, n.gap, n.vest, n.door, n.out, P(p.exitX, p.exitLane));
    setPath(p, pts); p.state = 'leave'; p.act = 'walk';
  }

  function afterUse(p) {
    var w = p.wr;
    if (R() < (w.gender === 'F' ? 0.88 : 0.72)) {
      var b = freeOf(w.basins);
      if (b) { b.occupant = p; p.fix = b; p.state = 'toBasin'; p.act = 'walk'; setPath(p, [P(b.ax, b.ay), P(b.sx, b.sy)]); return; }
    }
    leave(p);
  }

  function afterWash(p) {
    if (R() < 0.5) {
      var d = freeOf(p.wr.dryers);
      if (d) { d.occupant = p; p.fix = d; p.state = 'toDryer'; p.act = 'walk'; setPath(p, [P(d.ax, d.ay), P(d.sx, d.sy)]); return; }
    }
    leave(p);
  }

  function visitor(p, dt) {
    var w = p.wr, f = p.fix;
    switch (p.state) {
      case 'enter': if (move(p, dt)) choose(p); break;
      case 'queue':
        // first in line whose fixture type is free goes (urinal users don't wait behind a cubicle queue)
        if (firstWaiting(w, p.want) === p && tryClaim(p)) { w.queueList.splice(w.queueList.indexOf(p), 1); requeue(w); }
        else if (move(p, dt)) { p.act = 'queue'; p.face = w.gender === 'M' ? 'E' : 'W'; } // face the head of the line
        break;
      case 'toFix':
        if (move(p, dt)) {
          if (f.type === 'urinal') { p.state = 'using'; p.act = 'urinal'; p.face = 'N'; p.timer = 25 + R() * 35; emit(w, 'urinal'); }
          else { f.doorT = 1; p.state = 'doorIn'; p.act = 'idle'; p.face = 'N'; }
        }
        break;
      case 'doorIn': if (f.door > 0.9) { p.state = 'inCub'; p.act = 'walk'; setPath(p, [P(f.sx, f.sy)]); } break;
      case 'inCub':
        if (move(p, dt)) {
          f.doorT = 0; p.state = 'using'; p.act = 'hidden'; p.face = 'S';
          var med = w.gender === 'M' ? 180 : 85;
          p.timer = clamp(med * Math.exp(0.4 * gauss()), w.gender === 'M' ? 90 : 40, w.gender === 'M' ? 600 : 320) + (p.child ? 40 : 0);
          emit(w, 'cubicle');
        }
        break;
      case 'using':
        p.timer -= dt;
        if (p.timer <= 0) {
          if (f.type === 'urinal') { release(f, p); p.fix = null; afterUse(p); }
          else { useTissue(p); f.doorT = 1; p.state = 'doorOut'; }
        }
        break;
      case 'doorOut': if (f.door > 0.9) { p.state = 'exitCub'; p.act = 'walk'; setPath(p, [P(f.ax, f.ay)]); } break;
      case 'exitCub': if (move(p, dt)) { f.doorT = World.DOOR_REST; release(f, p); p.fix = null; afterUse(p); } break;
      case 'toBasin': if (move(p, dt)) { p.state = 'wash'; p.act = 'wash'; p.face = 'S'; p.timer = 8 + R() * 20; } break;
      case 'wash':
        p.timer -= dt;
        if (p.timer <= 0) { w.env.rhBoost = Math.min(20, w.env.rhBoost + 0.45); release(f, p); p.fix = null; afterWash(p); }
        break;
      case 'toDryer': if (move(p, dt)) { p.state = 'dry'; p.act = 'dry'; p.face = 'N'; p.timer = 8 + R() * 12; } break;
      case 'dry':
        p.timer -= dt;
        if (p.timer <= 0) { w.env.rhBoost = Math.min(20, w.env.rhBoost + 0.15); release(f, p); p.fix = null; leave(p); }
        break;
      case 'leave': if (move(p, dt)) p.dead = true; break;
    }
  }

  function child(p, dt) {
    var par = p.parent;
    if (!par || par.dead) { p.dead = true; return; }
    var inCub = par.state === 'inCub' || par.state === 'using' && par.act === 'hidden' || par.state === 'doorOut';
    var tx = par.x + (inCub ? 0.22 : 0.34), ty = par.y + (inCub ? -0.05 : 0.1);
    var dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy), step = Math.min(d, (par.speed + 0.5) * dt);
    if (d > 0.001) { p.x += dx / d * step; p.y += dy / d * step; }
    p.moving = d > 0.04;
    p.phase += step / 0.45 * Math.PI;
    p.face = par.face;
    p.act = p.moving ? 'walk' : 'idle';
  }

  // ---------------- cleaners ----------------
  function makeCleaners() {
    var perLevel = {};
    C.cleaners.forEach(function (c) {
      if (!S.levels[c[1]]) return;
      var lv = c[1], J = S.levels[lv].janitor;
      var p = newPerson('cleaner', lv, World.cleanerLook(c[2], R));
      p.name = c[0]; p.speed = 1.15;
      perLevel[lv] = (perLevel[lv] || 0) + 1;
      p.home = P(J.home.x + [-0.35, 0.35, 0][(perLevel[lv] - 1) % 3], J.home.y + (perLevel[lv] === 3 ? 0.6 : 0));
      p.x = p.home.x; p.y = p.home.y; p.state = 'idle'; p.act = 'idle'; p.face = 'S';
      S.cleaners.push(p); S.people.push(p);
    });
  }

  function addSteps(job, o, busy) {
    var w = job.w, at = job.si + (busy ? 1 : 0); // never displace the step in progress
    w.dispensers.forEach(function (disp, i) {
      var low = disp.len / C.rollLengthM < (o.type === 'TISSUE' ? 0.45 : 0.18);
      var queued = job.steps.slice(job.si).some(function (s) { return s.t === 'refill' && s.i === i; });
      if (low && !queued) job.steps.splice(at, 0, { t: 'refill', i: i });
    });
    if (o.type !== 'TISSUE' && !job.steps.some(function (s) { return s.t === 'mop'; })) {
      for (var k = 0; k < 5; k++) job.steps.push({ t: 'mop', x: w.mop.x0 + R() * (w.mop.x1 - w.mop.x0), y: w.mop.y0 + R() * (w.mop.y1 - w.mop.y0), dur: 35 + R() * 40 });
      job.mop = true;
    }
  }

  function cartSpot(w) { return P(w.nav.out.x + (w.gender === 'M' ? -1.15 : 1.15), 6.55); }
  function signSpot(w) { return P(w.nav.out.x + (w.gender === 'M' ? 0.85 : -0.85), 6.45); }

  function dispatch() {
    if (S.live) return; // live mode: cleaners are sent when the real cleaner accepts (js/live.js)
    var open = Platform.orders.filter(function (o) { return o.status === 'Open' && S.t >= o.ackAt; });
    for (var i = open.length - 1; i >= 0; i--) sendCleaner(open[i]);
  }

  // Send a cleaner for this order: the named one if on that level, else one already there, else an idle one. Returns false if nobody is free.
  function sendCleaner(o, name) {
    var onLevel = function (c) { return c.lvl === o.wr.level; }, here = function (c) { return c.job && c.job.w === o.wr && /toSite|enterSite|work/.test(c.state); };
    var cl = S.cleaners.filter(function (c) { return onLevel(c) && c.name === name && (c.state === 'idle' || here(c)); })[0] ||
             S.cleaners.filter(function (c) { return onLevel(c) && here(c); })[0] ||
             S.cleaners.filter(function (c) { return onLevel(c) && c.state === 'idle'; })[0];
    if (!cl) return false;
    if (name && /^Cleaner L/.test(cl.name)) cl.name = name; // live mode: a stand-in figure takes the real cleaner's name
    o.cleaner = cl.name; o.tDispatched = S.t;
    if (cl.job && cl.job.w === o.wr) {
      var onSite = cl.state === 'work';
      cl.job.orders.push(o); addSteps(cl.job, o, onSite && cl.sub !== 'next');
      if (onSite) {
        if (cl.job.mop) { o.wr.wetSign = signSpot(o.wr); o.wr.env.cleaning = true; }
        o.tOnSite = S.t; Platform.update(o, 'In progress');
      } else Platform.update(o, 'Dispatched');
      return true;
    }
    Platform.update(o, 'Dispatched');
    cl.job = { w: o.wr, orders: [o], steps: [], si: 0, mop: false };
    addSteps(cl.job, o, false);
    var J = S.levels[cl.lvl].janitor, cs = cartSpot(o.wr);
    setPath(cl, [J.nav.door, J.nav.out, P(cs.x, 6.85)]);
    cl.state = 'toSite'; cl.act = 'walk'; cl.cart = true;
    return true;
  }

  function cleaner(p, dt) {
    var job = p.job, w = job && job.w;
    switch (p.state) {
      case 'idle': break;
      case 'toSite':
        if (move(p, dt)) {
          p.cartParked = cartSpot(w);
          if (job.mop) { w.wetSign = signSpot(w); w.env.cleaning = true; }
          var n = w.nav;
          setPath(p, [n.out, n.door, n.vest, n.gap, n.pre]); p.state = 'enterSite';
        }
        break;
      case 'enterSite':
        if (move(p, dt)) {
          job.orders.forEach(function (o) { if (o.status !== 'Resolved') { o.tOnSite = S.t; Platform.update(o, 'In progress'); } });
          p.state = 'work'; p.sub = 'next';
        }
        break;
      case 'work': work(p, dt); break;
      case 'exitSite':
        if (move(p, dt)) {
          w.wetSign = null; p.cartParked = null;
          var J = S.levels[p.lvl].janitor;
          setPath(p, [P(p.x, 6.85), J.nav.out, J.nav.door, p.home]); p.state = 'toHome'; p.job = null;
        }
        break;
      case 'toHome': if (move(p, dt)) { p.state = 'idle'; p.act = 'idle'; p.face = 'S'; p.cart = false; } break;
    }
  }

  function work(p, dt) {
    var job = p.job, w = job.w, s = job.steps[job.si];
    if (p.sub === 'next') {
      if (!s) { finishJob(p); return; }
      p.waitT = 0;
      if (s.t === 'mop') { setPath(p, [P(s.x, s.y)]); p.sub = 'go'; p.act = 'walk'; }
      else { var c = w.cubicles[s.i]; setPath(p, [P(c.ax + 0.25, c.ay + 0.25)]); p.sub = 'go'; p.act = 'walk'; }
      return;
    }
    if (s.t === 'mop') {
      if (p.sub === 'go') { if (move(p, dt)) { p.sub = 'do'; p.act = 'mop'; p.timer = s.dur; S.wet.push({ lvl: p.lvl, x: s.x, y: s.y, t0: S.t }); if (S.wet.length > 40) S.wet.shift(); } }
      else if (p.sub === 'do') {
        p.timer -= dt; p.face = Math.sin(p.timer * 0.9) > 0 ? 'E' : 'W';
        if (p.timer <= 0) { job.si++; p.sub = 'next'; }
      }
      return;
    }
    var c = w.cubicles[s.i];
    switch (p.sub) {
      case 'go':
        if (move(p, dt)) { p.act = 'idle'; p.face = 'N'; p.sub = 'claim'; }
        break;
      case 'claim':
        if (c.occupant === p) { setPath(p, [P(c.ax, c.ay)]); p.sub = 'toDoor'; break; }
        if (!c.occupant && !c.reserved) { c.occupant = p; break; }
        if (!c.reserved) c.reserved = p;
        p.waitT += dt;
        if (p.waitT > 60 && job.si < job.steps.length - 1) { if (c.reserved === p) c.reserved = null; job.steps.push(job.steps.splice(job.si, 1)[0]); p.sub = 'next'; }
        break;
      case 'toDoor': if (move(p, dt)) { c.doorT = 1; p.sub = 'doorIn'; } break;
      case 'doorIn': if (c.door > 0.9) { setPath(p, [P(c.sx, c.sy + 0.1)]); p.sub = 'in'; p.act = 'walk'; } break;
      case 'in': if (move(p, dt)) { p.sub = 'refill'; p.timer = 25 + R() * 15; p.act = 'idle'; p.face = 'N'; } break;
      case 'refill':
        p.timer -= dt;
        if (p.timer <= 0) { w.dispensers[s.i].len = C.rollLengthM; setPath(p, [P(c.ax, c.ay)]); p.sub = 'out'; p.act = 'walk'; }
        break;
      case 'out': if (move(p, dt)) { c.doorT = World.DOOR_REST; release(c, p); job.si++; p.sub = 'next'; } break;
    }
  }

  function finishJob(p) {
    var job = p.job, w = job.w;
    job.orders.forEach(function (o) { if (o.status !== 'Resolved') { o.tResolved = S.t; if (!o.tOnSite) o.tOnSite = S.t; Platform.update(o, 'Resolved'); } });
    if (job.mop || job.orders.some(function (o) { return o.type !== 'TISSUE'; })) { w.env.soil = 0; Platform.cleaned(w); }
    w.env.cleaning = false;
    var n = w.nav;
    setPath(p, [n.pre, n.gap, n.vest, n.door, n.out, P(cartSpot(w).x, 6.85)]);
    p.state = 'exitSite'; p.act = 'walk';
  }

  // ---------------- main step ----------------
  function stepOnce(dt) {
    S.t += dt * 1000;
    var T = tod(S.t);
    for (var i = 0; i < S.washrooms.length; i++) {
      var w = S.washrooms[i];
      if (!S.live && R() < arrivalRate(w, T) / 60 * dt && w.queueList.length < 6) spawnVisitor(w); // live mode: visitors follow the real VS350 counts // long queue: shoppers go elsewhere
      var e = w.env, tn = e.cleaning ? 300 : 1800, th = e.cleaning ? 200 : 900;
      e.nh3 = e.nh3b + (e.nh3 - e.nh3b) * Math.exp(-dt / tn);
      e.h2s = e.h2sb + (e.h2s - e.h2sb) * Math.exp(-dt / th);
      e.rhBoost *= Math.exp(-dt / 600);
      if (e.cleaning) e.soil = Math.max(0, e.soil - dt * 0.2);
      for (var c = 0; c < w.cubicles.length; c++) { var cb = w.cubicles[c], sp = 2.4 * dt; cb.door += clamp(cb.doorT - cb.door, -sp, sp); }
    }
    if (!S.ff || S.t > S.startT - 90e3) {
      S.levels.forEach(function (L) {
        var lam = (T.hf >= C.mallOpen - 0.25 && T.hf < C.mallClose + 0.5 ? 3 + 16 * curve(T.hf) / 2.1 : 0.15) * (L.idx ? 0.8 : 1) * dayFactor(T.dow);
        if (S.people.length < 150 && R() < lam / 60 * dt) spawnPasser(L.idx);
      });
    }
    for (var k = 0; k < S.people.length; k++) {
      var p = S.people[k], px = p.x, py = p.y;
      if (p.kind === 'visitor') visitor(p, dt);
      else if (p.kind === 'child') child(p, dt);
      else if (p.kind === 'cleaner') cleaner(p, dt);
      else if (move(p, dt)) p.dead = true;
      if (p.y !== py) checkLine(p, px, py);
    }
    var j = 0;
    for (var m = 0; m < S.people.length; m++) if (!S.people[m].dead) S.people[j++] = S.people[m];
    S.people.length = j;
    dispatch();
    for (var q = 0; q < S.devices.length; q++) {
      var d = S.devices[q];
      if (S.t >= d.next) { uplink(d, 'periodic'); d.next += d.interval * 1000 + (R() - 0.5) * 1500; }
    }
  }

  function advance(simSeconds) {
    var n = Math.max(1, Math.ceil(simSeconds / 0.25)), dt = simSeconds / n;
    for (var i = 0; i < n; i++) stepOnce(dt);
  }

  function init(opts) {
    R = mulberry32(opts.seed || 20261127);
    S.levels = World.buildLevels(opts.layout);
    S.washrooms = [];
    S.levels.forEach(function (L) { L.washrooms.forEach(function (w) { S.washrooms.push(w); }); });
    S.washrooms.forEach(function (w) {
      w.env = { nh3b: w.gender === 'M' ? 0.6 : 0.4, h2sb: 0.004, nh3: 0, h2s: 0, soil: R() * 20, rhBoost: 0, cleaning: false, inside: 0 };
      w.env.nh3 = w.env.nh3b; w.env.h2s = w.env.h2sb;
      w.dispensers = w.cubicles.map(function () { return { len: C.rollLengthM * (0.3 + R() * 0.7) }; });
      w.queueList = []; w.wetSign = null;
    });
    makeDevices();
    makeCleaners();
    Platform.init();

    var start = opts.startT, open = mytMidnight(start) + C.mallOpen * HOUR_MS;
    S.live = !!opts.live;
    var t0 = start > open && !S.live ? open : start;
    S.t = t0; S.startT = start;
    Platform.day = tod(t0).day;
    seedDevices(t0);
    S.ff = true;
    var t1 = performance.now();
    while (S.t < start) stepOnce(Math.min(1, (start - S.t) / 1000));
    S.ff = false;
    S.ffMs = performance.now() - t1;
  }

  window.Sim = { S: S, Platform: Platform, init: init, spawnVisitor: spawnVisitor, sendCleaner: sendCleaner, advance: advance, tod: tod, mytMidnight: mytMidnight, curve: curve, wsMeasure: wsMeasure };
})();
