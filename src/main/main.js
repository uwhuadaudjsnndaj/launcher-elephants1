'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { autoUpdater } = require('electron-updater');

const config = require('./config');
const ms = require('./microsoft');
const { getManifest } = require('./manifest');
const { ensureJava } = require('./java');
const { syncModpack } = require('./sync');
const { launchGame } = require('./game');
const { sanitizeNick, offlineUUID } = require('./util');
const logger = require('./logger');
const auth = require('./auth');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let manifest = null;
let profile = null; // cuenta de Minecraft (premium / no premium)
let discord = null; // cuenta de Discord verificada (obligatoria para jugar)
let busy = false;
let running = false;

const defaultGameDir = () => path.join(app.getPath('appData'), config.gameFolderName);
const gameDir = () => {
  const c = loadSettings().gameDir;
  return c && path.isAbsolute(c) ? c : defaultGameDir();
};
const manifestOpts = () => ({
  url: config.manifestUrl,
  cacheFile: path.join(app.getPath('userData'), 'manifest-cache.json'),
});
const send = (ch, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
};

// Lo que ve la interfaz: nombre, avatar y rol de Discord + la cuenta de Minecraft con la que se juega.
function viewProfile() {
  if (!profile) return null;
  if (!discord) return profile;
  return {
    ...profile,
    mcName: profile.username,
    displayName: discord.displayName,
    avatar: discord.avatar || profile.avatar,
    role: discord.role,
  };
}
const publicDiscord = () =>
  discord ? { displayName: discord.displayName, username: discord.username, avatar: discord.avatar, role: discord.role } : null;
const presenceCtx = () => ({
  name: (manifest && manifest.name) || 'Elephants',
  invite: httpsUrl(config.discord.invite) || undefined,
});
const maxRamGb = () => Math.max(2, Math.min(16, Math.floor(os.totalmem() / 2 ** 30) - 1));

