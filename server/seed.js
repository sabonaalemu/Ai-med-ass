'use strict';
const crypto = require('crypto');
const { db } = require('./db');
const { hashPassword } = require('./auth');
const { demoSync } = require('./services/wearables');
const { ensureDoctorProfile } = require('./admin');

const DOCTORS = [
  ['Dr. Selam Tesfaye', 'General Practice', 'Family medicine physician focused on preventive care and common illnesses.', [1, 2, 3, 4, 5], 9, 17],
  ['Dr. Daniel Bekele', 'Cardiology', 'Heart health, hypertension and cholesterol management.', [1, 3, 5], 10, 16],
  ['Dr. Hana Girma', 'Endocrinology', 'Diabetes, thyroid and metabolic conditions.', [2, 4], 9, 15],
  ['Dr. Michael Alemu', 'Dermatology', 'Skin conditions, moles and rashes.', [1, 2, 4], 10, 17],
  ['Dr. Ruth Abebe', 'Pediatrics', 'Child health and vaccinations.', [1, 2, 3, 4, 5], 8, 14],
  ['Dr. Samuel Kebede', 'Psychiatry', 'Anxiety, depression and sleep concerns.', [2, 3, 5], 11, 18],
];

function seed() {
  if (!db.prepare('SELECT COUNT(*) c FROM doctors').get().c) {
    const st = db.prepare('INSERT INTO doctors (name,specialty,bio,days,start_hour,end_hour) VALUES (?,?,?,?,?,?)');
    DOCTORS.forEach((d) => st.run(d[0], d[1], d[2], JSON.stringify(d[3]), d[4], d[5]));
  }
  ensureAdmin();
  if (process.env.SEED_DEMO === '0') return;
  if (!db.prepare("SELECT 1 FROM users WHERE email='demo@medassist.app'").get()) seedDemoPatient();
  seedStaffDemo();
}

// First administrator: ADMIN_EMAIL / ADMIN_PASSWORD, or the demo admin when demo seeding is on.
function ensureAdmin() {
  if (db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) return;
  const demo = process.env.SEED_DEMO !== '0';
  const email = (process.env.ADMIN_EMAIL || (demo ? 'admin@medassist.app' : '')).toLowerCase();
  const pw = process.env.ADMIN_PASSWORD || (demo ? 'Admin1234!' : '');
  if (!email || !pw) { console.warn('No administrator exists. Set ADMIN_EMAIL and ADMIN_PASSWORD and restart.'); return; }
  db.prepare("INSERT INTO users (email,name,pass_hash,role,status) VALUES (?,?,?,'admin','active')").run(email, process.env.ADMIN_NAME || 'System Administrator', hashPassword(pw));
  console.log(`Created administrator ${email}`);
}

function mk(email, name, pw, role, x = {}) {
  const ex = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (ex) return ex;
  const r = db.prepare('INSERT INTO users (email,name,pass_hash,role,status,specialty,license_no,ward,dob,sex,height_cm,weight_kg,conditions,allergies,phone) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(email, name, hashPassword(pw), role, x.status || 'active', x.specialty || null, x.license || null, x.ward || null, x.dob || null, x.sex || null, x.height || null, x.weight || null, JSON.stringify(x.conditions || []), JSON.stringify(x.allergies || []), x.phone || null);
  return db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
}

function seedStaffDemo() {
  if (db.prepare("SELECT 1 FROM users WHERE email='doctor@medassist.app'").get()) return;
  const doc = mk('doctor@medassist.app', 'Dr. Selam Tesfaye', 'Doctor1234!', 'doctor', { specialty: 'General Practice', license: 'MD-ETH-10234', phone: '+251911000001' });
  db.prepare('UPDATE doctors SET user_id=? WHERE id=1').run(doc.id); // link the existing directory entry to this login
  ensureDoctorProfile(doc);
  const nurse = mk('nurse@medassist.app', 'Nurse Meron Tadesse', 'Nurse1234!', 'nurse', { ward: 'General Ward', license: 'RN-ETH-55120', phone: '+251911000002' });
  mk('pending.doctor@medassist.app', 'Dr. Pending Example', 'Doctor1234!', 'doctor', { specialty: 'Pediatrics', license: 'MD-ETH-99001', status: 'pending' });
  mk('pending.nurse@medassist.app', 'Nurse Pending Example', 'Nurse1234!', 'nurse', { ward: 'Maternity', license: 'RN-ETH-77002', status: 'pending' });

  const abel = db.prepare("SELECT * FROM users WHERE email='demo@medassist.app'").get();
  const sara = mk('sara@medassist.app', 'Sara Bekele', 'Patient1234!', 'patient', { dob: '1992-09-03', sex: 'female', height: 165, weight: 62, conditions: ['Asthma'], allergies: ['Sulfa'] });
  const team = db.prepare('INSERT OR IGNORE INTO care_team (patient_id,staff_id,added_by) VALUES (?,?,?)');
  for (const pt of [abel, sara].filter(Boolean)) { team.run(pt.id, doc.id, doc.id); team.run(pt.id, nurse.id, doc.id); }

  // Sara: a low-oxygen reading today so staff dashboards show a live alert
  const rd = db.prepare('INSERT OR IGNORE INTO readings (user_id,type,value,value2,unit,source,recorded_at) VALUES (?,?,?,?,?,?,?)');
  for (let d = 6; d >= 0; d--) {
    const x = new Date(Date.now() - d * 864e5);
    const t = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate(), 1)).toISOString().slice(0, 19) + 'Z';
    rd.run(sara.id, 'spo2', d === 0 ? 92 : 96 + (d % 2), null, '%', 'manual', t);
    rd.run(sara.id, 'heart_rate', 72 + d, null, 'bpm', 'manual', t);
    rd.run(sara.id, 'bp', 112 + d, 74, 'mmHg', 'manual', t);
  }
  const ehr = db.prepare('INSERT INTO ehr_records (user_id,type,title,detail,date) VALUES (?,?,?,?,?)');
  ehr.run(sara.id, 'condition', 'Asthma', 'Intermittent, uses salbutamol inhaler', '2015-05-01');
  ehr.run(sara.id, 'allergy', 'Sulfa', 'Rash', '2012-02-01');
  db.prepare('INSERT INTO medications (user_id,name,dose,times,notes,prescribed_by) VALUES (?,?,?,?,?,?)').run(sara.id, 'Salbutamol inhaler', '2 puffs', '["08:00","20:00"]', 'Reliever as needed', doc.id);

  const note = db.prepare('INSERT INTO clinical_notes (patient_id,author_id,kind,body,shared) VALUES (?,?,?,?,?)');
  if (abel) {
    note.run(abel.id, doc.id, 'progress', 'BP trending above target on lisinopril 10 mg. Discussed salt reduction and home monitoring. Review in 4 weeks; consider a dose increase if persistently >140/90.', 1);
    note.run(abel.id, nurse.id, 'nursing', 'Taught correct home BP technique (seated, 5 min rest, arm at heart level). Patient verbalised understanding.', 0);
  }
  note.run(sara.id, doc.id, 'soap', 'S: Mild wheeze at night x3 days. O: SpO2 92% today (was 96-97%). A: Asthma, mild exacerbation. P: Recheck SpO2 in 4h, review inhaler technique, peak-flow diary.', 0);
  const task = db.prepare('INSERT INTO tasks (patient_id,created_by,assigned_to,title,detail,priority,due_at) VALUES (?,?,?,?,?,?,?)');
  const soon = new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 16);
  task.run(sara.id, doc.id, nurse.id, 'Recheck SpO2 and peak flow', 'Document result and notify Dr. Tesfaye if SpO2 < 94%', 'urgent', soon);
  if (abel) task.run(abel.id, doc.id, nurse.id, 'Home BP technique follow-up call', null, 'normal', soon);
}

