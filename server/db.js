'use strict';
// SQLite via Node's built-in node:sqlite (no native dependencies).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(process.env.DB_FILE || path.join(dir, 'medassist.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  dob TEXT, sex TEXT, height_cm REAL, weight_kg REAL,
  activity TEXT DEFAULT 'light', goal TEXT DEFAULT 'maintain',
  conditions TEXT DEFAULT '[]', allergies TEXT DEFAULT '[]',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS symptom_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symptoms TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS medications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, dose TEXT, times TEXT NOT NULL DEFAULT '["08:00"]',
  start_date TEXT, end_date TEXT, notes TEXT, active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS med_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  med_id INTEGER NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL, status TEXT NOT NULL, logged_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(med_id, scheduled_for)
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, specialty TEXT NOT NULL, bio TEXT,
  days TEXT NOT NULL DEFAULT '[1,2,3,4,5]', start_hour INTEGER DEFAULT 9, end_hour INTEGER DEFAULT 17
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id), starts_at TEXT NOT NULL, reason TEXT,
  status TEXT DEFAULT 'booked', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_slot ON appointments(doctor_id, starts_at) WHERE status='booked';
CREATE TABLE IF NOT EXISTS ehr_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, date TEXT, data TEXT DEFAULT '{}',
  source TEXT DEFAULT 'manual', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS image_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT, filename TEXT, result TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, value REAL NOT NULL, value2 REAL, unit TEXT, source TEXT DEFAULT 'manual',
  recorded_at TEXT NOT NULL,
  UNIQUE(user_id, type, recorded_at, source)
);
CREATE INDEX IF NOT EXISTS ix_readings ON readings(user_id, type, recorded_at);
CREATE TABLE IF NOT EXISTS wearables (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, mode TEXT DEFAULT 'demo', device_token TEXT UNIQUE NOT NULL,
  access_token TEXT, last_sync TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, provider)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT NOT NULL, detail TEXT, ip TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reminder_sent (
  key TEXT PRIMARY KEY, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS care_team (
  patient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (patient_id, staff_id)
);
CREATE TABLE IF NOT EXISTS clinical_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'progress',
  body TEXT NOT NULL, shared INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL, detail TEXT, priority TEXT DEFAULT 'normal', due_at TEXT, status TEXT DEFAULT 'open',
  completed_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY, user_id INTEGER NOT NULL, provider TEXT NOT NULL, expires_at INTEGER NOT NULL
);
`);

// lightweight migrations for databases created by v1
const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const addCol = (t, c, def) => { if (!cols(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('users', 'tz', "TEXT DEFAULT 'UTC'");
addCol('users', 'email_reminders', 'INTEGER DEFAULT 0');
addCol('doctors', 'user_id', 'INTEGER');
addCol('doctors', 'active', 'INTEGER DEFAULT 1');
addCol('appointments', 'notes', 'TEXT');
addCol('users', 'role', "TEXT DEFAULT 'patient'");
addCol('users', 'status', "TEXT DEFAULT 'active'");
addCol('users', 'phone', 'TEXT');
addCol('users', 'specialty', 'TEXT');
addCol('users', 'license_no', 'TEXT');
addCol('users', 'ward', 'TEXT');
addCol('medications', 'prescribed_by', 'INTEGER');
addCol('wearables', 'refresh_token', 'TEXT');
addCol('wearables', 'token_expires', 'INTEGER');

const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

module.exports = { db, parse };