/* ---------- ajustes ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const THEMES = ['chafasafio', 'violeta', 'esmeralda', 'oceano', 'rubi'];
const DEFAULTS = {
  mode: '',
  nick: '',
  ramMax: 4,
  closeBehavior: 'hide', // hide (como TLauncher) | keep
  autoConnect: true,
  theme: 'chafasafio',
  fullscreen: false,
  width: 0,
  height: 0,
  javaPath: '',
  jvmArgs: '',
  concurrency: 4,
  discordPresence: true,
  perfProfile: 'standard', // standard | optimized | low
  reduceMotion: false,
  gameDir: '',
  optional: {},
};
const PERF_PROFILES = ['standard', 'optimized', 'low'];
const clampInt = (v, lo, hi, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
};

function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {}
  if (s.closeBehavior === undefined && s.minimizeOnLaunch === false) s.closeBehavior = 'keep';
  const out = { ...DEFAULTS, ...s };
  out.ramMax = clampInt(out.ramMax, 2, maxRamGb(), 4);
  if (out.closeBehavior === 'minimize') out.closeBehavior = 'hide';
  if (!['hide', 'keep'].includes(out.closeBehavior)) out.closeBehavior = 'hide';
  if (!THEMES.includes(out.theme)) out.theme = DEFAULTS.theme;
  if (!PERF_PROFILES.includes(out.perfProfile)) out.perfProfile = 'standard';
  return out;
}

function saveSettings(input) {
  const cur = loadSettings();
  const javaPath = String(input.javaPath || '').trim().slice(0, 400);
  if (javaPath && !fs.existsSync(javaPath)) throw new Error('La ruta de Java personalizada no existe.');
  const customDir = String(input.gameDir || '').trim().slice(0, 400);
  if (customDir) {
    if (!path.isAbsolute(customDir)) throw new Error('La carpeta del juego debe ser una ruta completa.');
    try {
      fs.mkdirSync(customDir, { recursive: true });
      fs.accessSync(customDir, fs.constants.W_OK);
    } catch {
      throw new Error('No se puede escribir en la carpeta elegida para el juego.');
    }
  }
  const next = {
    ...cur,
    ramMax: clampInt(input.ramMax, 2, maxRamGb(), cur.ramMax),
    closeBehavior: ['hide', 'keep'].includes(input.closeBehavior) ? input.closeBehavior : cur.closeBehavior,
    autoConnect: input.autoConnect !== false,
    theme: THEMES.includes(input.theme) ? input.theme : cur.theme,
    fullscreen: !!input.fullscreen,
    width: clampInt(input.width, 0, 7680, 0),
    height: clampInt(input.height, 0, 4320, 0),
    javaPath,
    jvmArgs: String(input.jvmArgs || '').slice(0, 500),
    concurrency: clampInt(input.concurrency, 1, 8, 4),
    perfProfile: PERF_PROFILES.includes(input.perfProfile) ? input.perfProfile : cur.perfProfile,
    reduceMotion: !!input.reduceMotion,
    discordPresence: input.discordPresence !== false,
    gameDir: customDir,
    optional: {},
  };
  const known = new Set(((manifest && manifest.files) || []).filter((f) => f.required === false).map((f) => f.path));
  for (const [k, v] of Object.entries(input.optional || {})) if (known.has(k)) next.optional[k] = !!v;
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

function patchSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

const NICK_OK = /^[A-Za-z0-9_]{3,16}$/;
const offlineProfile = (nick) => ({
  mode: 'offline',
  id: offlineUUID(nick).replace(/-/g, ''),
  username: nick,
  displayName: nick,
  avatar: '',
  role: { name: 'No premium', color: '#ffb347' },
});

const list = (x) => (Array.isArray(x) ? x.slice(0, 40).map(String) : []);

const httpsUrl = (u) => {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' ? x.href : null;
  } catch {
    return null;
  }
};

function publicLinks(links) {
  return (Array.isArray(links) ? links : [])
    .map((l) => ({ label: String((l && l.label) || '').slice(0, 24), url: httpsUrl(l && l.url) }))
    .filter((l) => l.label && l.url)
    .slice(0, 5);
}

// event: { "name": "El Último Regalo", "startsAt": "2026-11-07T20:00:00-05:00", "endsAt": "...", "lockUntilStart": true }
function publicEvent(e) {
  if (!e || !Number.isFinite(Date.parse(e.startsAt))) return null;
  return {
    name: String(e.name || '').slice(0, 60),
    startsAt: new Date(e.startsAt).toISOString(),
    endsAt: Number.isFinite(Date.parse(e.endsAt)) ? new Date(e.endsAt).toISOString() : '',
    lockUntilStart: e.lockUntilStart === true,
  };
}

// Motivo por el que no se puede jugar ahora mismo (o null).
function playBlock(m) {
  if (!m) return null;
  if (m.maintenance && m.maintenance.enabled) {
    return String(m.maintenance.message || 'El launcher está en mantenimiento. Vuelve en unos minutos.');
  }
  const ev = publicEvent(m.event);
  if (ev && ev.lockUntilStart && Date.parse(ev.startsAt) > Date.now()) return 'El evento todavía no ha comenzado.';
  return null;
}

function publicManifest(m, settings) {
  if (!m) return null;
  const files = m.files || [];
  return {
    name: m.name || '',
    description: m.description || '',
    version: m.version || '',
    minecraft: m.minecraft,
    fabric: m.fabric,
    server: m.server && m.server.host ? { host: m.server.host, port: m.server.port || 25565 } : null,
    news: (m.news || []).slice(0, 8).map((n) => ({
      title: n.title,
      date: n.date,
      version: n.version,
      text: n.text,
      note: n.note,
      added: list(n.added),
      updated: list(n.updated),
      removed: list(n.removed),
    })),
    recommendedRam: Number(m.recommendedRam) || 0,
    event: publicEvent(m.event),
    maintenance: m.maintenance && m.maintenance.enabled ? { message: String(m.maintenance.message || '').slice(0, 200) } : null,
    links: publicLinks(m.links),
    modCount: files.filter((f) => f.required !== false).length,
    optional: files
      .filter((f) => f.required === false)
      .map((f) => ({
        path: f.path,
        name: f.name || path.basename(f.path),
        description: f.description || '',
        size: f.size || 0,
        enabled: settings.optional[f.path] !== undefined ? !!settings.optional[f.path] : f.default === true,
      })),
  };
}

/* ---------- progreso global ---------- */
const RANGES = { manifest: [0, 0.04], java: [0.04, 0.2], sync: [0.2, 0.55], game: [0.55, 1] };
const LABELS = {
  manifest: 'Buscando actualizaciones',
  java: 'Preparando Java',
  sync: 'Sincronizando modpack',
  game: 'Preparando Minecraft',
};

