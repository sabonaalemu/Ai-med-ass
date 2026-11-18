'use strict';
const { db, parse } = require('./db');
const { register, HttpError, v } = require('./router');
const { hashPassword, checkPassword, signToken, rateLimit } = require('./auth');
const { SYMPTOMS } = require('./services/knowledge');
const { assess, ageFrom } = require('./services/symptoms');
const chat = require('./services/chat');
const imaging = require('./services/imaging');
const monitoring = require('./services/monitoring');
const wellness = require('./services/wellness');
const wearables = require('./services/wearables');
const { hasKey, MODEL } = require('./services/ai');
const { publicUser, latestReadings, nowLocal } = require('./services/context');
const { todaysDoses } = require('./services/meds');
const { audit } = require('./services/audit');
const mailer = require('./services/mailer');
const crypto = require('crypto');
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');

const NOW_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const clientNow = (q) => (q.now && NOW_RE.test(q.now) ? q.now : nowLocal());
const pub = { auth: false };

// ================= Auth & profile =================
register('GET', '/api/health', () => ({ status: 'ok', demo: process.env.SEED_DEMO !== '0', ai: hasKey() ? `claude (${MODEL})` : 'offline-rules', time: new Date().toISOString() }), pub);

register('POST', '/api/auth/register', ({ body, ip }) => {
  if (!rateLimit('reg:' + ip, 10, 3600e3)) throw new HttpError(429, 'Too many attempts. Try later.');
  const email = v.str(body.email, 'email', { max: 200 }).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Invalid email');
  const name = v.str(body.name, 'name', { min: 2, max: 100 });
  const pw = v.str(body.password, 'password', { min: 8, max: 200 });
  const role = v.oneOf(body.role || 'patient', 'role', ['patient', 'doctor', 'nurse']);
  const staff = role !== 'patient';
  const specialty = role === 'doctor' ? v.str(body.specialty, 'specialty', { min: 2, max: 80 }) : null;
  const license = staff ? v.str(body.license_no, 'license number', { min: 3, max: 60 }) : null;
  const ward = role === 'nurse' ? v.str(body.ward, 'ward / department', { max: 80, required: false }) : null;
  const phone = v.str(body.phone, 'phone', { max: 30, required: false });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'An account with this email already exists');
  const dob = v.date(body.dob, 'dob', false);
  const sex = v.oneOf(body.sex, 'sex', ['male', 'female', 'other'], false);
  const r = db.prepare('INSERT INTO users (email,name,pass_hash,dob,sex,role,status,phone,specialty,license_no,ward) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(email, name, hashPassword(pw), dob, sex, role, staff ? 'pending' : 'active', phone, specialty, license, ward);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
  audit(user.id, 'register', role, ip);
  if (staff) {
    for (const a of db.prepare("SELECT email FROM users WHERE role='admin' AND status='active'").all()) mailer.send(a.email, `New ${role} registration awaiting approval`, `${name} (${email}) registered as ${role}, licence ${license}. Review it in the Admin console.`);
    return { pending: true, message: 'Thanks! Your account has been created and is waiting for administrator approval. You will be able to sign in once it is approved.', _status: 201 };
  }
  return { token: signToken({ sub: user.id }), user: publicUser(user), _status: 201 };
}, pub);

register('POST', '/api/auth/login', ({ body, ip }) => {
  const email = String(body.email || '').toLowerCase().trim();
  if (!rateLimit('login:' + ip + email, 8, 15 * 60e3)) throw new HttpError(429, 'Too many login attempts. Try again in 15 minutes.');
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!user || !checkPassword(String(body.password || ''), user.pass_hash)) { audit(user && user.id, 'login_failed', email, ip); throw new HttpError(401, 'Incorrect email or password'); }
  if (user.status === 'pending') throw new HttpError(403, 'Your doctor account is awaiting admin approval.');
  if (user.status !== 'active') throw new HttpError(403, 'This account has been suspended. Contact an administrator.');
  if (user.status !== 'active') throw new HttpError(403, 'This account has been suspended. Contact an administrator.');
  audit(user.id, 'login', null, ip);
  return { token: signToken({ sub: user.id }), user: publicUser(user) };
}, pub);

register('GET', '/api/me', ({ user }) => ({ user: publicUser(user) }));

