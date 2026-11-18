'use strict';
const { db, parse } = require('./../db');
const { ageFrom } = require('./symptoms');

const today = () => new Date().toISOString().slice(0, 10);
const nowLocal = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const localDate = () => nowLocal().slice(0, 10);

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, dob: u.dob, sex: u.sex, height_cm: u.height_cm, weight_kg: u.weight_kg,
    activity: u.activity, goal: u.goal, conditions: parse(u.conditions, []), allergies: parse(u.allergies, []), age: ageFrom(u.dob), created_at: u.created_at, tz: u.tz || 'UTC', email_reminders: !!u.email_reminders,
    role: u.role || 'patient', status: u.status || 'active', phone: u.phone || null, specialty: u.specialty || null, license_no: u.license_no || null, ward: u.ward || null };
}

function latestReadings(userId) {
  return db.prepare(`SELECT r.* FROM readings r JOIN (SELECT type, MAX(recorded_at) m FROM readings WHERE user_id=? GROUP BY type) x
    ON r.type=x.type AND r.recorded_at=x.m WHERE r.user_id=? GROUP BY r.type`).all(userId, userId);
}

// Compact text summary of the patient for the LLM prompt.
function patientSummary(user) {
  const u = publicUser(user);
  const meds = db.prepare('SELECT name,dose,times FROM medications WHERE user_id=? AND active=1').all(user.id)
    .map((m) => `${m.name} ${m.dose || ''} at ${parse(m.times, []).join('/')}`);
  const vit = latestReadings(user.id).map((r) => `${r.type}=${r.value}${r.value2 ? '/' + r.value2 : ''}${r.unit ? ' ' + r.unit : ''}`);
  return [`Name: ${u.name}`, `Age: ${u.age ?? 'unknown'}, sex: ${u.sex || 'unknown'}`,
    `Conditions: ${u.conditions.join(', ') || 'none recorded'}`, `Allergies: ${u.allergies.join(', ') || 'none recorded'}`,
    `Medications: ${meds.join('; ') || 'none'}`, `Latest vitals: ${vit.join(', ') || 'none'}`].join('\n');
}

module.exports = { publicUser, latestReadings, patientSummary, today, nowLocal, localDate };
