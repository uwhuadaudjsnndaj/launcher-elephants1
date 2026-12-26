'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, shell, safeStorage } = require('electron');
const config = require('./config');

const API = 'https://discord.com/api/v10';
const sessionFile = () => path.join(app.getPath('userData'), 'session.json');

let pendingCancel = null;

/* ---------- sesión persistente (cifrada con el almacén del sistema) ---------- */
function saveSession(s) {
  const raw = JSON.stringify(s);
  const enc = safeStorage.isEncryptionAvailable();
  const data = enc ? safeStorage.encryptString(raw).toString('base64') : Buffer.from(raw).toString('base64');
  fs.mkdirSync(path.dirname(sessionFile()), { recursive: true });
  fs.writeFileSync(sessionFile(), JSON.stringify({ enc, data }));
}

function loadSession() {
  try {
    const w = JSON.parse(fs.readFileSync(sessionFile(), 'utf8'));
    const buf = Buffer.from(w.data, 'base64');
    return JSON.parse(w.enc ? safeStorage.decryptString(buf) : buf.toString());
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    fs.rmSync(sessionFile(), { force: true });
  } catch {}
}

/* ---------- callback local para OAuth2 (flujo implícito, sin client secret) ---------- */
const CALLBACK_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Elephants Launcher</title>
<style>
body{margin:0;height:100vh;display:grid;place-items:center;background:#0a0c11;color:#e8ebf2;font-family:"Segoe UI",system-ui,sans-serif}
.c{text-align:center;padding:40px 48px;border:1px solid #252b39;border-radius:16px;background:#141821;max-width:420px}
h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#8a93a6;font-size:14px}
.ok{width:52px;height:52px;border-radius:50%;margin:0 auto 18px;display:grid;place-items:center;background:linear-gradient(135deg,#7c5cff,#3fa0ff);font-size:26px}
</style></head><body><div class="c"><div class="ok" id="i">…</div><h1 id="t">Verificando…</h1><p id="m">Un momento.</p></div>
<script>
(function(){
  var p = new URLSearchParams(location.search.slice(1));
  new URLSearchParams(location.hash.slice(1)).forEach(function(v,k){ p.set(k,v); });
  fetch('/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:p.toString()})
   .then(function(r){return r.json();}).then(function(r){
     document.getElementById('i').textContent = r.ok ? '✓' : '!';
     document.getElementById('t').textContent = r.ok ? 'Sesión iniciada' : 'No se pudo iniciar sesión';
     document.getElementById('m').textContent = r.ok ? 'Ya puedes volver al Elephants Launcher y cerrar esta pestaña.' : (r.error || 'Inténtalo de nuevo desde el launcher.');
   }).catch(function(){
     document.getElementById('i').textContent = '!';
     document.getElementById('t').textContent = 'Error de conexión';
     document.getElementById('m').textContent = 'Vuelve al launcher e inténtalo de nuevo.';
   });
})();
</script></body></html>`;

function waitForToken(state, port, openBrowser) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, `http://127.0.0.1:${port}`);
      if (req.method === 'GET' && u.pathname === '/callback') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(CALLBACK_HTML);
      }
      if (req.method === 'POST' && u.pathname === '/token') {
        let body = '';
        req.on('data', (c) => {
          body += c;
          if (body.length > 20000) req.destroy();
        });
        req.on('end', () => {
          const p = new URLSearchParams(body);
          const reply = (obj) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(obj));
          };
          if (p.get('state') !== state) {
            reply({ ok: false, error: 'Estado de sesión inválido.' });
            return finish(new Error('Respuesta de Discord inválida (state).'));
          }
          if (p.get('error')) {
            reply({ ok: false, error: 'Autorización cancelada.' });
            return finish(new Error('Autorización de Discord cancelada.'));
          }
          if (!p.get('access_token')) {
            reply({ ok: false });
            return finish(new Error('Discord no devolvió un token.'));
          }
          reply({ ok: true });
          finish(null, { access_token: p.get('access_token'), expires_in: p.get('expires_in') });
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const timeout = setTimeout(() => finish(new Error('Tiempo de espera agotado. Inténtalo de nuevo.')), 180000);

    function finish(err, data) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      pendingCancel = null;
      setTimeout(() => {
        server.close();
        if (server.closeAllConnections) server.closeAllConnections();
      }, 400);
      if (err) reject(err);
      else resolve(data);
    }

    pendingCancel = () => finish(new Error('Inicio de sesión cancelado.'));

    server.on('error', (e) =>
      finish(
        new Error(
          e.code === 'EADDRINUSE'
            ? `El puerto ${port} está en uso. Cierra otras instancias del launcher e inténtalo de nuevo.`
            : e.message
        )
      )
    );
    server.listen(port, '127.0.0.1', () => openBrowser());
  });
}

/* ---------- API de Discord ---------- */
async function discordGet(token, route) {
  const res = await fetch(API + route, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const err = new Error(`Discord HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function avatarUrl(user, member, guildId) {
  if (member && member.avatar && guildId) {
    return `https://cdn.discordapp.com/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.png?size=128`;
  }
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  const idx = Number((BigInt(user.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

// La configuración vive en config.js; el manifest puede sobrescribir campos sueltos.
const discordCfg = (manifest) => ({ ...config.discord, ...((manifest && manifest.discord) || {}) });

let guildCache = null;
async function resolveGuildId(d) {
  if (d.guildId) return String(d.guildId);
  if (guildCache) return guildCache;
  const code = String(d.invite || '').split('/').filter(Boolean).pop();
  if (!code) return null;
  try {
    const res = await fetch(`${API}/invites/${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const j = await res.json();
    guildCache = j && j.guild && j.guild.id ? String(j.guild.id) : null;
    return guildCache;
  } catch {
    return null;
  }
}

const fail = (code, message) => Object.assign(new Error(message), { code });

async function buildProfile(token, manifest) {
  const d = discordCfg(manifest);
  const user = await discordGet(token, '/users/@me');
  const needGuild = d.requireMember !== false || !!d.requiredRoleId;
  const guildId = await resolveGuildId(d);
  if (needGuild && !guildId) {
    throw fail('NO_GUILD', 'No se pudo verificar el servidor de Discord. Revisa tu conexión e inténtalo de nuevo.');
  }

  let member = null;
  if (guildId) {
    try {
      member = await discordGet(token, `/users/@me/guilds/${guildId}/member`);
    } catch (e) {
      if (e.status === 404 || e.status === 403) member = null;
      else throw e;
    }
  }
  if (!member && d.requireMember !== false) {
    throw fail('NOT_MEMBER', 'Tu cuenta de Discord no está en el servidor de Elephants. Únete con el botón de abajo y vuelve a intentarlo.');
  }

  const owned = new Set(((member && member.roles) || []).map(String));
  const passRoles = [d.requiredRoleId, ...(d.allowedRoleIds || [])].filter(Boolean).map(String);
  if (d.requiredRoleId && !passRoles.some((id) => owned.has(id))) {
    const need = (d.roles || []).find((r) => String(r.id) === String(d.requiredRoleId));
    throw fail(
      'NO_ROLE',
      `Te falta el rol «${need ? need.name : 'Jugador'}» en el Discord de Elephants. Consíguelo en el servidor y vuelve a intentarlo.`
    );
  }

  // Rol más alto: el primero de la lista (de mayor a menor) que tenga la persona.
  const match = (d.roles || []).find((r) => owned.has(String(r.id)));
  const role = match
    ? { name: match.name, color: match.color || '#8a93a6' }
    : { name: d.defaultRole || 'Miembro', color: '#8a93a6' };

  return {
    id: user.id,
    username: user.username,
    displayName: (member && member.nick) || user.global_name || user.username,
    avatar: avatarUrl(user, member, guildId),
    role,
  };
}

/* ---------- API pública ---------- */
async function login(manifest) {
  const { clientId, redirectPort, scopes } = config.discord;
  if (!clientId) throw new Error('Falta configurar el Client ID de Discord en src/main/config.js');
  const state = crypto.randomBytes(16).toString('hex');
  const url =
    'https://discord.com/oauth2/authorize?' +
    new URLSearchParams({
      client_id: clientId,
      response_type: 'token',
      redirect_uri: `http://127.0.0.1:${redirectPort}/callback`,
      scope: scopes.join(' '),
      state,
      prompt: 'none',
    });

  const tok = await waitForToken(state, redirectPort, () => shell.openExternal(url));
  const profile = await buildProfile(tok.access_token, manifest);
  saveSession({ token: tok.access_token, expiresAt: Date.now() + (Number(tok.expires_in) || 604800) * 1000 });
  return profile;
}

// Comprueba la sesión guardada y vuelve a leer el servidor y los roles (lanza el motivo si falla).
async function verify(manifest) {
  const s = loadSession();
  if (!s || !s.token || Date.now() > s.expiresAt) {
    clearSession();
    throw fail('NO_SESSION', 'Tu sesión de Discord venció. Cierra sesión de Discord (menú de tu perfil) y vuelve a entrar.');
  }
  try {
    return await buildProfile(s.token, manifest);
  } catch (e) {
    if (e.status === 401) {
      clearSession();
      throw fail('NO_SESSION', 'Tu sesión de Discord venció. Cierra sesión de Discord (menú de tu perfil) y vuelve a entrar.');
    }
    throw e;
  }
}

async function restore(manifest) {
  try {
    return await verify(manifest);
  } catch (e) {
    if (e.code === 'NOT_MEMBER' || e.code === 'NO_ROLE') clearSession();
    return null;
  }
}

function cancel() {
  if (pendingCancel) pendingCancel();
}

function logout() {
  clearSession();
}

module.exports = { login, restore, verify, logout, cancel };
