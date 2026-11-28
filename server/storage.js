/* Where the box keeps its data, how full that disk is, which other drives the device has, and moving the data to one of them.
 * The data folder holds washroom.db (readings, jobs, reports, messages), site.json (setup) and photos/. */
import { statfsSync, existsSync, readdirSync, statSync, readFileSync, mkdirSync, copyFileSync, writeFileSync, accessSync, constants } from 'node:fs';
import { join, resolve } from 'node:path';

export function disk(path) {
  try { const s = statfsSync(path); return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { return null; }
}

function sizeOf(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  return st.isDirectory() ? readdirSync(path).reduce((a, f) => a + sizeOf(join(path, f)), 0) : st.size;
}

// What the data folder uses, and how long the disk lasts at the current rate.
export function usage(dir, oldestT, now) {
  const db = ['washroom.db', 'washroom.db-wal', 'washroom.db-shm'].reduce((a, f) => a + sizeOf(join(dir, f)), 0);
  const photos = sizeOf(join(dir, 'photos')), d = disk(dir) || { total: 0, free: 0 };
  const days = oldestT ? Math.max(1, (now - oldestT) / 86400e3) : null, perDay = days ? db / days : null;
  return { dir: resolve(dir), db, photos, total: d.total, free: d.free, perDay, daysLeft: perDay ? Math.floor(d.free / perDay) : null };
}

// Drives this device has, so the data can go to the biggest or to a USB disk (Raspberry Pi with a small SD card).
export function drives() {
  const list = [];
  if (process.platform === 'win32') {
    for (const L of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { const p = L + ':\\', d = existsSync(p) && disk(p); if (d && d.total) list.push({ path: p, ...d }); }
  } else {
    const seen = new Set(['/']);
    try {
      for (const line of readFileSync('/proc/mounts', 'utf8').split('\n')) {
        const mp = (line.split(' ')[1] || '').replace(/\\040/g, ' ');
        if (/^\/(media|mnt|run\/media|data|srv|home)(\/|$)/.test(mp)) seen.add(mp);
      }
    } catch { /* not Linux: only the main disk */ }
    for (const p of seen) { const d = disk(p); if (d && d.total) list.push({ path: p, ...d }); }
  }
  return list.sort((a, b) => b.free - a.free);
}

// Copy everything to <target>/smart-washroom-data. The database is copied with VACUUM INTO, which is safe while the box runs.
export function moveData(db, from, target) {
  const to = join(resolve(target), 'smart-washroom-data');
  if (resolve(to) === resolve(from)) throw new Error('the data is already there');
  mkdirSync(join(to, 'photos'), { recursive: true });
  accessSync(to, constants.W_OK);
  const need = usage(from).db + usage(from).photos, d = disk(to);
  if (!d || d.free < need * 2 + 50e6) throw new Error('not enough free space there');
  if (existsSync(join(to, 'washroom.db'))) throw new Error('that place already has washroom data: pick another drive or remove it first');
  db.exec(`VACUUM INTO '${join(to, 'washroom.db').replace(/'/g, "''")}'`);
  copyFileSync(join(from, 'site.json'), join(to, 'site.json'));
  const ph = join(from, 'photos');
  if (existsSync(ph)) for (const f of readdirSync(ph)) copyFileSync(join(ph, f), join(to, 'photos', f));
  return to;
}

// The data folder: DATA_DIR if set, else the place chosen on the setup page (data-location.json next to the app), else ./data.
export function dataDirFor(root, env) {
  if (env.DATA_DIR) return env.DATA_DIR;
  try { const p = JSON.parse(readFileSync(join(root, 'data-location.json'), 'utf8').replace(/^﻿/, '')).dir; if (p && existsSync(p)) return p; } catch { /* none chosen */ }
  return join(root, 'data');
}
export function rememberDataDir(root, dir) { writeFileSync(join(root, 'data-location.json'), JSON.stringify({ dir }, null, 2)); }
