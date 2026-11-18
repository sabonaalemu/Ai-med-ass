'use strict';
// Doctor & nurse API: care-team scoped access to patients, notes, vitals, prescriptions, tasks, appointments.
const { db, parse } = require('./db');
const { register, HttpError, v } = require('./router');
const monitoring = require('./services/monitoring');
const { publicUser } = require('./services/context');
const { audit } = require('./services/audit');
const { medWarnings, medOut, TIME_RE } = require('./routes');
const { localNowFor } = require('./services/meds');

const STAFF = ['doctor', 'nurse'];
const DOCTOR = ['doctor'];
const opt = (roles) => ({ roles });
const RANK = { ok: 0, watch: 1, high: 2, critical: 3 };

// Staff may only touch patients on their care team.
function patientFor(staff, id) {
  const p = db.prepare("SELECT * FROM users WHERE id=? AND role='patient'").get(id);
  if (!p) throw new HttpError(404, 'Patient not found');
  if (!db.prepare('SELECT 1 FROM care_team WHERE patient_id=? AND staff_id=?').get(p.id, staff.id)) throw new HttpError(403, 'This patient is not on your care team.');
  return p;
}
const topAlert = (alerts) => alerts.reduce((m, a) => (RANK[a.level] > RANK[m] ? a.level : m), 'ok');
const myDoctorRow = (u) => db.prepare('SELECT * FROM doctors WHERE user_id=?').get(u.id);

function patientCard(p) {
  const mon = monitoring.summary(p.id, 7);
  const last = db.prepare('SELECT result,created_at FROM symptom_checks WHERE user_id=? ORDER BY id DESC LIMIT 1').get(p.id);
  const u = publicUser(p);
  return {
    id: p.id, name: p.name, age: u.age, sex: p.sex, conditions: u.conditions, allergies: u.allergies,
    alertLevel: topAlert(mon.alerts), alerts: mon.alerts.slice(0, 3),
    lastCheck: last ? { level: parse(last.result, {}).level, label: parse(last.result, {}).label, at: last.created_at } : null,
  };
}
const careTeamPatients = (staffId) => db.prepare("SELECT u.* FROM users u JOIN care_team c ON c.patient_id=u.id WHERE c.staff_id=? AND u.status='active' ORDER BY u.name").all(staffId);

// ---------- dashboard ----------
register('GET', '/api/staff/dashboard', ({ user }) => {
  const now = localNowFor(user.tz);
  const today = now.slice(0, 10);
  const patients = careTeamPatients(user.id).map(patientCard);
  const doc = user.role === 'doctor' ? myDoctorRow(user) : null;
  const todayAppts = doc ? db.prepare(`SELECT a.id,a.starts_at,a.reason,a.status,u.id patient_id,u.name patient FROM appointments a JOIN users u ON u.id=a.user_id WHERE a.doctor_id=? AND a.starts_at LIKE ? AND a.status IN ('booked','completed','no_show') ORDER BY a.starts_at`).all(doc.id, today + '%') : [];
  const tasks = db.prepare(`SELECT t.*, u.name patient FROM tasks t JOIN users u ON u.id=t.patient_id WHERE t.status='open' AND (t.assigned_to=? OR (t.assigned_to IS NULL AND t.created_by=?)) ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, t.due_at LIMIT 8`).all(user.id, user.id);
  const alerting = patients.filter((p) => p.alertLevel !== 'ok').sort((a, b) => RANK[b.alertLevel] - RANK[a.alertLevel]);
  return {
    role: user.role, name: user.name, specialty: user.specialty, ward: user.ward,
    stats: { patients: patients.length, alerts: alerting.length, critical: alerting.filter((p) => p.alertLevel === 'critical').length, todayAppointments: todayAppts.filter((a) => a.status === 'booked').length, openTasks: tasks.length },
    todayAppts, alerting: alerting.slice(0, 6), tasks,
  };
}, opt(STAFF));

// ---------- patients ----------
register('GET', '/api/staff/patients', ({ user, query }) => {
  const q = String(query.q || '').toLowerCase();
  const list = careTeamPatients(user.id).filter((p) => !q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)).map(patientCard);
  return { patients: list.sort((a, b) => RANK[b.alertLevel] - RANK[a.alertLevel] || a.name.localeCompare(b.name)) };
}, opt(STAFF));

