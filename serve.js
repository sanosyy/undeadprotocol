/* Tiny static file server for local testing. Usage: node serve.js [port] */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeRooms } = require('./net/rooms');
const port = parseInt(process.argv[2] || '8642', 10);
const root = __dirname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const rooms = makeRooms();
http.createServer(async (req, res) => {
  let p;
  try {
    const url = new URL(req.url, 'http://localhost');
    if (await rooms(req, res, url)) return;
    p = decodeURIComponent(url.pathname);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
    return;
  }
  if (p === '/') p = '/index.html';
  if (p !== '/index.html' && p !== '/favicon.svg' && !/^\/(?:assets|css|js)\/[a-z0-9/_\-.]+$/i.test(p)) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const file = path.resolve(root, '.' + p);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(port, process.env.UP_BIND || '127.0.0.1', () => console.log(`Serving the game on port ${port}`));
