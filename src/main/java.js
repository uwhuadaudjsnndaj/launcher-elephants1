'use strict';

const fsp = require('fs').promises;
const path = require('path');
const { execFile } = require('child_process');
const extract = require('extract-zip');
const tar = require('tar');
const { downloadFile } = require('./util');

async function findJavaBin(dir, depth = 0) {
  if (depth > 6) return null;
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  if (path.basename(dir) === 'bin' && entries.some((e) => e.isFile() && e.name === exe)) {
    return path.join(dir, exe);
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const r = await findJavaBin(path.join(dir, e.name), depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function works(bin) {
  return new Promise((resolve) => {
    execFile(bin, ['-version'], { timeout: 20000, windowsHide: true }, (err) => resolve(!err));
  });
}

/**
 * Garantiza un Java (JRE Temurin) propio del launcher. Lo descarga de Adoptium la primera vez.
 */
async function ensureJava({ major, runtimeDir, report }) {
  const dir = path.join(runtimeDir, `jre-${major}`);
  let bin = await findJavaBin(dir);
  if (bin && (await works(bin))) {
    report('java', 1, `Java ${major} listo`);
    return bin;
  }

  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(runtimeDir, { recursive: true });

  const osName = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform];
  const arch = { x64: 'x64', arm64: 'aarch64', ia32: 'x32' }[process.arch];
  if (!osName || !arch) throw new Error(`Plataforma no soportada: ${process.platform}/${process.arch}`);

  const url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;
  const archive = path.join(runtimeDir, `jre-${major}.download`);

  let total = 0;
  let got = 0;
  report('java', 0, `Descargando Java ${major}`);
  await downloadFile(url, archive, {
    retries: 4,
    onTotal: (t) => (total = t),
    onBytes: (n) => {
      got += n;
      if (total) report('java', Math.min(0.9, (got / total) * 0.9), `Descargando Java ${major}`);
    },
  });

  report('java', 0.92, 'Instalando Java');
  const tmp = dir + '.tmp';
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  if (process.platform === 'win32') await extract(archive, { dir: tmp });
  else await tar.x({ file: archive, cwd: tmp });
  await fsp.rename(tmp, dir);
  await fsp.rm(archive, { force: true });

  bin = await findJavaBin(dir);
  if (!bin || !(await works(bin))) throw new Error('No se pudo instalar Java automáticamente');
  report('java', 1, `Java ${major} listo`);
  return bin;
}

module.exports = { ensureJava };
