'use strict';

// El modpack (web/manifest.json y web/files/) se descarga desde este repositorio de GitHub.
// El instalador y las actualizaciones del launcher salen de GitHub Releases.
// Modo prueba local: `npm run start:local` (usa web/ servido en tu PC, sin hosting)
const LOCAL = process.argv.includes('--local') || process.env.ELEPHANTS_LOCAL === '1';
const LOCAL_URL = process.env.ELEPHANTS_LOCAL_URL || 'http://127.0.0.1:8080';

module.exports = {
  appName: 'Elephants Launcher',
  local: LOCAL,
  baseUrl: LOCAL ? LOCAL_URL : 'https://raw.githubusercontent.com/uwhuadaudjsnndaj/launcher-elephants1/main/web',
  get manifestUrl() {
    return this.baseUrl + '/manifest.json';
  },
  gameFolderName: '.elephants-regalo',
  retries: 4,
  concurrency: 4,
  discord: {
    // Login con Discord (flujo implícito, sin client secret). En el Developer Portal de esta aplicación:
    // OAuth2 -> Redirects, agrega EXACTAMENTE: http://127.0.0.1:53682/callback
    clientId: '1562157357159551016',
    redirectPort: 53682,
    scopes: ['identify', 'guilds.members.read'],
    // ID del servidor de Elephants (si se deja vacío se obtiene de la invitación).
    guildId: '1531508790929916056',
    invite: 'https://discord.gg/hj3fDnfh7A',
    requireMember: true,
    // Rol de Jugador. Para jugar basta con tener este rol O alguno de los de allowedRoleIds.
    requiredRoleId: '1586211226730369175',
    // Roles que también pueden jugar aunque no tengan el de Jugador (Staff, Streamer, Booster).
    allowedRoleIds: ['1531509379101229247', '1531509377339752519', '1531682992999891156'],
    defaultRole: 'Miembro',
    // Rol que se muestra: el primero de esta lista (de mayor a menor) que tenga la persona.
    roles: [
      { id: '1531509379101229247', name: 'Staff', color: '#7c5cff' },
      { id: '1531509377339752519', name: 'Streamer', color: '#b46cff' },
      { id: '1531682992999891156', name: 'Booster', color: '#ff7ad9' },
      { id: '1586211226730369175', name: 'Jugador', color: '#3ddc97' },
    ],
  },
};
