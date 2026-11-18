'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const { match, hasPath, authenticate, HttpError } = require('./router');
require('./routes');
require('./staff');
require('./admin');
const { seed } = require('./seed');

const PUBLIC = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 8 * 1024 * 1024;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
};

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) { res.writeHead(403); return res.end('Forbidden'); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html'); // SPA fallback
  const ext = path.extname(file);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300', ...SECURITY });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  try {
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
      return serveStatic(req, res, pathname);
    }
    const m = match(req.method, pathname);
    if (!m) return send(res, hasPath(pathname) ? 405 : 404, { error: hasPath(pathname) ? 'Method not allowed' : 'Not found' });
    let user = null;
    if (m.route.auth) {
      user = authenticate(req);
      if (!user) return send(res, 401, { error: 'Please sign in' });
      if (user.status !== 'active') return send(res, 403, { error: 'Your account is not active.' });
      if (m.route.roles && !m.route.roles.includes(user.role)) return send(res, 403, { error: 'You do not have permission to do that.' });
    }
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    const ctx = { req, user, body, params: m.params, query: Object.fromEntries(url.searchParams), ip: req.socket.remoteAddress || '' };
    const out = await m.route.handler(ctx);
    if (out && out._redirect) { res.writeHead(302, { Location: out._redirect, ...SECURITY }); return res.end(); }
    const status = (out && out._status) || 200;
    if (out && out._status) delete out._status;
    send(res, status, out);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    if (e && e.status) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Something went wrong on our side.' });
  }
});

if (require.main === module) {
  seed();
  require('./services/scheduler').start();
  server.listen(PORT, () => {
    console.log(`MedAssist running on http://localhost:${PORT}`);
    console.log(`AI mode: ${process.env.ANTHROPIC_API_KEY ? 'Claude (' + (process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5') + ')' : 'offline rule engine (set ANTHROPIC_API_KEY for the LLM)'}`);
    if (process.env.SEED_DEMO !== '0') console.log('Demo login: demo@medassist.app / Demo1234!');
  });
}
module.exports = { server };
