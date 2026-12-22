// Local preview server: node serve.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };
const allowed = new Set(['index.html', 'app.js', 'logic.js', 'calc.js', 'import.js', 'store.js', 'config.js', 'styles.css', 'icon.svg', 'icon.png', 'manifest.webmanifest', 'sw.js']);

createServer(async (req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  if (!allowed.has(name)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[name.split('.').pop()] + '; charset=utf-8' });
  res.end(await readFile(new URL(name, import.meta.url)));
}).listen(4173, '127.0.0.1', () => console.log('http://localhost:4173'));
