'use strict';

const fs = require('fs');
const path = require('path');
const { fetchJson } = require('./util');

/**
 * Descarga el manifest del hosting. Si no hay conexión usa la última copia guardada.
 */
async function getManifest({ url, cacheFile }) {
  try {
    const m = await fetchJson(`${url}?t=${Date.now()}`);
    validate(m);
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(m));
    } catch {}
    return m;
  } catch (err) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      validate(cached);
      return cached;
    } catch {
      throw new Error('No se pudo obtener el manifest del servidor: ' + err.message);
    }
  }
}

function validate(m) {
  if (!m || typeof m !== 'object') throw new Error('manifest inválido');
  if (!m.minecraft) throw new Error('manifest sin "minecraft"');
  if (!Array.isArray(m.files)) throw new Error('manifest sin lista "files"');
}

module.exports = { getManifest };
