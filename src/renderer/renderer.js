(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = window.api;
  const S = { settings: null, modpack: null, profile: null, maxRam: 8, play: 'idle', updateVersion: '', poll: null, tick: null, local: false, errShort: '', defaultDir: '', discord: null, invite: '' };

  /* ---------- utilidades ---------- */
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function applyTheme(name) {
    document.documentElement.dataset.theme = name || 'chafasafio';
  }

  function applyMotion(on) {
    document.documentElement.classList.toggle('reduce-motion', !!on);
  }

  // Avatar: cabeza de la skin (premium) o inicial del nombre (offline / sin conexión)
  function fillAvatar(box, p) {
    box.textContent = '';
    box.append(document.createTextNode((p.displayName || '?').trim().charAt(0).toUpperCase()));
    if (p.avatar) {
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      img.onload = () => box.appendChild(img);
      img.src = p.avatar;
    }
  }

  /* ---------- vistas ---------- */
  function showView(name) {
    $('discordView').hidden = name !== 'discord';
    $('loginView').hidden = name !== 'login';
    $('homeView').hidden = name !== 'home';
    $('userChip').hidden = name !== 'home';
    closeMenu();
  }

  function showLoginMsg(text, info) {
    const e = $('loginMsg');
    e.textContent = text || '';
    e.className = 'msg' + (info ? ' info' : '');
    e.hidden = !text;
  }

  /* ---------- perfil ---------- */
  function renderProfile() {
    const p = S.profile;
    if (!p) return;
    const color = p.role.color;
    $('userName').textContent = p.displayName;
    const role = $('userRole');
    role.style.setProperty('--role', color);
    role.querySelector('b').textContent = p.role.name;
    fillAvatar($('userAvatar'), p);

    $('pName').textContent = p.displayName;
    const pill = $('pMode');
    pill.textContent = p.mode === 'premium' ? 'PREMIUM' : 'NO PREMIUM';
    pill.style.setProperty('--c', p.mode === 'premium' ? '#3ddc97' : '#ffb347');
    $('pMc').textContent = p.mcName ? 'Minecraft: ' + p.mcName : '';
    const av = $('pAvatar');
    av.style.setProperty('--ring', color);
    fillAvatar(av, p);
  }

  /* ---------- modpack / novedades ---------- */
  function newsItem(n) {
    const a = el('article');
    const top = el('div', 'n-top');
    top.appendChild(el('span', 'n-ver', 'novedad'));
    if (n.date) top.appendChild(el('time', '', n.date));
    a.appendChild(top);
    if (n.title) a.appendChild(el('h4', '', n.title));
    if (n.note) a.appendChild(el('div', 'n-note', n.note));

    const rows = [
      ...n.added.map((t) => ['a', '+', t]),
      ...n.updated.map((t) => ['u', '~', t]),
      ...n.removed.map((t) => ['r', '-', t]),
    ];
    if (rows.length) {
      const ul = el('ul', 'n-list');
      const MAX = 8;
      for (const [cls, sign, text] of rows.slice(0, MAX)) {
        const li = el('li', cls, text);
        li.dataset.s = sign;
        ul.appendChild(li);
      }
      if (rows.length > MAX) ul.appendChild(el('li', 'more', `${rows.length - MAX} cambios más`));
      a.appendChild(ul);
    }
    if (n.text) a.appendChild(el('p', '', n.text));
    return a;
  }

  function renderModpack() {
    const m = S.modpack;
    const box = $('news');
    box.textContent = '';
    if (!m) {
      box.appendChild(el('div', 'empty', 'Sin conexión con el servidor del evento.'));
      $('srvCard').hidden = true;
      renderLinks();
      updateEvent();
      return;
    }
    $('srvCard').hidden = !m.server;
    if (!m.news.length) box.appendChild(el('div', 'empty', 'Sin novedades por ahora.'));
    for (const n of m.news) box.appendChild(newsItem(n));
    renderLinks();
    updateEvent();
  }

  /* ---------- normas del servidor ---------- */
  const RULES = [
    ['Respeto entre miembros', ['Está prohibido insultar, acosar, difamar o generar conflictos con otros usuarios.', 'Mantén siempre una convivencia sana y respetuosa dentro de la comunidad.']],
    ['Menciones al Staff', ['Evita mencionar al Staff innecesariamente.', 'Utiliza las menciones únicamente cuando sea realmente importante o requieras asistencia.']],
    ['Publicidad y Spam', ['No está permitido promocionar redes sociales, servidores, eventos o cualquier tipo de contenido sin autorización previa del Staff.', 'El envío repetitivo de mensajes o contenido será considerado spam.']],
    ['Respeto al Staff', ['Los miembros del Staff están para ayudar y mantener el orden del servidor.', 'Cualquier falta de respeto hacia ellos podrá ser sancionada.']],
    ['Contenido Inapropiado', ['Está estrictamente prohibido compartir contenido NSFW, +18, gore o cualquier material inapropiado.']],
    ['Seguridad de la Comunidad', ['Compartir archivos, enlaces, programas o cualquier contenido malicioso que contenga virus, malware o intentos de hackeo resultará en un baneo permanente.']],
    ['Privacidad de los Usuarios', ['No publiques información privada o personal de otros usuarios sin su consentimiento.', 'Esto incluye nombres reales, direcciones, números telefónicos, correos electrónicos y cualquier dato sensible.']],
    ['Comunicación con el Staff', ['Evita contactar al Staff por mensajes directos para solicitar ayuda.', 'Utiliza el sistema de tickets para recibir soporte de manera organizada.']],
    ['Uso de Tickets y Sugerencias', ['El abuso, spam o uso indebido de los canales de tickets y sugerencias será sancionado.', 'Crea tickets únicamente cuando sea necesario y proporciona información clara sobre tu situación.']],
    ['Sentido Común', ['Si una acción perjudica la experiencia de otros miembros o afecta el ambiente de la comunidad, el Staff podrá intervenir aunque no esté específicamente mencionada en estas normas.']],
  ];

  function buildRules() {
    const box = $('rulesBody');
    if (box.childElementCount) return;
    RULES.forEach(([title, items], i) => {
      const sec = el('section', 'rule');
      const head = el('div', 'rule-head');
      head.appendChild(el('span', 'rule-n', String(i + 1)));
      head.appendChild(el('h4', '', title));
      sec.appendChild(head);
      const ul = el('ul', '');
      items.forEach((t) => ul.appendChild(el('li', '', t)));
      sec.appendChild(ul);
      box.appendChild(sec);
    });
  }
  function openRules() {
    buildRules();
    $('rulesBody').scrollTop = 0;
    $('rulesModal').hidden = false;
  }
  function closeRules() {
    $('rulesModal').hidden = true;
  }
  $('btnCloseRules').onclick = closeRules;
  $('btnRulesOk').onclick = closeRules;
  $('rulesModal').addEventListener('mousedown', (e) => {
    if (e.target === $('rulesModal')) closeRules();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('rulesModal').hidden) closeRules();
  });

  /* ---------- enlaces de la comunidad ---------- */
  function renderLinks() {
    const box = $('linksBox');
    box.textContent = '';
    const ls = (S.modpack && S.modpack.links) || [];
    $('linksCard').hidden = false;
    for (const l of ls) {
      const b = el('button', 'link-chip', l.label);
      b.onclick = () => api.openLink(l.url);
      box.appendChild(b);
    }
    const r = el('button', 'link-chip', 'Reglas');
    r.onclick = openRules;
    box.appendChild(r);
  }

  /* ---------- cuenta regresiva del evento ---------- */
  function fmtCount(ms) {
    const t = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(t / 86400);
    const h = Math.floor((t % 86400) / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = t % 60;
    const p = (n) => String(n).padStart(2, '0');
    return d > 0 ? `${d}d ${p(h)}h ${p(m)}m` : `${p(h)}:${p(m)}:${p(sec)}`;
  }

  function updateEvent() {
    const b = $('eventBadge');
    const ev = S.modpack && S.modpack.event;
    if (!ev) {
      b.hidden = true;
    } else {
      const now = Date.now();
      const st = Date.parse(ev.startsAt);
      const en = ev.endsAt ? Date.parse(ev.endsAt) : 0;
      const name = ev.name || 'El evento';
      let txt;
      let cls;
      if (now < st) [txt, cls] = [`${name} comienza en ${fmtCount(st - now)}`, 'soon'];
      else if (en && now > en) [txt, cls] = [`${name} ha finalizado`, 'ended'];
      else if (en) [txt, cls] = [`Evento en curso · termina en ${fmtCount(en - now)}`, 'live'];
      else [txt, cls] = ['Evento en curso', 'live'];
      $('eventText').textContent = txt;
      b.className = 'event-badge ' + cls;
      b.hidden = false;
    }
    paintButton();
  }

  /* ---------- error / reintentar ---------- */
  function showError(text, retry) {
    $('errorText').textContent = text || '';
    $('btnRetry').hidden = !retry;
    $('errorBox').hidden = !text;
  }

  async function reload() {
    $('btnRetry').disabled = true;
    const r = await api.boot();
    $('btnRetry').disabled = false;
    const d = r.data;
    S.settings = d.settings;
    S.modpack = d.modpack;
    renderModpack();
    if (S.modpack) {
      showError('');
      pollServer();
    } else noModpackError(d.error);
  }

  function noModpackError(msg) {
    const hint = S.local ? ' ¿Tienes abierta la otra terminal con «npm run serve»?' : '';
    showError((msg || 'No se pudo cargar el modpack.') + hint, true);
  }

  $('btnRetry').onclick = reload;

  function enterHome() {
    renderProfile();
    renderModpack();
    showView('home');
    startParticles();
    pollServer();
    clearInterval(S.poll);
    S.poll = setInterval(pollServer, 60000);
    clearInterval(S.tick);
    S.tick = setInterval(updateEvent, 1000);
    if (!S.modpack) noModpackError();
  }

  /* ---------- servidor (solo jugadores) ---------- */
  async function pollServer() {
    if (!S.modpack || !S.modpack.server) return;
    const r = await api.serverStatus();
    const dot = $('srvDot');
    if (!r.ok || !r.data.configured) {
      dot.className = 'dot';
      $('srvCount').textContent = '—';
      $('srvLabel').textContent = 'sin datos';
      return;
    }
    dot.className = 'dot ' + (r.data.online ? 'on' : 'off');
    if (r.data.online) {
      $('srvCount').textContent = String(r.data.players);
      $('srvLabel').textContent = r.data.players === 1 ? 'jugador en línea' : 'jugadores en línea';
    } else {
      $('srvCount').textContent = '—';
      $('srvLabel').textContent = 'servidor apagado';
    }
  }

  /* ---------- partículas decorativas ---------- */
  let particlesOn = false;
  function startParticles() {
    if (particlesOn) return;
    particlesOn = true;
    const box = $('particles');
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      const size = 4 + Math.random() * 8;
      s.style.width = s.style.height = size + 'px';
      s.style.left = Math.random() * 100 + '%';
      s.style.animationDuration = 9 + Math.random() * 9 + 's';
      s.style.animationDelay = -Math.random() * 14 + 's';
      box.appendChild(s);
    }
  }

  /* ---------- Discord (obligatorio) ---------- */
  function showDiscordMsg(text, code) {
    const e = $('discordMsg');
    e.textContent = text || '';
    e.hidden = !text;
    // Si falta estar en el servidor o el rol, se ofrece ir a Discord.
    $('btnJoin').hidden = !(S.invite && (code === 'NOT_MEMBER' || code === 'NO_ROLE'));
    $('btnJoin').textContent = code === 'NO_ROLE' ? 'Ir al Discord a conseguir el rol' : 'Unirme al Discord';
  }
  $('btnJoin').onclick = () => S.invite && api.openLink(S.invite);

  $('btnDiscord').onclick = async () => {
    const b = $('btnDiscord');
    b.disabled = true;
    b.textContent = 'Esperando a Discord…';
    showDiscordMsg('Autoriza el acceso en la pestaña que se abrió en tu navegador.');
    $('discordMsg').className = 'msg info';
    const r = await api.loginDiscord();
    b.disabled = false;
    b.textContent = 'Iniciar sesión con Discord';
    $('discordMsg').className = 'msg';
    if (!r.ok) return showDiscordMsg(r.error, r.code);
    showDiscordMsg('');
    S.discord = r.data.discord;
    if (r.data.profile) {
      S.profile = r.data.profile;
      enterHome();
    } else {
      prefillNick();
      showLoginMsg('');
      showView('login');
    }
  };

  // El nombre de No premium se propone a partir del de Discord (se puede cambiar).
  function prefillNick() {
    if ($('offlineNick').value || !S.discord) return;
    const n = (S.discord.username || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
    if (n.length >= 3) $('offlineNick').value = n;
  }

  /* ---------- elegir modo ---------- */
  function lockModes(on) {
    $('btnPremium').disabled = on;
    $('btnOffline').disabled = on;
    $('offlineNick').disabled = on;
  }

  function finishLogin(d) {
    showLoginMsg('');
    S.profile = d.profile;
    S.modpack = d.modpack;
    S.settings = d.settings;
    applyTheme(S.settings.theme);
    applyMotion(S.settings.reduceMotion);
    enterHome();
  }

  $('btnPremium').onclick = async () => {
    lockModes(true);
    showLoginMsg('Completa el inicio de sesión en la ventana de Microsoft…', true);
    const r = await api.loginPremium();
    lockModes(false);
    if (!r.ok) return showLoginMsg(r.error);
    finishLogin(r.data);
  };

  async function goOffline() {
    const nick = $('offlineNick').value.trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(nick)) {
      return showLoginMsg('El nombre debe tener de 3 a 16 caracteres: letras, números y guion bajo (_).');
    }
    lockModes(true);
    const r = await api.loginOffline(nick);
    lockModes(false);
    if (!r.ok) return showLoginMsg(r.error);
    finishLogin(r.data);
  }
  $('btnOffline').onclick = goOffline;
  $('offlineNick').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') goOffline();
  });

  /* ---------- usuario / menú ---------- */
  const closeMenu = () => ($('userMenu').hidden = true);
  $('userChip').onclick = (e) => {
    e.stopPropagation();
    $('userMenu').hidden = !$('userMenu').hidden;
  };
  document.addEventListener('click', closeMenu);
  $('menuSettings').onclick = openSettings;
  $('menuFolder').onclick = () => api.openFolder();
  $('menuLogout').onclick = async () => {
    const r = await api.logout();
    if (!r.ok) return showError(r.error);
    S.profile = null;
    clearInterval(S.poll);
    clearInterval(S.tick);
    showLoginMsg('');
    $('offlineNick').value = (S.settings && S.settings.nick) || '';
    showView('login');
  };
  $('menuDiscordOut').onclick = async () => {
    const r = await api.logoutDiscord();
    if (!r.ok) return showError(r.error);
    S.discord = null;
    S.profile = null;
    clearInterval(S.poll);
    clearInterval(S.tick);
    showDiscordMsg('');
    showView('discord');
  };
  $('btnMin').onclick = () => api.minimize();
  $('btnClose').onclick = () => api.close();

  /* ---------- jugar ---------- */
  function lockReason() {
    const m = S.modpack;
    if (!m) return null;
    if (m.maintenance) return { label: 'EN MANTENIMIENTO', sub: m.maintenance.message || 'Vuelve en unos minutos' };
    const ev = m.event;
    if (ev && ev.lockUntilStart && Date.now() < Date.parse(ev.startsAt)) {
      return { label: 'PRÓXIMAMENTE', sub: 'Se abre en ' + fmtCount(Date.parse(ev.startsAt) - Date.now()) };
    }
    return null;
  }

  // Estado visual del botón JUGAR: normal, bloqueado, trabajando, en ejecución o con error.
  function paintButton() {
    const btn = $('btnPlay');
    const label = $('playLabel');
    const sub = $('playSub');
    btn.classList.remove('err');
    if (S.play === 'working') {
      btn.disabled = true;
      label.textContent = 'PREPARANDO…';
      sub.textContent = '';
      return;
    }
    if (S.play === 'running') {
      btn.disabled = true;
      label.textContent = 'EN EJECUCIÓN';
      sub.textContent = '';
      return;
    }
    const lock = lockReason();
    if (lock) {
      btn.disabled = true;
      label.textContent = lock.label;
      sub.textContent = lock.sub;
      return;
    }
    btn.disabled = false;
    if (S.play === 'error') {
      btn.classList.add('err');
      label.textContent = 'REINTENTAR';
      sub.textContent = S.errShort || 'Ocurrió un error';
      return;
    }
    label.textContent = 'JUGAR';
    sub.textContent = '';
  }

  // Pinta las líneas del registro; las de error se resaltan en rojo.
  function fillLog(pre, text) {
    pre.textContent = '';
    const lines = String(text || '').split('\n');
    for (const ln of lines) {
      const row = el('div', /\[ERROR\]|Exception|FATAL/i.test(ln) ? 'l err' : /\[WARN\]/i.test(ln) ? 'l warn' : 'l', ln || ' ');
      pre.appendChild(row);
    }
    pre.scrollTop = pre.scrollHeight;
  }

  const hideLog = () => ($('logPanel').hidden = true);
  function showLog(text) {
    if (!text) return hideLog();
    fillLog($('logText'), text);
    $('logPanel').hidden = false;
    $('logText').scrollTop = $('logText').scrollHeight;
  }

  function flash(btn, text) {
    const old = btn.dataset.t || btn.textContent;
    btn.dataset.t = old;
    btn.textContent = text;
    setTimeout(() => (btn.textContent = old), 1400);
  }

  const shorten = (m) => {
    const t = String(m || 'Ocurrió un error').split(/(?<=[.!?])\s/)[0];
    return t.length > 70 ? t.slice(0, 67) + '…' : t;
  };

  function setPlay(state, info) {
    S.play = state;
    $('progressWrap').hidden = state !== 'working';
    if (state === 'working') {
      showError('');
      hideLog();
    } else if (state === 'error') {
      S.errShort = shorten(info && info.message);
      showError('');
      showLog((info && info.log) || (info && info.message) || '');
    } else {
      hideLog();
    }
    paintButton();
  }

  $('btnPlay').onclick = async () => {
    const r = await api.play();
    if (!r.ok) {
      S.play = 'idle';
      paintButton();
      showError(r.error);
    }
  };
  $('logHide').onclick = hideLog;
  $('logCopy').onclick = async () => {
    await api.copyLog();
    flash($('logCopy'), 'Copiado ✓');
  };
  $('logOpen').onclick = async () => {
    const r = await api.openLog();
    if (!r.ok) showError(r.error);
  };

  api.on('progress', (p) => {
    $('progressWrap').hidden = false;
    const pct = Math.round(p.percent * 100);
    $('progLabel').textContent = p.label;
    $('progPct').textContent = pct + '%';
    $('progBar').style.width = pct + '%';
    $('progDetail').textContent = p.detail || '';
  });
  api.on('play:state', (s) => setPlay(s.state, s));

  /* ---------- actualizaciones del launcher ---------- */
  api.on('update', (u) => {
    if (u.version) S.updateVersion = u.version;
    $('updateBar').hidden = false;
    if (u.state === 'downloading') {
      $('updateText').textContent = `Descargando actualización ${S.updateVersion}… ${u.percent || 0}%`;
      $('btnUpdate').hidden = true;
    } else if (u.state === 'ready') {
      $('updateText').textContent = `Actualización ${S.updateVersion} lista`;
      $('btnUpdate').hidden = false;
    }
  });
  $('btnUpdate').onclick = () => api.installUpdate();

  /* ---------- ajustes ---------- */
  const D = { tab: 'general', theme: 'chafasafio', close: 'hide', conc: 4, perf: 'standard', dir: '', original: 'chafasafio' };
  const PERF_HINT = {
    standard: 'Configuración normal de Java.',
    optimized: 'Menos tirones al liberar memoria. Recomendado en PCs con 8 GB o más.',
    low: 'Prioriza que el juego se mueva fluido en equipos con poca RAM.',
  };

  function selectTab(name) {
    D.tab = name;
    if (name === 'log') loadLog();
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    document.querySelectorAll('.pane').forEach((p) => (p.hidden = p.dataset.pane !== name));
  }
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) selectTab(b.dataset.tab);
  });

  function markSeg(id, value) {
    document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(value)));
  }
  $('segClose').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) markSeg('segClose', (D.close = b.dataset.v));
  });
  $('segConc').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) markSeg('segConc', (D.conc = Number(b.dataset.v)));
  });

  function markPerf(v) {
    D.perf = v;
    markSeg('segPerf', v);
    $('perfHint').textContent = PERF_HINT[v] || '';
  }
  $('segPerf').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) markPerf(b.dataset.v);
  });

  function ramRecommended() {
    const total = S.maxRam + 1;
    const m = S.modpack;
    const r = (m && m.recommendedRam) || (total >= 16 ? 6 : total >= 12 ? 5 : total >= 8 ? 4 : 3);
    return Math.max(2, Math.min(S.maxRam, r));
  }
  $('btnRamRec').onclick = () => {
    $('setRam').value = String(ramRecommended());
    $('ramVal').textContent = $('setRam').value + ' GB';
  };

  $('btnDirPick').onclick = async () => {
    const r = await api.pickFolder();
    if (r.ok && r.data) {
      D.dir = r.data;
      $('setDir').value = r.data;
    }
  };
  $('btnDirReset').onclick = () => {
    D.dir = '';
    $('setDir').value = S.defaultDir;
  };

  function markTheme(name) {
    D.theme = name;
    document.querySelectorAll('#themes button').forEach((b) => b.classList.toggle('on', b.dataset.theme === name));
    applyTheme(name); // vista previa en vivo
  }
  $('themes').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) markTheme(b.dataset.theme);
  });

  function ramTicks(max) {
    const t = $('ramTicks');
    t.textContent = '';
    for (let g = 2; g <= max; g++) t.appendChild(el('span', '', g + 'G'));
  }

  function toolMsg(text, kind) {
    const m = $('toolMsg');
    m.textContent = text || '';
    m.className = 'tool-msg ' + (kind || '');
    m.hidden = !text;
  }

  function openSettings() {
    closeMenu();
    if (!S.settings) return;
    const s = S.settings;
    D.original = s.theme;
    selectTab('general');
    markTheme(s.theme);
    markSeg('segClose', (D.close = s.closeBehavior));
    $('setAuto').checked = s.autoConnect !== false;
    $('setMotion').checked = !!s.reduceMotion;
    $('setPresence').checked = s.discordPresence !== false;
    markPerf(s.perfProfile || 'standard');
    $('btnRamRec').textContent = `Usar recomendada (${ramRecommended()} GB)`;
    D.dir = s.gameDir || '';
    $('setDir').value = D.dir || S.defaultDir;

    const ram = $('setRam');
    ram.max = String(S.maxRam);
    ram.value = String(Math.min(s.ramMax, S.maxRam));
    $('ramVal').textContent = ram.value + ' GB';
    $('ramHint').textContent = `Tu PC tiene unos ${S.maxRam + 1} GB; se deja 1 GB libre para el sistema.`;
    ramTicks(S.maxRam);
    $('setW').value = s.width || '';
    $('setH').value = s.height || '';
    $('setFull').checked = !!s.fullscreen;

    $('setJava').value = s.javaPath || '';
    $('setJvm').value = s.jvmArgs || '';
    markSeg('segConc', (D.conc = s.concurrency));
    toolMsg('');
    $('saveMsg').hidden = true;

    const list = $('optionalList');
    list.textContent = '';
    const opts = (S.modpack && S.modpack.optional) || [];
    $('optionalBox').hidden = !opts.length;
    for (const o of opts) {
      const row = el('label', 'opt');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = o.enabled;
      cb.dataset.path = o.path;
      const wrap = el('div');
      const mb = o.size ? ` · ${(o.size / 1048576).toFixed(1)} MB` : '';
      wrap.append(el('b', '', o.name), el('span', '', (o.description || 'Mod opcional') + mb));
      row.append(cb, wrap);
      list.appendChild(row);
    }
    $('appVer').textContent = $('appVer').dataset.v || '';
    $('modal').hidden = false;
  }

  function closeSettings(revert) {
    if (revert) applyTheme(D.original);
    $('modal').hidden = true;
  }

  $('btnSettings').onclick = openSettings;
  $('btnCloseSettings').onclick = () => closeSettings(true);
  $('btnCancelSettings').onclick = () => closeSettings(true);
  $('modal').addEventListener('mousedown', (e) => {
    if (e.target === $('modal')) closeSettings(true);
  });
  $('setRam').oninput = () => ($('ramVal').textContent = $('setRam').value + ' GB');

  $('btnFolder').onclick = () => api.openFolder();
  $('btnRepair').onclick = async () => {
    const r = await api.repair();
    toolMsg(r.ok ? 'Listo: la próxima vez que pulses JUGAR se descargan los mods de nuevo.' : r.error, r.ok ? 'ok' : 'err');
  };
  $('btnCache').onclick = async () => {
    const r = await api.clearCache();
    toolMsg(r.ok ? 'Caché limpiada.' : r.error, r.ok ? 'ok' : 'err');
  };

  $('btnReset').onclick = async () => {
    const b = $('btnReset');
    if (!b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = '¿Seguro? Pulsa otra vez';
      setTimeout(() => {
        delete b.dataset.armed;
        b.textContent = 'Restablecer ajustes';
      }, 3000);
      return;
    }
    delete b.dataset.armed;
    b.textContent = 'Restablecer ajustes';
    const r = await api.resetSettings();
    if (!r.ok) return toolMsg(r.error, 'err');
    S.settings = r.data.settings;
    if (r.data.modpack) S.modpack = r.data.modpack;
    applyTheme(S.settings.theme);
    applyMotion(S.settings.reduceMotion);
    openSettings();
    selectTab('adv');
    toolMsg('Ajustes restablecidos.', 'ok');
  };

  /* ---------- registro ---------- */
  function logMsg(text, kind) {
    const m = $('logMsg');
    m.textContent = text || '';
    m.className = 'tool-msg ' + (kind || '');
    m.hidden = !text;
  }
  async function loadLog() {
    const r = await api.getLog();
    fillLog($('logView'), r.ok && r.data.text ? r.data.text : 'Todavía no hay registro. Aparecerá cuando pulses JUGAR.');
    logMsg('');
  }
  $('btnLogRefresh').onclick = loadLog;
  $('btnLogFile').onclick = async () => {
    const r = await api.openLog();
    logMsg(r.ok ? '' : r.error, r.ok ? '' : 'err');
  };
  $('btnLogCopy').onclick = async () => {
    await api.copyLog();
    logMsg('Registro copiado al portapapeles.', 'ok');
  };
  $('btnDiag').onclick = async () => {
    await api.diagnostics();
    logMsg('Diagnóstico copiado. Pégalo en el ticket o mensaje al staff.', 'ok');
  };
  $('btnLogClear').onclick = async () => {
    await api.clearLog();
    loadLog();
  };

  $('btnSaveSettings').onclick = async () => {
    const optional = {};
    document.querySelectorAll('#optionalList input[type=checkbox]').forEach((cb) => (optional[cb.dataset.path] = cb.checked));
    const r = await api.saveSettings({
      ramMax: Number($('setRam').value),
      closeBehavior: D.close,
      autoConnect: $('setAuto').checked,
      theme: D.theme,
      fullscreen: $('setFull').checked,
      width: Number($('setW').value) || 0,
      height: Number($('setH').value) || 0,
      javaPath: $('setJava').value.trim(),
      jvmArgs: $('setJvm').value.trim(),
      concurrency: D.conc,
      perfProfile: D.perf,
      reduceMotion: $('setMotion').checked,
      discordPresence: $('setPresence').checked,
      gameDir: D.dir,
      optional,
    });
    if (!r.ok) {
      const m = $('saveMsg');
      m.textContent = r.error;
      m.hidden = false;
      return;
    }
    S.settings = r.data.settings;
    if (r.data.modpack) S.modpack = r.data.modpack;
    applyTheme(S.settings.theme);
    applyMotion(S.settings.reduceMotion);
    closeSettings(false);
  };

  /* ---------- arranque ---------- */
  (async function boot() {
    showView('');
    const r = await api.boot();
    const d = r.data;
    S.settings = d.settings;
    S.maxRam = d.maxRamGb;
    S.modpack = d.modpack;
    S.local = !!d.local;
    S.defaultDir = d.defaultGameDir || '';
    applyTheme(d.settings.theme);
    applyMotion(d.settings.reduceMotion);
    $('appVer').dataset.v = 'Elephants Launcher v' + d.version;
    $('localBadge').hidden = !d.local;
    $('offlineNick').value = d.settings.nick || '';
    S.discord = d.discord;
    S.invite = d.invite || '';
    if (!d.discord) {
      showView('discord');
      if (d.error) showDiscordMsg(d.error);
    } else if (d.profile) {
      S.profile = d.profile;
      enterHome();
      if (!d.modpack && d.error) noModpackError(d.error);
    } else {
      prefillNick();
      showView('login');
      if (d.error) showLoginMsg(d.error);
    }
  })();
})();
