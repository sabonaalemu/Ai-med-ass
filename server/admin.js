'use strict';
// Administrator API: user management, staff approval, doctor directory, system stats, audit log.
const crypto = require('crypto');
const { db, parse } = require('./db');
const { register, HttpError, v } = require('./router');
const { hashPassword } = require('./auth');
const { publicUser } = require('./services/context');
const { audit } = require('./services/audit');
const mailer = require('./services/mailer');
const { hasKey, MODEL } = require('./services/ai');
const { publicUrl } = require('./services/wearables');

const A = { roles: ['admin'] };
const ROLES = ['patient', 'doctor', 'nurse', 'admin'];
const STATUSES = ['active', 'pending', 'suspended'];
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const activeAdmins = () => db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").get().c;

// Doctors need a bookable directory entry once approved.
function ensureDoctorProfile(u) {
  if (u.role !== 'doctor') return;
  const ex = db.prepare('SELECT id FROM doctors WHERE user_id=?').get(u.id);
  if (ex) { db.prepare('UPDATE doctors SET name=?, specialty=?, active=? WHERE id=?').run(u.name, u.specialty || 'General Practice', u.status === 'active' ? 1 : 0, ex.id); return; }
  db.prepare('INSERT INTO doctors (name,specialty,bio,days,start_hour,end_hour,user_id,active) VALUES (?,?,?,?,?,?,?,?)')
    .run(u.name, u.specialty || 'General Practice', `${u.specialty || 'Physician'} at MedAssist.`, '[1,2,3,4,5]', 9, 17, u.id, u.status === 'active' ? 1 : 0);
}
const userRow = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, phone: u.phone, specialty: u.specialty, license_no: u.license_no, ward: u.ward, created_at: u.created_at });

register('GET', '/api/admin/stats', () => {
  const count = (sql, ...a) => db.prepare(sql).get(...a).c;
  const byRole = Object.fromEntries(ROLES.map((r) => [r, count("SELECT COUNT(*) c FROM users WHERE role=? AND status='active'", r)]));
  const pending = db.prepare("SELECT * FROM users WHERE status='pending' ORDER BY id").all().map(userRow);
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const series = (table, col) => Array.from({ length: 14 }, (_, i) => { const d = day(13 - i); return { t: d + 'T12:00:00Z', v: count(`SELECT COUNT(*) c FROM ${table} WHERE ${col} LIKE ?`, d + '%') }; });
  const levels = { 'self-care': 0, doctor: 0, urgent: 0, emergency: 0 };
  for (const r of db.prepare("SELECT result FROM symptom_checks WHERE created_at >= datetime('now','-30 days')").all()) { const l = parse(r.result, {}).level; if (l in levels) levels[l]++; }
  return {
    users: byRole, totalUsers: count('SELECT COUNT(*) c FROM users'), pending,
    suspended: count("SELECT COUNT(*) c FROM users WHERE status='suspended'"),
    appointments: { booked: count("SELECT COUNT(*) c FROM appointments WHERE status='booked'"), completed: count("SELECT COUNT(*) c FROM appointments WHERE status='completed'"), cancelled: count("SELECT COUNT(*) c FROM appointments WHERE status='cancelled'"), noShow: count("SELECT COUNT(*) c FROM appointments WHERE status='no_show'") },
    activity: { symptomChecks: count('SELECT COUNT(*) c FROM symptom_checks'), chatMessages: count('SELECT COUNT(*) c FROM chat_messages'), imageAnalyses: count('SELECT COUNT(*) c FROM image_analyses'), readings: count('SELECT COUNT(*) c FROM readings'), medications: count('SELECT COUNT(*) c FROM medications WHERE active=1') },
    openTasks: count("SELECT COUNT(*) c FROM tasks WHERE status='open'"),
    triageLevels: levels,
    signups14d: series('users', 'created_at'), checks14d: series('symptom_checks', 'created_at'),
    system: { ai: hasKey() ? `Claude (${MODEL})` : 'Offline rule engine', node: process.version, uptimeMin: Math.round(process.uptime() / 60), mail: process.env.SMTP_HOST ? 'SMTP' : process.env.MAIL_WEBHOOK_URL ? 'Webhook' : 'Console (dev)' },
  };
}, A);