function makeReporter() {
  let last = 0;
  return (stage, frac = 0, detail = '') => {
    const now = Date.now();
    if (frac > 0 && frac < 1 && now - last < 80) return;
    last = now;
    const [lo, hi] = RANGES[stage];
    const f = Math.max(0, Math.min(1, frac));
    send('progress', { stage, label: LABELS[stage], percent: lo + (hi - lo) * f, detail });
  };
}

/* ---------- jugar ---------- */
// Último reporte de crash de Minecraft creado después de `since` (para dejarlo en el registro).
function logLatestCrash(since) {
  try {
    const dir = path.join(gameDir(), 'crash-reports');
    const files = fs
      .readdirSync(dir)
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .filter((x) => x.t >= since)
      .sort((x, y) => y.t - x.t);
    if (!files.length) return;
    const full = path.join(dir, files[0].f);
    const head = fs.readFileSync(full, 'utf8').split('\n').slice(0, 25).join('\n');
    logger.log(`Reporte de crash: ${full}\n${head}`, 'ERROR');
  } catch {}
}

function fail(message) {
  logger.log(message, 'ERROR');
  send('play:state', { state: 'error', message, log: logger.tail(60, true), logFile: logger.filePath() });
}

async function play() {
  busy = true;
  send('play:state', { state: 'working' });
  const report = makeReporter();
  const startedAt = Date.now();
  try {
    logger.setDir(gameDir());
    logger.beginSession(`Nueva sesión · Elephants Launcher v${app.getVersion()}`);

    report('manifest', 0, 'Descargando configuración del evento');
    manifest = await getManifest(manifestOpts());
    report('manifest', 1);
    const blocked = playBlock(manifest);
    if (blocked) throw new Error(blocked);

    // Discord obligatorio: se revisa de nuevo el servidor y el rol cada vez que se juega.
    report('manifest', 1, 'Verificando tu Discord');
    discord = await auth.verify(manifest);

    const prefs = loadSettings();
    const javaPath =
      prefs.javaPath && fs.existsSync(prefs.javaPath)
        ? prefs.javaPath
        : await ensureJava({
            major: manifest.java || 17,
            runtimeDir: path.join(app.getPath('userData'), 'runtime'),
            report,
          });

    await syncModpack({
      manifest,
      gameDir: gameDir(),
      optional: prefs.optional,
      baseUrl: config.baseUrl,
      retries: config.retries,
      concurrency: prefs.concurrency || config.concurrency,
      report,
    });

    let account;
    if (profile.mode === 'premium') {
      report('manifest', 1, 'Verificando tu cuenta de Microsoft');
      const r = await ms.refresh();
      if (!r) throw new Error('Tu sesión de Microsoft venció. Cambia de modo y vuelve a iniciar sesión.');
      profile = r.profile;
      account = r.mclc;
    } else {
      const nick = sanitizeNick(profile.username);
      const uuid = offlineUUID(nick).replace(/-/g, '');
      account = {
        access_token: uuid,
        client_token: uuid,
        uuid,
        name: nick,
        user_properties: '{}',
        meta: { type: 'mojang', demo: false },
      };
    }

    const { closed } = await launchGame({
      manifest,
      gameDir: gameDir(),
      javaPath,
      account,
      ramMax: prefs.ramMax,
      extra: {
        jvmArgs: prefs.jvmArgs,
        perfProfile: prefs.perfProfile,
        width: prefs.width,
        height: prefs.height,
        fullscreen: prefs.fullscreen,
        autoConnect: prefs.autoConnect,
      },
      report,
    });

    running = true;
    busy = false;
    send('play:state', { state: 'running' });
    // Como TLauncher: el launcher se oculta mientras se juega y vuelve al cerrar Minecraft.
    if (prefs.closeBehavior === 'hide') {
      setTimeout(() => {
        if (running && win && !win.isDestroyed()) win.hide();
      }, 1500);
    }
    closed.then((code) => {
      running = false;
      showWindow();
      if (code !== 0 && code !== null && code !== undefined) {
        logLatestCrash(startedAt);
        fail(`Minecraft se cerró con un error (código ${code}).`);
      } else {
        send('play:state', { state: 'idle', exitCode: code });
      }
    });
  } catch (e) {
    busy = false;
    logger.log(e && e.stack ? e.stack : String(e), 'ERROR');
    fail(e.message || String(e));
  }
}

