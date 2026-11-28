/* Site configuration and physical layout (metres). Edit CONFIG to rename washrooms, change thresholds or intervals. */
(function () {
  'use strict';

  var CONFIG = {
    site: 'Smart Washroom Dashboard',
    city: 'Petaling Jaya, Selangor',
    tz: 8, // MYT = UTC+8
    gateway: { id: 'GW-01', model: 'Milesight UG65', eui: '24E124FFFEF4A1C2', where: 'L1 janitor room' }, // model assumed: the deck only says "a LoRaWAN gateway"
    region: 'AS923-1 (Malaysia)',
    freqs: [922.0, 922.2, 922.4, 922.6, 922.8, 923.0, 923.2, 923.4],
    mallOpen: 10, mallClose: 22,
    thresholds: { nh3: 5.0, h2s: 0.20, tissueLow: 25, usageClean: 300 },
    intervals: { VS350: 60, GS301: 300, WS201: 600 }, // uplink period, seconds
    speeds: [0, 1, 2, 5, 10, 30, 60],
    demoStart: '12:35',
    commissioned: Date.UTC(2026, 10, 9, 2, 0), // 9 Nov 2026 10:00 MYT
    rollLengthM: 300,
    cleaners: [['Siti Aminah', 0, 'F'], ['Kumar', 0, 'M'], ['Mei Ling', 1, 'F'], ['Rahman', 1, 'M']]
  };

  // Layout constants
  var DOOR_REST = 0.55; // vacant cubicle doors hang ajar (gravity hinges), as in the site photos
  var DEPTH = 6.0;          // washroom depth (y 0 = back wall, y 6 = mall facade)
  var CORR = [6.15, 9.3];   // corridor y-range, glass balustrade at 9.3
  var LEVEL_W = 18.9;

  function P(x, y) { return { x: x, y: y }; }

  function male(id, level, ox) {
    var w = {
      id: id, gender: 'M', level: level, ox: ox, w: 7.6,
      name: id, sign: 'TANDAS LELAKI', signEn: 'MALE',
      cubicles: [0, 1, 2].map(function (i) {
        var x0 = ox + 0.2 + i * 1.0;
        return { type: 'cubicle', n: i + 1, x0: x0, x1: x0 + 1.0, cx: x0 + 0.5, dx0: x0 + 0.18, dx1: x0 + 0.82,
          ax: x0 + 0.5, ay: 2.05, sx: x0 + 0.5, sy: 0.95, face: 'N', occupant: null, reserved: null, door: DOOR_REST, doorT: DOOR_REST };
      }),
      urinals: [3.95, 4.8, 5.65, 6.5].map(function (x, i) { return { type: 'urinal', n: i + 1, cx: ox + x, ax: ox + x, ay: 1.3, sx: ox + x, sy: 0.62, face: 'N', occupant: null }; }),
      basins: [0.85, 1.95, 3.05].map(function (x, i) { return { type: 'basin', n: i + 1, cx: ox + x, ax: ox + x, ay: 4.55, sx: ox + x, sy: 4.95, face: 'S', occupant: null }; }),
      dryers: [{ type: 'dryer', n: 1, cx: ox + 7.25, ax: ox + 7.25, ay: 1.9, sx: ox + 7.25, sy: 0.72, face: 'N', occupant: null }],
      dividers: [3.55, 4.375, 5.225, 6.075, 6.925].map(function (x) { return ox + x; }),
      pillar: { x0: ox + 3.25, x1: ox + 3.55, y1: 0.45 },
      gs: { x: ox + 3.4, y: 0.46, z: 1.75 },
      vanity: { x0: ox + 0.3, x1: ox + 3.6, y0: 5.4, y1: 6.0 },
      entrance: { x0: ox + 6.1, x1: ox + 7.4 },
      screen: { x0: ox + 5.7, x1: ox + 7.6, y: 4.9 },
      vs: { x: ox + 6.75, y: 5.6, z: 2.75, lx0: ox + 5.7, lx1: ox + 7.6 },
      nav: { out: P(ox + 6.75, 6.8), door: P(ox + 6.75, 6.1), vest: P(ox + 6.5, 5.25), gap: P(ox + 5.1, 5.2), pre: P(ox + 4.9, 4.5) },
      queue: [], mop: { x0: ox + 0.5, x1: ox + 7.1, y0: 2.4, y1: 4.5 }
    };
    for (var k = 0; k < 8; k++) w.queue.push(P(ox + 4.5 - k * 0.5, 4.15));
    return w;
  }

  function female(id, level, ox) {
    var w = {
      id: id, gender: 'F', level: level, ox: ox, w: 8.4,
      name: id, sign: 'TANDAS WANITA', signEn: 'FEMALE',
      cubicles: [0, 1, 2, 3, 4].map(function (i) {
        var x0 = ox + 0.25 + i * 1.15;
        return { type: 'cubicle', n: i + 1, x0: x0, x1: x0 + 1.15, cx: x0 + 0.575, dx0: x0 + 0.24, dx1: x0 + 0.91,
          ax: x0 + 0.575, ay: 2.05, sx: x0 + 0.575, sy: 0.95, face: 'N', occupant: null, reserved: null, door: DOOR_REST, doorT: DOOR_REST };
      }),
      urinals: [],
      basins: [4.8, 5.75, 6.7, 7.65].map(function (x, i) { return { type: 'basin', n: i + 1, cx: ox + x, ax: ox + x, ay: 4.55, sx: ox + x, sy: 4.95, face: 'S', occupant: null }; }),
      dryers: [6.85, 7.75].map(function (x, i) { return { type: 'dryer', n: i + 1, cx: ox + x, ax: ox + x, ay: 1.9, sx: ox + x, sy: 0.72, face: 'N', occupant: null }; }),
      dividers: [],
      pillar: { x0: ox + 6.05, x1: ox + 6.35, y1: 0.45 },
      gs: { x: ox + 6.2, y: 0.46, z: 1.75 },
      vanity: { x0: ox + 4.3, x1: ox + 8.1, y0: 5.4, y1: 6.0 },
      entrance: { x0: ox + 0.55, x1: ox + 1.85 },
      screen: { x0: ox + 0.0, x1: ox + 2.3, y: 4.9 },
      vs: { x: ox + 1.2, y: 5.6, z: 2.75, lx0: ox + 0.0, lx1: ox + 2.3 },
      nav: { out: P(ox + 1.2, 6.8), door: P(ox + 1.2, 6.1), vest: P(ox + 1.45, 5.25), gap: P(ox + 2.85, 5.2), pre: P(ox + 3.1, 4.5) },
      queue: [], mop: { x0: ox + 0.5, x1: ox + 8.0, y0: 2.4, y1: 4.5 }
    };
    for (var k = 0; k < 10; k++) w.queue.push(P(ox + 3.45 + k * 0.48, 4.05));
    return w;
  }

  function janitor(level, ox) {
    return { level: level, ox: ox, w: 2.0, door: { x0: ox + 0.55, x1: ox + 1.45 }, home: P(ox + 1.0, 3.3),
      nav: { door: P(ox + 1.0, 6.1), out: P(ox + 1.0, 6.8) }, gateway: level === 0 };
  }

  // spec: [{ no: 1, washrooms: [{ id, gender: 'M' | 'F' | 'U' }] }, ...] lowest level first. Default: the demo mall (M + F on 2 levels).
  // Washrooms sit left to right with the janitor room after the first one. Unisex/OKU rooms use the cubicle-only layout.
  function buildLevels(spec) {
    spec = spec || [1, 2].map(function (n) { return { no: n, washrooms: [{ id: 'M' + n, gender: 'M' }, { id: 'F' + n, gender: 'F' }] }; });
    var widest = 0;
    var levels = spec.map(function (lv, idx) {
      var x = 0.3, j = null, list = lv.washrooms.map(function (s, i) {
        var w = (s.gender === 'M' ? male : female)(s.id, idx, x);
        if (s.gender === 'U') { w.gender = 'U'; w.sign = 'TANDAS'; w.signEn = 'UNISEX / OKU'; }
        w.levelNo = lv.no;
        x += w.w + 0.15;
        if (i === 0) { j = janitor(idx, x); x += j.w + 0.15; } else x += 0.15;
        return w;
      });
      if (!j) j = janitor(idx, x);
      var used = Math.max(x, j.ox + j.w + 0.3);
      widest = Math.max(widest, used);
      return { used: used, idx: idx, no: lv.no, name: 'Level ' + lv.no, short: 'L' + lv.no, washrooms: list, janitor: j };
    });
    window.World.LEVEL_W = Math.max(widest, 10);
    levels.forEach(function (L) { L.W = window.World.LEVEL_W; });
    return levels;
  }

  // ---------- people appearance (Malaysian mall demographics) ----------
  var SKIN = ['#f3d5bd', '#eac3a0', '#dfb08a', '#cf9a72', '#b98059', '#9a6443', '#7a4b31', '#5e3824'];
  var HAIR = ['#151110', '#1d1613', '#241a15', '#2c2019', '#3a2a1f', '#4b3526'];
  var HAIR_DYED = ['#5e3f29', '#6f4a2e', '#7d5a3c', '#8a6a4f'];
  var HIJAB = ['#d8a7ab', '#d6c2a6', '#2f3b5a', '#1f1f24', '#7b2f3d', '#9db08a', '#ab9dca', '#8c6c5b', '#9b9ea6', '#3f7d7c', '#efe5d3', '#c97b63', '#5a6f8e', '#e3c8d6'];
  var TOP_M = ['#f2f2f0', '#22262d', '#2e4a6b', '#7d8b99', '#8b2e2e', '#3e6b4f', '#c9b48e', '#5c6bc0', '#e8dcc2', '#424a55', '#1f5f8b', '#b8463b', '#6d5a4a', '#9fb6c8'];
  var TOP_F = ['#f4efe8', '#e8b4b8', '#a3c4dc', '#2b2f36', '#d9c6a5', '#9a7fb5', '#c0504d', '#5f8f7a', '#f2d16b', '#e07a5f', '#3d5a80', '#b5838d', '#ffffff', '#7a9e9f', '#d4a5a5'];
  var BOTTOM = ['#34507a', '#273a56', '#1e1f24', '#b29f7c', '#5d626b', '#3f3f46', '#4a5a78'];
  var SKIRT = ['#2b2f36', '#5d4c6b', '#7b5e57', '#3d5a80', '#8c6c5b', '#4a4e69', '#9a8c98', '#6b4f4f'];
  var BAGS = ['#ffffff', '#c19a6b', '#1d1d1f', '#c0392b', '#e8d5b5', '#2c5f8a', '#d94f7a'];

  function makeLook(R, gender, kind) {
    var pick = function (a) { return a[(R() * a.length) | 0]; };
    var child = kind === 'child', elderly = !child && R() < 0.08;
    var L = { gender: gender, child: child, elderly: elderly, skin: pick(SKIN) };
    L.h = child ? 0.98 + R() * 0.28 : gender === 'M' ? 1.62 + R() * 0.18 : 1.5 + R() * 0.16;
    if (elderly) L.h -= 0.04;
    L.hair = elderly ? (R() < 0.6 ? '#b9b6b1' : '#8d8a86') : (R() < 0.15 ? pick(HAIR_DYED) : pick(HAIR));
    L.glasses = !child && R() < (elderly ? 0.6 : 0.2);
    if (gender === 'F') {
      L.hijab = R() < (child ? 0.3 : 0.55) ? pick(HIJAB) : null;
      L.hairStyle = L.hijab ? 'none' : pick(['long', 'long', 'ponytail', 'bob', 'bun', 'long']);
      L.top = pick(TOP_F);
      var r = R();
      if (L.hijab && r < 0.35) { L.outfit = 'kurung'; L.bottomStyle = 'longskirt'; L.bottom = L.top; }
      else if (r < 0.55) { L.outfit = 'tunic'; L.bottomStyle = R() < 0.5 ? 'pants' : 'longskirt'; L.bottom = L.bottomStyle === 'pants' ? pick(BOTTOM) : pick(SKIRT); }
      else if (r < 0.7 && !L.hijab) { L.outfit = 'blouse'; L.bottomStyle = 'skirt'; L.bottom = pick(SKIRT); }
      else { L.outfit = 'blouse'; L.bottomStyle = 'pants'; L.bottom = pick(BOTTOM); }
      L.sleeves = L.hijab || R() < 0.35 ? 'long' : 'short';
    } else {
      L.hijab = null;
      L.hairStyle = elderly && R() < 0.4 ? 'bald' : (R() < 0.12 ? 'buzz' : 'short');
      L.cap = !elderly && !child && R() < 0.12 ? pick(['#1f2833', '#8b1e1e', '#e8e2d0', '#2d4a6b', '#3b3b3b']) : null;
      L.songkok = elderly && !L.cap && R() < 0.35;
      L.top = pick(TOP_M);
      L.outfit = R() < 0.45 ? 'polo' : R() < 0.5 ? 'shirt' : 'tee';
      L.sleeves = L.outfit === 'shirt' && R() < 0.6 ? 'long' : 'short';
      L.bottomStyle = !elderly && R() < 0.12 ? 'shorts' : 'pants';
      L.bottom = pick(BOTTOM);
    }
    if (child) { L.top = pick(['#f6c445', '#e95f7d', '#4fb0e8', '#7bd389', '#ff8a5b', '#b388eb']); L.bottomStyle = gender === 'F' && R() < 0.5 ? 'skirt' : 'shorts'; }
    L.shoes = pick(['#1c1c1e', '#f1f1f1', '#6b4a33', '#2f3a4a', '#c9c1b5']);
    L.bag = !child && R() < 0.35 ? { color: pick(BAGS), side: R() < 0.5 ? -1 : 1 } : null;
    L.phone = !child && R() < 0.3;
    return L;
  }

  function cleanerLook(gender, R) {
    var L = makeLook(R, gender, 'adult');
    L.uniform = true; L.top = '#2f7f86'; L.bottom = '#25303a'; L.bottomStyle = 'pants'; L.outfit = 'polo'; L.sleeves = 'short';
    L.bag = null; L.phone = false; L.elderly = false; L.cap = null; L.songkok = false;
    if (gender === 'F') { L.hijab = '#2a6a70'; L.hairStyle = 'none'; L.sleeves = 'long'; }
    else { L.cap = '#2a6a70'; }
    return L;
  }

  // Colour per washroom id: the demo's four keep theirs, any other id gets the next palette colour.
  var PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#9b6bdf', '#e0457b', '#4fb0c6', '#8fb339'], WR_HEX = {};
  ['M1', 'F1', 'M2', 'F2'].forEach(function (id, i) { WR_HEX[id] = PALETTE[i]; });
  WR_HEX = new Proxy(WR_HEX, { get: function (o, k) { if (typeof k === 'string' && !(k in o)) o[k] = PALETTE[Object.keys(o).length % PALETTE.length]; return o[k]; } });

  window.World = { WR_HEX: WR_HEX,
    CONFIG: CONFIG, DOOR_REST: DOOR_REST, DEPTH: DEPTH, CORR: CORR, LEVEL_W: LEVEL_W,
    buildLevels: buildLevels, makeLook: makeLook, cleanerLook: cleanerLook
  };
})();
