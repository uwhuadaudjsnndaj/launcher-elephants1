'use strict';

// Registro único del launcher: lo escribe todo (launcher + Minecraft) en <carpeta del juego>/launcher.log
// y permite leer las últimas líneas para mostrarlas en el botón JUGAR cuando algo falla.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 2 * 1024 * 1024;
let file = null;
let stream = null;
let sessionStart = 0;

function setDir(dir) {
  const next = path.join(dir, 'launcher.log');
  if (next === file && stream) return file;
  close();
  fs.mkdirSync(dir, { recursive: true });
  try {
    if (fs.statSync(next).size > MAX_BYTES) fs.renameSync(next, next + '.old');
  } catch {}
  file = next;
  stream = fs.createWriteStream(file, { flags: 'a' });
  stream.on('error', () => {});
  return file;
}

function close() {
  if (stream) stream.end();
  stream = null;
}

// Nunca se guardan tokens: el registro se comparte con el staff para pedir ayuda.
const redact = (t) =>
  String(t)
    .replace(/(--(?:accessToken|xuid|clientId)[ =])\S+/gi, '$1***')
    .replace(/(access_token["':= ]+)[A-Za-z0-9._-]{12,}/gi, '$1***');

function log(msg, level = 'INFO') {
  const line = `[${new Date().toISOString()}] [${level}] ${redact(msg).trimEnd()}\n`;
  if (stream) stream.write(line);
}

// Marca el inicio de una sesión de juego para poder mostrar solo lo de esta vez.
function beginSession(title) {
  sessionStart = fs.existsSync(file || '') ? fs.statSync(file).size : 0;
  log(`==== ${title} ====`);
}

function tail(lines = 40, onlySession = false) {
  if (!file) return '';
  try {
    const st = fs.statSync(file);
    const from = Math.max(onlySession ? sessionStart : 0, st.size - 128 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    return buf.toString('utf8').split('\n').filter(Boolean).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

function clear() {
  if (!file) return;
  close();
  try {
    fs.writeFileSync(file, '');
  } catch {}
  stream = fs.createWriteStream(file, { flags: 'a' });
  stream.on('error', () => {});
  sessionStart = 0;
}

const filePath = () => file;

module.exports = { setDir, log, beginSession, tail, clear, close, filePath };