register('POST', '/api/staff/patients/add', ({ user, body, ip }) => {
  const email = String(body.email || '').toLowerCase().trim();
  const p = db.prepare("SELECT * FROM users WHERE email=? AND role='patient' AND status='active'").get(email);
  if (!p) throw new HttpError(404, 'No patient account with that email');
  db.prepare('INSERT OR IGNORE INTO care_team (patient_id,staff_id,added_by) VALUES (?,?,?)').run(p.id, user.id, user.id);
  audit(p.id, 'care_team_added', `${user.name} (${user.role})`, ip);
  audit(user.id, 'patient_added', `patient ${p.id}`, ip);
  return { patient: patientCard(p) };
}, opt(DOCTOR));

register('GET', '/api/staff/patients/:id', ({ user, params, ip }) => {
  const p = patientFor(user, params.id);
  audit(p.id, 'record_viewed_by_staff', `${user.name} (${user.role})`, ip);
  const mon = monitoring.summary(p.id, 30);
  const name = (id) => (db.prepare('SELECT name,role FROM users WHERE id=?').get(id) || {});
  return {
    patient: publicUser(p),
    alerts: mon.alerts, metrics: mon.metrics,
    medications: db.prepare('SELECT * FROM medications WHERE user_id=? ORDER BY active DESC, name').all(p.id).map((m) => ({ ...medOut(m), prescriber: m.prescribed_by ? name(m.prescribed_by).name : null })),
    records: db.prepare('SELECT * FROM ehr_records WHERE user_id=? ORDER BY date DESC, id DESC LIMIT 40').all(p.id),
    notes: db.prepare('SELECT * FROM clinical_notes WHERE patient_id=? ORDER BY id DESC LIMIT 40').all(p.id).map((n) => ({ ...n, author: name(n.author_id).name, author_role: name(n.author_id).role, shared: !!n.shared })),
    tasks: db.prepare(`SELECT t.*, a.name assignee FROM tasks t LEFT JOIN users a ON a.id=t.assigned_to WHERE t.patient_id=? ORDER BY CASE t.status WHEN 'done' THEN 1 ELSE 0 END, t.id DESC LIMIT 30`).all(p.id),
    checks: db.prepare('SELECT id,result,created_at FROM symptom_checks WHERE user_id=? ORDER BY id DESC LIMIT 5').all(p.id).map((c) => ({ id: c.id, created_at: c.created_at, ...(() => { const r = parse(c.result, {}); return { level: r.level, label: r.label, symptoms: r.symptoms, top: r.conditions && r.conditions[0] && r.conditions[0].name }; })() })),
    appointments: db.prepare('SELECT a.id,a.starts_at,a.status,a.reason,a.notes,d.name doctor FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? ORDER BY a.starts_at DESC LIMIT 8').all(p.id),
    team: db.prepare('SELECT u.id,u.name,u.role,u.specialty,u.ward FROM care_team c JOIN users u ON u.id=c.staff_id WHERE c.patient_id=?').all(p.id),
    me: { id: user.id, role: user.role },
  };
}, opt(STAFF));

// ---------- notes ----------
register('POST', '/api/staff/patients/:id/notes', ({ user, params, body, ip }) => {
  const p = patientFor(user, params.id);
  const kinds = user.role === 'doctor' ? ['progress', 'soap', 'consult'] : ['nursing', 'handover'];
  const kind = v.oneOf(body.kind || kinds[0], 'kind', kinds);
  const text = v.str(body.body, 'note', { min: 2, max: 4000 });
  const r = db.prepare('INSERT INTO clinical_notes (patient_id,author_id,kind,body,shared) VALUES (?,?,?,?,?)').run(p.id, user.id, kind, text, body.shared ? 1 : 0);
  audit(user.id, 'note_added', `patient ${p.id}`, ip);
  return { id: Number(r.lastInsertRowid), _status: 201 };
}, opt(STAFF));

// ---------- vitals recorded by staff ----------
register('POST', '/api/staff/patients/:id/readings', ({ user, params, body }) => {
  const p = patientFor(user, params.id);
  const readings = Array.isArray(body.readings) ? body.readings : [body];
  const st = db.prepare('INSERT INTO readings (user_id,type,value,value2,unit,source,recorded_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,type,recorded_at,source) DO UPDATE SET value=excluded.value, value2=excluded.value2');
  const at = new Date().toISOString().slice(0, 19) + 'Z';
  const out = [];
  for (const r of readings.slice(0, 10)) {
    const type = v.oneOf(r.type, 'type', monitoring.TYPES);
    const value = v.num(r.value, 'value', { min: 0, max: 100000 });
    const value2 = type === 'bp' ? v.num(r.value2, 'diastolic', { min: 0, max: 400 }) : null;
    st.run(p.id, type, value, value2, monitoring.META[type].unit, `${user.role}:${user.id}`, at);
    out.push({ type, assessment: monitoring.classify(type, value, value2) });
  }
  return { saved: out, _status: 201 };
}, opt(STAFF));