function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: String(tz) }); return String(tz); } catch { throw new HttpError(400, 'Invalid time zone'); } }
const listField = (x, name) => {
  if (x == null) return null;
  const arr = Array.isArray(x) ? x : String(x).split(',');
  return JSON.stringify(arr.map((s) => String(s).trim()).filter(Boolean).slice(0, 50).map((s) => s.slice(0, 80)));
};
register('PUT', '/api/me', ({ user, body }) => {
  const f = {
    name: body.name != null ? v.str(body.name, 'name', { min: 2, max: 100 }) : user.name,
    dob: body.dob !== undefined ? v.date(body.dob || null, 'dob', false) : user.dob,
    sex: body.sex !== undefined ? v.oneOf(body.sex || null, 'sex', ['male', 'female', 'other'], false) : user.sex,
    height_cm: body.height_cm !== undefined ? v.num(body.height_cm, 'height', { min: 40, max: 260, required: false }) : user.height_cm,
    weight_kg: body.weight_kg !== undefined ? v.num(body.weight_kg, 'weight', { min: 2, max: 500, required: false }) : user.weight_kg,
    activity: body.activity ? v.oneOf(body.activity, 'activity', ['sedentary', 'light', 'moderate', 'active']) : user.activity,
    goal: body.goal ? v.oneOf(body.goal, 'goal', ['lose', 'maintain', 'gain']) : user.goal,
    conditions: listField(body.conditions) ?? user.conditions,
    allergies: listField(body.allergies) ?? user.allergies,
    tz: body.tz ? validTz(body.tz) : user.tz,
    email_reminders: body.email_reminders === undefined ? user.email_reminders : body.email_reminders ? 1 : 0,
  };
  db.prepare('UPDATE users SET name=?,dob=?,sex=?,height_cm=?,weight_kg=?,activity=?,goal=?,conditions=?,allergies=?,tz=?,email_reminders=? WHERE id=?')
    .run(f.name, f.dob, f.sex, f.height_cm, f.weight_kg, f.activity, f.goal, f.conditions, f.allergies, f.tz, f.email_reminders, user.id);
  return { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) };
});

register('DELETE', '/api/me', ({ user, ip }) => {
  if (user.role === 'admin') throw new HttpError(403, 'Administrator accounts cannot be self-deleted.');
  if (user.role === 'doctor') {
    db.prepare("UPDATE appointments SET status='cancelled' WHERE doctor_id IN (SELECT id FROM doctors WHERE user_id=?) AND status='booked'").run(user.id);
    db.prepare('UPDATE doctors SET user_id=NULL WHERE user_id=?').run(user.id);
  }
  audit(user.id, 'account_deleted', null, ip);
  db.prepare('DELETE FROM users WHERE id=?').run(user.id);
  return { deleted: true };
});

// ---- password change / reset ----
register('POST', '/api/me/password', ({ user, body, ip }) => {
  if (!rateLimit('pw:' + user.id, 5, 15 * 60e3)) throw new HttpError(429, 'Too many attempts.');
  if (!checkPassword(String(body.current || ''), user.pass_hash)) throw new HttpError(403, 'Current password is incorrect');
  const pw = v.str(body.password, 'password', { min: 8, max: 200 });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(pw), user.id);
  audit(user.id, 'password_changed', null, ip);
  return { ok: true };
});
register('POST', '/api/auth/forgot', async ({ body, ip }) => {
  if (!rateLimit('forgot:' + ip, 5, 3600e3)) throw new HttpError(429, 'Too many requests. Try later.');
  const email = String(body.email || '').toLowerCase().trim();
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (u) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), u.id, Date.now() + 3600e3);
    audit(u.id, 'password_reset_requested', null, ip);
    await mailer.send(u.email, 'Reset your MedAssist password', `Hi ${u.name.split(' ')[0]},\n\nUse this link within 1 hour to choose a new password:\n${require('./services/wearables').publicUrl()}/#/reset?token=${token}\n\nIf you did not ask for this, ignore this email.`);
  }
  return { ok: true, message: 'If that email exists, a reset link has been sent.' }; // same answer either way (no account enumeration)
}, pub);
register('POST', '/api/auth/reset', ({ body, ip }) => {
  if (!rateLimit('reset:' + ip, 10, 3600e3)) throw new HttpError(429, 'Too many attempts.');
  const pw = v.str(body.password, 'password', { min: 8, max: 200 });
  const row = db.prepare('SELECT * FROM password_resets WHERE token_hash=?').get(sha(String(body.token || '')));
  if (!row || row.expires_at < Date.now()) throw new HttpError(400, 'This reset link is invalid or has expired.');
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(pw), row.user_id);
  db.prepare('DELETE FROM password_resets WHERE user_id=?').run(row.user_id);
  audit(row.user_id, 'password_reset_done', null, ip);
  return { ok: true };
}, pub);
register('GET', '/api/audit', ({ user }) => ({ events: db.prepare('SELECT action,detail,ip,created_at FROM audit_log WHERE user_id=? ORDER BY id DESC LIMIT 30').all(user.id) }));

// ================= Symptom checker & triage =================
register('GET', '/api/symptoms/list', () => ({ symptoms: SYMPTOMS }));