/* ---------- IPC ---------- */
const handle = (ch, fn) =>
  ipcMain.handle(ch, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message || String(err), code: err.code };
    }
  });

ipcMain.handle('app:boot', async () => {
  const settings = loadSettings();
  try {
    logger.setDir(gameDir());
  } catch {}
  const out = {
    version: app.getVersion(),
    local: config.local,
    settings,
    maxRamGb: maxRamGb(),
    defaultGameDir: defaultGameDir(),
    modpack: null,
    profile: null,
    error: null,
  };
  try {
    manifest = await getManifest(manifestOpts());
  } catch {
    manifest = null;
    out.error = 'No se pudo conectar con los servidores de Elephants. Revisa tu conexión a internet.';
  }
  if (manifest) out.modpack = publicManifest(manifest, settings);
  discord = await auth.restore(manifest).catch(() => null);
  profile = null;
  if (settings.mode === 'premium') {
    const r = await ms.refresh().catch(() => null);
    if (r) profile = r.profile;
  } else if (settings.mode === 'offline' && NICK_OK.test(settings.nick)) {
    profile = offlineProfile(settings.nick);
  }
  out.profile = viewProfile();
  out.discord = publicDiscord();
  out.invite = httpsUrl(config.discord.invite);
  return { ok: true, data: out };
});

const ensureManifest = async () => {
  if (!manifest) manifest = await getManifest(manifestOpts());
};

handle('auth:premium', async () => {
  profile = await ms.login();
  const settings = patchSettings({ mode: 'premium' });
  await ensureManifest().catch(() => {});
  return { profile: viewProfile(), modpack: publicManifest(manifest, settings), settings };
});

handle('auth:offline', async (nick) => {
  const n = String(nick || '').trim();
  if (!NICK_OK.test(n)) throw new Error('El nombre debe tener de 3 a 16 caracteres: letras, números y guion bajo (_).');
  profile = offlineProfile(n);
  const settings = patchSettings({ mode: 'offline', nick: n });
  await ensureManifest().catch(() => {});
  return { profile: viewProfile(), modpack: publicManifest(manifest, settings), settings };
});

handle('auth:logout', async () => {
  if (busy || running) throw new Error('Cierra Minecraft antes de cambiar de modo.');
  profile = null;
  ms.clear();
  patchSettings({ mode: '' });
  return true;
});

handle('discord:login', async () => {
  await ensureManifest().catch(() => {});
  discord = await auth.login(manifest);
  return { discord: publicDiscord(), profile: viewProfile() };
});

handle('discord:cancel', async () => {
  auth.cancel();
  return true;
});

handle('discord:logout', async () => {
  if (busy || running) throw new Error('Cierra Minecraft antes de cerrar sesión de Discord.');
  auth.cancel();
  auth.logout();
  discord = null;
  return true;
});

handle('settings:save', async (input) => {
  const s = saveSettings(input || {});
  return { settings: s, modpack: publicManifest(manifest, s) };
});

handle('game:play', async () => {
  if (busy || running) return false;
  if (!discord) throw new Error('Inicia sesión con Discord para jugar.');
  if (!profile) throw new Error('Elige un modo (Premium o No premium) para jugar.');
  const blocked = playBlock(manifest);
  if (blocked) throw new Error(blocked);
  play();
  return true;
});

handle('app:openLog', async () => {
  logger.setDir(gameDir());
  const f = logger.filePath();
  if (!f || !fs.existsSync(f)) throw new Error('Todavía no hay registro: juega al menos una vez.');
  await shell.openPath(f);
  return true;
});