// ---------- prescriptions (doctor only) ----------
register('POST', '/api/staff/patients/:id/prescriptions', ({ user, params, body, ip }) => {
  const p = patientFor(user, params.id);
  const name = v.str(body.name, 'medication', { max: 120 });
  const times = (Array.isArray(body.times) ? body.times : String(body.times || '08:00').split(',')).map((t) => String(t).trim()).filter(Boolean);
  if (!times.length || !times.every((t) => TIME_RE.test(t))) throw new HttpError(400, 'Times must be HH:MM (24h), comma separated');
  const warnings = medWarnings(p, name, p.id);
  if (warnings.length && !body.override) return { requires_override: true, warnings, _status: 409 };
  const r = db.prepare('INSERT INTO medications (user_id,name,dose,times,start_date,end_date,notes,prescribed_by) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.id, name, v.str(body.dose, 'dose', { max: 60, required: false }), JSON.stringify([...new Set(times)].sort()), v.date(body.start_date, 'start_date', false), v.date(body.end_date, 'end_date', false), v.str(body.notes, 'notes', { max: 500, required: false }), user.id);
  audit(p.id, 'prescribed', `${name} by ${user.name}`, ip);
  audit(user.id, 'prescription_written', `${name} -> patient ${p.id}${warnings.length ? ' (override)' : ''}`, ip);
  return { id: Number(r.lastInsertRowid), warnings, _status: 201 };
}, opt(DOCTOR));
register('PUT', '/api/staff/patients/:id/prescriptions/:mid', ({ user, params, body }) => {
  const p = patientFor(user, params.id);
  const m = db.prepare('SELECT * FROM medications WHERE id=? AND user_id=?').get(params.mid, p.id);
  if (!m) throw new HttpError(404, 'Medication not found');
  db.prepare('UPDATE medications SET active=? WHERE id=?').run(body.active ? 1 : 0, m.id);
  return { ok: true };
}, opt(DOCTOR));

// ---------- records ----------
register('POST', '/api/staff/patients/:id/records', ({ user, params, body, ip }) => {
  const p = patientFor(user, params.id);
  const type = v.oneOf(body.type, 'type', ['condition', 'allergy', 'lab', 'immunization', 'procedure', 'visit', 'note']);
  const title = v.str(body.title, 'title', { max: 200 });
  const r = db.prepare('INSERT INTO ehr_records (user_id,type,title,detail,date,source) VALUES (?,?,?,?,?,?)')
    .run(p.id, type, title, v.str(body.detail, 'detail', { max: 2000, required: false }), v.date(body.date, 'date', false) || new Date().toISOString().slice(0, 10), `${user.role}:${user.name}`.slice(0, 60));
  const list = { condition: 'conditions', allergy: 'allergies' }[type];
  if (list) {
    const cur = parse(p[list], []);
    if (!cur.some((x) => x.toLowerCase() === title.toLowerCase())) db.prepare(`UPDATE users SET ${list}=? WHERE id=?`).run(JSON.stringify([...cur, title]), p.id);
  }
  audit(user.id, 'record_added', `patient ${p.id} ${type}`, ip);
  return { id: Number(r.lastInsertRowid), _status: 201 };
}, opt(STAFF));

// ---------- tasks / nursing orders ----------
const taskRows = (where, args) => db.prepare(`SELECT t.*, u.name patient, a.name assignee, c.name creator FROM tasks t JOIN users u ON u.id=t.patient_id LEFT JOIN users a ON a.id=t.assigned_to JOIN users c ON c.id=t.created_by WHERE ${where} ORDER BY (t.status='done'), CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, t.due_at, t.id DESC LIMIT 100`).all(...args);
register('GET', '/api/staff/tasks', ({ user, query }) => {
  const st = query.status === 'done' ? 'done' : query.status === 'all' ? null : 'open';
  return { tasks: taskRows(`(t.assigned_to=? OR t.created_by=? OR (t.assigned_to IS NULL AND t.patient_id IN (SELECT patient_id FROM care_team WHERE staff_id=?)))${st ? ' AND t.status=?' : ''}`, st ? [user.id, user.id, user.id, st] : [user.id, user.id, user.id]) };
}, opt(STAFF));
register('POST', '/api/staff/patients/:id/tasks', ({ user, params, body, ip }) => {
  const p = patientFor(user, params.id);
  const title = v.str(body.title, 'title', { min: 2, max: 200 });
  const priority = v.oneOf(body.priority || 'normal', 'priority', ['normal', 'high', 'urgent']);
  let assigned = null;
  if (body.assigned_to) {
    assigned = Number(body.assigned_to);
    if (!db.prepare('SELECT 1 FROM care_team WHERE patient_id=? AND staff_id=?').get(p.id, assigned)) throw new HttpError(400, 'Assignee must be on the patient\'s care team');
  }
  const due = body.due_at ? String(body.due_at) : null;
  if (due && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(due)) throw new HttpError(400, 'due_at must be YYYY-MM-DDTHH:MM');
  const r = db.prepare('INSERT INTO tasks (patient_id,created_by,assigned_to,title,detail,priority,due_at) VALUES (?,?,?,?,?,?,?)').run(p.id, user.id, assigned, title, v.str(body.detail, 'detail', { max: 1000, required: false }), priority, due);
  audit(user.id, 'task_created', `patient ${p.id}: ${title}`, ip);
  return { id: Number(r.lastInsertRowid), _status: 201 };
}, opt(STAFF));
register('PUT', '/api/staff/tasks/:id', ({ user, params, body }) => {
  const t = db.prepare('SELECT * FROM tasks WHERE id=?').get(params.id);
  if (!t) throw new HttpError(404, 'Task not found');
  const onTeam = db.prepare('SELECT 1 FROM care_team WHERE patient_id=? AND staff_id=?').get(t.patient_id, user.id);
  if (!onTeam || !(t.assigned_to === user.id || t.created_by === user.id || t.assigned_to == null)) throw new HttpError(403, 'Not allowed');
  const status = v.oneOf(body.status, 'status', ['open', 'done']);
  db.prepare('UPDATE tasks SET status=?, completed_at=? WHERE id=?').run(status, status === 'done' ? new Date().toISOString() : null, t.id);
  return { ok: true };
}, opt(STAFF));

// ---------- doctor appointments ----------
register('GET', '/api/staff/appointments', ({ user, query }) => {
  const doc = myDoctorRow(user);
  if (!doc) return { appointments: [], doctor: null };
  const from = (query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from)) ? query.from : localNowFor(user.tz).slice(0, 10);
  const rows = db.prepare(`SELECT a.id,a.starts_at,a.reason,a.status,a.notes,u.id patient_id,u.name patient FROM appointments a JOIN users u ON u.id=a.user_id WHERE a.doctor_id=? AND a.starts_at>=? ORDER BY a.starts_at LIMIT 100`).all(doc.id, from);
  return { appointments: rows, doctor: { id: doc.id, days: parse(doc.days, []), start_hour: doc.start_hour, end_hour: doc.end_hour } };
}, opt(DOCTOR));
register('PUT', '/api/staff/appointments/:id', ({ user, params, body }) => {
  const doc = myDoctorRow(user);
  const a = doc && db.prepare('SELECT * FROM appointments WHERE id=? AND doctor_id=?').get(params.id, doc.id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  const status = v.oneOf(body.status || a.status, 'status', ['booked', 'completed', 'no_show', 'cancelled']);
  db.prepare('UPDATE appointments SET status=?, notes=? WHERE id=?').run(status, body.notes !== undefined ? v.str(body.notes, 'notes', { max: 2000, required: false }) : a.notes, a.id);
  return { ok: true };
}, opt(DOCTOR));

// ---------- care team ----------
register('GET', '/api/staff/colleagues', ({ query }) => ({
  staff: db.prepare("SELECT id,name,role,specialty,ward FROM users WHERE role IN ('doctor','nurse') AND status='active' ORDER BY role,name").all().filter((s) => !query.role || s.role === query.role),
}), opt(STAFF));
register('POST', '/api/staff/patients/:id/team', ({ user, params, body, ip }) => {
  const p = patientFor(user, params.id);
  const s = db.prepare("SELECT * FROM users WHERE id=? AND role IN ('doctor','nurse') AND status='active'").get(Number(body.staff_id));
  if (!s) throw new HttpError(404, 'Staff member not found');
  db.prepare('INSERT OR IGNORE INTO care_team (patient_id,staff_id,added_by) VALUES (?,?,?)').run(p.id, s.id, user.id);
  audit(p.id, 'care_team_added', `${s.name} (${s.role}) by ${user.name}`, ip);
  return { ok: true, _status: 201 };
}, opt(DOCTOR));
register('DELETE', '/api/staff/patients/:id/team/:sid', ({ user, params, ip }) => {
  const p = patientFor(user, params.id);
  if (Number(params.sid) === user.id) throw new HttpError(400, 'You cannot remove yourself – ask the patient or an administrator.');
  db.prepare('DELETE FROM care_team WHERE patient_id=? AND staff_id=?').run(p.id, Number(params.sid));
  audit(p.id, 'care_team_removed', `staff ${params.sid} by ${user.name}`, ip);
  return { ok: true };
}, opt(DOCTOR));

// ---------- patient-facing: my care team, shared notes, revoke ----------
register('GET', '/api/care-team', ({ user }) => ({
  team: db.prepare('SELECT u.id,u.name,u.role,u.specialty,u.ward,u.phone FROM care_team c JOIN users u ON u.id=c.staff_id WHERE c.patient_id=? ORDER BY u.role,u.name').all(user.id),
  notes: db.prepare('SELECT n.id,n.kind,n.body,n.created_at,u.name author,u.role author_role FROM clinical_notes n JOIN users u ON u.id=n.author_id WHERE n.patient_id=? AND n.shared=1 ORDER BY n.id DESC LIMIT 30').all(user.id),
  prescriptions: db.prepare('SELECT m.id,m.name,m.dose,m.times,m.active,u.name prescriber FROM medications m JOIN users u ON u.id=m.prescribed_by WHERE m.user_id=? ORDER BY m.id DESC LIMIT 20').all(user.id).map((m) => ({ ...m, times: parse(m.times, []), active: !!m.active })),
  tasks: [],
}), opt(['patient']));
register('DELETE', '/api/care-team/:sid', ({ user, params, ip }) => {
  const r = db.prepare('DELETE FROM care_team WHERE patient_id=? AND staff_id=?').run(user.id, Number(params.sid));
  if (!r.changes) throw new HttpError(404, 'Not on your care team');
  audit(user.id, 'care_team_revoked', `staff ${params.sid}`, ip);
  return { ok: true };
}, opt(['patient']));

// ---------- own profile / availability ----------
register('GET', '/api/staff/profile', ({ user }) => {
  const d = myDoctorRow(user);
  return { profile: publicUser(user), doctor: d ? { id: d.id, days: parse(d.days, []), start_hour: d.start_hour, end_hour: d.end_hour, bio: d.bio, active: !!d.active } : null };
}, opt(STAFF));
register('PUT', '/api/staff/profile', ({ user, body }) => {
  db.prepare('UPDATE users SET phone=?, ward=? WHERE id=?').run(
    body.phone !== undefined ? v.str(body.phone, 'phone', { max: 30, required: false }) : user.phone,
    user.role === 'nurse' && body.ward !== undefined ? v.str(body.ward, 'ward', { max: 80, required: false }) : user.ward, user.id);
  const d = myDoctorRow(user);
  if (d && (body.days !== undefined || body.start_hour !== undefined || body.end_hour !== undefined || body.bio !== undefined)) {
    const days = body.days !== undefined ? body.days : parse(d.days, []);
    if (!Array.isArray(days) || !days.length || !days.every((x) => Number.isInteger(Number(x)) && Number(x) >= 0 && Number(x) <= 6)) throw new HttpError(400, 'Choose at least one working day');
    const start = v.num(body.start_hour ?? d.start_hour, 'start_hour', { min: 0, max: 23 }), end = v.num(body.end_hour ?? d.end_hour, 'end_hour', { min: 1, max: 24 });
    if (end <= start) throw new HttpError(400, 'End hour must be after start hour');
    db.prepare('UPDATE doctors SET days=?, start_hour=?, end_hour=?, bio=? WHERE id=?').run(JSON.stringify([...new Set(days.map(Number))].sort()), start, end, body.bio !== undefined ? v.str(body.bio, 'bio', { max: 500, required: false }) : d.bio, d.id);
  }
  return { ok: true };
}, opt(STAFF));
