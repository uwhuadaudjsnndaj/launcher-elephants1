#!/usr/bin/env node
'use strict';

/**
 * Genera web/manifest.json a partir de una carpeta de mods.
 *
 *   tools/mods/*.jar            -> obligatorios
 *   tools/mods/optional/*.jar   -> opcionales (activables desde Ajustes)
 *   tools/files/**              -> archivos extra (config/, resourcepacks/, ...) ruta relativa al juego
 *
 * Copia todo a web/files/ listo para subir. Sube la carpeta web/ a public_html/launcher/
 *
 * Uso: node tools/generate-manifest.js [--mods dir] [--extra dir] [--out file]
 *        [--base https://elephantcreators.com/launcher/files  (opcional: URLs absolutas)] [--version 1.0.1] [--note "texto"] [--no-news]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  args[a.slice(2)] = next && !next.startsWith('--') ? process.argv[++i] : true;
}

const modsDir = path.resolve(root, args.mods || 'tools/mods');
const extraDir = path.resolve(root, args.extra || 'tools/files');
const outFile = path.resolve(root, args.out || 'web/manifest.json');
const stageDir = path.resolve(path.dirname(outFile), 'files');
// Sin --base los archivos no llevan "url": el launcher los busca en <baseUrl>/files/<ruta>,
// así el mismo manifest sirve para pruebas locales y para el hosting.
const baseUrl = args.base ? String(args.base).replace(/\/+$/, '') : '';

const toPosix = (p) => p.split(path.sep).join('/');
const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const urlFor = (rel) => `${baseUrl}/${rel.split('/').map(encodeURIComponent).join('/')}`;

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

// Manifest base: el existente o el de ejemplo (se conservan servidor, discord, news, etc.)
const baseFile = [outFile, path.resolve(root, 'web/manifest.example.json')].find((f) => fs.existsSync(f));
const base = baseFile ? JSON.parse(fs.readFileSync(baseFile, 'utf8')) : {};
const previous = new Map((base.files || []).map((f) => [f.path, f]));

const entries = [];
const seen = new Set();

function add(src, rel, required) {
  if (seen.has(rel)) throw new Error(`Ruta duplicada en el manifest: ${rel}`);
  seen.add(rel);
  const prev = previous.get(rel) || {};
  const entry = {
    path: rel,
    name: prev.name || (rel.endsWith('.jar') ? path.basename(rel, '.jar') : path.basename(rel)),
    ...(prev.description ? { description: prev.description } : {}),
    ...(baseUrl ? { url: urlFor(rel) } : {}),
    sha1: sha1(src),
    size: fs.statSync(src).size,
    required,
  };
  if (!required) entry.default = prev.default === true;
  entries.push({ entry, src });
}

// mods
for (const file of fs.existsSync(modsDir) ? fs.readdirSync(modsDir) : []) {
  const full = path.join(modsDir, file);
  if (fs.statSync(full).isFile() && file.toLowerCase().endsWith('.jar')) add(full, `mods/${file}`, true);
}
const optDir = path.join(modsDir, 'optional');
for (const file of fs.existsSync(optDir) ? fs.readdirSync(optDir) : []) {
  const full = path.join(optDir, file);
  if (fs.statSync(full).isFile() && file.toLowerCase().endsWith('.jar')) add(full, `mods/${file}`, false);
}
// extras
for (const full of walk(extraDir)) {
  if (path.relative(extraDir, full).split(path.sep).some((seg) => seg.startsWith('.'))) continue; // el hosting (nginx) bloquea rutas con punto
  add(full, toPosix(path.relative(extraDir, full)), true);
}

entries.sort((a, b) => a.entry.path.localeCompare(b.entry.path));

// ---------- changelog automático ----------
// Compara el manifest anterior con los archivos actuales y arma la entrada de "Novedades".
const isJar = (p) => p.toLowerCase().endsWith('.jar');
// "sodium-forge-1.20.1-0.5.3.jar" -> { id: "sodium-forge", ver: "1.20.1-0.5.3" }
function parseMod(rel) {
  const file = path.basename(rel, '.jar');
  const m = file.match(/^(.+?)[-_+ ]v?(\d[\w.+-]*)$/);
  return m ? { id: m[1].toLowerCase(), name: pretty(m[1]), ver: m[2] } : { id: file.toLowerCase(), name: pretty(file), ver: '' };
}
function pretty(id) {
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

function diff(prevFiles, nextFiles) {
  const prev = new Map(prevFiles.map((f) => [f.path, f]));
  const next = new Map(nextFiles.map((f) => [f.path, f]));
  const out = { added: [], updated: [], removed: [] };
  const goneMods = [];
  const newMods = [];
  let cfgChanged = 0;
  let cfgAdded = 0;

  for (const [rel, f] of next) {
    const old = prev.get(rel);
    if (!old) {
      if (isJar(rel)) newMods.push(rel);
      else cfgAdded++;
    } else if (old.sha1 !== f.sha1) {
      if (isJar(rel)) out.updated.push(`${parseMod(rel).name} (build actualizado)`);
      else cfgChanged++;
    }
  }
  for (const rel of prev.keys()) if (!next.has(rel) && isJar(rel)) goneMods.push(rel);

  // misma id con otra versión = actualización; el resto = añadido / eliminado
  const goneById = new Map(goneMods.map((r) => [parseMod(r).id, r]));
  for (const rel of newMods) {
    const n = parseMod(rel);
    const oldRel = goneById.get(n.id);
    if (oldRel) {
      const o = parseMod(oldRel);
      out.updated.push(o.ver && n.ver ? `${n.name} ${o.ver} → ${n.ver}` : `${n.name} actualizado`);
      goneById.delete(n.id);
    } else out.added.push(n.ver ? `${n.name} ${n.ver}` : n.name);
  }
  for (const rel of goneById.values()) out.removed.push(parseMod(rel).name);
  if (cfgAdded) out.added.push(`${cfgAdded} archivo${cfgAdded === 1 ? '' : 's'} de configuración`);
  if (cfgChanged) out.updated.push(`${cfgChanged} archivo${cfgChanged === 1 ? '' : 's'} de configuración`);
  for (const k of Object.keys(out)) out[k].sort((x, y) => x.localeCompare(y));
  return out;
}

const changes = diff(base.files || [], entries.map((e) => e.entry));
const hasChanges = changes.added.length + changes.updated.length + changes.removed.length > 0;
const note = typeof args.note === 'string' ? args.note : '';

// versión: si hay cambios sube el parche solo (salvo que indiques --version)
let version = base.version || '1.0.0';
const bump = () => {
  const p = version.split('.').map((n) => parseInt(n, 10) || 0);
  while (p.length < 3) p.push(0);
  p[2]++;
  return p.join('.');
};
if (typeof args.version === 'string') version = args.version;
else if (args.bump || (hasChanges && !args['no-bump'])) version = bump();

let news = Array.isArray(base.news) ? base.news.slice() : [];
if ((hasChanges || note) && !args['no-news']) {
  const n = changes.added.length + changes.updated.length + changes.removed.length;
  const first = !(base.files || []).length;
  news.unshift({
    version,
    date: new Date().toISOString().slice(0, 10),
    title: first ? `Modpack v${version}` : `Actualización v${version}`,
    ...(note ? { note } : {}),
    added: changes.added,
    updated: changes.updated,
    removed: changes.removed,
  });
  news = news.slice(0, 8);
  console.log(`    Novedades: +${changes.added.length} ~${changes.updated.length} -${changes.removed.length} (${n} cambios)`);
}

const manifest = { ...base, version, news, generated: new Date().toISOString(), files: entries.map((e) => e.entry) };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(manifest, null, 2) + '\n');

// copiar a web/files y limpiar sobrantes
const keep = new Set();
for (const { entry, src } of entries) {
  const dest = path.join(stageDir, ...entry.path.split('/'));
  keep.add(path.resolve(dest));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (!fs.existsSync(dest) || fs.statSync(dest).size !== entry.size || sha1(dest) !== entry.sha1) fs.copyFileSync(src, dest);
}
for (const f of walk(stageDir)) if (!keep.has(path.resolve(f)) && !path.basename(f).startsWith('.')) fs.rmSync(f);

const optional = entries.filter((e) => !e.entry.required).length;
console.log(`OK  v${version}: ${entries.length} archivos (${optional} opcionales) -> ${path.relative(root, outFile)}`);
console.log(`    Ahora haz commit y push de la carpeta web/ a GitHub`);