register('GET', '/api/admin/users', ({ query }) => {
  const where = [], args = [];
  if (query.role && ROLES.includes(query.role)) { where.push('role=?'); args.push(query.role); }
  if (query.status && STATUSES.includes(query.status)) { where.push('status=?'); args.push(query.status); }
  if (query.q) { where.push('(LOWER(name) LIKE ? OR LOWER(email) LIKE ?)'); const q = `%${String(query.q).toLowerCase()}%`; args.push(q, q); }
  const rows = db.prepare(`SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 200`).all(...args);
  return { users: rows.map(userRow) };
}, A);

register('POST', '/api/admin/users', ({ user, body, ip }) => {
  const email = v.str(body.email, 'email', { max: 200 }).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Invalid email');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'Email already in use');
  const role = v.oneOf(body.role, 'role', ROLES);
  const r = db.prepare('INSERT INTO users (email,name,pass_hash,role,status,specialty,license_no,ward,phone) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(email, v.str(body.name, 'name', { min: 2, max: 100 }), hashPassword(v.str(body.password, 'password', { min: 8, max: 200 })), role, 'active',
      v.str(body.specialty, 'specialty', { max: 80, required: false }), v.str(body.license_no, 'license', { max: 60, required: false }), v.str(body.ward, 'ward', { max: 80, required: false }), v.str(body.phone, 'phone', { max: 30, required: false }));
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
  ensureDoctorProfile(u);
  audit(user.id, 'admin_user_created', `${email} (${role})`, ip);
  return { user: userRow(u), _status: 201 };
}, A);

register('PUT', '/api/admin/users/:id', ({ user, params, body, ip }) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(params.id);
  if (!u) throw new HttpError(404, 'User not found');
  const role = body.role ? v.oneOf(body.role, 'role', ROLES) : u.role;
  const status = body.status ? v.oneOf(body.status, 'status', STATUSES) : u.status;
  if (u.role === 'admin' && u.status === 'active' && (role !== 'admin' || status !== 'active') && activeAdmins() <= 1) throw new HttpError(400, 'You cannot demote or suspend the last active administrator.');
  if (u.id === user.id && (role !== 'admin' || status !== 'active')) throw new HttpError(400, 'You cannot demote or suspend yourself.');
  db.prepare('UPDATE users SET role=?, status=?, name=?, specialty=?, license_no=?, ward=?, phone=? WHERE id=?').run(role, status,
    body.name ? v.str(body.name, 'name', { min: 2, max: 100 }) : u.name,
    body.specialty !== undefined ? v.str(body.specialty, 'specialty', { max: 80, required: false }) : u.specialty,
    body.license_no !== undefined ? v.str(body.license_no, 'license', { max: 60, required: false }) : u.license_no,
    body.ward !== undefined ? v.str(body.ward, 'ward', { max: 80, required: false }) : u.ward,
    body.phone !== undefined ? v.str(body.phone, 'phone', { max: 30, required: false }) : u.phone, u.id);
  const n = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  if (n.role === 'doctor') {
    ensureDoctorProfile(n); // keeps the booking directory in sync (suspended => hidden)
    if (n.status !== 'active') db.prepare("UPDATE appointments SET status='cancelled' WHERE status='booked' AND doctor_id IN (SELECT id FROM doctors WHERE user_id=?)").run(n.id);
  }
  if (u.status === 'pending' && n.status === 'active') mailer.send(n.email, 'Your MedAssist account is approved', `Hi ${n.name.split(' ')[0]},\n\nYour ${n.role} account has been approved. You can sign in now: ${publicUrl()}`);
  audit(user.id, 'admin_user_updated', `${u.email}: ${u.role}/${u.status} -> ${n.role}/${n.status}`, ip);
  return { user: userRow(n) };
}, A);

register('POST', '/api/admin/users/:id/reset-password', async ({ user, params, ip }) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(params.id);
  if (!u) throw new HttpError(404, 'User not found');
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), u.id, Date.now() + 3600e3);
  await mailer.send(u.email, 'Reset your MedAssist password', `An administrator started a password reset for your account.\n${publicUrl()}/#/reset?token=${token}\n(valid for 1 hour)`);
  audit(user.id, 'admin_password_reset_sent', u.email, ip);
  return { sent: true };
}, A);

