'use strict';
const { db, parse } = require('../db');

// Local "YYYY-MM-DDTHH:MM" for an IANA time zone.
function localNowFor(tz) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  } catch { return new Date().toISOString().slice(0, 16); }
}

function todaysDoses(userId, now) {
  const date = now.slice(0, 10);
  const meds = db.prepare('SELECT * FROM medications WHERE user_id=? AND active=1').all(userId);
  const logs = db.prepare('SELECT * FROM med_logs WHERE user_id=? AND scheduled_for LIKE ?').all(userId, date + '%');
  const doses = [];
  for (const m of meds) {
    if ((m.start_date && m.start_date > date) || (m.end_date && m.end_date < date)) continue;
    for (const t of parse(m.times, [])) {
      const at = `${date}T${t}`;
      const log = logs.find((l) => l.med_id === m.id && l.scheduled_for === at);
      const minsLate = (Date.parse(now + ':00Z') - Date.parse(at + ':00Z')) / 60000;
      const status = log ? log.status : minsLate > 90 ? 'missed' : minsLate >= 0 ? 'due' : 'upcoming';
      doses.push({ med_id: m.id, name: m.name, dose: m.dose, scheduled_for: at, time: t, status, logged: !!log });
    }
  }
  return doses.sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for));
}
module.exports = { todaysDoses, localNowFor };
