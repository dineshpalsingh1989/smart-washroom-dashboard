/* 2.5D cutaway renderer (oblique projection: x right, y toward viewer, z up). Walls are cut at waist height
 * except the back wall and the full-height cubicle fronts, like an architectural dollhouse view. */
(function () {
  'use strict';
  var K = 0.58, ZF = 0.78, WALL = 2.8, CUT = 0.9;
  var Sim = window.Sim, C = World.CONFIG;

  var RD = { cv: null, g: null, dpr: 1, w: 0, h: 0, view: 'ALL', cams: [], bg: null, fac: null, front: null, hits: [], hover: null, dirty: true };

  // ---------- helpers ----------
  function cam(c) { return c; }
  function X(c, x) { return c.OX + x * c.S; }
  function Y(c, y, z) { return c.OY + (y * K - (z || 0) * ZF) * c.S; }
  function face(g, c, x0, x1, y, z0, z1, fill) { g.fillStyle = fill; var a = X(c, x0), t = Y(c, y, z1); g.fillRect(a, t, X(c, x1) - a, Y(c, y, z0) - t); }
  function top(g, c, x0, x1, y0, y1, z, fill) { g.fillStyle = fill; var a = X(c, x0), t = Y(c, y0, z); g.fillRect(a, t, X(c, x1) - a, Y(c, y1, z) - t); }
  function ell(g, x, y, rx, ry, fill) { g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, 6.2832); g.fillStyle = fill; g.fill(); }
  function rr(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16), r = n >> 16, gg = n >> 8 & 255, b = n & 255;
    r = Math.round(Math.min(255, r * f)); gg = Math.round(Math.min(255, gg * f)); b = Math.round(Math.min(255, b * f));
    return '#' + ((1 << 24) | (r << 16) | (gg << 8) | b).toString(16).slice(1);
  }
  function hashf(i) { var x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  // ---------- layout ----------
  function levelsInView() { // 'ALL' = every level, highest on top; 'L3' = just that level
    var L = Sim.S.levels, one = L.filter(function (l) { return l.short === RD.view; })[0];
    return one ? [one.idx] : L.map(function (l) { return l.idx; }).reverse();
  }
  function layout() {
    var lv = levelsInView(), n = lv.length, pad = 6, gap = n > 1 ? 14 : 0;
    var unitH = WALL * ZF + 9.62 * K + 0.55, unitW = World.LEVEL_W + 0.6; // metres incl. label row and margins
    var Sstack = Math.min((RD.w - 2 * pad) / unitW, (RD.h - 2 * pad - gap * (n - 1)) / (n * unitH));
    var Sside = Math.min((RD.w - 2 * pad - gap * (n - 1)) / (n * unitW), (RD.h - 2 * pad) / unitH);
    var side = n > 1 && Sside > Sstack, S = side ? Sside : Sstack; // pick the arrangement with bigger people
    var levelPx = unitH * S, levelW = unitW * S;
    var totalH = side ? levelPx : n * levelPx + gap * (n - 1), totalW = side ? n * levelW + gap * (n - 1) : levelW;
    var top0 = (RD.h - totalH) / 2, left0 = (RD.w - totalW) / 2;
    RD.cams = (side ? lv.slice().reverse() : lv).map(function (li, k) {
      var topY = top0 + (side ? 0 : k * (levelPx + gap)), leftX = left0 + (side ? k * (levelW + gap) : 0);
      return { lv: li, S: S, OX: leftX + 0.3 * S, OY: topY + (0.55 + WALL * ZF) * S, top: topY, bottom: topY + levelPx };
    });
  }

  function makeLayer() { var c = document.createElement('canvas'); c.width = RD.w * RD.dpr; c.height = RD.h * RD.dpr; var g = c.getContext('2d'); g.setTransform(RD.dpr, 0, 0, RD.dpr, 0, 0); return { c: c, g: g }; }

  var woodPat = null;
  function wood(g) {
    if (!woodPat) {
      var c = document.createElement('canvas'); c.width = 64; c.height = 64; var x = c.getContext('2d');
      x.fillStyle = '#d6b88c'; x.fillRect(0, 0, 64, 64);
      for (var i = 0; i < 40; i++) { x.fillStyle = 'rgba(120,85,45,' + (0.03 + hashf(i) * 0.06) + ')'; x.fillRect(hashf(i + 9) * 64, 0, 0.6 + hashf(i + 3) * 1.4, 64); }
      woodPat = c;
    }
    return g.createPattern(woodPat, 'repeat');
  }

  // ---------- static background ----------
  function drawBg(g, c) {
    var L = Sim.S.levels[c.lv], S = c.S, W = World.LEVEL_W;
    // mall corridor (polished stone)
    var y0 = Y(c, 6.0, 0), y1 = Y(c, 9.45, 0);
    var gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, '#e9e2d5'); gr.addColorStop(1, '#ddd4c4');
    g.fillStyle = gr; g.fillRect(X(c, -0.6), y0, (W + 1.2) * S, y1 - y0);
    g.strokeStyle = 'rgba(160,145,120,0.25)'; g.lineWidth = 1;
    for (var tx = -0.6; tx < W + 0.6; tx += 1.2) { g.beginPath(); g.moveTo(X(c, tx), y0); g.lineTo(X(c, tx), y1); g.stroke(); }
    for (var ty = 6.0; ty < 9.4; ty += 1.2) { g.beginPath(); g.moveTo(X(c, -0.6), Y(c, ty)); g.lineTo(X(c, W + 0.6), Y(c, ty)); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(X(c, -0.6), Y(c, 7.4), (W + 1.2) * S, 0.5 * K * S); // sheen
    // slab edge / atrium void below balustrade
    g.fillStyle = '#5a5f66'; g.fillRect(X(c, -0.6), y1, (W + 1.2) * S, 0.12 * S);

    // back wall: continuous face across the level's washrooms (a level with fewer washrooms is shorter)
    var BW = L.used || W;
    face(g, c, 0.15, BW - 0.15, 0, 0, WALL, '#d4ccbe');
    g.strokeStyle = 'rgba(120,110,95,0.22)';
    for (var wx = 0.15; wx < BW; wx += 0.6) { g.beginPath(); g.moveTo(X(c, wx), Y(c, 0, WALL)); g.lineTo(X(c, wx), Y(c, 0, 0)); g.stroke(); }
    for (var wz = 0; wz < WALL; wz += 1.2) { g.beginPath(); g.moveTo(X(c, 0.15), Y(c, 0, wz)); g.lineTo(X(c, BW - 0.15), Y(c, 0, wz)); g.stroke(); }
    top(g, c, 0.15, BW - 0.15, -0.15, 0, WALL, '#2a2e34');

    L.washrooms.forEach(function (w) { drawRoomBg(g, c, w); });
    drawJanitorBg(g, c, L.janitor);

    // side walls (cut at CUT height): caps only, seen edge-on
    var walls = [];
    L.washrooms.forEach(function (w) { walls.push(w.ox - 0.15, w.ox + w.w); });
    walls.push(L.janitor.ox - 0.15, L.janitor.ox + L.janitor.w);
    walls.forEach(function (x) { face(g, c, x, x + 0.15, 6.15, 0, CUT, '#c9bca6'); top(g, c, x, x + 0.15, 0, 6.15, CUT, '#2a2e34'); face(g, c, x, x + 0.15, 0, CUT, WALL, '#2a2e34'); });
  }

  function floorTiles(g, c, x0, x1, y0, y1, base, line, size) {
    top(g, c, x0, x1, y0, y1, 0, base);
    var n = 0;
    for (var tx = x0; tx < x1 - 0.01; tx += size) for (var ty = y0; ty < y1 - 0.01; ty += size) {
      var v = hashf(++n + x0 * 13) * 0.06 - 0.03;
      top(g, c, tx, Math.min(x1, tx + size), ty, Math.min(y1, ty + size), 0, v > 0 ? 'rgba(255,255,255,' + v + ')' : 'rgba(0,0,0,' + (-v) + ')');
    }
    g.strokeStyle = line; g.lineWidth = 1;
    for (var lx = x0; lx <= x1 + 0.001; lx += size) { g.beginPath(); g.moveTo(X(c, lx), Y(c, y0)); g.lineTo(X(c, lx), Y(c, y1)); g.stroke(); }
    for (var ly = y0; ly <= y1 + 0.001; ly += size) { g.beginPath(); g.moveTo(X(c, x0), Y(c, ly)); g.lineTo(X(c, x1), Y(c, ly)); g.stroke(); }
  }

  function drawRoomBg(g, c, w) {
    var S = c.S, x0 = w.ox, x1 = w.ox + w.w;
    floorTiles(g, c, x0, x1, 0, 6.0, '#cdcfcc', 'rgba(140,145,140,0.35)', 0.6);
    // warm downlight pools
    for (var lx = x0 + 1; lx < x1; lx += 2.0) for (var ly = 2.4; ly < 5.5; ly += 2.2) {
      var cx = X(c, lx), cy = Y(c, ly), rg = g.createRadialGradient(cx, cy, 0, cx, cy, 1.1 * S);
      rg.addColorStop(0, 'rgba(255,236,200,0.22)'); rg.addColorStop(1, 'rgba(255,236,200,0)');
      g.fillStyle = rg; g.fillRect(cx - 1.1 * S, cy - 1.1 * S, 2.2 * S, 2.2 * S);
    }
    // cubicle interiors (seen through open doors) and the section cap over the cubicle bank
    w.cubicles.forEach(function (cb) {
      face(g, c, cb.x0, cb.x1, 0, 0, WALL, '#bcb6ac');
      floorTiles(g, c, cb.x0, cb.x1, 0, 1.6, '#c6c8c4', 'rgba(140,145,140,0.3)', 0.6);
      var px = cb.cx + 0.05;
      // concealed cistern flush plate
      face(g, c, px - 0.1, px + 0.1, 0, 0.95, 1.1, '#e9eaec');
      // WC: lid up against the wall, seat ring, pedestal
      g.fillStyle = '#f7f7f5'; rr(g, X(c, px - 0.17), Y(c, 0.14, 0.88), 0.34 * S, Y(c, 0.14, 0.42) - Y(c, 0.14, 0.88), 0.07 * S); g.fill();
      ell(g, X(c, px), Y(c, 0.5, 0.42), 0.2 * S, 0.24 * K * S, '#fbfbfa');
      ell(g, X(c, px), Y(c, 0.5, 0.42), 0.12 * S, 0.15 * K * S, '#dfe6ea');
      g.fillStyle = '#eeeeec'; g.fillRect(X(c, px - 0.13), Y(c, 0.66, 0.4), 0.26 * S, Y(c, 0.66, 0) - Y(c, 0.66, 0.4));
      // bidet spray hose on the right partition, jumbo-roll dispenser on the left partition
      g.fillStyle = '#b9bec4'; g.fillRect(X(c, cb.x1 - 0.06), Y(c, 0.55, 0.7), 0.03 * S, 0.12 * S);
      g.fillStyle = '#f4f4f2'; rr(g, X(c, cb.x0 + 0.03), Y(c, 1.0, 1.0), 0.17 * S, Y(c, 1.0, 0.62) - Y(c, 1.0, 1.0), 0.03 * S); g.fill();
      g.fillStyle = '#d9b98e'; g.fillRect(X(c, cb.x0), Y(c, 1.6, WALL), 0.03 * S, Y(c, 1.6, 0) - Y(c, 1.6, WALL));
    });
    if (w.cubicles.length) {
      var bx0 = w.cubicles[0].x0, bx1 = w.cubicles[w.cubicles.length - 1].x1;
      top(g, c, bx0, bx1, 0, 1.6, WALL, '#2a2e34');
      g.strokeStyle = 'rgba(255,255,255,0.05)';
      for (var hx = bx0; hx < bx1; hx += 0.25) { g.beginPath(); g.moveTo(X(c, hx), Y(c, 0, WALL)); g.lineTo(X(c, hx + 0.25), Y(c, 1.6, WALL)); g.stroke(); }
    }
    // pillar (wood) carrying the GS301
    var pl = w.pillar;
    face(g, c, pl.x0, pl.x1, pl.y1, 0, WALL, wood(g));
    face(g, c, pl.x0, pl.x1, pl.y1, 0, WALL, 'rgba(0,0,0,0.06)');
    top(g, c, pl.x0, pl.x1, 0, pl.y1, WALL, '#2a2e34');
    // urinals with privacy dividers
    w.urinals.forEach(function (u) {
      face(g, c, u.cx - 0.04, u.cx + 0.04, 0.02, 1.22, 1.3, '#c9ced3');
      var ux = X(c, u.cx), ut = Y(c, 0.3, 1.12), ub = Y(c, 0.3, 0.42);
      g.fillStyle = '#f6f7f7'; rr(g, ux - 0.19 * S, ut, 0.38 * S, ub - ut, [0.06 * S, 0.06 * S, 0.17 * S, 0.17 * S]); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.12)'; g.stroke();
      ell(g, ux, Y(c, 0.17, 1.12), 0.19 * S, 0.15 * K * S, '#ffffff');
      ell(g, ux, Y(c, 0.2, 1.1), 0.12 * S, 0.1 * K * S, '#dce3e8');
    });
    w.dividers.forEach(function (x) {
      face(g, c, x - 0.04, x + 0.04, 0.6, 0.5, 1.55, '#7d838b');
      top(g, c, x - 0.04, x + 0.04, 0, 0.6, 1.55, '#9aa0a8');
    });
    // hand dryers on the back wall
    w.dryers.forEach(function (d) {
      g.fillStyle = '#f2f3f4'; rr(g, X(c, d.cx - 0.15), Y(c, 0.18, 1.38), 0.3 * S, Y(c, 0.18, 1.02) - Y(c, 0.18, 1.38), 0.05 * S); g.fill();
      g.fillStyle = '#6a7079'; g.fillRect(X(c, d.cx - 0.08), Y(c, 0.18, 1.06), 0.16 * S, 0.02 * S + 1);
    });
  }

  function drawJanitorBg(g, c, J) {
    var S = c.S;
    floorTiles(g, c, J.ox, J.ox + J.w, 0, 6.0, '#b4afa5', 'rgba(90,85,75,0.25)', 0.3);
    face(g, c, J.ox, J.ox + J.w, 0, 0, WALL, '#c8c2b7');
    // shelving with supplies
    face(g, c, J.ox + 1.0, J.ox + 1.9, 0.45, 0, 2.0, '#8d939b');
    for (var s = 0; s < 4; s++) {
      var z = 0.3 + s * 0.48;
      face(g, c, J.ox + 1.0, J.ox + 1.9, 0.46, z, z + 0.03, '#5d636b');
      for (var b = 0; b < 4; b++) face(g, c, J.ox + 1.05 + b * 0.21, J.ox + 1.2 + b * 0.21, 0.46, z + 0.03, z + 0.2 + hashf(s * 4 + b) * 0.12, ['#f3f0e8', '#5aa0c8', '#e9c46a', '#f3f0e8'][(s + b) % 4]);
    }
    // mop sink
    face(g, c, J.ox + 0.12, J.ox + 0.75, 0.5, 0, 0.45, '#9aa3ab');
    top(g, c, J.ox + 0.12, J.ox + 0.75, 0, 0.5, 0.45, '#c3cad0');
    if (J.gateway) {
      var gx = X(c, J.ox + 0.42), gy = Y(c, 0.05, 2.3);
      g.fillStyle = '#f5f6f7'; rr(g, gx - 0.16 * S, gy, 0.32 * S, 0.22 * S, 0.03 * S); g.fill();
      g.strokeStyle = '#4b525b'; g.lineWidth = Math.max(1, 0.02 * S);
      g.beginPath(); g.moveTo(gx - 0.1 * S, gy); g.lineTo(gx - 0.13 * S, gy - 0.28 * S); g.moveTo(gx + 0.1 * S, gy); g.lineTo(gx + 0.13 * S, gy - 0.28 * S); g.stroke();
      ell(g, gx, gy + 0.11 * S, 0.025 * S, 0.025 * S, '#35c6f4');
    }
  }

  // facade (mall-facing wall, cut at CUT) with entrances, signage and janitor door
  function drawFacade(g, c) {
    var L = Sim.S.levels[c.lv], S = c.S;
    function wallRun(x0, x1, gaps) {
      var segs = [[x0, x1]];
      gaps.forEach(function (gp) { segs = segs.flatMap(function (sg) { return gp[1] <= sg[0] || gp[0] >= sg[1] ? [sg] : [[sg[0], gp[0]], [gp[1], sg[1]]].filter(function (q) { return q[1] - q[0] > 0.01; }); }); });
      segs.forEach(function (sg) {
        face(g, c, sg[0], sg[1], 6.15, 0, CUT, wood(g));
        face(g, c, sg[0], sg[1], 6.15, 0, CUT, 'rgba(60,40,20,0.10)');
        top(g, c, sg[0], sg[1], 6.0, 6.15, CUT, '#2a2e34');
        face(g, c, sg[0], sg[1], 6.15, 0, 0.08, '#6f5a43');
      });
    }
    L.washrooms.forEach(function (w) {
      wallRun(w.ox - 0.15, w.ox + w.w + 0.15, [[w.entrance.x0, w.entrance.x1]]);
      // sign plate beside the entrance
      var sx = w.gender === 'M' ? w.entrance.x0 - 1.45 : w.entrance.x1 + 0.2, sw = 1.25;
      var px = X(c, sx), py = Y(c, 6.15, 0.82), ph = Y(c, 6.15, 0.18) - py;
      g.fillStyle = '#1d2733'; rr(g, px, py, sw * S, ph, 0.04 * S); g.fill();
      var ic = w.gender === 'M' ? '#4ea1ff' : '#ff6fa8';
      drawPicto(g, px + 0.2 * S, py + ph * 0.5, ph * 0.36, w.gender, ic);
      g.fillStyle = '#ffffff'; g.font = '600 ' + Math.max(7, 0.15 * S) + 'px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
      g.fillText(w.sign, px + 0.42 * S, py + ph * 0.36);
      g.fillStyle = '#b8c4d2'; g.font = Math.max(7, 0.13 * S) + 'px "Segoe UI", system-ui, sans-serif';
      g.fillText(w.signEn + ' · ' + w.id, px + 0.42 * S, py + ph * 0.7);
    });
    var J = L.janitor;
    wallRun(J.ox - 0.15, J.ox + J.w + 0.15, [[J.door.x0, J.door.x1]]);
    face(g, c, J.door.x0, J.door.x1, 6.12, 0, 0.04, '#4a4f57');
    g.fillStyle = '#e8edf2'; g.font = Math.max(7, 0.12 * S) + 'px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillText('STOR · STAFF', X(c, J.ox + 0.05), Y(c, 6.15, 0.5));
  }

  function drawPicto(g, x, y, r, gender, col) {
    g.fillStyle = col;
    ell(g, x, y - r * 0.72, r * 0.22, r * 0.22, col);
    g.beginPath();
    if (gender === 'M') { g.rect(x - r * 0.28, y - r * 0.42, r * 0.56, r * 0.62); g.rect(x - r * 0.24, y + 0.15 * r, r * 0.2, r * 0.75); g.rect(x + r * 0.04, y + 0.15 * r, r * 0.2, r * 0.75); }
    else { g.moveTo(x - r * 0.18, y - r * 0.42); g.lineTo(x + r * 0.18, y - r * 0.42); g.lineTo(x + r * 0.45, y + r * 0.35); g.lineTo(x - r * 0.45, y + r * 0.35); g.closePath(); g.rect(x - r * 0.2, y + r * 0.3, r * 0.14, r * 0.6); g.rect(x + r * 0.06, y + r * 0.3, r * 0.14, r * 0.6); }
    g.fill();
  }

  function drawFront(g, c) {
    var W = World.LEVEL_W, S = c.S;
    // planters along the balustrade
    [2.2, 9.05, 16.3].forEach(function (px) {
      face(g, c, px - 0.35, px + 0.35, 9.2, 0, 0.45, '#3b4148');
      top(g, c, px - 0.35, px + 0.35, 8.85, 9.2, 0.45, '#2c3a2d');
      for (var k = 0; k < 7; k++) ell(g, X(c, px - 0.28 + k * 0.095), Y(c, 9.0, 0.6 + hashf(k + px) * 0.35), 0.11 * S, 0.16 * S, k % 2 ? '#3f7a45' : '#4f9156');
    });
    // glass balustrade
    g.fillStyle = 'rgba(170,215,235,0.16)';
    g.fillRect(X(c, -0.6), Y(c, 9.3, 1.05), (W + 1.2) * S, Y(c, 9.3, 0) - Y(c, 9.3, 1.05));
    g.strokeStyle = 'rgba(220,240,250,0.35)'; g.lineWidth = 1;
    for (var x = -0.6; x < W + 0.6; x += 1.6) { g.beginPath(); g.moveTo(X(c, x), Y(c, 9.3, 1.05)); g.lineTo(X(c, x), Y(c, 9.3, 0)); g.stroke(); }
    g.fillStyle = '#c9d1da'; g.fillRect(X(c, -0.6), Y(c, 9.3, 1.08), (W + 1.2) * S, Math.max(2, 0.05 * S));
    g.fillStyle = '#8c949e'; g.fillRect(X(c, -0.6), Y(c, 9.3, 0.04), (W + 1.2) * S, Math.max(1, 0.04 * S));
  }

  function rebuild() {
    RD.bg = makeLayer(); RD.fac = makeLayer(); RD.front = makeLayer();
    RD.cams.forEach(function (c) { drawBg(RD.bg.g, c); drawFacade(RD.fac.g, c); drawFront(RD.front.g, c); });
    RD.dirty = false;
  }

  // ---------- dynamic fixtures ----------
  function drawDoorLeaves(g, c, w) {
    w.cubicles.forEach(function (cb) {
      if (cb.door < 0.03) return;
      var a = cb.door * 1.4, wd = cb.dx1 - cb.dx0, xf = cb.dx0 + wd * Math.cos(a), yf = 1.6 - wd * Math.sin(a);
      g.beginPath();
      g.moveTo(X(c, cb.dx0), Y(c, 1.6, 0.05)); g.lineTo(X(c, xf), Y(c, yf, 0.05)); g.lineTo(X(c, xf), Y(c, yf, 2.05)); g.lineTo(X(c, cb.dx0), Y(c, 1.6, 2.05)); g.closePath();
      g.fillStyle = '#bf9c6f'; g.fill(); g.strokeStyle = 'rgba(60,40,20,0.35)'; g.lineWidth = 1; g.stroke();
    });
  }

  function drawBank(g, c, w) {
    if (!w.cubicles.length) return;
    var S = c.S, pat = wood(g);
    w.cubicles.forEach(function (cb) {
      var open = cb.door >= 0.03;
      face(g, c, cb.x0, cb.dx0, 1.6, 0.02, WALL, pat);
      face(g, c, cb.dx1, cb.x1, 1.6, 0.02, WALL, pat);
      face(g, c, cb.dx0, cb.dx1, 1.6, 2.05, WALL, pat);
      if (!open) {
        face(g, c, cb.dx0, cb.dx1, 1.6, 0.05, 2.05, pat);
        face(g, c, cb.dx0, cb.dx1, 1.6, 0.05, 2.05, 'rgba(90,60,25,0.07)');
        g.strokeStyle = 'rgba(40,28,15,0.55)'; g.lineWidth = 1;
        g.strokeRect(X(c, cb.dx0) + 0.5, Y(c, 1.6, 2.05) + 0.5, (cb.dx1 - cb.dx0) * S - 1, Y(c, 1.6, 0.05) - Y(c, 1.6, 2.05) - 1);
        // indicator bolt: red = engaged
        var ix = X(c, cb.dx1 - 0.08), iy = Y(c, 1.6, 1.0);
        ell(g, ix, iy, Math.max(2, 0.045 * S), Math.max(2, 0.045 * S), '#9aa1a8');
        ell(g, ix, iy, Math.max(1.4, 0.032 * S), Math.max(1.4, 0.032 * S), cb.occupant ? '#e0393b' : '#2fa84f');
      } else {
        g.strokeStyle = 'rgba(30,20,10,0.5)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(X(c, cb.dx0), Y(c, 1.6, 0.05)); g.lineTo(X(c, cb.dx0), Y(c, 1.6, 2.05)); g.lineTo(X(c, cb.dx1), Y(c, 1.6, 2.05)); g.lineTo(X(c, cb.dx1), Y(c, 1.6, 0.05)); g.stroke();
      }
      g.fillStyle = '#1e1a16'; g.fillRect(X(c, cb.x0), Y(c, 1.6, WALL), Math.max(1, 0.02 * S), Y(c, 1.6, 0.02) - Y(c, 1.6, WALL));
    });
    var last = w.cubicles[w.cubicles.length - 1];
    g.fillStyle = '#1e1a16'; g.fillRect(X(c, last.x1) - 1, Y(c, 1.6, WALL), Math.max(1, 0.02 * S), Y(c, 1.6, 0.02) - Y(c, 1.6, WALL));
    // downlight wash on the panel tops
    var gx = X(c, w.cubicles[0].x0), gw = (last.x1 - w.cubicles[0].x0) * S, gt = Y(c, 1.6, WALL);
    var gr = g.createLinearGradient(0, gt, 0, gt + 0.9 * S); gr.addColorStop(0, 'rgba(255,240,215,0.28)'); gr.addColorStop(1, 'rgba(255,240,215,0)');
    g.fillStyle = gr; g.fillRect(gx, gt, gw, 0.9 * S);
  }

  function drawScreen(g, c, w) {
    var s = w.screen;
    face(g, c, s.x0, s.x1, s.y + 0.1, 0, 1.2, '#d8cfc1');
    face(g, c, s.x0, s.x1, s.y + 0.1, 0, 0.1, '#8a7f70');
    top(g, c, s.x0, s.x1, s.y, s.y + 0.1, 1.2, '#2a2e34');
  }

  function drawVanity(g, c, w, now) {
    var v = w.vanity, S = c.S;
    face(g, c, v.x0, v.x1, v.y1, 0, 0.86, '#bfa37c');
    top(g, c, v.x0, v.x1, v.y0, v.y1, 0.86, '#eeeae3');
    top(g, c, v.x0, v.x1, v.y0, v.y0 + 0.04, 0.86, '#d9d4cb');
    w.basins.forEach(function (b) {
      var bx = X(c, b.cx), by = Y(c, 5.66, 0.86);
      ell(g, bx, by, 0.21 * S, 0.14 * K * S + 1, '#ffffff');
      ell(g, bx, by + 0.01 * S, 0.15 * S, 0.1 * K * S + 0.5, '#d7dee3');
      g.fillStyle = '#aab3bc'; g.fillRect(bx - 0.015 * S, Y(c, 5.9, 1.08), 0.03 * S + 1, Y(c, 5.9, 0.86) - Y(c, 5.9, 1.08));
      g.fillRect(bx - 0.015 * S, Y(c, 5.9, 1.08), 0.03 * S + 1, Y(c, 5.78, 1.06) - Y(c, 5.9, 1.08) + 2);
      if (b.occupant && b.occupant.act === 'wash') {
        g.strokeStyle = 'rgba(170,215,240,' + (0.6 + 0.3 * Math.sin(now / 60)) + ')'; g.lineWidth = Math.max(1, 0.02 * S);
        g.beginPath(); g.moveTo(bx, Y(c, 5.78, 1.04)); g.lineTo(bx, by); g.stroke();
      }
    });
    for (var i = 0; i < w.basins.length - 1; i++) {
      var sx = (w.basins[i].cx + w.basins[i + 1].cx) / 2;
      g.fillStyle = '#e4e7ea'; g.fillRect(X(c, sx - 0.03), Y(c, 5.85, 1.02), 0.06 * S, Y(c, 5.85, 0.86) - Y(c, 5.85, 1.02));
    }
  }

  function drawCart(g, c, x, y) {
    var S = c.S;
    ell(g, X(c, x), Y(c, y + 0.05), 0.45 * S, 0.3 * K * S, 'rgba(0,0,0,0.18)');
    face(g, c, x - 0.35, x + 0.35, y + 0.22, 0.12, 0.8, '#59626d');
    top(g, c, x - 0.35, x + 0.35, y - 0.22, y + 0.22, 0.8, '#6c7581');
    face(g, c, x - 0.3, x - 0.02, y + 0.23, 0.15, 0.75, '#2b2f35');
    ell(g, X(c, x + 0.15), Y(c, y, 0.82), 0.16 * S, 0.13 * K * S, '#f2c230');
    ell(g, X(c, x + 0.15), Y(c, y, 0.84), 0.11 * S, 0.08 * K * S, '#6aa8c8');
    g.strokeStyle = '#d9c39a'; g.lineWidth = Math.max(1, 0.025 * S); g.beginPath(); g.moveTo(X(c, x + 0.2), Y(c, y, 0.8)); g.lineTo(X(c, x + 0.3), Y(c, y, 1.75)); g.stroke();
    [[-0.3, 0.2], [0.3, 0.2]].forEach(function (o) { ell(g, X(c, x + o[0]), Y(c, y + o[1], 0.06), 0.05 * S, 0.05 * S, '#1c1f23'); });
  }

  function drawSign(g, c, x, y) {
    var S = c.S, bx = X(c, x), by = Y(c, y), tp = Y(c, y, 0.62);
    ell(g, bx, by, 0.22 * S, 0.12 * K * S, 'rgba(0,0,0,0.2)');
    g.beginPath(); g.moveTo(bx - 0.17 * S, by); g.lineTo(bx - 0.07 * S, tp); g.lineTo(bx + 0.07 * S, tp); g.lineTo(bx + 0.17 * S, by); g.closePath();
    g.fillStyle = '#f5c400'; g.fill(); g.strokeStyle = '#a07f00'; g.lineWidth = 1; g.stroke();
    var my = (by + tp) / 2, r = 0.07 * S;
    g.beginPath(); g.moveTo(bx, my - r); g.lineTo(bx + r, my + r * 0.8); g.lineTo(bx - r, my + r * 0.8); g.closePath(); g.fillStyle = '#1b1b1b'; g.fill();
  }

  // ---------- people ----------
  function lim(g, x1, y1, x2, y2, w, col) { g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }

  function drawPerson(g, p, X0, Y0, S, now) {
    var L = p.look, H = L.h * ZF * S, u = H / 100;
    var walk = p.moving ? 1 : 0, sw = Math.sin(p.phase);
    var bob = walk ? Math.abs(Math.cos(p.phase)) * 1.1 * u : Math.sin(now / 900 + p.id) * 0.25 * u;
    ell(g, X0, Y0, 0.23 * S, 0.23 * K * S * 0.7, 'rgba(0,0,0,0.2)');
    g.save(); g.translate(X0, Y0 - bob);
    if (L.elderly) g.rotate(p.face === 'E' ? 0.05 : p.face === 'W' ? -0.05 : 0);
    var detail = H > 34;
    if (p.face === 'E' || p.face === 'W') { if (p.face === 'W') g.scale(-1, 1); side(g, p, L, u, walk, sw, now, detail); }
    else frontBack(g, p, L, u, walk, sw, now, p.face === 'S', detail);
    g.restore();
    if (!RD.clean && p.kind === 'cleaner' && p.state !== 'idle' && S > 26) {
      var tag = p.name.split(' ')[0];
      g.font = '600 ' + Math.max(9, 0.17 * S) + 'px "Segoe UI", system-ui, sans-serif';
      var tw = g.measureText(tag).width + 8, ty = Y0 - H - 0.32 * S;
      g.fillStyle = 'rgba(16,94,100,0.92)'; rr(g, X0 - tw / 2, ty, tw, Math.max(13, 0.24 * S), 4); g.fill();
      g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(tag, X0, ty + Math.max(13, 0.24 * S) / 2); g.textAlign = 'left';
    }
  }

  function dims(L, u) {
    var ch = L.child, m = L.gender === 'M';
    return {
      hip: (ch ? -47 : -50) * u, sh: (ch ? -77 : -81) * u, neck: (ch ? -80 : -85) * u, hy: (ch ? -89.5 : -92.6) * u,
      hry: (ch ? 9.5 : 7.2) * u, hrx: (ch ? 8 : 5.8) * u, shw: (ch ? 11.5 : m ? 12.6 : 11) * u, waist: (ch ? 9 : m ? 9.6 : 8) * u,
      hipw: (ch ? 9 : m ? 9.2 : 10) * u, legw: (ch ? 6 : 6.6) * u, armw: (ch ? 4.6 : 5) * u, arm: (ch ? 30 : 35) * u
    };
  }

  function torsoPath(g, d, u, bottom, flare) {
    g.beginPath();
    g.moveTo(-d.shw, d.sh + 2.5 * u);
    g.quadraticCurveTo(-d.shw, d.sh - 1.2 * u, -d.shw + 3.2 * u, d.sh - 1.6 * u);
    g.lineTo(d.shw - 3.2 * u, d.sh - 1.6 * u);
    g.quadraticCurveTo(d.shw, d.sh - 1.2 * u, d.shw, d.sh + 2.5 * u);
    g.lineTo(d.waist, -60 * u); g.lineTo(d.hipw + flare, bottom); g.lineTo(-d.hipw - flare, bottom); g.lineTo(-d.waist, -60 * u);
    g.closePath();
  }

  function frontBack(g, p, L, u, walk, sw, now, front, detail) {
    var d = dims(L, u), act = p.act;
    var hairCol = L.hair, longHair = L.hairStyle === 'long' && !L.hijab;
    g.translate(walk * Math.sin(p.phase) * 0.6 * u, 0);
    // long hair behind the shoulders (front view)
    if (front && longHair) { g.fillStyle = hairCol; rr(g, -d.hrx * 1.25, d.hy - 2 * u, d.hrx * 2.5, (-66 * u) - (d.hy - 2 * u), [2 * u, 2 * u, 4 * u, 4 * u]); g.fill(); }
    // legs
    var lift = [walk * Math.max(0, -sw) * 3.2 * u, walk * Math.max(0, sw) * 3.2 * u];
    var bs = L.bottomStyle;
    [-1, 1].forEach(function (s, i) {
      var lx = s * (L.gender === 'F' ? 4.6 : 4.3) * u, bot = -1.2 * u - lift[i];
      if (bs !== 'longskirt') {
        var kneeCol = bs === 'shorts' || bs === 'skirt' ? L.skin : L.bottom;
        lim(g, lx, d.hip + 3 * u, lx, -27 * u, d.legw, bs === 'skirt' ? L.skin : L.bottom);
        lim(g, lx, -27 * u, lx, bot - 2 * u, d.legw * 0.9, kneeCol);
      }
      ell(g, lx + s * 0.4 * u, bot, 3.7 * u, 2.1 * u, L.shoes);
    });
    if (bs === 'longskirt' || bs === 'skirt') {
      var sb = bs === 'longskirt' ? -3.5 * u : -29 * u, fl = bs === 'longskirt' ? 4.5 * u : 3 * u;
      g.beginPath(); g.moveTo(-d.hipw - 0.5 * u, d.hip); g.lineTo(d.hipw + 0.5 * u, d.hip); g.lineTo(d.hipw + fl + walk * sw * 1.2 * u, sb); g.lineTo(-d.hipw - fl + walk * sw * 1.2 * u, sb); g.closePath();
      g.fillStyle = L.bottom; g.fill();
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fill();
    }
    // torso
    var tunic = L.outfit === 'kurung' ? -30 * u : L.outfit === 'tunic' ? -38 * u : d.hip + 2 * u;
    torsoPath(g, d, u, tunic, L.outfit === 'kurung' || L.outfit === 'tunic' ? 3 * u : 0);
    g.fillStyle = L.top; g.fill();
    var sg = g.createLinearGradient(-d.shw, 0, d.shw, 0);
    sg.addColorStop(0, 'rgba(0,0,0,0.2)'); sg.addColorStop(0.45, 'rgba(255,255,255,0.06)'); sg.addColorStop(1, 'rgba(0,0,0,0.2)');
    g.fillStyle = sg; g.fill();
    if (detail && front && !L.hijab) {
      if (L.outfit === 'polo' || L.outfit === 'shirt') { g.fillStyle = shade(L.top, 0.82); g.beginPath(); g.moveTo(-3.2 * u, d.sh - 1.4 * u); g.lineTo(0, d.sh + 4.5 * u); g.lineTo(3.2 * u, d.sh - 1.4 * u); g.closePath(); g.fill(); }
      if (L.uniform) { g.fillStyle = '#e8f2f2'; g.fillRect(3 * u, d.sh + 6 * u, 4 * u, 2.4 * u); }
    }
    if (L.gender === 'M' && bs !== 'longskirt' && !(L.outfit === 'kurung' || L.outfit === 'tunic')) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(-d.hipw, d.hip + 1 * u, d.hipw * 2, 1.2 * u); }
    // hijab drape: on the chest (front) or down the back (back view)
    if (L.hijab) {
      g.beginPath();
      if (front) { g.moveTo(-d.hrx * 1.2, d.hy); g.quadraticCurveTo(-d.shw * 1.0, -77 * u, -d.shw * 0.72, -68 * u); g.quadraticCurveTo(0, -61 * u, d.shw * 0.72, -68 * u); g.quadraticCurveTo(d.shw * 1.0, -77 * u, d.hrx * 1.2, d.hy); }
      else { g.moveTo(-d.hrx * 1.2, d.hy); g.quadraticCurveTo(-d.shw * 1.05, -76 * u, -d.shw * 0.85, -64 * u); g.lineTo(d.shw * 0.85, -64 * u); g.quadraticCurveTo(d.shw * 1.05, -76 * u, d.hrx * 1.2, d.hy); }
      g.closePath(); g.fillStyle = L.hijab; g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = Math.max(0.5, 0.6 * u); g.beginPath(); g.moveTo(-2 * u, -76 * u); g.quadraticCurveTo(0, -68 * u, 2 * u, -76 * u); g.stroke();
    }
    // arms
    [-1, 1].forEach(function (s) {
      var sx = s * (d.shw - 1.6 * u), sy = d.sh + 1.5 * u, hx, hy, ex = null, ey;
      if (act === 'wash') { ex = s * (d.shw + 0.6 * u); ey = -64 * u; hx = s * (2.8 + Math.sin(now / 110) * 0.8) * u; hy = -58 * u; }
      else if (act === 'dry' || act === 'urinal') { ex = s * (d.shw + 1.5 * u); ey = -66 * u; hx = s * 5 * u; hy = -62 * u; }
      else if (L.phone && s === 1 && (act === 'queue' || act === 'idle')) { ex = d.shw + 0.4 * u; ey = -63 * u; hx = 3 * u; hy = -70 * u; }
      else { hx = s * (d.shw + 0.8 * u); hy = sy + d.arm - (walk && s * sw > 0 ? 3 * u : 0); }
      var sleeveFrac = L.sleeves === 'long' ? 0.95 : 0.35;
      if (ex !== null) {
        lim(g, sx, sy, ex, ey, d.armw, L.sleeves === 'long' ? L.top : L.top);
        lim(g, ex, ey, hx, hy, d.armw * 0.9, L.sleeves === 'long' ? L.top : L.skin);
        if (L.sleeves !== 'long') lim(g, sx, sy, sx + (ex - sx) * 0.45, sy + (ey - sy) * 0.45, d.armw * 1.05, L.top);
      } else {
        lim(g, sx, sy, hx, hy, d.armw, L.skin);
        lim(g, sx, sy, sx + (hx - sx) * sleeveFrac, sy + (hy - sy) * sleeveFrac, d.armw * 1.08, L.top);
      }
      ell(g, hx, hy, 2.5 * u, 2.6 * u, L.skin);
      if (L.phone && s === 1 && ex !== null && act !== 'wash' && act !== 'dry' && act !== 'urinal') { g.fillStyle = '#16181c'; g.fillRect(hx - 2 * u, hy - 4 * u, 4 * u, 6 * u); if (front) { g.fillStyle = 'rgba(140,200,255,0.55)'; g.fillRect(hx - 1.5 * u, hy - 3.5 * u, 3 * u, 5 * u); } }
      if (L.bag && L.bag.side === s && ex === null) {
        g.fillStyle = L.bag.color; g.fillRect(hx - 4.5 * u, hy + 1.5 * u, 9 * u, 11 * u);
        g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(hx + 2.5 * u, hy + 1.5 * u, 2 * u, 11 * u);
        g.strokeStyle = shade(L.bag.color === '#ffffff' ? '#cccccc' : L.bag.color, 0.7); g.lineWidth = Math.max(0.6, 0.6 * u); g.strokeRect(hx - 4.5 * u, hy + 1.5 * u, 9 * u, 11 * u);
      }
    });
    // neck + head
    if (!L.hijab) { g.fillStyle = shade(L.skin, 0.9); g.fillRect(-2.2 * u, d.neck - 1.5 * u, 4.4 * u, 6 * u); }
    ell(g, 0, d.hy, d.hrx, d.hry, L.skin);
    if (front && !L.hijab && detail) { ell(g, -d.hrx, d.hy + 0.6 * u, 1.1 * u, 1.9 * u, shade(L.skin, 0.9)); ell(g, d.hrx, d.hy + 0.6 * u, 1.1 * u, 1.9 * u, shade(L.skin, 0.9)); }
    // hair / head covering
    if (L.hijab) {
      ell(g, 0, d.hy - 0.3 * u, d.hrx * 1.22, d.hry * 1.13, L.hijab);
      if (front) { ell(g, 0, d.hy + 0.9 * u, d.hrx * 0.78, d.hry * 0.8, L.skin); g.strokeStyle = shade(L.hijab, 0.8); g.lineWidth = Math.max(0.6, 0.6 * u); g.beginPath(); g.ellipse(0, d.hy + 0.9 * u, d.hrx * 0.8, d.hry * 0.83, 0, 3.4, 6.0); g.stroke(); }
    } else if (front) {
      var hs = L.hairStyle;
      if (hs === 'bald') { ell(g, -d.hrx * 0.85, d.hy, 1.2 * u, 2.4 * u, hairCol); ell(g, d.hrx * 0.85, d.hy, 1.2 * u, 2.4 * u, hairCol); }
      else {
        var big = hs === 'short' || hs === 'buzz' ? 1.06 : 1.13;
        g.beginPath(); g.ellipse(0, d.hy - 0.9 * u, d.hrx * big, d.hry * 0.98, 0, Math.PI, 2 * Math.PI); g.closePath();
        g.globalAlpha = hs === 'buzz' ? 0.8 : 1; g.fillStyle = hairCol; g.fill(); g.globalAlpha = 1;
        if (hs === 'long' || hs === 'bob') { g.fillStyle = hairCol; g.fillRect(-d.hrx * 1.13, d.hy - 2 * u, 2.2 * u, (hs === 'bob' ? 7 : 9) * u); g.fillRect(d.hrx * 1.13 - 2.2 * u, d.hy - 2 * u, 2.2 * u, (hs === 'bob' ? 7 : 9) * u); }
        if (hs === 'bun') ell(g, 0, d.hy - d.hry - 1.2 * u, 3 * u, 2.6 * u, hairCol);
      }
    } else {
      var hb = L.hairStyle;
      if (hb === 'bald') { ell(g, 0, d.hy + 2.5 * u, d.hrx * 0.95, d.hry * 0.45, hairCol); }
      else {
        g.globalAlpha = hb === 'buzz' ? 0.85 : 1;
        ell(g, 0, d.hy - 0.4 * u, d.hrx * 1.07, d.hry * 1.02, hairCol);
        g.globalAlpha = 1;
        if (hb === 'long') { g.fillStyle = hairCol; rr(g, -d.hrx * 1.1, d.hy, d.hrx * 2.2, (-66 * u) - d.hy, [0, 0, 4 * u, 4 * u]); g.fill(); }
        if (hb === 'bob') { g.fillStyle = hairCol; g.fillRect(-d.hrx * 1.1, d.hy, d.hrx * 2.2, 6.5 * u); }
        if (hb === 'ponytail') { ell(g, 0, d.hy + 9 * u, 2.2 * u, 6 * u, hairCol); }
        if (hb === 'bun') ell(g, 0, d.hy - 1 * u, 3.4 * u, 3 * u, shade(hairCol, 1.15));
      }
    }
    if (L.cap) {
      g.beginPath(); g.ellipse(0, d.hy - 1.4 * u, d.hrx * 1.1, d.hry * 0.9, 0, Math.PI, 2 * Math.PI); g.closePath(); g.fillStyle = L.cap; g.fill();
      if (front) ell(g, 0, d.hy - 1.6 * u, d.hrx * 1.08, 1.7 * u, shade(L.cap, 0.8));
    }
    if (L.songkok) { g.fillStyle = '#17171a'; g.fillRect(-d.hrx * 1.02, d.hy - d.hry * 1.18, d.hrx * 2.04, d.hry * 0.78); }
    // face
    if (front && detail) {
      var ey = d.hy + (L.hijab ? 0.9 : 0.4) * u, er = Math.max(0.55, 0.75 * u);
      ell(g, -2.1 * u, ey, er, er, '#2a1c15'); ell(g, 2.1 * u, ey, er, er, '#2a1c15');
      if (u > 0.6) {
        g.strokeStyle = 'rgba(120,60,50,0.55)'; g.lineWidth = Math.max(0.5, 0.45 * u);
        g.beginPath(); g.moveTo(-1.3 * u, d.hy + 4 * u); g.quadraticCurveTo(0, d.hy + 4.7 * u, 1.3 * u, d.hy + 4 * u); g.stroke();
        if (!L.hijab) { g.strokeStyle = shade(L.hair, 1.1); g.lineWidth = Math.max(0.5, 0.5 * u); g.beginPath(); g.moveTo(-3.2 * u, ey - 1.8 * u); g.lineTo(-1.1 * u, ey - 2 * u); g.moveTo(1.1 * u, ey - 2 * u); g.lineTo(3.2 * u, ey - 1.8 * u); g.stroke(); }
      }
      if (L.glasses) { g.strokeStyle = '#2b2b2b'; g.lineWidth = Math.max(0.5, 0.45 * u); g.beginPath(); g.arc(-2.2 * u, ey, 1.7 * u, 0, 6.28); g.moveTo(3.9 * u, ey); g.arc(2.2 * u, ey, 1.7 * u, 0, 6.28); g.stroke(); }
    }
  }

  function side(g, p, L, u, walk, sw, now, detail) {
    var d = dims(L, u), act = p.act, depth = (L.child ? 6 : L.gender === 'M' ? 6.6 : 6) * u;
    var hip = { x: 0, y: d.hip + 2 * u };
    var legLen = -hip.y / 2 - 0.6 * u;
    function leg(ph, col) {
      var s = Math.sin(ph), th = walk * s * 0.42, bend = walk * 0.6 * Math.max(0, Math.sin(ph - 0.9));
      var kx = hip.x + Math.sin(th) * legLen, ky = hip.y + Math.cos(th) * legLen;
      var fx = kx + Math.sin(th - bend) * legLen, fy = ky + Math.cos(th - bend) * legLen;
      var bs = L.bottomStyle;
      lim(g, hip.x, hip.y, kx, ky, d.legw, bs === 'skirt' ? L.skin : col);
      lim(g, kx, ky, fx, fy, d.legw * 0.9, bs === 'shorts' || bs === 'skirt' ? L.skin : col);
      ell(g, fx + 1.8 * u, Math.min(fy, -1 * u) + 0.2 * u, 4 * u, 1.9 * u, L.shoes);
    }
    var ph = p.phase;
    leg(ph + Math.PI, shade(L.bottom, 0.78));
    leg(ph, L.bottom);
    if (L.bottomStyle === 'longskirt' || L.bottomStyle === 'skirt') {
      var sb = L.bottomStyle === 'longskirt' ? -4 * u : -29 * u, fl = walk * Math.sin(ph) * 2 * u;
      g.beginPath(); g.moveTo(-depth - 0.5 * u, d.hip); g.lineTo(depth + 0.5 * u, d.hip); g.lineTo(depth + 3 * u + fl, sb); g.lineTo(-depth - 3 * u + fl, sb); g.closePath();
      g.fillStyle = L.bottom; g.fill(); g.fillStyle = 'rgba(0,0,0,0.1)'; g.fill();
    }
    var swing = walk * sw * 0.5;
    function arm(a, col, near) {
      var sx = 0.6 * u, sy = d.sh + 2 * u, ex, ey, hx, hy;
      if (act === 'mop') { ex = 6 * u; ey = -62 * u; hx = (near ? 11 : 9) * u; hy = (near ? -55 : -64) * u; }
      else if (act === 'wash' || act === 'dry') { ex = 3 * u; ey = -63 * u; hx = 10 * u; hy = -60 * u; }
      else { ex = sx + Math.sin(a) * d.arm * 0.5; ey = sy + Math.cos(a) * d.arm * 0.5; hx = ex + Math.sin(a + (a > 0 ? 0.35 : 0.1)) * d.arm * 0.5; hy = ey + Math.cos(a + (a > 0 ? 0.35 : 0.1)) * d.arm * 0.5; }
      var longS = L.sleeves === 'long';
      lim(g, sx, sy, ex, ey, d.armw, longS ? col : L.skin);
      lim(g, sx, sy, sx + (ex - sx) * 0.7, sy + (ey - sy) * 0.7, d.armw * 1.08, col);
      lim(g, ex, ey, hx, hy, d.armw * 0.9, longS ? col : L.skin);
      ell(g, hx, hy, 2.4 * u, 2.5 * u, L.skin);
      if (near && L.bag && act === 'walk') {
        g.fillStyle = L.bag.color; g.fillRect(hx - 4 * u, hy + 1.5 * u, 8 * u, 10.5 * u);
        g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = Math.max(0.6, 0.6 * u); g.strokeRect(hx - 4 * u, hy + 1.5 * u, 8 * u, 10.5 * u);
      }
      return { x: hx, y: hy };
    }
    arm(swing, shade(L.top, 0.78), false);
    if (L.hairStyle === 'long' && !L.hijab) { g.fillStyle = L.hair; rr(g, -d.hrx - 1.5 * u, d.hy, 5.5 * u, (-66 * u) - d.hy, [0, 0, 3 * u, 3 * u]); g.fill(); }
    // torso with slight forward lean when walking
    g.save(); g.translate(0, d.hip); g.rotate(walk * 0.05); g.translate(0, -d.hip);
    var bottom = L.outfit === 'kurung' ? -30 * u : L.outfit === 'tunic' ? -38 * u : d.hip + 2 * u;
    g.beginPath(); g.moveTo(-depth, d.sh + 1 * u);
    g.quadraticCurveTo(-depth, d.sh - 2 * u, -depth + 3 * u, d.sh - 2 * u); g.lineTo(depth - 2.5 * u, d.sh - 2 * u);
    g.quadraticCurveTo(depth + (L.gender === 'F' && !L.child ? 2.4 : 0.8) * u, -70 * u, depth - 0.5 * u, -60 * u);
    g.lineTo(depth + (bottom < d.hip ? 2.5 * u : 0), bottom); g.lineTo(-depth - (bottom < d.hip ? 2.5 * u : 0), bottom); g.closePath();
    g.fillStyle = L.top; g.fill();
    var tg = g.createLinearGradient(-depth, 0, depth, 0); tg.addColorStop(0, 'rgba(0,0,0,0.22)'); tg.addColorStop(0.6, 'rgba(255,255,255,0.05)'); tg.addColorStop(1, 'rgba(0,0,0,0.08)');
    g.fillStyle = tg; g.fill();
    if (L.gender === 'M' && L.bottomStyle !== 'longskirt' && bottom >= d.hip) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(-depth, d.hip + 1 * u, depth * 2, 1.2 * u); }
    g.restore();
    // head
    if (!L.hijab) { g.fillStyle = shade(L.skin, 0.9); g.fillRect(-1.8 * u, d.neck - 1.5 * u, 4.2 * u, 6 * u); }
    ell(g, 0.6 * u, d.hy, d.hrx * 1.05, d.hry, L.skin);
    if (detail) {
      g.fillStyle = L.skin; g.beginPath(); g.moveTo(d.hrx * 1.05 + 0.4 * u, d.hy - 0.8 * u); g.lineTo(d.hrx * 1.05 + 1.9 * u, d.hy + 1.6 * u); g.lineTo(d.hrx * 1.05 + 0.2 * u, d.hy + 2.2 * u); g.closePath(); g.fill();
      ell(g, 3.4 * u, d.hy - 0.2 * u, Math.max(0.5, 0.7 * u), Math.max(0.5, 0.75 * u), '#2a1c15');
    }
    if (L.hijab) {
      ell(g, 0, d.hy - 0.3 * u, d.hrx * 1.25, d.hry * 1.13, L.hijab);
      ell(g, 2.8 * u, d.hy + 0.9 * u, d.hrx * 0.62, d.hry * 0.76, L.skin);
      if (detail) ell(g, 4 * u, d.hy - 0.1 * u, Math.max(0.5, 0.7 * u), Math.max(0.5, 0.75 * u), '#2a1c15');
      g.beginPath(); g.moveTo(-d.hrx * 1.25, d.hy); g.quadraticCurveTo(-depth - 2 * u, -74 * u, -depth - 1.5 * u, -64 * u); g.lineTo(depth + 1 * u, -68 * u); g.quadraticCurveTo(depth, -78 * u, 3 * u, d.hy + d.hry); g.closePath();
      g.fillStyle = L.hijab; g.fill();
    } else {
      var hs = L.hairStyle;
      if (hs === 'bald') ell(g, -d.hrx * 0.4, d.hy + 1 * u, d.hrx * 0.7, d.hry * 0.5, L.hair);
      else {
        g.beginPath(); g.ellipse(-0.2 * u, d.hy - 0.6 * u, d.hrx * 1.12, d.hry * 1.04, 0, Math.PI * 0.52, Math.PI * 1.93); g.closePath();
        g.globalAlpha = hs === 'buzz' ? 0.85 : 1; g.fillStyle = L.hair; g.fill(); g.globalAlpha = 1;
        if (hs === 'ponytail') { g.save(); g.translate(-d.hrx - 0.8 * u, d.hy - 1 * u); g.rotate(0.5 + walk * sw * 0.15); ell(g, 0, 4 * u, 2 * u, 5.5 * u, L.hair); g.restore(); }
        if (hs === 'bun') ell(g, -d.hrx * 0.9, d.hy - 3 * u, 3 * u, 3 * u, L.hair);
        if (hs === 'bob') { g.fillStyle = L.hair; g.fillRect(-d.hrx * 1.1, d.hy, d.hrx * 1.2, 6 * u); }
      }
      if (detail) ell(g, -0.4 * u, d.hy + 0.8 * u, 1.2 * u, 1.9 * u, shade(L.skin, 0.88));
    }
    if (L.cap) {
      g.beginPath(); g.ellipse(0, d.hy - 1.6 * u, d.hrx * 1.12, d.hry * 0.86, 0, Math.PI, 2 * Math.PI); g.closePath(); g.fillStyle = L.cap; g.fill();
      g.fillStyle = shade(L.cap, 0.8); g.fillRect(d.hrx * 0.6, d.hy - 2.4 * u, 6 * u, 1.4 * u);
    }
    if (L.songkok) { g.fillStyle = '#17171a'; g.fillRect(-d.hrx * 0.95, d.hy - d.hry * 1.18, d.hrx * 2.1, d.hry * 0.78); }
    if (L.glasses && detail) { g.strokeStyle = '#2b2b2b'; g.lineWidth = Math.max(0.5, 0.45 * u); g.strokeRect(2.2 * u, d.hy - 1.4 * u, 2.8 * u, 2.2 * u); }
    arm(-swing, L.top, true);
    if (act === 'mop') {
      var t = now / 260, mx = (16 + Math.sin(t) * 6) * u;
      lim(g, 8 * u, -72 * u, mx, -1 * u, Math.max(1, 1.2 * u), '#d9c39a');
      ell(g, mx, -1 * u, 5 * u, 1.6 * u, '#b9bcc0');
    }
  }

  // ---------- sensors overlay ----------
  function statusCol(v, warn, bad) { return v == null ? '#8a9bb0' : v >= bad ? '#dc3c3d' : v >= warn ? '#fbb315' : '#0aac23'; }

  // Where a sensor is drawn: where the user dragged it (d.pos, live mode), else its standard mount point.
  function anchor(d) {
    if (d.pos) return d.pos;
    var w = d.wr;
    return d.model === 'VS350' ? { x: w.vs.x, y: w.vs.y, z: w.vs.z } : d.model === 'GS301' ? { x: w.gs.x, y: w.gs.y, z: w.gs.z } : { x: d.cub.cx, y: 1.6, z: 2.42 };
  }
  // live mode draws only the sensors that are really installed
  function shown(d) { return d && (!Sim.S.live || d.mapped); }

  function drawSensors(g, c, w, now) {
    var S = c.S, Pf = Sim.Platform, W = Pf.wr[w.id];
    var vs = w.devices.filter(function (d) { return d.model === 'VS350'; })[0];
    var gs = w.devices.filter(function (d) { return d.model === 'GS301'; })[0];
    // VS350: ceiling unit + ToF cone to the floor
    var va = anchor(vs), vx = X(c, va.x), vy = Y(c, va.y, va.z), fy = Y(c, va.y, 0);
    if (shown(vs)) {
    if (!RD.clean) {
    g.beginPath(); g.moveTo(vx, vy); g.lineTo(vx - 0.85 * S, fy); g.ellipse(vx, fy, 0.85 * S, 0.85 * K * S * 0.5, 0, Math.PI, 0, true); g.closePath();
    var cg = g.createLinearGradient(0, vy, 0, fy); cg.addColorStop(0, 'rgba(53,198,244,0.16)'); cg.addColorStop(1, 'rgba(53,198,244,0.03)');
    g.fillStyle = cg; g.fill();
    }
    sensorBox(g, vx, vy, Math.max(13, 0.2 * S), Math.max(8, 0.12 * S), '#f4f6f8', vs, now, 'VS350');
    }
    // GS301 on the pillar
    var ga = anchor(gs), gx = X(c, ga.x), gy = Y(c, ga.y, ga.z);
    if (shown(gs)) sensorBox(g, gx, gy, Math.max(9, 0.13 * S), Math.max(13, 0.19 * S), '#f4f6f8', gs, now, 'GS301', RD.clean ? '#0aac23' : statusCol(W.nh3, C.thresholds.nh3 * 0.75, C.thresholds.nh3));
    // WS201 badges on the fascia above each cubicle door
    w.devices.forEach(function (d) {
      if (d.model !== 'WS201' || !shown(d)) return;
      var a = anchor(d), bx = X(c, a.x), by = Y(c, a.y, a.z), rem = W.tissue[d.id];
      var bw = Math.max(16, 0.34 * S), bh = Math.max(9, 0.17 * S);
      g.fillStyle = 'rgba(16,22,30,0.88)'; rr(g, bx - bw / 2, by - bh / 2, bw, bh, 3); g.fill();
      var col = rem == null ? '#8a9bb0' : rem < C.thresholds.tissueLow ? '#dc3c3d' : rem < 45 ? '#fbb315' : '#0aac23';
      g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(bx - bw / 2 + 3, by + bh / 2 - 4, bw - 6, 2);
      g.fillStyle = col; g.fillRect(bx - bw / 2 + 3, by + bh / 2 - 4, (bw - 6) * (rem || 0) / 100, 2);
      if (S > 28) { g.fillStyle = '#fff'; g.font = '600 ' + Math.max(8, 0.11 * S) + 'px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(rem == null ? '--' : rem + '%', bx, by - 1.5); g.textAlign = 'left'; }
      hit(bx, by, Math.max(bw, bh) * 0.65, d);
      pulseFor(g, d, bx, by, now);
    });
  }

  function sensorBox(g, x, y, w, h, fill, d, now, label, led) {
    g.fillStyle = 'rgba(0,0,0,0.25)'; rr(g, x - w / 2 + 1, y - h / 2 + 1.5, w, h, 2.5); g.fill();
    g.fillStyle = fill; rr(g, x - w / 2, y - h / 2, w, h, 2.5); g.fill();
    g.strokeStyle = RD.hover === d ? '#35c6f4' : 'rgba(0,0,0,0.25)'; g.lineWidth = RD.hover === d ? 2 : 1; g.stroke();
    if (label === 'VS350') { ell(g, x, y, h * 0.28, h * 0.28, '#1c2833'); }
    else { g.fillStyle = '#9aa3ad'; for (var i = 0; i < 3; i++) g.fillRect(x - w * 0.28, y - h * 0.3 + i * h * 0.12, w * 0.56, Math.max(0.7, h * 0.04)); ell(g, x, y + h * 0.28, Math.max(1.3, w * 0.09), Math.max(1.3, w * 0.09), led || '#0aac23'); }
    hit(x, y, Math.max(w, h) * 0.9, d);
    pulseFor(g, d, x, y, now);
  }

  function pulseFor(g, d, x, y, now) {
    if (RD.clean) return;
    var ps = Sim.S.pulses;
    for (var i = 0; i < ps.length; i++) {
      if (ps[i].dev !== d) continue;
      var a = Math.max(0, (now - ps[i].t0) / 1100);
      if (a > 1) continue;
      g.strokeStyle = 'rgba(53,198,244,' + (1 - a) * 0.9 + ')'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 6 + a * 26, 0, 6.2832); g.stroke();
      g.beginPath(); g.arc(x, y, 3 + a * 14, 0, 6.2832); g.stroke();
    }
  }

  function hit(x, y, r, d) { RD.hits.push({ x: x, y: y, r: Math.max(10, r), d: d }); }

  function drawFloorDecals(g, c, w, now) {
    if (RD.clean) return;
    var S = c.S, v = w.vs;
    // VS350 counting line
    var fl = RD.flash[w.id] || 0, age = (now - fl) / 900, on = age >= 0 && age < 1;
    g.save(); g.setLineDash([6, 5]); g.lineWidth = on ? 3 : 2;
    g.strokeStyle = on ? 'rgba(80,220,140,' + (1 - age * 0.6) + ')' : 'rgba(53,198,244,0.75)';
    g.beginPath(); g.moveTo(X(c, v.lx0 + 0.05), Y(c, v.y)); g.lineTo(X(c, v.lx1 - 0.05), Y(c, v.y)); g.stroke(); g.restore();
  }

  // ---------- main frame ----------
  function frame(now) {
    if (!RD.g) return;
    if (RD.dirty) rebuild();
    var g = RD.g, S0 = Sim.S;
    g.setTransform(RD.dpr, 0, 0, RD.dpr, 0, 0);
    g.clearRect(0, 0, RD.w, RD.h);
    g.drawImage(RD.bg.c, 0, 0, RD.w, RD.h);
    RD.hits = []; RD.wrHits = [];
    RD.flash = RD.flash || {};
    S0.fx = S0.fx.filter(function (f) { return now - f.t0 < 1400; });
    S0.pulses = S0.pulses.filter(function (p) { return now - p.t0 < 1200; });
    S0.fx.forEach(function (f) { RD.flash[f.w.id] = Math.max(RD.flash[f.w.id] || 0, f.t0); });

    RD.cams.forEach(function (c) {
      var L = S0.levels[c.lv];
      // wet floor patches
      S0.wet.forEach(function (wt) {
        if (wt.lvl !== c.lv) return;
        var a = 1 - (S0.t - wt.t0) / 420000; if (a <= 0) return;
        ell(g, X(c, wt.x), Y(c, wt.y), 0.75 * c.S, 0.75 * K * c.S, 'rgba(150,200,235,' + 0.22 * a + ')');
        ell(g, X(c, wt.x - 0.15), Y(c, wt.y - 0.1), 0.3 * c.S, 0.12 * K * c.S, 'rgba(255,255,255,' + 0.18 * a + ')');
      });
      L.washrooms.forEach(function (w) { drawDoorLeaves(g, c, w); drawFloorDecals(g, c, w, now); RD.wrHits.push({ w: w, x0: X(c, w.ox), x1: X(c, w.ox + w.w), y0: Y(c, 0, WALL) - 0.6 * c.S, y1: Y(c, 6.2) }); });
      var items = [];
      S0.people.forEach(function (p) { if (p.lvl === c.lv && p.y < 6.0) items.push({ y: p.y, p: p }); });
      L.washrooms.forEach(function (w) {
        items.push({ y: 1.6, f: function () { drawBank(g, c, w); } });
        items.push({ y: w.screen.y + 0.1, f: function () { drawScreen(g, c, w); } });
        items.push({ y: w.vanity.y0 + 0.01, f: function () { drawVanity(g, c, w, now); } });
      });
      items.sort(function (a, b) { return a.y - b.y; });
      items.forEach(function (it) { if (it.p) drawPerson(g, it.p, X(c, it.p.x), Y(c, it.p.y), c.S, now); else it.f(); });
    });
    g.drawImage(RD.fac.c, 0, 0, RD.w, RD.h);
    RD.cams.forEach(function (c) {
      var L = S0.levels[c.lv], items = [];
      S0.people.forEach(function (p) { if (p.lvl === c.lv && p.y >= 6.0) items.push({ y: p.y, p: p }); });
      S0.cleaners.forEach(function (cl) {
        if (cl.lvl !== c.lv) return;
        if (cl.cartParked) items.push({ y: cl.cartParked.y, f: function () { drawCart(g, c, cl.cartParked.x, cl.cartParked.y); } });
        else if (cl.cart && cl.y >= 6.0) { var dx = cl.face === 'E' ? 0.7 : cl.face === 'W' ? -0.7 : 0, dy = cl.face === 'S' ? 0.5 : cl.face === 'N' ? -0.5 : 0.05; items.push({ y: cl.y + dy, f: function () { drawCart(g, c, cl.x + dx, cl.y + dy); } }); }
      });
      L.washrooms.forEach(function (w) { if (w.wetSign) items.push({ y: w.wetSign.y, f: function () { drawSign(g, c, w.wetSign.x, w.wetSign.y); } }); });
      items.sort(function (a, b) { return a.y - b.y; });
      items.forEach(function (it) { if (it.p) drawPerson(g, it.p, X(c, it.p.x), Y(c, it.p.y), c.S, now); else it.f(); });
    });
    g.drawImage(RD.front.c, 0, 0, RD.w, RD.h);
    var T = Sim.tod(S0.t);
    if (T.hf >= C.mallClose + 0.5 || T.hf < C.mallOpen - 0.5) {
      RD.cams.forEach(function (c) { g.fillStyle = 'rgba(6,10,20,0.38)'; g.fillRect(0, Y(c, 6.15), RD.w, Y(c, 9.6) - Y(c, 6.15)); });
    }
    // overlays: sensors, count flashes, labels
    RD.cams.forEach(function (c) {
      var L = S0.levels[c.lv];
      L.washrooms.forEach(function (w) { drawSensors(g, c, w, now); });
      S0.fx.forEach(function (f) {
        if (RD.clean || f.w.level !== c.lv) return;
        var a = Math.max(0, (now - f.t0) / 1400), x = X(c, f.x), y = Y(c, f.w.vs.y, 2.0) - a * 22;
        g.globalAlpha = Math.max(0, 1 - a);
        g.font = '700 ' + Math.max(11, 0.2 * c.S) + 'px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center';
        g.fillStyle = 'rgba(8,14,22,0.75)'; var txt = f.dir === 'in' ? '+1 IN' : '+1 OUT', tw = g.measureText(txt).width + 10;
        rr(g, x - tw / 2, y - 9, tw, 18, 4); g.fill();
        g.fillStyle = f.dir === 'in' ? '#5be39a' : '#ffc857'; g.textBaseline = 'middle'; g.fillText(txt, x, y);
        g.globalAlpha = 1; g.textAlign = 'left';
      });
      drawLabels(g, c, L);
    });
    if (RD.hover) { var h = RD.hits.filter(function (x) { return x.d === RD.hover; })[0]; if (h) { g.strokeStyle = '#35c6f4'; g.lineWidth = 2; g.beginPath(); g.arc(h.x, h.y, h.r + 3, 0, 6.2832); g.stroke(); } }
  }

  function drawLabels(g, c, L) {
    var S = c.S, fs = Math.max(11, Math.min(15, 0.25 * S)), y = Y(c, -0.15, WALL) - 0.3 * S;
    g.textBaseline = 'middle';
    g.font = '700 ' + fs + 'px "Segoe UI", system-ui, sans-serif';
    g.font = '800 ' + fs + 'px "Segoe UI", system-ui, sans-serif';
    var lvTxt = L.short, lvW = g.measureText(lvTxt).width + 12;
    g.fillStyle = '#35c6f4'; rr(g, X(c, -0.25), y - fs * 0.75, lvW, fs * 1.5, 4); g.fill();
    g.fillStyle = '#06121c'; g.fillText(lvTxt, X(c, -0.25) + 6, y);
    var minX = X(c, -0.25) + lvW + 0.35 * S + 10;
    if (RD.clean) return;
    L.washrooms.forEach(function (w) {
      var W = Sim.Platform.wr[w.id], inside = Math.max(0, W.todayIn - W.todayOut);
      var cleaning = w.wetSign != null, odour = W.nh3 != null && W.nh3 >= C.thresholds.nh3;
      var low = Object.keys(W.tissue).some(function (k) { return W.tissue[k] < C.thresholds.tissueLow; });
      var st = cleaning ? ['CLEANING', '#35c6f4'] : odour || low ? ['ATTENTION', '#fbb315'] : ['OK', '#0aac23'];
      var x = Math.max(minX, X(c, w.ox + 0.6)), icon = w.gender === 'M' ? '#4ea1ff' : '#ff6fa8';
      g.font = '700 ' + fs + 'px "Segoe UI", system-ui, sans-serif';
      var t1 = S < 42 ? w.id + ' · ' + w.signEn : w.id + '  ' + w.sign + ' / ' + w.signEn;
      drawPicto(g, x - 0.35 * S + 4, y, fs * 0.75, w.gender, icon);
      g.fillStyle = '#e3ebf5'; g.fillText(t1, x, y);
      var tx = x + g.measureText(t1).width + 12;
      g.font = '600 ' + (fs - 1) + 'px "Segoe UI", system-ui, sans-serif';
      var t2 = 'Inside ' + inside, tw2 = g.measureText(t2).width;
      g.fillStyle = '#8fa1b5'; g.fillText(t2, tx, y);
      var sx = tx + tw2 + 10, sw = g.measureText(st[0]).width + 18;
      g.fillStyle = 'rgba(255,255,255,0.06)'; rr(g, sx, y - fs * 0.7, sw, fs * 1.4, fs * 0.7); g.fill();
      ell(g, sx + 8, y, 3.2, 3.2, st[1]); g.fillStyle = '#e3ebf5'; g.fillText(st[0], sx + 14, y);
    });
  }

  function resize() {
    var r = RD.cv.getBoundingClientRect();
    RD.dpr = Math.min(2, window.devicePixelRatio || 1);
    RD.w = Math.max(200, Math.floor(r.width)); RD.h = Math.max(160, Math.floor(r.height));
    RD.cv.width = RD.w * RD.dpr; RD.cv.height = RD.h * RD.dpr;
    layout(); RD.dirty = true;
    frame(performance.now()); // resizing clears the canvas; repaint now rather than on the next tick
  }

  window.Render = {
    RD: RD,
    init: function (cv) { RD.cv = cv; RD.g = cv.getContext('2d'); resize(); new ResizeObserver(resize).observe(cv); },
    setView: function (v) { RD.view = v; layout(); RD.dirty = true; },
    frame: frame,
    setClean: function (v) { RD.clean = v; },
    drawPerson: drawPerson, // reused by the operations-room scene
    pickWashroom: function (x, y) { var h = (RD.wrHits || []).filter(function (r) { return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1; })[0]; return h ? h.w : null; },
    anchor: anchor,
    // Screen point -> floor-plan metres on the plane at depth y of level lv (for dragging sensors).
    unproject: function (sx, sy, lv, y) {
      var c = (RD.cams || []).filter(function (k) { return k.lv === lv; })[0];
      return c ? { x: (sx - c.OX) / c.S, z: (y * K - (sy - c.OY) / c.S) / ZF } : null;
    },
    pick: function (x, y) { var best = null, bd = 1e9; RD.hits.forEach(function (h) { var d = Math.hypot(h.x - x, h.y - y); if (d < h.r && d < bd) { bd = d; best = h.d; } }); return best; }
  };
})();
