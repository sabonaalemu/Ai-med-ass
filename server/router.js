'use strict';
const { verifyToken } = require('./auth');
const { db } = require('./db');

const routes = [];
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// register('GET', '/api/x/:id', handler, { auth: true })
function register(method, pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, roles: opts.roles || null });
}

function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return null;
}
const hasPath = (pathname) => routes.some((r) => r.re.test(pathname));

function authenticate(req) {
  const h = req.headers.authorization || '';
  const p = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '');
  if (!p) return null;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(p.sub);
  return u && u.status === 'active' ? u : null;
}

// ---------- validation helpers ----------
const v = {
  str(x, name, { min = 0, max = 2000, required = true } = {}) {
    if (x == null || x === '') { if (required) throw new HttpError(400, `${name} is required`); return null; }
    if (typeof x !== 'string') throw new HttpError(400, `${name} must be text`);
    const s = x.trim();
    if (s.length < min || s.length > max) throw new HttpError(400, `${name} must be ${min}-${max} characters`);
    return s;
  },
  num(x, name, { min = -Infinity, max = Infinity, required = true } = {}) {
    if (x == null || x === '') { if (required) throw new HttpError(400, `${name} is required`); return null; }
    const n = Number(x);
    if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${name} must be a number between ${min} and ${max}`);
    return n;
  },
  date(x, name, required = true) {
    if (!x) { if (required) throw new HttpError(400, `${name} is required`); return null; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x) || isNaN(Date.parse(x))) throw new HttpError(400, `${name} must be YYYY-MM-DD`);
    return x;
  },
  oneOf(x, name, list, required = true) {
    if (x == null || x === '') { if (required) throw new HttpError(400, `${name} is required`); return null; }
    if (!list.includes(x)) throw new HttpError(400, `${name} must be one of: ${list.join(', ')}`);
    return x;
  },
};

module.exports = { register, match, hasPath, authenticate, HttpError, v };
