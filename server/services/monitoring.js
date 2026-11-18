'use strict';
const { db } = require('../db');

const META = {
  bp: { label: 'Blood pressure', unit: 'mmHg' }, glucose: { label: 'Blood glucose', unit: 'mg/dL' }, heart_rate: { label: 'Heart rate', unit: 'bpm' },
  spo2: { label: 'Oxygen saturation', unit: '%' }, weight: { label: 'Weight', unit: 'kg' }, temperature: { label: 'Temperature', unit: '°C' },
  steps: { label: 'Steps', unit: 'steps' }, sleep_hours: { label: 'Sleep', unit: 'h' },
};
const TYPES = Object.keys(META);

// returns {level:'ok'|'watch'|'high'|'critical', msg} for a single reading
function classify(type, value, value2) {
  switch (type) {
    case 'bp':
      if (value >= 180 || value2 >= 120) return { level: 'critical', msg: 'Hypertensive-crisis range. Rest and re-check; seek urgent care if you have chest pain, headache, or vision changes.' };
      if (value >= 140 || value2 >= 90) return { level: 'high', msg: 'Elevated blood pressure (stage 2 range). Discuss with your doctor.' };
      if (value >= 130 || value2 >= 80) return { level: 'watch', msg: 'Slightly elevated blood pressure.' };
      if (value < 90 || value2 < 60) return { level: 'watch', msg: 'Low blood pressure – watch for dizziness.' };
      return { level: 'ok' };
    case 'glucose':
      if (value < 54 || value > 300) return { level: 'critical', msg: value < 54 ? 'Severe low glucose – take fast-acting sugar and get help.' : 'Very high glucose – check ketones and contact your care team.' };
      if (value < 70) return { level: 'high', msg: 'Low glucose – take 15g fast carbohydrate and re-check in 15 min.' };
      if (value > 180) return { level: 'high', msg: 'High glucose.' };
      if (value > 140) return { level: 'watch', msg: 'Above typical target.' };
      return { level: 'ok' };
    case 'spo2':
      if (value < 90) return { level: 'critical', msg: 'Low oxygen saturation – seek urgent medical care.' };
      if (value < 94) return { level: 'high', msg: 'Below normal oxygen saturation – re-check and contact a clinician.' };
      return { level: 'ok' };
    case 'heart_rate':
      if (value > 130 || value < 40) return { level: 'critical', msg: 'Heart rate far outside the normal range.' };
      if (value > 100 || value < 50) return { level: 'watch', msg: 'Heart rate outside the typical resting range (60–100).' };
      return { level: 'ok' };
    case 'temperature':
      if (value >= 39.5) return { level: 'critical', msg: 'Very high fever.' };
      if (value >= 38) return { level: 'high', msg: 'Fever.' };
      if (value < 35) return { level: 'high', msg: 'Low body temperature.' };
      return { level: 'ok' };
    case 'sleep_hours':
      return value < 6 ? { level: 'watch', msg: 'Short sleep – aim for 7–9 hours.' } : { level: 'ok' };
    default: return { level: 'ok' };
  }
}
const RANK = { ok: 0, watch: 1, high: 2, critical: 3 };

function summary(userId, days = 30) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const out = {};
  const alerts = [];
  for (const type of TYPES) {
    const rows = db.prepare('SELECT * FROM readings WHERE user_id=? AND type=? AND recorded_at>=? ORDER BY recorded_at').all(userId, type, since);
    if (!rows.length) continue;
    const vals = rows.map((r) => r.value);
    const last = rows[rows.length - 1];
    const wk = rows.filter((r) => Date.parse(r.recorded_at) > Date.now() - 7 * 864e5).map((r) => r.value);
    const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
    // simple trend: avg of last 3 vs previous 3
    let trend = 'stable';
    if (vals.length >= 6) {
      const d = avg(vals.slice(-3)) - avg(vals.slice(-6, -3));
      const pct = d / (avg(vals.slice(-6, -3)) || 1);
      trend = pct > 0.05 ? 'rising' : pct < -0.05 ? 'falling' : 'stable';
    }
    const status = classify(type, last.value, last.value2);
    out[type] = { ...META[type], type, latest: { value: last.value, value2: last.value2, at: last.recorded_at, source: last.source }, avg7: avg(wk), min: Math.min(...vals), max: Math.max(...vals),
      trend, status, series: rows.slice(-60).map((r) => ({ t: r.recorded_at, v: r.value, v2: r.value2 })) };
    if (status.level !== 'ok') alerts.push({ type, label: META[type].label, level: status.level, message: status.msg, value: last.value, value2: last.value2, at: last.recorded_at });
    // Weight gain trend (fluid retention flag for heart/kidney patients)
    if (type === 'weight' && rows.length >= 2) {
      const wkAgo = rows.filter((r) => Date.parse(r.recorded_at) <= Date.now() - 5 * 864e5).pop();
      if (wkAgo && last.value - wkAgo.value >= 2) alerts.push({ type, label: 'Weight', level: 'watch', message: `Weight up ${(last.value - wkAgo.value).toFixed(1)} kg in about a week.`, value: last.value, at: last.recorded_at });
    }
  }
  alerts.sort((a, b) => RANK[b.level] - RANK[a.level]);
  return { metrics: out, alerts };
}

module.exports = { summary, classify, META, TYPES };