register('POST', '/api/symptoms/check', ({ user, body }) => {
  if (!Array.isArray(body.symptoms) || !body.symptoms.length) throw new HttpError(400, 'Select at least one symptom');
  const severity = v.oneOf(body.severity, 'severity', ['mild', 'moderate', 'severe'], false) || 'moderate';
  const durationDays = v.num(body.durationDays, 'durationDays', { min: 0, max: 3650, required: false }) ?? 1;
  const result = assess(body.symptoms.map(String), { severity, durationDays, age: ageFrom(user.dob), conditions: parse(user.conditions, []) });
  const r = db.prepare('INSERT INTO symptom_checks (user_id,symptoms,result) VALUES (?,?,?)').run(user.id, JSON.stringify(result.symptoms), JSON.stringify({ ...result, severity, durationDays }));
  return { id: Number(r.lastInsertRowid), ...result, severity, durationDays };
});
register('GET', '/api/symptoms/history', ({ user }) => ({
  history: db.prepare('SELECT * FROM symptom_checks WHERE user_id=? ORDER BY id DESC LIMIT 20').all(user.id).map((r) => ({ id: r.id, created_at: r.created_at, symptoms: parse(r.symptoms, []), result: parse(r.result, {}) })),
}));

// ================= Chatbot =================
register('POST', '/api/chat', async ({ user, body }) => {
  if (!rateLimit('chat:' + user.id, 30, 60e3)) throw new HttpError(429, 'Slow down a little – too many messages.');
  const message = v.str(body.message, 'message', { max: 2000 });
  const history = db.prepare('SELECT role,content FROM chat_messages WHERE user_id=? ORDER BY id DESC LIMIT 12').all(user.id).reverse();
  const out = await chat.reply(user, message, history);
  db.prepare('INSERT INTO chat_messages (user_id,role,content) VALUES (?,?,?)').run(user.id, 'user', message);
  db.prepare('INSERT INTO chat_messages (user_id,role,content) VALUES (?,?,?)').run(user.id, 'assistant', out.text);
  return { reply: out.text, source: out.source, triage: out.assessment ? { level: out.assessment.level, label: out.assessment.label } : null };
});
register('GET', '/api/chat/history', ({ user }) => ({ messages: db.prepare('SELECT role,content,created_at FROM chat_messages WHERE user_id=? ORDER BY id DESC LIMIT 60').all(user.id).reverse() }));
register('DELETE', '/api/chat/history', ({ user }) => { db.prepare('DELETE FROM chat_messages WHERE user_id=?').run(user.id); return { cleared: true }; });

