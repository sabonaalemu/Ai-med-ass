'use strict';
// Server-side reminders: emails users who opted in, even when the app is closed.
const { db } = require('../db');
const mailer = require('./mailer');
const { todaysDoses, localNowFor } = require('./meds');

async function tick() {
  const users = db.prepare('SELECT id,name,email,tz FROM users WHERE email_reminders=1').all();
  let sent = 0;
  for (const u of users) {
    const now = localNowFor(u.tz);
    for (const d of todaysDoses(u.id, now).filter((x) => x.status === 'due')) {
      const key = `m:${d.med_id}:${d.scheduled_for}`;
      if (db.prepare('SELECT 1 FROM reminder_sent WHERE key=?').get(key)) continue;
      db.prepare('INSERT OR IGNORE INTO reminder_sent (key) VALUES (?)').run(key);
      if (await mailer.send(u.email, `Medication reminder: ${d.name}`, `Hi ${u.name.split(' ')[0]},\n\nIt's time to take ${d.name} ${d.dose || ''} (scheduled ${d.time}).\n\nOpen MedAssist to log it.`)) sent++;
    }
    const until = new Date(Date.parse(now + ':00Z') + 864e5).toISOString().slice(0, 16);
    const appts = db.prepare(`SELECT a.id,a.starts_at,d.name doctor FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? AND a.status='booked' AND a.starts_at>? AND a.starts_at<=?`).all(u.id, now, until);
    for (const a of appts) {
      const key = `a:${a.id}:${a.starts_at}`;
      if (db.prepare('SELECT 1 FROM reminder_sent WHERE key=?').get(key)) continue;
      db.prepare('INSERT OR IGNORE INTO reminder_sent (key) VALUES (?)').run(key);
      if (await mailer.send(u.email, `Appointment tomorrow with ${a.doctor}`, `Hi ${u.name.split(' ')[0]},\n\nReminder: you have an appointment with ${a.doctor} on ${a.starts_at.replace('T', ' at ')}.`)) sent++;
    }
  }
  db.prepare("DELETE FROM reminder_sent WHERE created_at < datetime('now','-3 days')").run();
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(Date.now());
  db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(Date.now());
  return sent;
}
let timer = null;
const start = () => { if (!timer) { timer = setInterval(() => tick().catch((e) => console.error('scheduler', e.message)), 60000); timer.unref(); } };
const stop = () => { clearInterval(timer); timer = null; };
module.exports = { tick, start, stop };
