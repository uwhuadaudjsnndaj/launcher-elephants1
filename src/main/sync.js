'use strict';

const fsp = require('fs').promises;
const path = require('path');
const { sha1File, downloadFile, walk, safeJoin, pool } = require('./util');

function urlFor(f, baseUrl) {
  if (f.url) return f.url;
  return `${baseUrl}/files/${f.path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Sincroniza el modpack: verifica hashes, descarga lo que falta o cambió
 * y borra lo que sobra en las carpetas administradas (por defecto "mods").
 */
async function syncModpack({ manifest, gameDir, optional = {}, baseUrl, retries = 4, concurrency = 4, report }) {
  const root = path.resolve(gameDir);
  await fsp.mkdir(root, { recursive: true });

  const wanted = (manifest.files || []).filter((f) => {
    if (f.required !== false) return true;
    return optional[f.path] !== undefined ? !!optional[f.path] : f.default === true;
  });

  // 1) Verificación
  const pending = [];
  let i = 0;
  for (const f of wanted) {
    const dest = safeJoin(root, f.path);
    report('sync', (wanted.length ? i / wanted.length : 1) * 0.2, `Verificando ${path.basename(f.path)}`);
    let ok = false;
    try {
      const st = await fsp.stat(dest);
      if (!f.size || st.size === f.size) {
        ok = f.sha1 ? (await sha1File(dest)).toLowerCase() === String(f.sha1).toLowerCase() : true;
      }
    } catch {}
    if (!ok) pending.push({ f, dest });
    i++;
  }

  // 2) Descarga (solo lo que falta o cambió)
  const total = pending.reduce((a, p) => a + (p.f.size || 0), 0);
  let done = 0;
  let finished = 0;
  if (pending.length) report('sync', 0.2, `Descargando ${pending.length} archivo(s)`);
  await pool(pending, concurrency, async ({ f, dest }) => {
    await downloadFile(urlFor(f, baseUrl), dest, {
      sha1: f.sha1,
      retries,
      onBytes: (n) => {
        done += n;
        const frac = total ? Math.max(0, Math.min(1, done / total)) : finished / pending.length;
        report('sync', 0.2 + 0.8 * frac, `Descargando ${path.basename(f.path)}`);
      },
    });
    finished++;
  });

  // 3) Limpieza de lo que sobra
  const keep = new Set(wanted.map((f) => safeJoin(root, f.path).toLowerCase()));
  let removed = 0;
  for (const dir of manifest.managedDirs || ['mods']) {
    for (const file of await walk(safeJoin(root, dir))) {
      if (!keep.has(file.toLowerCase())) {
        await fsp.rm(file, { force: true });
        removed++;
      }
    }
  }

  report('sync', 1, 'Modpack al día');
  return { total: wanted.length, downloaded: pending.length, removed };
}

module.exports = { syncModpack };