// ================= Medications & reminders =================
const INTERACTIONS = [
  ['warfarin', 'aspirin', 'Increased bleeding risk.'], ['warfarin', 'ibuprofen', 'Increased bleeding risk.'], ['aspirin', 'ibuprofen', 'Ibuprofen can blunt aspirin\'s heart protection and raise stomach-bleed risk.'],
  ['lisinopril', 'ibuprofen', 'NSAIDs can weaken blood-pressure control and strain the kidneys.'], ['lisinopril', 'spironolactone', 'Risk of high potassium.'],
  ['sildenafil', 'nitroglycerin', 'Dangerous blood-pressure drop – do not combine.'], ['simvastatin', 'clarithromycin', 'Raises risk of muscle damage.'],
  ['sertraline', 'tramadol', 'Risk of serotonin syndrome.'], ['metformin', 'contrast', 'Needs to be held around contrast dye – ask your doctor.'],
];
const ALLERGY_FAMILIES = { penicillin: /penicillin|amoxicillin|ampicillin|augmentin|cloxacillin/i, sulfa: /sulfa|sulfameth|bactrim|co-trimoxazole/i, aspirin: /aspirin|ibuprofen|naproxen|diclofenac/i, nsaid: /aspirin|ibuprofen|naproxen|diclofenac/i };
function medWarnings(user, name, userId) {
  const w = [];
  const n = name.toLowerCase();
  for (const a of parse(user.allergies, [])) {
    const al = a.toLowerCase();
    if (n.includes(al) || (ALLERGY_FAMILIES[al] && ALLERGY_FAMILIES[al].test(n))) w.push(`⚠️ You have a recorded allergy to "${a}" – check with your doctor or pharmacist before taking ${name}.`);
  }
  const existing = db.prepare('SELECT name FROM medications WHERE user_id=? AND active=1').all(userId).map((m) => m.name.toLowerCase());
  for (const [a, b, msg] of INTERACTIONS) {
    const hitA = n.includes(a) && existing.some((e) => e.includes(b));
    const hitB = n.includes(b) && existing.some((e) => e.includes(a));
    if (hitA || hitB) w.push(`⚠️ Possible interaction (${a} + ${b}): ${msg}`);
  }
  return w;
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const medOut = (m) => ({ ...m, times: parse(m.times, []), active: !!m.active });

register('GET', '/api/meds', ({ user }) => ({ medications: db.prepare('SELECT * FROM medications WHERE user_id=? ORDER BY active DESC, name').all(user.id).map(medOut) }));
register('POST', '/api/meds', ({ user, body }) => {
  const name = v.str(body.name, 'name', { max: 120 });
  const times = (Array.isArray(body.times) ? body.times : String(body.times || '08:00').split(',')).map((t) => String(t).trim()).filter(Boolean);
  if (!times.length || !times.every((t) => TIME_RE.test(t))) throw new HttpError(400, 'Times must be HH:MM (24h), comma separated');
  const warnings = medWarnings(user, name, user.id);
  const r = db.prepare('INSERT INTO medications (user_id,name,dose,times,start_date,end_date,notes) VALUES (?,?,?,?,?,?,?)')
    .run(user.id, name, v.str(body.dose, 'dose', { max: 60, required: false }), JSON.stringify([...new Set(times)].sort()), v.date(body.start_date, 'start_date', false), v.date(body.end_date, 'end_date', false), v.str(body.notes, 'notes', { max: 500, required: false }));
  return { medication: medOut(db.prepare('SELECT * FROM medications WHERE id=?').get(r.lastInsertRowid)), warnings, _status: 201 };
});
register('PUT', '/api/meds/:id', ({ user, params, body }) => {
  const m = db.prepare('SELECT * FROM medications WHERE id=? AND user_id=?').get(params.id, user.id);
  if (!m) throw new HttpError(404, 'Not found');
  const times = body.times ? (Array.isArray(body.times) ? body.times : String(body.times).split(',')).map((t) => String(t).trim()) : parse(m.times, []);
  if (!times.every((t) => TIME_RE.test(t))) throw new HttpError(400, 'Times must be HH:MM');
  db.prepare('UPDATE medications SET name=?,dose=?,times=?,active=?,notes=? WHERE id=?')
    .run(body.name ? v.str(body.name, 'name', { max: 120 }) : m.name, body.dose !== undefined ? v.str(body.dose, 'dose', { max: 60, required: false }) : m.dose, JSON.stringify(times), body.active === undefined ? m.active : body.active ? 1 : 0, body.notes !== undefined ? v.str(body.notes, 'notes', { max: 500, required: false }) : m.notes, m.id);
  return { medication: medOut(db.prepare('SELECT * FROM medications WHERE id=?').get(m.id)) };
});
register('DELETE', '/api/meds/:id', ({ user, params }) => { db.prepare('DELETE FROM medications WHERE id=? AND user_id=?').run(params.id, user.id); return { deleted: true }; });

register('GET', '/api/meds/today', ({ user, query }) => {
  const doses = todaysDoses(user.id, clientNow(query));
  const done = doses.filter((d) => d.status === 'taken').length;
  return { doses, adherence: doses.length ? Math.round((done / doses.length) * 100) : null };
});
register('POST', '/api/meds/log', ({ user, body }) => {
  const med = db.prepare('SELECT id FROM medications WHERE id=? AND user_id=?').get(body.med_id, user.id);
  if (!med) throw new HttpError(404, 'Medication not found');
  const status = v.oneOf(body.status, 'status', ['taken', 'skipped']);
  if (!NOW_RE.test(String(body.scheduled_for))) throw new HttpError(400, 'scheduled_for must be YYYY-MM-DDTHH:MM');
  db.prepare('INSERT INTO med_logs (user_id,med_id,scheduled_for,status) VALUES (?,?,?,?) ON CONFLICT(med_id,scheduled_for) DO UPDATE SET status=excluded.status, logged_at=CURRENT_TIMESTAMP').run(user.id, med.id, body.scheduled_for, status);
  return { ok: true };
});
register('GET', '/api/reminders/due', ({ user, query }) => {
  const now = clientNow(query);
  const due = todaysDoses(user.id, now).filter((d) => d.status === 'due');
  const inDay = new Date(Date.parse(now + ':00Z') + 864e5).toISOString().slice(0, 16);
  const appts = db.prepare(`SELECT a.id,a.starts_at,d.name doctor FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? AND a.status='booked' AND a.starts_at>=? AND a.starts_at<=?`).all(user.id, now, inDay);
  return { medications: due, appointments: appts };
});

// ================= Doctors & appointments =================
register('GET', '/api/doctors', () => ({ doctors: db.prepare('SELECT id,name,specialty,bio,days,start_hour,end_hour FROM doctors WHERE active=1 ORDER BY name').all().map((d) => ({ ...d, days: parse(d.days, []) })) }));

function slotsFor(doc, date, now) {
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  if (!parse(doc.days, []).includes(dow)) return [];
  const booked = new Set(db.prepare("SELECT starts_at FROM appointments WHERE doctor_id=? AND status='booked' AND starts_at LIKE ?").all(doc.id, date + '%').map((r) => r.starts_at));
  const out = [];
  for (let h = doc.start_hour; h < doc.end_hour; h++) for (const m of ['00', '30']) {
    const s = `${date}T${String(h).padStart(2, '0')}:${m}`;
    if (s > now && !booked.has(s)) out.push(s);
  }
  return out;
}
register('GET', '/api/doctors/:id/slots', ({ params, query }) => {
  const doc = db.prepare('SELECT * FROM doctors WHERE id=? AND active=1').get(params.id);
  if (!doc) throw new HttpError(404, 'Doctor not found');
  const date = v.date(query.date, 'date');
  return { slots: slotsFor(doc, date, clientNow(query)) };
});
register('GET', '/api/appointments', ({ user }) => ({
  appointments: db.prepare(`SELECT a.*, d.name doctor, d.specialty FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? ORDER BY a.starts_at DESC`).all(user.id),
}));
register('POST', '/api/appointments', ({ user, body, query, ip }) => {
  const doc = db.prepare('SELECT * FROM doctors WHERE id=? AND active=1').get(body.doctor_id);
  if (!doc) throw new HttpError(404, 'Doctor not found');
  const start = String(body.starts_at || '');
  if (!NOW_RE.test(start)) throw new HttpError(400, 'starts_at must be YYYY-MM-DDTHH:MM');
  if (!slotsFor(doc, start.slice(0, 10), clientNow({ now: body.now || query.now })).includes(start)) throw new HttpError(409, 'That slot is not available. Please pick another.');
  const clash = db.prepare("SELECT 1 FROM appointments WHERE user_id=? AND starts_at=? AND status='booked'").get(user.id, start);
  if (clash) throw new HttpError(409, 'You already have an appointment at that time.');
  try {
    const r = db.prepare('INSERT INTO appointments (user_id,doctor_id,starts_at,reason) VALUES (?,?,?,?)').run(user.id, doc.id, start, v.str(body.reason, 'reason', { max: 300, required: false }));
    audit(user.id, 'appointment_booked', `${doc.name} ${start}`, ip);
    if (doc.user_id) db.prepare('INSERT OR IGNORE INTO care_team (patient_id,staff_id,added_by) VALUES (?,?,?)').run(user.id, doc.user_id, user.id);
    return { appointment: db.prepare('SELECT * FROM appointments WHERE id=?').get(r.lastInsertRowid), _status: 201 };
  } catch (e) { throw new HttpError(409, 'That slot was just taken. Please pick another.'); }
});
register('PUT', '/api/appointments/:id', ({ user, params, body, query, ip }) => {
  const a = db.prepare("SELECT * FROM appointments WHERE id=? AND user_id=? AND status='booked'").get(params.id, user.id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  const doc = db.prepare('SELECT * FROM doctors WHERE id=?').get(a.doctor_id);
  const start = String(body.starts_at || '');
  if (!NOW_RE.test(start)) throw new HttpError(400, 'starts_at must be YYYY-MM-DDTHH:MM');
  if (!slotsFor(doc, start.slice(0, 10), clientNow({ now: body.now || query.now })).includes(start)) throw new HttpError(409, 'That slot is not available.');
  try { db.prepare('UPDATE appointments SET starts_at=? WHERE id=?').run(start, a.id); } catch { throw new HttpError(409, 'That slot was just taken.'); }
  audit(user.id, 'appointment_rescheduled', `${a.starts_at} -> ${start}`, ip);
  return { appointment: db.prepare('SELECT * FROM appointments WHERE id=?').get(a.id) };
});
register('DELETE', '/api/appointments/:id', ({ user, params }) => {
  const r = db.prepare("UPDATE appointments SET status='cancelled' WHERE id=? AND user_id=? AND status='booked'").run(params.id, user.id);
  if (!r.changes) throw new HttpError(404, 'Appointment not found');
  return { cancelled: true };
});

// ================= EHR (+ FHIR import/export) =================
const EHR_TYPES = ['condition', 'allergy', 'lab', 'immunization', 'procedure', 'visit', 'note'];
const ehrOut = (r) => ({ ...r, data: parse(r.data, {}) });
function syncProfileList(user, field, value) {
  const list = parse(user[field], []);
  if (!list.some((x) => x.toLowerCase() === value.toLowerCase())) {
    list.push(value);
    db.prepare(`UPDATE users SET ${field}=? WHERE id=?`).run(JSON.stringify(list), user.id);
  }
}
register('GET', '/api/ehr', ({ user, query }) => {
  const rows = query.type ? db.prepare('SELECT * FROM ehr_records WHERE user_id=? AND type=? ORDER BY date DESC, id DESC').all(user.id, query.type)
    : db.prepare('SELECT * FROM ehr_records WHERE user_id=? ORDER BY date DESC, id DESC').all(user.id);
  return { records: rows.map(ehrOut) };
});
register('POST', '/api/ehr', ({ user, body }) => {
  const type = v.oneOf(body.type, 'type', EHR_TYPES);
  const title = v.str(body.title, 'title', { max: 200 });
  const r = db.prepare('INSERT INTO ehr_records (user_id,type,title,detail,date,data) VALUES (?,?,?,?,?,?)')
    .run(user.id, type, title, v.str(body.detail, 'detail', { max: 2000, required: false }), v.date(body.date, 'date', false) || new Date().toISOString().slice(0, 10), JSON.stringify(body.data && typeof body.data === 'object' ? body.data : {}));
  if (type === 'condition') syncProfileList(user, 'conditions', title);
  if (type === 'allergy') syncProfileList(user, 'allergies', title);
  return { record: ehrOut(db.prepare('SELECT * FROM ehr_records WHERE id=?').get(r.lastInsertRowid)), _status: 201 };
});
register('DELETE', '/api/ehr/:id', ({ user, params }) => { db.prepare('DELETE FROM ehr_records WHERE id=? AND user_id=?').run(params.id, user.id); return { deleted: true }; });

register('GET', '/api/ehr/export', ({ user, ip }) => {
  audit(user.id, 'ehr_exported', null, ip);
  const u = publicUser(user);
  const entries = [{ resource: { resourceType: 'Patient', id: String(u.id), name: [{ text: u.name }], gender: u.sex || 'unknown', birthDate: u.dob || undefined, telecom: [{ system: 'email', value: u.email }] } }];
  for (const r of db.prepare('SELECT * FROM ehr_records WHERE user_id=?').all(user.id)) {
    const subject = { reference: `Patient/${u.id}` };
    const code = { text: r.title };
    const res = r.type === 'condition' ? { resourceType: 'Condition', code, subject, recordedDate: r.date, note: r.detail ? [{ text: r.detail }] : undefined }
      : r.type === 'allergy' ? { resourceType: 'AllergyIntolerance', code, patient: subject, recordedDate: r.date, note: r.detail ? [{ text: r.detail }] : undefined }
      : r.type === 'immunization' ? { resourceType: 'Immunization', status: 'completed', vaccineCode: code, patient: subject, occurrenceDateTime: r.date }
      : r.type === 'lab' ? { resourceType: 'Observation', status: 'final', category: [{ coding: [{ code: 'laboratory' }] }], code, subject, effectiveDateTime: r.date, valueString: r.detail || undefined }
      : r.type === 'procedure' ? { resourceType: 'Procedure', status: 'completed', code, subject, performedDateTime: r.date }
      : { resourceType: 'DocumentReference', status: 'current', description: `${r.type}: ${r.title}`, subject, date: r.date, content: [{ attachment: { contentType: 'text/plain', title: r.detail || r.title } }] };
    entries.push({ resource: { ...res, id: `ehr-${r.id}` } });
  }
  for (const m of db.prepare('SELECT * FROM medications WHERE user_id=?').all(user.id)) {
    entries.push({ resource: { resourceType: 'MedicationStatement', id: `med-${m.id}`, status: m.active ? 'active' : 'stopped', medicationCodeableConcept: { text: m.name }, subject: { reference: `Patient/${u.id}` }, dosage: [{ text: `${m.dose || ''} at ${parse(m.times, []).join(', ')}`.trim() }] } });
  }
  return { resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(), entry: entries };
});
register('POST', '/api/ehr/import', ({ user, body }) => {
  if (!body || body.resourceType !== 'Bundle' || !Array.isArray(body.entry)) throw new HttpError(400, 'Expected a FHIR Bundle with an entry array');
  const ins = db.prepare('INSERT INTO ehr_records (user_id,type,title,detail,date,data,source) VALUES (?,?,?,?,?,?,?)');
  const text = (c) => (c && (c.text || (c.coding && c.coding[0] && (c.coding[0].display || c.coding[0].code)))) || null;
  let n = 0;
  for (const e of body.entry.slice(0, 500)) {
    const r = e && e.resource; if (!r) continue;
    const map = { Condition: ['condition', r.code], AllergyIntolerance: ['allergy', r.code], Immunization: ['immunization', r.vaccineCode], Observation: ['lab', r.code], Procedure: ['procedure', r.code] }[r.resourceType];
    if (!map) continue;
    const title = text(map[1]); if (!title) continue;
    const date = String(r.recordedDate || r.effectiveDateTime || r.occurrenceDateTime || r.performedDateTime || r.onsetDateTime || '').slice(0, 10);
    const detail = (r.note && r.note[0] && r.note[0].text) || r.valueString || (r.valueQuantity ? `${r.valueQuantity.value} ${r.valueQuantity.unit || ''}` : null);
    ins.run(user.id, map[0], String(title).slice(0, 200), detail ? String(detail).slice(0, 2000) : null, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10), '{}', 'fhir-import');
    if (map[0] === 'condition') syncProfileList(user, 'conditions', String(title));
    if (map[0] === 'allergy') syncProfileList(user, 'allergies', String(title));
    n++;
  }
  return { imported: n };
});

// ================= Medical image analysis =================
const MAGIC = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff], 'image/gif': [0x47, 0x49, 0x46], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
register('POST', '/api/imaging', async ({ user, body, ip }) => {
  audit(user.id, 'image_uploaded', body && body.kind, ip);
  if (!rateLimit('img:' + user.id, 10, 60e3)) throw new HttpError(429, 'Too many uploads – wait a minute.');
  const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/s.exec(String(body.image || ''));
  if (!m || !MAGIC[m[1]]) throw new HttpError(400, 'Upload a PNG, JPEG, WebP or GIF image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'Image must be under 5 MB');
  if (!MAGIC[m[1]].every((b, i) => buf[i] === b)) throw new HttpError(400, 'File content does not match its image type');
  const kind = v.oneOf(body.kind || 'other', 'kind', imaging.KINDS);
  const note = v.str(body.note, 'note', { max: 500, required: false });
  let result;
  try { result = await imaging.analyze({ base64: m[2], mime: m[1], kind, note }); }
  catch (e) { console.error('imaging error', e.message); throw new HttpError(502, 'Image analysis service is unavailable right now.'); }
  const filename = String(body.filename || 'image').replace(/[^\w.\- ]/g, '').slice(0, 80);
  const r = db.prepare('INSERT INTO image_analyses (user_id,kind,filename,result) VALUES (?,?,?,?)').run(user.id, kind, filename, JSON.stringify(result));
  return { id: Number(r.lastInsertRowid), kind, filename, result };
});
register('GET', '/api/imaging/history', ({ user }) => ({ analyses: db.prepare('SELECT * FROM image_analyses WHERE user_id=? ORDER BY id DESC LIMIT 20').all(user.id).map((r) => ({ ...r, result: parse(r.result, {}) })) }));

// ================= Readings, chronic disease monitoring =================
register('POST', '/api/readings', ({ user, body }) => {
  const type = v.oneOf(body.type, 'type', monitoring.TYPES);
  const value = v.num(body.value, 'value', { min: 0, max: 100000 });
  const value2 = type === 'bp' ? v.num(body.value2, 'diastolic', { min: 0, max: 400 }) : null;
  const ts = body.recorded_at ? Date.parse(body.recorded_at) : Date.now();
  if (!Number.isFinite(ts) || ts > Date.now() + 36e5) throw new HttpError(400, 'Invalid recorded_at');
  const at = new Date(ts).toISOString().slice(0, 19) + 'Z';
  db.prepare('INSERT INTO readings (user_id,type,value,value2,unit,source,recorded_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,type,recorded_at,source) DO UPDATE SET value=excluded.value, value2=excluded.value2')
    .run(user.id, type, value, value2, monitoring.META[type].unit, 'manual', at);
  return { ok: true, assessment: monitoring.classify(type, value, value2), recorded_at: at, _status: 201 };
});
register('GET', '/api/readings', ({ user, query }) => {
  const days = Math.min(Number(query.days) || 30, 365);
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const rows = query.type ? db.prepare('SELECT * FROM readings WHERE user_id=? AND type=? AND recorded_at>=? ORDER BY recorded_at DESC LIMIT 500').all(user.id, query.type, since)
    : db.prepare('SELECT * FROM readings WHERE user_id=? AND recorded_at>=? ORDER BY recorded_at DESC LIMIT 500').all(user.id, since);
  return { readings: rows };
});
register('DELETE', '/api/readings/:id', ({ user, params }) => { db.prepare('DELETE FROM readings WHERE id=? AND user_id=?').run(params.id, user.id); return { deleted: true }; });
register('GET', '/api/monitoring/summary', ({ user, query }) => ({ ...monitoring.summary(user.id, Math.min(Number(query.days) || 30, 365)), types: monitoring.META }));

// ================= Wellness =================
register('GET', '/api/wellness/plan', ({ user, query }) => {
  const m = monitoring.summary(user.id, 14).metrics;
  const vitals = { steps: m.steps && m.steps.avg7, sleep_hours: m.sleep_hours && m.sleep_hours.avg7, bp: m.bp && m.bp.latest.value, glucose: m.glucose && m.glucose.latest.value };
  return wellness.plan(user, { seed: Math.max(0, Math.floor(Number(query.seed) || 0)), vitals });
});

// ================= Wearables =================
const wearOut = (w) => ({ provider: w.provider, name: wearables.PROVIDERS[w.provider].name, mode: w.mode, last_sync: w.last_sync, ingest_token: w.device_token, has_access_token: !!w.access_token });
register('GET', '/api/wearables', ({ user }) => ({
  providers: Object.entries(wearables.PROVIDERS).map(([id, p]) => ({ id, ...p })),
  connected: db.prepare('SELECT * FROM wearables WHERE user_id=?').all(user.id).map(wearOut),
  oauth: { fitbit: wearables.fitbitConfigured() },
}));

// ---- Fitbit OAuth2 ----
register('GET', '/api/oauth/fitbit/start', ({ user }) => {
  if (!wearables.fitbitConfigured()) throw new HttpError(501, 'Fitbit sign-in is not configured on this server (set FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET).');
  const state = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO oauth_states (state,user_id,provider,expires_at) VALUES (?,?,?,?)').run(state, user.id, 'fitbit', Date.now() + 10 * 60e3);
  return { url: wearables.fitbitAuthUrl(state) };
});
register('GET', '/api/oauth/fitbit/callback', async ({ query }) => {
  const row = db.prepare('SELECT * FROM oauth_states WHERE state=? AND provider=?').get(String(query.state || ''), 'fitbit');
  const back = (q) => ({ _redirect: `${wearables.publicUrl()}/#/devices?${q}` });
  if (!row || row.expires_at < Date.now()) return back('oauth=expired');
  db.prepare('DELETE FROM oauth_states WHERE state=?').run(row.state);
  if (!query.code) return back('oauth=denied');
  try {
    await wearables.fitbitExchange(row.user_id, String(query.code));
    const w = db.prepare('SELECT * FROM wearables WHERE user_id=? AND provider=?').get(row.user_id, 'fitbit');
    await wearables.sync(w).catch((e) => console.error('initial fitbit sync', e.message));
    audit(row.user_id, 'fitbit_connected');
    return back('oauth=ok');
  } catch (e) { console.error('fitbit oauth', e.message); return back('oauth=error'); }
}, pub);
register('POST', '/api/wearables/connect', async ({ user, body }) => {
  const provider = v.oneOf(body.provider, 'provider', Object.keys(wearables.PROVIDERS));
  const mode = v.oneOf(body.mode || 'demo', 'mode', ['demo', 'token', 'push']);
  const token = mode === 'token' ? v.str(body.access_token, 'access_token', { max: 4000 }) : null;
  if (mode === 'token' && provider !== 'fitbit') throw new HttpError(400, 'Token mode is only supported for Fitbit. Use push (ingest URL) for the others.');
  db.prepare('DELETE FROM wearables WHERE user_id=? AND provider=?').run(user.id, provider);
  db.prepare('INSERT INTO wearables (user_id,provider,mode,device_token,access_token) VALUES (?,?,?,?,?)').run(user.id, provider, mode, wearables.newToken(), token);
  const w = db.prepare('SELECT * FROM wearables WHERE user_id=? AND provider=?').get(user.id, provider);
  let synced = 0, error = null;
  if (mode !== 'push') { try { synced = await wearables.sync(w); } catch (e) { error = e.message; } }
  return { device: wearOut(db.prepare('SELECT * FROM wearables WHERE id=?').get(w.id)), synced, error, _status: 201 };
});
register('POST', '/api/wearables/:provider/sync', async ({ user, params }) => {
  const w = db.prepare('SELECT * FROM wearables WHERE user_id=? AND provider=?').get(user.id, params.provider);
  if (!w) throw new HttpError(404, 'Device not connected');
  try { return { synced: await wearables.sync(w) }; } catch (e) { throw new HttpError(502, `Sync failed: ${e.message}`); }
});
register('DELETE', '/api/wearables/:provider', ({ user, params }) => { db.prepare('DELETE FROM wearables WHERE user_id=? AND provider=?').run(user.id, params.provider); return { disconnected: true }; });
// Push endpoint: authenticated by per-device token (for Apple Health / Garmin / Health Connect bridges)
register('POST', '/api/ingest', ({ req, body, ip }) => {
  if (!rateLimit('ingest:' + ip, 120, 60e3)) throw new HttpError(429, 'Rate limit exceeded');
  const tok = String(req.headers['x-device-token'] || '');
  const w = tok && db.prepare('SELECT * FROM wearables WHERE device_token=?').get(tok);
  if (!w) throw new HttpError(401, 'Invalid device token');
  return wearables.ingest(w, body.readings);
}, pub);

// ================= Dashboard =================
register('GET', '/api/dashboard', ({ user, query }) => {
  const now = clientNow(query);
  const mon = monitoring.summary(user.id, 30);
  const doses = todaysDoses(user.id, now);
  const next = db.prepare(`SELECT a.*, d.name doctor, d.specialty FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? AND a.status='booked' AND a.starts_at>=? ORDER BY a.starts_at LIMIT 1`).get(user.id, now);
  const last = db.prepare('SELECT * FROM symptom_checks WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const w = wellness.plan(user, {});
  return {
    user: publicUser(user),
    doses, adherence: doses.length ? Math.round((doses.filter((d) => d.status === 'taken').length / doses.length) * 100) : null,
    nextAppointment: next || null,
    vitals: latestReadings(user.id).map((r) => ({ type: r.type, label: (monitoring.META[r.type] || {}).label, value: r.value, value2: r.value2, unit: r.unit, at: r.recorded_at, status: monitoring.classify(r.type, r.value, r.value2) })),
    alerts: mon.alerts,
    lastSymptomCheck: last ? { at: last.created_at, result: parse(last.result, {}) } : null,
    wellness: { bmi: w.bmi, bmiCategory: w.bmiCategory, calorieTarget: w.calorieTarget, water_l: w.water_l },
    devices: db.prepare('SELECT provider,last_sync FROM wearables WHERE user_id=?').all(user.id),
    ai: hasKey() ? 'claude' : 'offline-rules',
  };
});

module.exports = { medWarnings, medOut, TIME_RE, NOW_RE, slotsFor, clientNow };
