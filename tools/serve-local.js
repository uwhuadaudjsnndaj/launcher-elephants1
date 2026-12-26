#!/usr/bin/env node
'use strict';

/**
 * Servidor local para probar el launcher sin hosting.
 * Sirve la carpeta web/ (manifest.json + files/...) en http://127.0.0.1:8080
 *
 *   Terminal 1:  npm run serve
 *   Terminal 2:  npm run start:local
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'web');
const port = Number(process.env.PORT) || 8080;
const TYPES = { '.json': 'application/json', '.jar': 'application/java-archive', '.zip': 'application/zip', '.yml': 'text/yaml' };

http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let rel;
    try {
      rel = decodeURIComponent(u.pathname);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end();
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        console.log(`404 ${rel}`);
        res.writeHead(404);
        return res.end('No encontrado');
      }
      console.log(`200 ${rel}`);
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    });
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Servidor local listo: http://127.0.0.1:${port}/manifest.json`);
    console.log('Déjalo abierto y en otra terminal ejecuta: npm run start:local');
  });
