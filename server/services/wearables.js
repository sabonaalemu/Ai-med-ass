'use strict';
const crypto = require('crypto');
const { db } = require('../db');
const { TYPES } = require('./monitoring');

const PROVIDERS = {
  fitbit: { name: 'Fitbit', how: 'Demo data, or paste a Fitbit Web API access token for live steps, resting heart rate and sleep.' },
  apple_health: { name: 'Apple Health', how: 'Apple Health data lives on the iPhone. Use the Shortcuts app or an exporter (e.g. Health Auto Export) to POST data to your personal ingest URL.' },
  garmin: { name: 'Garmin', how: 'Garmin\'s cloud API is partner-only. Use the ingest URL from a Garmin Connect export bridge, or demo data.' },
  google_fit: { name: 'Google Health Connect', how: 'Use a Health Connect exporter app that can POST JSON to your ingest URL.' },
};

const UPSERT = `INSERT INTO readings (user_id,type,value,value2,unit,source,recorded_at) VALUES (?,?,?,?,?,?,?)
  ON CONFLICT(user_id,type,recorded_at,source) DO UPDATE SET value=excluded.value, value2=excluded.value2`;

const rnd = (a, b) => a + Math.random() * (b - a);
const iso = (d) => d.toISOString().slice(0, 19) + 'Z';

function demoSync(userId, provider, days) {
  const st = db.prepare(UPSERT);
  let n = 0;
  const now = new Date();
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d));
    const at = (h) => iso(new Date(day.getTime() + h * 3600e3));
    const ins = (type, v, unit, h) => { if (d === 0 && h > now.getUTCHours()) return; st.run(userId, type, Math.round(v * 10) / 10, null, unit, provider, at(h)); n++; };
    ins('steps', rnd(4500, 11500), 'steps', 0);
    ins('sleep_hours', rnd(5.6, 8.4), 'h', 6);
    ins('spo2', rnd(94, 99), '%', 7);
    for (const h of [8, 12, 16, 20]) ins('heart_rate', rnd(60, 92), 'bpm', h);
  }
  return n;
}

async function fitbitSync(userId, token) {
  const get = async (p) => {
    const r = await fetch('https://api.fitbit.com' + p, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Fitbit API ${r.status}`);
    return r.json();
  };
  const st = db.prepare(UPSERT);
  let n = 0;
  const steps = await get('/1/user/-/activities/steps/date/today/7d.json');
  for (const s of steps['activities-steps'] || []) { st.run(userId, 'steps', Number(s.value), null, 'steps', 'fitbit', `${s.dateTime}T00:00:00Z`); n++; }
  const hr = await get('/1/user/-/activities/heart/date/today/7d.json');
  for (const s of hr['activities-heart'] || []) { const v = s.value && s.value.restingHeartRate; if (v) { st.run(userId, 'heart_rate', v, null, 'bpm', 'fitbit', `${s.dateTime}T06:00:00Z`); n++; } }
  const today = new Date().toISOString().slice(0, 10);
  const sl = await get(`/1.2/user/-/sleep/date/${today}.json`);
  const mins = sl.summary && sl.summary.totalMinutesAsleep;
  if (mins) { st.run(userId, 'sleep_hours', Math.round((mins / 60) * 10) / 10, null, 'h', 'fitbit', `${today}T06:00:00Z`); n++; }
  return n;
}

const FITBIT_SCOPES = 'activity heartrate sleep oxygen_saturation profile';
const fitbitConfigured = () => !!(process.env.FITBIT_CLIENT_ID && process.env.FITBIT_CLIENT_SECRET);
const publicUrl = () => (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const redirectUri = () => `${publicUrl()}/api/oauth/fitbit/callback`;
const basic = () => 'Basic ' + Buffer.from(`${process.env.FITBIT_CLIENT_ID}:${process.env.FITBIT_CLIENT_SECRET}`).toString('base64');

function fitbitAuthUrl(state) {
  const q = new URLSearchParams({ response_type: 'code', client_id: process.env.FITBIT_CLIENT_ID, redirect_uri: redirectUri(), scope: FITBIT_SCOPES, state });
  return `https://www.fitbit.com/oauth2/authorize?${q}`;
}
async function fitbitToken(params) {
  const r = await fetch('https://api.fitbit.com/oauth2/token', { method: 'POST', headers: { authorization: basic(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Fitbit token ${r.status}`);
  return r.json();
}
function saveTokens(userId, t) {
  const exp = Date.now() + (t.expires_in || 28800) * 1000;
  db.prepare(`INSERT INTO wearables (user_id,provider,mode,device_token,access_token,refresh_token,token_expires) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(user_id,provider) DO UPDATE SET mode='oauth',access_token=excluded.access_token,refresh_token=excluded.refresh_token,token_expires=excluded.token_expires`)
    .run(userId, 'fitbit', 'oauth', newToken(), t.access_token, t.refresh_token, exp);
}
async function fitbitExchange(userId, code) { saveTokens(userId, await fitbitToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() })); }
async function freshToken(w) {
  if (w.mode !== 'oauth') return w.access_token;
  if (w.token_expires && w.token_expires - 60000 > Date.now()) return w.access_token;
  const t = await fitbitToken({ grant_type: 'refresh_token', refresh_token: w.refresh_token });
  saveTokens(w.user_id, t);
  return t.access_token;
}

async function sync(w) {
  let n;
  if ((w.mode === 'token' || w.mode === 'oauth') && w.provider === 'fitbit') n = await fitbitSync(w.user_id, await freshToken(w));
  else if (w.mode === 'push') n = 0; // data arrives via ingest URL
  else n = demoSync(w.user_id, w.provider, w.last_sync ? 2 : 7);
  db.prepare('UPDATE wearables SET last_sync=? WHERE id=?').run(new Date().toISOString(), w.id);
  return n;
}

// Validate + store pushed readings (Apple Health / Garmin / custom bridges).
function ingest(w, readings) {
  if (!Array.isArray(readings)) throw Object.assign(new Error('readings must be an array'), { status: 400 });
  const st = db.prepare(UPSERT);
  let n = 0, skipped = 0;
  for (const r of readings.slice(0, 2000)) {
    const t = r && r.type === 'sleep' ? 'sleep_hours' : r && r.type === 'blood_pressure' ? 'bp' : r && r.type;
    const v = Number(r && r.value), v2 = r && r.value2 != null ? Number(r.value2) : null;
    const ts = Date.parse(r && (r.recorded_at || r.date));
    if (!TYPES.includes(t) || !Number.isFinite(v) || Math.abs(v) > 1e6 || !Number.isFinite(ts) || (v2 != null && !Number.isFinite(v2))) { skipped++; continue; }
    st.run(w.user_id, t, v, v2, r.unit ? String(r.unit).slice(0, 12) : null, w.provider, iso(new Date(ts)));
    n++;
  }
  db.prepare('UPDATE wearables SET last_sync=? WHERE id=?').run(new Date().toISOString(), w.id);
  return { stored: n, skipped };
}

const newToken = () => crypto.randomBytes(24).toString('hex');

module.exports = { PROVIDERS, sync, ingest, newToken, demoSync, fitbitConfigured, fitbitAuthUrl, fitbitExchange, publicUrl };