function seedDemoPatient() {
  const r = db.prepare('INSERT INTO users (email,name,pass_hash,dob,sex,height_cm,weight_kg,activity,goal,conditions,allergies) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run('demo@medassist.app', 'Abel Demo', hashPassword('Demo1234!'), '1985-04-12', 'male', 176, 84, 'light', 'lose', JSON.stringify(['Hypertension', 'Type 2 diabetes']), JSON.stringify(['Penicillin']));
  const uid = Number(r.lastInsertRowid);

  const med = db.prepare('INSERT INTO medications (user_id,name,dose,times,notes) VALUES (?,?,?,?,?)');
  med.run(uid, 'Metformin', '500 mg', '["08:00","20:00"]', 'Take with food');
  med.run(uid, 'Lisinopril', '10 mg', '["08:00"]', 'Blood pressure');
  med.run(uid, 'Atorvastatin', '20 mg', '["21:00"]', 'Cholesterol');

  const ehr = db.prepare('INSERT INTO ehr_records (user_id,type,title,detail,date) VALUES (?,?,?,?,?)');
  ehr.run(uid, 'condition', 'Hypertension', 'Diagnosed 2021, on ACE inhibitor', '2021-06-10');
  ehr.run(uid, 'condition', 'Type 2 diabetes', 'Diagnosed 2023, metformin', '2023-02-02');
  ehr.run(uid, 'allergy', 'Penicillin', 'Rash', '2010-01-01');
  ehr.run(uid, 'lab', 'HbA1c', '7.1 % (target < 7)', '2026-08-15');
  ehr.run(uid, 'lab', 'LDL cholesterol', '128 mg/dL', '2026-08-15');
  ehr.run(uid, 'immunization', 'Influenza vaccine', 'Seasonal 2025', '2025-10-20');

  const rd = db.prepare('INSERT OR IGNORE INTO readings (user_id,type,value,value2,unit,source,recorded_at) VALUES (?,?,?,?,?,?,?)');
  for (let d = 13; d >= 0; d--) {
    const day = new Date(Date.now() - d * 864e5);
    const at = (h) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h)).toISOString().slice(0, 19) + 'Z';
    if (d === 0 && new Date().getUTCHours() < 8) continue;
    rd.run(uid, 'bp', 128 + Math.round(Math.random() * 18), 78 + Math.round(Math.random() * 10), 'mmHg', 'manual', at(7));
    rd.run(uid, 'glucose', 105 + Math.round(Math.random() * 55), null, 'mg/dL', 'manual', at(7));
    rd.run(uid, 'weight', Math.round((84.5 - (13 - d) * 0.06 + Math.random() * 0.3) * 10) / 10, null, 'kg', 'manual', at(6));
  }
  demoSync(uid, 'fitbit', 14);
  db.prepare('INSERT INTO wearables (user_id,provider,mode,device_token,last_sync) VALUES (?,?,?,?,?)').run(uid, 'fitbit', 'demo', crypto.randomBytes(24).toString('hex'), new Date().toISOString());

  // upcoming appointment: next weekday 10:00 with Dr. Selam Tesfaye
  const dt = new Date(); do { dt.setDate(dt.getDate() + 1); } while ([0, 6].includes(dt.getDay()));
  const p = (n) => String(n).padStart(2, '0');
  db.prepare('INSERT INTO appointments (user_id,doctor_id,starts_at,reason) VALUES (?,?,?,?)').run(uid, 1, `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T10:00`, 'Quarterly check-up');
}

module.exports = { seed };
