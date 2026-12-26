'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const UA = 'ElephantsLauncher/1.0 (+https://elephantcreators.com)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sha1File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')));
  });
}

async function fetchJson(url, retries = 3) {
  let last;
  for (let i = 1; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      last = e;
      if (i < retries) await sleep(600 * i);
    }
  }
  throw last;
}

async function fetchText(url, retries = 3) {
  let last;
  for (let i = 1; i <= retries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      last = e;
      if (i < retries) await sleep(600 * i);
    }
  }
  throw last;
}

/**
 * Descarga con reintentos, detección de bloqueo (30 s sin datos) y verificación SHA-1.
 * onBytes(n) recibe los bytes nuevos (n negativo si se revierte un intento fallido).
 */
async function downloadFile(url, dest, opts = {}) {
  const { sha1, retries = 4, onBytes, onTotal } = opts;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  let last;

  for (let attempt = 1; attempt <= retries; attempt++) {
    let counted = 0;
    const ctl = new AbortController();
    let timer = setTimeout(() => ctl.abort(), 30000);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(), 30000);
    };
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (onTotal) onTotal(Number(res.headers.get('content-length')) || 0);

      const hash = crypto.createHash('sha1');
      const meter = new Transform({
        transform(chunk, _enc, cb) {
          bump();
          hash.update(chunk);
          counted += chunk.length;
          if (onBytes) onBytes(chunk.length);
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmp));

      if (sha1 && hash.digest('hex').toLowerCase() !== String(sha1).toLowerCase()) {
        throw new Error('el hash SHA-1 no coincide');
      }
      await fsp.rename(tmp, dest);
      clearTimeout(timer);
      return;
    } catch (e) {
      clearTimeout(timer);
      last = e;
      if (counted && onBytes) onBytes(-counted);
      await fsp.rm(tmp, { force: true });
      if (attempt < retries) await sleep(900 * attempt);
    }
  }
  throw new Error(`No se pudo descargar ${path.basename(dest)}: ${last && last.message}`);
}

async function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

function safeJoin(base, rel) {
  const root = path.resolve(base);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Ruta no válida en el manifest: ' + rel);
  }
  return full;
}

async function pool(items, limit, worker) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const item = items[idx++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

function sanitizeNick(name) {
  let n = String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_]/g, '')
    .slice(0, 16);
  if (n.length < 3) n = (n + 'Elephant').slice(0, 16);
  return n;
}

// UUID offline estándar de Minecraft/Bukkit: UUIDv3 de "OfflinePlayer:<nick>"
function offlineUUID(name) {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name).digest();
  h[6] = (h[6] & 0x0f) | 0x30;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

module.exports = {
  UA,
  sleep,
  sha1File,
  fetchJson,
  fetchText,
  downloadFile,
  walk,
  safeJoin,
  pool,
  sanitizeNick,
  offlineUUID,
};