handle('app:getLog', async () => {
  logger.setDir(gameDir());
  return { text: logger.tail(250), file: logger.filePath() };
});

handle('app:copyLog', async () => {
  logger.setDir(gameDir());
  clipboard.writeText(logger.tail(300) || '(registro vacío)');
  return true;
});

handle('app:clearLog', async () => {
  logger.setDir(gameDir());
  logger.clear();
  return true;
});

// Resumen para pedir ayuda al staff: sin nombre, sin tokens.
handle('app:diagnostics', async () => {
  logger.setDir(gameDir());
  const s = loadSettings();
  const m = manifest || {};
  const lines = [
    `Elephants Launcher v${app.getVersion()}${config.local ? ' (prueba local)' : ''}`,
    `Sistema: ${os.type()} ${os.release()} ${os.arch()}`,
    `RAM del equipo: ${(os.totalmem() / 2 ** 30).toFixed(1)} GB · asignada al juego: ${s.ramMax} GB`,
    `Cuenta: ${profile ? profile.mode : 'sin sesión'}`,
    `Minecraft ${m.minecraft || '?'} · Fabric ${m.fabric || '?'} · Modpack ${m.version || '?'}`,
    `Java: ${s.javaPath || 'automático'} · Perfil: ${s.perfProfile}`,
    `Carpeta del juego: ${gameDir()}`,
    '',
    '--- últimas líneas del registro ---',
    logger.tail(80) || '(vacío)',
  ];
  clipboard.writeText(lines.join('\n'));
  return true;
});

handle('app:openLink', async (url) => {
  const allowed =
    publicLinks(manifest && manifest.links).some((l) => l.url === url) || url === httpsUrl(config.discord.invite);
  if (!allowed) throw new Error('Enlace no permitido.');
  await shell.openExternal(url);
  return true;
});

handle('app:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Carpeta donde se guardará el juego',
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

handle('settings:reset', async () => {
  if (busy || running) throw new Error('Cierra Minecraft antes de restablecer los ajustes.');
  const cur = loadSettings();
  const next = { ...DEFAULTS, mode: cur.mode, nick: cur.nick };
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return { settings: loadSettings(), modpack: publicManifest(manifest, loadSettings()) };
});

handle('game:repair', async () => {
  if (busy || running) throw new Error('Cierra Minecraft antes de reinstalar los mods.');
  await ensureManifest();
  const root = path.resolve(gameDir());
  for (const dir of manifest.managedDirs || ['mods']) {
    const target = path.resolve(root, dir);
    if (target !== root && target.startsWith(root + path.sep)) fs.rmSync(target, { recursive: true, force: true });
  }
  return true;
});

handle('app:clearCache', async () => {
  fs.rmSync(path.join(app.getPath('userData'), 'manifest-cache.json'), { force: true });
  return true;
});

handle('game:openFolder', async () => {
  const dir = gameDir();
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return true;
});

handle('server:status', async () => {
  const s = manifest && manifest.server;
  if (!s || !s.host) return { configured: false };
  const target = s.port && Number(s.port) !== 25565 ? `${s.host}:${s.port}` : s.host;
  const res = await fetch(`https://api.mcsrvstat.us/3/${encodeURIComponent(target)}`, {
    headers: { 'User-Agent': 'ElephantsLauncher/1.0 (https://elephantcreators.com)' },
    signal: AbortSignal.timeout(8000),
  });
  const j = await res.json();
  return {
    configured: true,
    host: s.host,
    online: !!j.online,
    players: (j.players && j.players.online) || 0,
    max: (j.players && j.players.max) || 0,
  };
});

ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:close', () => win && win.close());
ipcMain.on('update:install', () => autoUpdater.quitAndInstall(true, true));

/* ---------- ventana ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 660,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: '#0a0c11',
    title: config.appName,
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => (win = null));
}

function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => send('update', { state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => send('update', { state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => send('update', { state: 'ready', version: i.version }));
  autoUpdater.on('error', () => {});
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 30 * 60 * 1000);
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

app.on('second-instance', showWindow);

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  setupUpdater();
});

app.on('window-all-closed', () => {
  logger.close();
  app.quit();
});
