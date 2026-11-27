/* Milesight LoRaWAN payload codec for GS301, WS201, VS350.
 * Byte layout mirrors the official decoders in github.com/Milesight-IoT/SensorDecoders
 * (gs-series/gs301, ws-series/ws201, vs-series/vs350): [channel id][channel type][data, little-endian].
 * Loadable in the browser (window.MSCodec) and in node (module.exports) for cross-checking. */
(function (root) {
  'use strict';

  var FPORT = 85; // Milesight default application port

  function u8(v) { return [v & 0xff]; }
  function u16(v) { v = ((v % 0x10000) + 0x10000) % 0x10000; return [v & 0xff, (v >>> 8) & 0xff]; }
  function i16(v) { return u16(v < 0 ? v + 0x10000 : v); }
  function clampInt(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(v))); }

  function rdU16(b, i) { return (b[i + 1] << 8) | b[i]; }
  function rdI16(b, i) { var v = rdU16(b, i); return v > 0x7fff ? v - 0x10000 : v; }

  // ---------- encoders: readings -> bytes ----------
  function encodeGS301(r) {
    return [].concat(
      [0x01, 0x75], u8(clampInt(r.battery, 0, 100)),
      [0x02, 0x67], i16(clampInt(r.temperature * 10, -400, 850)),
      [0x03, 0x68], u8(clampInt(r.humidity * 2, 0, 200)),
      [0x04, 0x7d], u16(clampInt(r.nh3 * 100, 0, 0xfffd)),
      [0x06, 0x7d], u16(clampInt(r.h2s * 1000, 0, 0xfffd)) // 0.001 ppm channel (fw >= v1.2)
    );
  }

  function encodeWS201(r) {
    return [].concat(
      [0x01, 0x75], u8(clampInt(r.battery, 0, 100)),
      [0x03, 0x82], u16(clampInt(r.distance, 0, 0xffff)),
      [0x04, 0xd6], u8(clampInt(r.remaining, 0, 100))
    );
  }

  function encodeVS350(r) {
    var out = [];
    if (r.battery != null) out = out.concat([0x01, 0x75], u8(clampInt(r.battery, 0, 100)));
    out = out.concat(
      [0x03, 0x67], i16(clampInt(r.temperature * 10, -400, 850)),
      [0x04, 0xcc], u16(r.total_in), u16(r.total_out),   // uint16 counters wrap at 65535 like the device
      [0x05, 0xcc], u16(r.period_in), u16(r.period_out)
    );
    return out;
  }

  // ---------- decoder: same channel handling as the official decoders ----------
  // Returns { data: <official decoded JSON>, segments: [{start,len,ch,ty,name,explain}] }
  function decode(model, bytes) {
    var d = {}, seg = [];
    for (var i = 0; i < bytes.length;) {
      var ch = bytes[i], ty = bytes[i + 1], s = i;
      i += 2;
      var hx = function (a, n) { return bytes.slice(a, a + n).map(hex2).join(' '); };
      if (ch === 0x01 && ty === 0x75) {
        d.battery = bytes[i];
        seg.push(mk(s, 3, 'battery', 'uint8 0x' + hex2(bytes[i]) + ' = ' + d.battery + ' %'));
        i += 1;
      } else if (ty === 0x67 && ((model === 'GS301' && ch === 0x02) || (model === 'VS350' && ch === 0x03))) {
        var t = rdI16(bytes, i);
        d.temperature = t / 10;
        seg.push(mk(s, 4, 'temperature', 'int16 LE [' + hx(i, 2) + '] → 0x' + hex4(t) + ' = ' + t + ' ÷ 10 = ' + d.temperature + ' °C'));
        i += 2;
      } else if (model === 'GS301' && ch === 0x03 && ty === 0x68) {
        d.humidity = bytes[i] / 2;
        seg.push(mk(s, 3, 'humidity', 'uint8 0x' + hex2(bytes[i]) + ' = ' + bytes[i] + ' ÷ 2 = ' + d.humidity + ' %RH'));
        i += 1;
      } else if (model === 'GS301' && ty === 0x7d && (ch === 0x04 || ch === 0x05 || ch === 0x06)) {
        var raw = rdU16(bytes, i), key = ch === 0x04 ? 'nh3' : 'h2s', div = ch === 0x06 ? 1000 : 100;
        if (raw === 0xfffe || raw === 0xffff) {
          d[key + '_sensor_status'] = raw === 0xfffe ? 'polarizing' : 'error';
          seg.push(mk(s, 4, key, 'status code 0x' + hex4(raw)));
        } else {
          d[key] = raw / div;
          seg.push(mk(s, 4, key, 'uint16 LE [' + hx(i, 2) + '] → ' + raw + ' ÷ ' + div + ' = ' + d[key] + ' ppm'));
        }
        i += 2;
      } else if (model === 'WS201' && ch === 0x03 && ty === 0x82) {
        d.distance = rdU16(bytes, i);
        seg.push(mk(s, 4, 'distance', 'uint16 LE [' + hx(i, 2) + '] → ' + d.distance + ' mm'));
        i += 2;
      } else if (model === 'WS201' && ch === 0x04 && ty === 0xd6) {
        d.remaining = bytes[i];
        seg.push(mk(s, 3, 'remaining', 'uint8 0x' + hex2(bytes[i]) + ' = ' + d.remaining + ' %'));
        i += 1;
      } else if (model === 'VS350' && ty === 0xcc && (ch === 0x04 || ch === 0x05)) {
        var p = ch === 0x04 ? 'total' : 'period';
        d[p + '_in'] = rdU16(bytes, i);
        d[p + '_out'] = rdU16(bytes, i + 2);
        seg.push(mk(s, 6, p + '_in / ' + p + '_out', 'uint16 LE [' + hx(i, 2) + '] = ' + d[p + '_in'] + ' in · [' + hx(i + 2, 2) + '] = ' + d[p + '_out'] + ' out'));
        i += 4;
      } else {
        break; // unknown channel: stop, as the official decoders do
      }
    }
    return { data: d, segments: seg };

    function mk(start, len, name, explain) { return { start: start, len: len, ch: bytes[start], ty: bytes[start + 1], name: name, explain: explain }; }
  }

  function hex2(b) { return (b < 16 ? '0' : '') + b.toString(16).toUpperCase(); }
  function hex4(v) { return ('000' + (v & 0xffff).toString(16).toUpperCase()).slice(-4); }
  function toHex(bytes) { return bytes.map(hex2).join(''); }

  var ENCODERS = { GS301: encodeGS301, WS201: encodeWS201, VS350: encodeVS350 };
  function encode(model, readings) { return ENCODERS[model](readings); }

  // Round-trip self-test. Returns {ok, results:[...]}
  function selfTest() {
    var cases = [
      ['GS301', { battery: 98, temperature: 25.4, humidity: 63.5, nh3: 1.27, h2s: 0.018 }],
      ['GS301', { battery: 100, temperature: -3.2, humidity: 0, nh3: 0, h2s: 0 }],
      ['GS301', { battery: 5, temperature: 41.9, humidity: 99.5, nh3: 12.34, h2s: 0.512 }],
      ['WS201', { battery: 97, distance: 62, remaining: 69 }],
      ['WS201', { battery: 100, distance: 0, remaining: 100 }],
      ['WS201', { battery: 1, distance: 1200, remaining: 0 }],
      ['VS350', { battery: 99, temperature: 26.8, total_in: 18, total_out: 22, period_in: 19, period_out: 20 }],
      ['VS350', { temperature: 25.1, total_in: 65535, total_out: 0, period_in: 0, period_out: 65535 }]
    ];
    var results = cases.map(function (c) {
      var bytes = encode(c[0], c[1]), dec = decode(c[0], bytes).data, bad = [];
      Object.keys(c[1]).forEach(function (k) { if (c[1][k] != null && dec[k] !== c[1][k]) bad.push(k + ': ' + c[1][k] + ' vs ' + dec[k]); });
      return { model: c[0], hex: toHex(bytes), ok: bad.length === 0, bad: bad };
    });
    // Official README examples must decode identically.
    var official = [
      ['GS301', '01756402671C01036864047D0000057D0100', { battery: 100, temperature: 28.4, humidity: 50, nh3: 0, h2s: 0.01 }],
      ['WS201', '01756403823E0004D645', { battery: 100, distance: 62, remaining: 69 }],
      ['VS350', '04CC1200160005CC13001400', { total_in: 18, total_out: 22, period_in: 19, period_out: 20 }]
    ];
    official.forEach(function (o) {
      var b = o[1].match(/../g).map(function (h) { return parseInt(h, 16); });
      var got = decode(o[0], b).data, ok = JSON.stringify(got) === JSON.stringify(o[2]);
      results.push({ model: o[0] + ' (README)', hex: o[1], ok: ok, bad: ok ? [] : [JSON.stringify(got)] });
    });
    return { ok: results.every(function (r) { return r.ok; }), results: results };
  }

  var api = { FPORT: FPORT, encode: encode, decode: decode, toHex: toHex, hex2: hex2, selfTest: selfTest };
  root.MSCodec = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