register('DELETE', '/api/admin/users/:id', ({ user, params, ip }) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(params.id);
  if (!u) throw new HttpError(404, 'User not found');
  if (u.id === user.id) throw new HttpError(400, 'You cannot delete your own account here.');
  if (u.role === 'admin' && u.status === 'active' && activeAdmins() <= 1) throw new HttpError(400, 'You cannot delete the last active administrator.');
  db.prepare('UPDATE doctors SET user_id=NULL WHERE user_id=?').run(u.id);
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  audit(user.id, 'admin_user_deleted', `${u.email} (${u.role})`, ip);
  return { deleted: true };
}, A);

register('GET', '/api/admin/doctors', () => ({
  doctors: db.prepare('SELECT d.*, u.email, u.status FROM doctors d LEFT JOIN users u ON u.id=d.user_id ORDER BY d.name').all().map((d) => ({ ...d, days: parse(d.days, []) })),
}), A);
register('PUT', '/api/admin/doctors/:id', ({ user, params, body, ip }) => {
  const d = db.prepare('SELECT * FROM doctors WHERE id=?').get(params.id);
  if (!d) throw new HttpError(404, 'Doctor not found');
  const days = body.days !== undefined ? (Array.isArray(body.days) ? body.days.map(Number) : null) : parse(d.days, []);
  if (!days || !days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) throw new HttpError(400, 'days must be numbers 0-6');
  const start = v.num(body.start_hour ?? d.start_hour, 'start_hour', { min: 0, max: 23 }), end = v.num(body.end_hour ?? d.end_hour, 'end_hour', { min: 1, max: 24 });
  if (end <= start) throw new HttpError(400, 'end_hour must be after start_hour');
  db.prepare('UPDATE doctors SET days=?, start_hour=?, end_hour=?, specialty=?, bio=? WHERE id=?').run(JSON.stringify([...new Set(days)].sort()), start, end,
    body.specialty ? v.str(body.specialty, 'specialty', { max: 80 }) : d.specialty, body.bio !== undefined ? v.str(body.bio, 'bio', { max: 500, required: false }) : d.bio, d.id);
  audit(user.id, 'admin_doctor_updated', d.name, ip);
  return { ok: true };
}, A);

register('GET', '/api/admin/audit', ({ query }) => {
  const where = [], args = [];
  if (query.action) { where.push('a.action LIKE ?'); args.push(`%${String(query.action).slice(0, 40)}%`); }
  if (query.user_id) { where.push('a.user_id=?'); args.push(Number(query.user_id)); }
  const limit = Math.min(Number(query.limit) || 100, 500);
  return { events: db.prepare(`SELECT a.id,a.action,a.detail,a.ip,a.created_at,u.name,u.email,u.role FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${limit}`).all(...args) };
}, A);

register('GET', '/api/admin/team', ({ query }) => {
  const pid = Number(query.patient_id);
  return { team: db.prepare('SELECT u.id,u.name,u.role,u.specialty FROM care_team c JOIN users u ON u.id=c.staff_id WHERE c.patient_id=?').all(pid) };
}, A);
register('POST', '/api/admin/team', ({ user, body, ip }) => {
  const p = db.prepare("SELECT * FROM users WHERE id=? AND role='patient'").get(Number(body.patient_id));
  const s = db.prepare("SELECT * FROM users WHERE id=? AND role IN ('doctor','nurse') AND status='active'").get(Number(body.staff_id));
  if (!p || !s) throw new HttpError(404, 'Patient or active staff member not found');
  db.prepare('INSERT OR IGNORE INTO care_team (patient_id,staff_id,added_by) VALUES (?,?,?)').run(p.id, s.id, user.id);
  audit(p.id, 'care_team_added', `${s.name} (${s.role}) by admin`, ip);
  audit(user.id, 'admin_team_assigned', `${s.email} -> ${p.email}`, ip);
  return { ok: true, _status: 201 };
}, A);
register('DELETE', '/api/admin/team', ({ user, query, ip }) => {
  db.prepare('DELETE FROM care_team WHERE patient_id=? AND staff_id=?').run(Number(query.patient_id), Number(query.staff_id));
  audit(user.id, 'admin_team_removed', `staff ${query.staff_id} from patient ${query.patient_id}`, ip);
  return { ok: true };
}, A);

module.exports = { ensureDoctorProfile };
