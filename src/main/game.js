'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Client } = require('minecraft-launcher-core');
const { downloadFile, fetchText } = require('./util');
const logger = require('./logger');


// Perfiles de rendimiento (argumentos JVM). "standard" no añade nada.
const PERF = {
  standard: [],
  optimized: [
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=20',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapRegionSize=16M',
  ],
  low: ['-XX:+UseG1GC', '-XX:MaxGCPauseMillis=100', '-Xss1M'],
};

const TASK_LABELS = {
  assets: 'Descargando recursos de Minecraft',
  'assets-copy': 'Copiando recursos',
  classes: 'Descargando librerías',
  'classes-custom': 'Descargando librerías de Fabric',
  natives: 'Extrayendo componentes nativos',
};

const FABRIC_META = 'https://meta.fabricmc.net/v2/versions/loader';

// Guarda el perfil de Fabric en versions/ (si ya está, sirve sin conexión).
async function ensureFabric({ mc, loader, gameDir, report }) {
  if (!loader || loader === 'latest') {
    const list = JSON.parse(await fetchText(`${FABRIC_META}/${mc}`, 3));
    loader = (list.find((v) => v.loader.stable) || list[0]).loader.version;
  }
  const id = `fabric-loader-${loader}-${mc}`;
  const file = path.join(gameDir, 'versions', id, `${id}.json`);
  try {
    JSON.parse(await fsp.readFile(file, 'utf8'));
    return id;
  } catch {}
  report('game', 0, 'Instalando Fabric');
  await downloadFile(`${FABRIC_META}/${mc}/${loader}/profile/json`, file, { retries: 4 });
  return id;
}

async function launchGame({ manifest, gameDir, javaPath, account, ramMax, extra = {}, report }) {
  await fsp.mkdir(gameDir, { recursive: true });
  const log = (m) => logger.log(m);

  const mc = manifest.minecraft;
  const fabricId = await ensureFabric({ mc, loader: manifest.fabric, gameDir, report });

  const launcher = new Client();
  launcher.on('debug', log);
  launcher.on('data', log);
  launcher.on('progress', (e) => {
    if (e && e.total) report('game', e.task / e.total, TASK_LABELS[e.type] || 'Preparando Minecraft');
  });
  const closed = new Promise((resolve) =>
    launcher.on('close', (code) => {
      log(`Minecraft cerrado (código ${code})`);
      resolve(code);
    })
  );

  const maxGb = Math.max(2, Number(ramMax) || 4);
  const options = {
    authorization: account,
    root: gameDir,
    version: { number: mc, type: 'release', custom: fabricId },
    javaPath,
    memory: { max: `${maxGb}G`, min: `${Math.min(2, maxGb)}G` },
    customArgs: [
      ...(PERF[extra.perfProfile] || []),
      ...(Array.isArray(manifest.jvmArgs) ? manifest.jvmArgs : []),
      ...String(extra.jvmArgs || '')
        .split(/\s+/)
        .filter((a) => a.startsWith('-')),
    ],
  };
  if (extra.fullscreen) options.window = { fullscreen: true };
  else if (extra.width > 0 && extra.height > 0) options.window = { width: extra.width, height: extra.height };
  if (extra.autoConnect !== false && manifest.server && manifest.server.host) {
    options.server = { host: manifest.server.host, port: String(manifest.server.port || 25565) };
  }

  log(`Java: ${javaPath}`);
  log(`Minecraft ${mc} · ${fabricId} · RAM ${maxGb}G · perfil ${extra.perfProfile || 'standard'}`);
  log(`Argumentos JVM: ${options.customArgs.join(' ') || '(ninguno)'}`);
  report('game', 0, 'Preparando Minecraft');
  const proc = await launcher.launch(options);
  if (!proc) throw new Error('No se pudo iniciar Minecraft. Mira el registro para ver el motivo.');
  report('game', 1, 'Iniciando Minecraft');
  return { proc, closed };
}

module.exports = { launchGame };
