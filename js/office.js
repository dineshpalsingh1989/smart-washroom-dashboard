/* Facility operations room ("Data centre"): staff at desks, a supervisor walking, and a video wall of live
 * monitoring screens drawn from Platform data. Clicking a screen asks the UI to pop up that screen's full panel. */
(function () {
  'use strict';
  var K = 0.5, ZF = 0.95, WALL = 3.4, RW = 16, RD = 9.2; // room metres
  var C = World.CONFIG, Pf = Sim.Platform;
  var O = { cv: null, g: null, w: 0, h: 0, dpr: 1, S: 50, OX: 0, OY: 0, hits: [], hover: null, alertUntil: 0, people: [], last: 0, sceneCv: null };
  var WR_HEX = World.WR_HEX;
  var STATUS = { Open: '#ff8a8a', Dispatched: '#ffd27a', 'In progress': '#7fdcff', Resolved: '#7ee08f' };

  function X(x) { return O.OX + x * O.S; }
  function Y(y, z) { return O.OY + (y * K - (z || 0) * ZF) * O.S; }
  function face(x0, x1, y, z0, z1, fill) { var g = O.g, t = Y(y, z1); g.fillStyle = fill; g.fillRect(X(x0), t, (x1 - x0) * O.S, Y(y, z0) - t); }
  function topf(x0, x1, y0, y1, z, fill) { var g = O.g, t = Y(y0, z); g.fillStyle = fill; g.fillRect(X(x0), t, (x1 - x0) * O.S, Y(y1, z) - t); }
  function ell(x, y, rx, ry, fill) { var g = O.g; g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, 6.2832); g.fillStyle = fill; g.fill(); }
  function rr(x, y, w, h, r) { var g = O.g; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function font(px, wt, mono) { O.g.font = (wt || 400) + ' ' + Math.max(7, px) + 'px ' + (mono ? 'Consolas, "Cascadia Mono", monospace' : '"Segoe UI", system-ui, sans-serif'); }

  // video wall layout on the back wall (x metres, z metres) → which panel each screen opens
  var WALLSCREENS = [
    { key: 'wr', title: 'WASHROOM STATUS', x0: 0.5, x1: 3.75, z0: 2.36, z1: 3.16 },
    { key: 'nh3', title: 'NH₃ · GS301 ODOUR', x0: 0.5, x1: 3.75, z0: 1.5, z1: 2.3 },
    { key: 'foot', title: 'FOOTFALL · VS350', x0: 0.5, x1: 3.75, z0: 0.64, z1: 1.44 },
    { key: 'live', title: 'LIVE FLOOR', x0: 3.95, x1: 12.05, z0: 1.3, z1: 3.16 },
    { key: 'kpi', title: 'KEY INDICATORS', x0: 3.95, x1: 12.05, z0: 0.64, z1: 1.22 },
    { key: 'net', title: 'LoRaWAN UPLINKS · GW-01', x0: 12.25, x1: 15.5, z0: 1.5, z1: 3.16 },
    { key: 'wo', title: 'ALERTS & WORK ORDERS', x0: 12.25, x1: 15.5, z0: 0.64, z1: 1.44 }
  ];
  var DESKS = [
    { cx: 3.2, y0: 2.75, mon: ['net', 'wr', 'kpi'] }, { cx: 8.0, y0: 2.75, mon: ['foot', 'live', 'nh3'] }, { cx: 12.8, y0: 2.75, mon: ['wo', 'net', 'kpi'] },
    { cx: 5.6, y0: 5.1, mon: ['kpi', 'wo'] }, { cx: 10.4, y0: 5.1, mon: ['nh3', 'foot'] }
  ];

  // ---------- people ----------
  function mul(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function staff(R, g, i) {
    var L = World.makeLook(R, g, 'adult');
    L.bag = null; L.phone = false; L.elderly = false; L.cap = null; L.songkok = false;
    L.top = ['#f2f4f6', '#cfe0f2', '#2d4a6b', '#e9e4da', '#3b4a5c', '#dfe9e2'][i % 6]; L.outfit = g === 'M' ? 'shirt' : (L.hijab ? 'tunic' : 'blouse');
    L.bottom = '#23272e'; L.bottomStyle = g === 'F' && L.hijab ? 'longskirt' : 'pants'; L.sleeves = 'long';
    return L;
  }
  function person(L, x, y, face) { return { id: 900 + O.people.length, kind: 'staff', look: L, x: x, y: y, face: face, moving: false, phase: 0, act: 'idle', v: 0 }; }

  function initPeople() {
    var R = mul(777), gs = ['F', 'M', 'F', 'M', 'F'];
    DESKS.forEach(function (d, i) { var p = person(staff(R, gs[i], i), d.cx + (i % 2 ? 0.25 : -0.2), d.y0 + 1.3, 'N'); p.seated = true; p.act = 'wash'; O.people.push(p); });
    var sup = person(staff(R, 'M', 2), 1.6, 4.75, 'E'); sup.look.top = '#1f2f45'; sup.role = 'sup';
    sup.route = [[1.6, 4.75, 0], [14.4, 4.75, 3], [14.4, 7.3, 0], [8.0, 7.3, 2], [8.0, 2.2, 6], [3.2, 2.2, 4], [1.6, 7.3, 0]]; sup.ri = 0; sup.wait = 2;
    O.people.push(sup);
    var walker = person(staff(R, 'F', 4), 17, 8.4, 'W'); walker.role = 'coffee'; walker.route = [[17, 8.4, 25], [2.4, 8.2, 18], [17, 8.4, 0]]; walker.ri = 0; walker.wait = 8;
    O.people.push(walker);
  }

  function walk(p, dt) {
    if (!p.route) return;
    if (p.wait > 0) { p.wait -= dt; p.moving = false; if (p.role === 'sup' && p.ri === 5) p.face = 'N'; return; }
    var t = p.route[p.ri], dx = t[0] - p.x, dy = t[1] - p.y, d = Math.hypot(dx, dy), step = 1.1 * dt;
    if (d <= step) { p.x = t[0]; p.y = t[1]; p.wait = t[2]; p.ri = (p.ri + 1) % p.route.length; p.moving = false; if (Math.abs(dy) >= Math.abs(dx)) p.face = 'N'; return; }
    p.x += dx / d * step; p.y += dy / d * step; p.moving = true; p.phase += step / 0.7 * Math.PI;
    p.face = Math.abs(dx) > Math.abs(dy) * 0.9 ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
  }

  // ---------- screen contents (all from Platform, i.e. decoded uplinks) ----------
  function screen(sc, x, y, w, h, now, mini) {
    var g = O.g;
    g.fillStyle = '#07101a'; g.fillRect(x, y, w, h);
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    var hh = mini ? 0 : Math.max(12, Math.min(20, h * 0.16));
    if (!mini) {
      g.fillStyle = '#0d1a28'; g.fillRect(x, y, w, hh);
      font(hh * 0.62, 700); g.fillStyle = '#9fc6e6'; g.textBaseline = 'middle'; g.fillText(sc.title, x + 6, y + hh / 2);
      ell(x + w - 10, y + hh / 2, 3, 3, Math.floor(now / 600) % 2 ? '#0aac23' : '#16d43a');
    }
    var cx = x + 4, cy = y + hh + 3, cw = w - 8, ch = h - hh - 6;
    CONTENT[sc.key](cx, cy, cw, ch, now, mini);
    // glass sheen
    var gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, 'rgba(255,255,255,0.05)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.restore();
    if (!mini && O.hover === sc.key) { g.strokeStyle = '#35c6f4'; g.lineWidth = 2; g.strokeRect(x - 1, y - 1, w + 2, h + 2); }
  }

  function wrs() { return Sim.S.washrooms.map(function (w) { return Pf.wr[w.id]; }); }
  var CONTENT = {
    wr: function (x, y, w, h, now, mini) {
      var g = O.g, W = wrs(), tw = w / Math.max(4, W.length), fh = Math.min(h, tw * 1.3); // any number of washrooms
      W.forEach(function (r, i) {
        var tx = x + i * tw + 2, th = C.thresholds, inside = Math.max(0, r.todayIn - r.todayOut);
        var bad = r.nh3 >= th.nh3 || r.h2s >= th.h2s, low = Object.keys(r.tissue).some(function (k) { return r.tissue[k] < th.tissueLow; });
        var col = r.w.wetSign ? '#35c6f4' : bad ? '#dc3c3d' : low ? '#fbb315' : '#0aac23';
        g.fillStyle = '#0e1b2a'; g.fillRect(tx, y, tw - 4, h);
        g.fillStyle = col; g.fillRect(tx, y, tw - 4, 3);
        if (mini) return;
        g.textBaseline = 'top'; font(fh * 0.2, 700); g.fillStyle = '#e3ebf5'; g.fillText(r.w.id, tx + 4, y + 6);
        font(fh * 0.34, 700); g.fillText(inside, tx + 4, y + h * 0.33);
        font(fh * 0.15); g.fillStyle = '#8fa1b5'; g.fillText('inside · NH₃ ' + (r.nh3 == null ? '–' : r.nh3.toFixed(1)), tx + 4, y + h * 0.75);
      });
    },
    nh3: function (x, y, w, h, now, mini) {
      var g = O.g, mid = Sim.mytMidnight(Sim.S.t), t0 = mid + C.mallOpen * 3600e3, t1 = mid + (C.mallClose + 0.5) * 3600e3, max = 7;
      var py = function (v) { return y + h - Math.min(v, max) / max * h; };
      g.strokeStyle = '#dc3c3d'; g.setLineDash([4, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(x, py(C.thresholds.nh3)); g.lineTo(x + w, py(C.thresholds.nh3)); g.stroke(); g.setLineDash([]);
      wrs().forEach(function (r) {
        g.strokeStyle = WR_HEX[r.w.id]; g.lineWidth = mini ? 1 : 1.6; g.beginPath();
        r.nh3Series.forEach(function (p, i) { var px = x + (p[0] - t0) / (t1 - t0) * w; if (i) g.lineTo(px, py(p[1])); else g.moveTo(px, py(p[1])); });
        g.stroke();
      });
    },
    foot: function (x, y, w, h) {
      var g = O.g, hrs = [], max = 10;
      for (var hh = C.mallOpen; hh <= C.mallClose; hh++) { var m = 0, f = 0; wrs().forEach(function (r) { if (r.w.gender === 'M') m += r.hourIn[hh]; else if (r.w.gender === 'F') f += r.hourIn[hh]; }); hrs.push([m, f]); max = Math.max(max, m, f); }
      var gw = w / hrs.length, bw = Math.max(1, gw / 2 - 2);
      hrs.forEach(function (v, i) {
        var bx = x + i * gw + 1;
        g.fillStyle = '#338ced'; g.fillRect(bx, y + h - v[0] / max * h, bw, v[0] / max * h);
        g.fillStyle = '#e24d8b'; g.fillRect(bx + bw + 1, y + h - v[1] / max * h, bw, v[1] / max * h);
      });
    },
    live: function (x, y, w, h, now, mini) {
      var g = O.g, src = O.sceneCv;
      if (src && src.width > 10) {
        var sw = src.width, sh = src.height, s = Math.min(w / sw, h / sh), dw = sw * s, dh = sh * s;
        g.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      }
      if (mini) return;
      font(10, 700); g.textBaseline = 'top'; ell(x + 8, y + 9, 3.5, 3.5, Math.floor(now / 700) % 2 ? '#e0393b' : '#7a1d1e');
      g.fillStyle = '#ffd0d0'; g.fillText('DIGITAL TWIN FEED', x + 16, y + 4);
    },
    kpi: function (x, y, w, h, now, mini) {
      var g = O.g, W = wrs(), th = C.thresholds, open = Pf.orders.filter(function (o) { return o.status !== 'Resolved'; }).length;
      var inside = 0, vis = 0, worst = 0, low = 0;
      W.forEach(function (r) { vis += r.todayIn; inside += Math.max(0, r.todayIn - r.todayOut); worst = Math.max(worst, r.nh3 || 0); Object.keys(r.tissue).forEach(function (k) { if (r.tissue[k] < th.tissueLow) low++; }); });
      var devs = Sim.S.devices.filter(function (d) { return !Sim.S.live || d.mapped; });
      var online = devs.filter(function (d) { return Sim.S.t - Pf.dev[d.id].lastSeen < d.interval * 2500; }).length;
      var items = [['VISITORS TODAY', vis.toLocaleString('en-MY'), '#e3ebf5'], ['INSIDE NOW', inside, '#e3ebf5'], ['WORST NH₃ ppm', worst.toFixed(2), worst >= th.nh3 ? '#ff6b6b' : worst >= th.nh3 * 0.75 ? '#fbb315' : '#53c556'],
        ['TISSUE < ' + th.tissueLow + '%', low + '/' + devs.filter(function (d) { return d.model === 'WS201'; }).length, low ? '#fbb315' : '#53c556'], ['OPEN ORDERS', open, open ? '#ffd27a' : '#53c556'], ['SENSORS ONLINE', online + '/' + devs.length, '#53c556'], ['UPLINKS/MIN', Pf.upTimes.length, '#7fdcff']];
      var iw = w / items.length;
      items.forEach(function (it, i) {
        var ix = x + i * iw;
        if (i) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(ix, y + 3, 1, h - 6); }
        if (mini) { g.fillStyle = it[2]; g.fillRect(ix + 3, y + h * 0.4, iw * 0.5, h * 0.25); return; }
        g.textBaseline = 'top'; font(h * 0.2, 600); g.fillStyle = '#8fa1b5'; g.fillText(it[0], ix + 8, y + 2);
        font(h * 0.46, 700); g.fillStyle = it[2]; g.fillText(it[1], ix + 8, y + h * 0.36);
      });
    },
    net: function (x, y, w, h, now, mini) {
      var g = O.g, lh = mini ? 4 : Math.max(10, h / 11), n = Math.floor(h / lh), log = Pf.log.slice(-n).reverse();
      log.forEach(function (u, i) {
        var ly = y + i * lh, col = u.dev.model === 'VS350' ? '#7fdcff' : u.dev.model === 'GS301' ? '#7ee08f' : '#ffd27a';
        if (mini) { g.fillStyle = col; g.fillRect(x, ly, w * (0.4 + (u.seq % 5) / 10), 2); return; }
        var d = new Date(u.t + C.tz * 3600e3);
        font(lh * 0.72, 400, true); g.textBaseline = 'top';
        g.fillStyle = '#6a7c91'; g.fillText(pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()), x, ly);
        g.fillStyle = col; g.fillText(u.dev.id.slice(-3) + ' ' + u.dev.model, x + lh * 4.6, ly);
        g.fillStyle = '#c9d6e3'; g.fillText(u.hex.replace(/(..)/g, '$1 '), x + lh * 9.4, ly);
      });
    },
    wo: function (x, y, w, h, now, mini) {
      var g = O.g, lh = mini ? 5 : Math.max(11, h / 5), list = Pf.orders.slice(0, Math.floor(h / lh));
      list.forEach(function (o, i) {
        var ly = y + i * lh, col = STATUS[o.status];
        ell(x + 5, ly + lh / 2, mini ? 1.5 : 3.5, mini ? 1.5 : 3.5, col);
        if (mini) { g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x + 10, ly + lh / 2 - 1, w * 0.6, 2); return; }
        font(lh * 0.58, 600); g.textBaseline = 'middle'; g.fillStyle = '#e3ebf5';
        g.fillText(({ ODOUR: 'Odour high', TISSUE: 'Tissue low', USAGE: 'Usage clean' })[o.type] + ' · ' + o.wr.id, x + 14, ly + lh / 2);
        g.fillStyle = col; g.textAlign = 'right'; g.fillText(o.status + (o.cleaner ? ' · ' + o.cleaner.split(' ')[0] : ''), x + w - 2, ly + lh / 2); g.textAlign = 'left';
      });
    }
  };

  // ---------- room ----------
  function drawRoom(now) {
    var g = O.g, S = O.S;
    // floor: carpet tiles
    topf(-0.4, RW + 0.4, 0, RD, 0, '#262d39');
    g.strokeStyle = 'rgba(255,255,255,0.035)'; g.lineWidth = 1;
    for (var tx = 0; tx <= RW; tx += 0.6) { g.beginPath(); g.moveTo(X(tx), Y(0)); g.lineTo(X(tx), Y(RD)); g.stroke(); }
    for (var ty = 0; ty <= RD; ty += 0.6) { g.beginPath(); g.moveTo(X(-0.4), Y(ty)); g.lineTo(X(RW + 0.4), Y(ty)); g.stroke(); }
    // back wall + video wall bezel
    face(-0.4, RW + 0.4, 0, 0, WALL, '#131a24');
    for (var ax = 0; ax < RW; ax += 1.0) face(ax, ax + 0.02, 0, 0, WALL, 'rgba(255,255,255,0.025)');
    face(0.35, 15.65, 0.02, 0.5, 3.28, '#04070b');
    // glow of the wall on the floor
    var gl = g.createLinearGradient(0, Y(0), 0, Y(4.5)); gl.addColorStop(0, 'rgba(53,150,220,0.18)'); gl.addColorStop(1, 'rgba(53,150,220,0)');
    g.fillStyle = gl; g.fillRect(X(-0.4), Y(0), (RW + 0.8) * S, Y(4.5) - Y(0));
    // signage strip + clock + alert beacon
    var T = Sim.tod(Sim.S.t);
    font(0.11 * S, 700); g.textBaseline = 'middle'; g.fillStyle = '#7f95ad';
    g.fillText('FACILITY OPERATIONS CENTRE  ·  SMART WASHROOM MONITORING', X(0.5), Y(0.02, 3.34));
    var ck = pad(T.h) + ':' + pad(T.m) + ':' + pad(T.s);
    font(0.14 * S, 700, true); g.textAlign = 'right'; g.fillStyle = '#ff5a4f'; g.fillText(ck + ' MYT', X(15.5), Y(0.02, 3.34)); g.textAlign = 'left';
    var alert = now < O.alertUntil, blink = alert && Math.floor(now / 250) % 2;
    ell(X(8), Y(0.05, 3.36), 0.12 * S, 0.06 * S, blink ? '#ff3b3b' : alert ? '#7a1d1e' : '#3a2224');
    if (blink) { var rg = g.createRadialGradient(X(8), Y(0.05, 3.36), 0, X(8), Y(0.05, 3.36), 1.6 * S); rg.addColorStop(0, 'rgba(255,60,60,0.35)'); rg.addColorStop(1, 'rgba(255,60,60,0)'); g.fillStyle = rg; g.fillRect(X(6.4), Y(0.05, 3.36) - 1.6 * S, 3.2 * S, 3.2 * S); }
    // video wall screens
    O.hits = [];
    WALLSCREENS.forEach(function (sc) {
      var x = X(sc.x0), y = Y(0.03, sc.z1), w = (sc.x1 - sc.x0) * S, h = Y(0.03, sc.z0) - y;
      screen(sc, x, y, w, h, now, false);
      O.hits.push({ key: sc.key, x: x, y: y, w: w, h: h, title: sc.title });
    });
    // coffee counter (front-left)
    face(0.2, 2.0, 8.35, 0, 0.95, '#4a3b2e'); topf(0.2, 2.0, 7.7, 8.35, 0.95, '#6b5643');
    face(0.4, 0.75, 7.95, 0.95, 1.4, '#22262c'); ell(X(1.2), Y(8.0, 0.97), 0.08 * S, 0.04 * S, '#f3f0e8');
    // plants
    [[15.4, 8.3], [0.6, 4.6]].forEach(function (p) { face(p[0] - 0.25, p[0] + 0.25, p[1] + 0.25, 0, 0.5, '#2f353d'); for (var k = 0; k < 7; k++) ell(X(p[0] - 0.22 + k * 0.075), Y(p[1], 0.75 + ((k * 37) % 10) / 22), 0.11 * S, 0.2 * S, k % 2 ? '#3f7a45' : '#4f9156'); });
  }

  function drawDesk(d, now) {
    var g = O.g, S = O.S, x0 = d.cx - 1.2, x1 = d.cx + 1.2, y0 = d.y0, y1 = d.y0 + 0.75;
    // monitors (screens face the operator and us)
    var n = d.mon.length, mw = 0.62, gap = 0.06, start = d.cx - (n * mw + (n - 1) * gap) / 2;
    d.mon.forEach(function (key, i) {
      var mx0 = start + i * (mw + gap);
      face(mx0 + mw / 2 - 0.03, mx0 + mw / 2 + 0.03, y0 + 0.2, 0.75, 0.86, '#1b1f25');
      var x = X(mx0), y = Y(y0 + 0.18, 1.24), w = mw * S, h = Y(y0 + 0.18, 0.86) - y;
      g.fillStyle = '#16191e'; rr(x - 2, y - 2, w + 4, h + 4, 2); g.fill();
      var sc = WALLSCREENS.filter(function (s) { return s.key === key; })[0];
      screen(sc, x, y, w, h, now, true);
      O.hits.push({ key: key, x: x, y: y, w: w, h: h, title: sc.title });
      if (O.hover === key) { g.strokeStyle = '#35c6f4'; g.lineWidth = 1.5; g.strokeRect(x - 1, y - 1, w + 2, h + 2); }
    });
    topf(x0, x1, y0, y1, 0.74, '#3b4452');
    face(x0, x1, y1, 0, 0.74, '#252b34');
    face(x0, x1, y1, 0.7, 0.74, '#4a5566');
    // keyboard + phone
    topf(d.cx - 0.25, d.cx + 0.25, y1 - 0.28, y1 - 0.12, 0.75, '#1a1e24');
  }

  function drawChair(p) {
    var S = O.S, cy = p.y + 0.14;
    ell(X(p.x), Y(cy + 0.05), 0.3 * S, 0.12 * S, 'rgba(0,0,0,0.3)');
    face(p.x - 0.03, p.x + 0.03, cy, 0.05, 0.45, '#15181d');
    face(p.x - 0.2, p.x + 0.2, cy, 0.5, 0.88, '#1d232b');
    face(p.x - 0.2, p.x + 0.2, cy, 0.82, 0.88, '#2a323d');
    face(p.x - 0.22, p.x + 0.22, cy - 0.12, 0.44, 0.5, '#20262e');
  }

  function drawSeated(p, now) {
    var g = O.g, S2 = O.S * ZF / 0.78, h = p.look.h, sx = X(p.x), sy = Y(p.y);
    var shift = (0.5 * h - 0.48) * ZF * O.S;
    g.save(); g.beginPath(); g.rect(0, 0, O.w, Y(p.y, 0.45)); g.clip();
    Render.drawPerson(g, p, sx, sy + shift, S2, now);
    g.restore();
    drawChair(p);
  }

  function frame(now) {
    if (!O.g) return;
    var dt = Math.min(0.1, (now - (O.last || now)) / 1000); O.last = now;
    O.people.forEach(function (p) { walk(p, dt); });
    var g = O.g;
    g.setTransform(O.dpr, 0, 0, O.dpr, 0, 0);
    g.fillStyle = '#0a0f15'; g.fillRect(0, 0, O.w, O.h);
    drawRoom(now);
    var items = [];
    DESKS.forEach(function (d) { items.push({ y: d.y0 + 0.75, f: function () { drawDesk(d, now); } }); });
    O.people.forEach(function (p) { items.push({ y: p.y + (p.seated ? 0.2 : 0), p: p }); });
    items.sort(function (a, b) { return a.y - b.y; });
    items.forEach(function (it) {
      if (it.f) return it.f();
      var p = it.p;
      if (p.seated) drawSeated(p, now);
      else Render.drawPerson(g, p, X(p.x), Y(p.y), O.S * ZF / 0.78, now);
    });
    drawTalk(now);
    // hover label
    var hv = O.hits.filter(function (h) { return h.key === O.hover; })[0];
    if (hv) {
      var txt = 'Click to open · ' + hv.title; font(13, 650); var tw = g.measureText(txt).width + 18, lx = Math.min(O.w - tw - 6, O.mx + 14), ly = Math.min(O.h - 30, O.my + 16);
      g.fillStyle = 'rgba(9,14,20,0.95)'; rr(lx, ly, tw, 26, 6); g.fill(); g.strokeStyle = '#2a3a4b'; g.stroke();
      g.fillStyle = '#e3ebf5'; g.textBaseline = 'middle'; g.fillText(txt, lx + 9, ly + 13);
    }
  }

  // ---------- live mode: each desk is a washroom agent, the walking supervisor is the manager ----------
  var STATE_COL = { ok: '#53c556', attention: '#ff6b6b', cleaning: '#fbb315', verifying: '#35c6f4' };
  function wrap(text, maxW, lines) {
    var words = String(text).split(' '), out = [''], g = O.g;
    words.forEach(function (w) { var t = out[out.length - 1] ? out[out.length - 1] + ' ' + w : w; if (g.measureText(t).width > maxW && out[out.length - 1]) out.push(w); else out[out.length - 1] = t; });
    if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, '') + ' …'; }
    return out;
  }
  function bubble(x, yHead, tag, text, col, key, title) {
    var g = O.g, fs = Math.max(10, Math.min(14, O.S * 0.2)), maxW = Math.max(120, O.S * 2.9);
    font(fs, 400); var lines = wrap(text, maxW, 2);
    font(fs, 700); var w = Math.max(g.measureText(tag).width, Math.max.apply(null, lines.map(function (l) { font(fs, 400); return g.measureText(l).width; }))) + 20;
    var h = fs * 1.35 * (lines.length + 1) + 10, bx = Math.max(4, Math.min(O.w - w - 4, x - w / 2)), by = yHead - h - 12;
    g.fillStyle = 'rgba(9,14,20,0.93)'; rr(bx, by, w, h, 7); g.fill();
    g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
    g.beginPath(); g.moveTo(x - 6, by + h); g.lineTo(x, by + h + 9); g.lineTo(x + 6, by + h); g.closePath(); g.fillStyle = col; g.fill();
    g.textBaseline = 'middle'; g.textAlign = 'left';
    font(fs, 700); g.fillStyle = col; g.fillText(tag, bx + 10, by + 5 + fs * 0.68);
    font(fs, 400); g.fillStyle = '#e3ebf5';
    lines.forEach(function (l, i) { g.fillText(l, bx + 10, by + 5 + fs * 0.68 + fs * 1.35 * (i + 1)); });
    O.hits.push({ key: key, x: bx, y: by, w: w, h: h, title: title });
  }
  function drawTalk(now) {
    var A = O.agents;
    if (!A) return;
    var seated = O.people.filter(function (p) { return p.seated; }), page = Math.floor(now / 8000);
    seated.forEach(function (p, i) {
      if (!A.list.length) return;
      // more agents than desks: desks take turns (every 8 s)
      var a = A.list[(i + seated.length * page) % A.list.length];
      if (i >= A.list.length) return;
      bubble(X(p.x), Y(p.y, 1.32), 'Agent ' + a.id + ' · ' + a.state.toUpperCase(), a.state === 'ok' && a.insight ? a.insight : a.doing, STATE_COL[a.state] || '#93a4b8', 'url:/', 'Agent ' + a.id + ' · open the agents page');
    });
    // the walking supervisor is the manager; his reports to you are pinned on the board at the front
    var sup = O.people.filter(function (p) { return p.role === 'sup'; })[0], g = O.g, fs = Math.max(10, Math.min(14, O.S * 0.2));
    if (sup) {
      font(fs, 700); var tw = g.measureText('Manager').width + 14, mx = X(sup.x) - tw / 2, my = Y(sup.y, sup.look.h + 0.15) - fs * 1.6;
      g.fillStyle = '#c9a7ff'; rr(mx, my, tw, fs * 1.5, fs * 0.75); g.fill();
      g.fillStyle = '#1a1030'; g.textBaseline = 'middle'; g.fillText('Manager', mx + 7, my + fs * 0.75);
    }
    var bx = X(10.6), bw = X(15.9) - bx, rows = (A.reports || []).slice(0, 4), lh = fs * 1.45, bh = lh * (rows.length + 1) + 12, by = Y(8.95) - bh;
    g.fillStyle = 'rgba(9,14,20,0.94)'; rr(bx, by, bw, bh, 8); g.fill(); g.strokeStyle = '#c9a7ff'; g.lineWidth = 1.5; g.stroke();
    font(fs, 700); g.fillStyle = '#c9a7ff'; g.textBaseline = 'middle'; g.fillText('Manager → you', bx + 10, by + 6 + lh / 2);
    font(fs, 400);
    if (!rows.length) { g.fillStyle = '#93a4b8'; g.fillText('All quiet. No reports yet.', bx + 10, by + 6 + lh * 1.5); }
    rows.forEach(function (r, i) {
      var T = Sim.tod(r.t), line = (T.h < 10 ? '0' : '') + T.h + ':' + (T.m < 10 ? '0' : '') + T.m + '  ' + r.text;
      g.fillStyle = r.kind === 'done' ? '#7ee08f' : r.kind === 'escalation' ? '#ff8a8a' : r.kind === 'health' ? '#ffd27a' : '#e3ebf5';
      g.fillText(wrap(line, bw - 20, 1)[0], bx + 10, by + 6 + lh * (i + 1.5));
    });
    O.hits.push({ key: 'url:/', x: bx, y: by, w: bw, h: bh, title: 'Manager reports · open the agents page' });
  }

  function resize() {
    var r = O.cv.getBoundingClientRect();
    O.dpr = Math.min(2, window.devicePixelRatio || 1);
    O.w = Math.max(200, Math.floor(r.width)); O.h = Math.max(160, Math.floor(r.height));
    O.cv.width = O.w * O.dpr; O.cv.height = O.h * O.dpr;
    var unitH = WALL * ZF + RD * K + 0.3;
    O.S = Math.min((O.w - 16) / (RW + 0.8), (O.h - 12) / unitH);
    O.OX = (O.w - RW * O.S) / 2; O.OY = (O.h - unitH * O.S) / 2 + (WALL * ZF + 0.15) * O.S;
    frame(performance.now());
  }

  function pick(x, y) { var h = O.hits.filter(function (h) { return x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h; }); return h.length ? h[h.length - 1].key : null; }

  window.Office = {
    init: function (cv, sceneCv, onOpen) {
      O.cv = cv; O.g = cv.getContext('2d'); O.sceneCv = sceneCv; initPeople();
      resize(); new ResizeObserver(resize).observe(cv);
      cv.addEventListener('mousemove', function (e) { var r = cv.getBoundingClientRect(); O.mx = e.clientX - r.left; O.my = e.clientY - r.top; O.hover = pick(O.mx, O.my); cv.style.cursor = O.hover ? 'pointer' : 'default'; });
      cv.addEventListener('mouseleave', function () { O.hover = null; });
      cv.addEventListener('click', function (e) { var r = cv.getBoundingClientRect(), k = pick(e.clientX - r.left, e.clientY - r.top); if (k && k.indexOf('url:') === 0) window.open(k.slice(4), 'washroom-agents'); else if (k) onOpen(k); });
    },
    frame: frame,
    alert: function () { O.alertUntil = performance.now() + 6000; },
    // live mode: agents = box agent statuses, report = latest manager report
    setAgents: function (list, reports) { O.agents = { list: list, reports: reports }; }
  };
})();
