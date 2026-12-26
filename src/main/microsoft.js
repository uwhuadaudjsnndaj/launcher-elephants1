'use strict';

// Login premium (cuenta Microsoft con Minecraft Java Edition) usando msmc.
// Solo se guarda el refresh token, cifrado con el almacén del sistema.

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
const { Auth } = require('msmc');

const file = () => path.join(app.getPath('userData'), 'ms-session.json');
let cancelFn = null;

function saveToken(refresh) {
  const enc = safeStorage.isEncryptionAvailable();
  const data = enc ? safeStorage.encryptString(refresh).toString('base64') : Buffer.from(refresh).toString('base64');
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ enc, data }));
}

function loadToken() {
  try {
    const w = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const buf = Buffer.from(w.data, 'base64');
    return w.enc ? safeStorage.decryptString(buf) : buf.toString();
  } catch {
    return null;
  }
}

function clear() {
  try {
    fs.rmSync(file(), { force: true });
  } catch {}
}

function friendly(err) {
  const m = String((err && (err.message || err)) || '');
  if (m.includes('error.gui.closed')) return new Error('Cerraste la ventana de inicio de sesión.');
  if (m.includes('minecraft.profile') || m.includes('minecraft.entitlements'))
    return new Error('Esta cuenta de Microsoft no tiene Minecraft Java Edition. Usa el modo No premium o entra con otra cuenta.');
  if (m.includes('xsts.userNotFound'))
    return new Error('Esa cuenta de Microsoft no tiene un perfil de Xbox. Créalo en xbox.com e inténtalo de nuevo.');
  if (m.includes('xsts.child')) return new Error('Las cuentas de menores necesitan un permiso familiar de Microsoft para jugar online.');
  if (m.includes('xsts.bannedCountry')) return new Error('Xbox Live no está disponible en tu país para esta cuenta.');
  return new Error('No se pudo iniciar sesión con Microsoft: ' + m.replace(/^Error:\s*/, ''));
}

function profileOf(mc) {
  const p = mc.profile || {};
  return {
    mode: 'premium',
    id: p.id,
    username: p.name,
    displayName: p.name,
    avatar: p.id ? `https://mc-heads.net/avatar/${p.id}/64` : '',
    role: { name: 'Premium', color: '#3ddc97' },
  };
}

async function login() {
  const mgr = new Auth('select_account');
  cancelFn = () => {};
  try {
    const xbox = await mgr.launch('electron', { width: 520, height: 700, title: 'Elephants Launcher · Microsoft' });
    const mc = await xbox.getMinecraft();
    saveToken(xbox.save());
    return profileOf(mc);
  } catch (e) {
    throw friendly(e);
  } finally {
    cancelFn = null;
  }
}

/** Renueva la sesión guardada. Devuelve { profile, mclc } o null si hay que volver a entrar. */
async function refresh() {
  const token = loadToken();
  if (!token) return null;
  try {
    const mgr = new Auth('select_account');
    const xbox = await mgr.refresh(token);
    const mc = await xbox.getMinecraft();
    saveToken(xbox.save());
    return { profile: profileOf(mc), mclc: mc.mclc() };
  } catch {
    return null;
  }
}

const hasSession = () => !!loadToken();

module.exports = { login, refresh, clear, hasSession };
