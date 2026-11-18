'use strict';
const { db, parse } = require('../db');
const { callClaude, hasKey, SAFETY_RULES } = require('./ai');
const { assess, extractSymptoms, ageFrom } = require('./symptoms');
const { SYMPTOMS } = require('./knowledge');
const { patientSummary, latestReadings, publicUser, localDate, nowLocal } = require('./context');

const label = (id) => (SYMPTOMS.find((s) => s.id === id) || {}).label || id;

function emergencyText(a) {
  return `🚨 **This may be an emergency.**\n\n${a.reasons.join(' ')}\n\n**${a.action}**\n\nIf you are with someone, ask them to stay with you. I can't assess this safely over chat.`;
}

function assessmentText(a) {
  const lines = [`Based on what you described (${a.symptoms.map(label).join(', ')}), my suggestion is: **${a.label}**. ${a.action}`];
  if (a.conditions.length) {
    lines.push('\nPossible explanations (not a diagnosis):');
    a.conditions.slice(0, 3).forEach((c) => lines.push(`• ${c.name} — ${c.likelihood} match`));
    lines.push(`\nWhat helps now: ${a.conditions[0].advice[0]}.`);
  }
  if (a.reasons.length) lines.push(`\nWhy: ${a.reasons.join(' ')}`);
  lines.push('\nHow long have you had these, and how severe are they (mild / moderate / severe)? You can also use the Symptom Checker for a fuller assessment.');
  return lines.join('\n');
}

function offline(user, text, a) {
  const t = text.toLowerCase();
  const u = publicUser(user);
  if (a) return assessmentText(a);
  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(t)) return `Hello ${u.name.split(' ')[0]}! I'm your medical assistant. You can describe symptoms, ask about your medications, vitals, appointments or nutrition. What's on your mind?`;
  if (/(medicat|pill|dose|tablet|reminder)/.test(t)) {
    const m = db.prepare('SELECT name,dose,times FROM medications WHERE user_id=? AND active=1').all(user.id);
    if (!m.length) return 'You have no active medications. Add some in the Medications tab and I will remind you when to take them.';
    return 'Your active medications:\n' + m.map((x) => `• ${x.name} ${x.dose || ''} — ${parse(x.times, []).join(', ')}`).join('\n') + (u.allergies.length ? `\n\nRemember your recorded allergies: ${u.allergies.join(', ')}.` : '') + '\n\nAsk your pharmacist before combining any new medicine with these.';
  }
  if (/(appointment|doctor|book|clinic)/.test(t)) {
    const n = db.prepare(`SELECT a.starts_at, d.name, d.specialty FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE a.user_id=? AND a.status='booked' AND a.starts_at>=? ORDER BY a.starts_at LIMIT 1`).get(user.id, nowLocal());
    return n ? `Your next appointment is with ${n.name} (${n.specialty}) on ${n.starts_at.replace('T', ' at ')}. Open the Appointments tab to reschedule or book another.` : 'You have no upcoming appointments. Open the Appointments tab to book one.';
  }
  if (/(blood pressure|glucose|sugar|vitals|heart rate|pulse|oxygen|spo2|weight)/.test(t)) {
    const r = latestReadings(user.id);
    return r.length ? 'Your latest readings:\n' + r.map((x) => `• ${x.type.replace('_', ' ')}: ${x.value}${x.value2 ? '/' + x.value2 : ''} ${x.unit || ''} (${x.recorded_at.slice(0, 16).replace('T', ' ')})`).join('\n') + '\n\nSee the Monitoring tab for trends and alerts.' : 'No readings yet. Log one in the Monitoring tab or connect a wearable in Devices.';
  }
  if (/(diet|eat|food|calorie|nutrition|meal|lose weight|weight loss)/.test(t)) return 'Open the Wellness tab for a personalised calorie target and meal plan based on your profile and conditions. As a rule of thumb: half your plate vegetables, a quarter lean protein or legumes, a quarter whole grains, and water as your main drink.';
  if (/(sleep|insomnia)/.test(t)) return 'For better sleep: keep a fixed wake time, avoid caffeine after midday, dim screens an hour before bed, and keep the room cool and dark. If trouble sleeping lasts over 3 weeks, speak with a clinician.';
  if (/(thank|thanks)/.test(t)) return 'You are welcome! Anything else I can help with?';
  if (/(help|what can you do)/.test(t)) return 'I can: check symptoms and suggest how urgently to seek care, explain your medications and reminders, summarise your vitals, help with appointments, and give nutrition and wellness tips. Just describe what you are feeling.';
  return 'I can help best if you describe your symptoms (e.g. "I have a fever, sore throat and body aches since yesterday"), or ask about your medications, vitals, appointments or nutrition. What would you like to know?';
}

async function reply(user, text, history = []) {
  const symptoms = extractSymptoms(text);
  const ctx = { age: ageFrom(user.dob), conditions: parse(user.conditions, []) };
  const a = symptoms.length ? assess(symptoms, ctx) : null;

  // Safety net: emergencies are always answered by deterministic logic, never left to a model.
  if (a && a.level === 'emergency') return { text: emergencyText(a), assessment: a, source: 'safety-rules' };

  if (hasKey()) {
    try {
      const system = `${SAFETY_RULES}\n\nPATIENT CONTEXT:\n${patientSummary(user)}` +
        (a ? `\n\nRULE-ENGINE TRIAGE for the latest message: level=${a.level}; candidates=${a.conditions.slice(0, 3).map((c) => c.name).join(', ')}. Do not under-triage relative to this.` : '');
      const msgs = [...history.slice(-12).map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
      const out = await callClaude({ system, messages: msgs });
      return { text: out, assessment: a, source: 'claude' };
    } catch (e) {
      console.error('LLM error, falling back to offline mode:', e.message);
    }
  }
  return { text: offline(user, text, a), assessment: a, source: 'offline-rules' };
}

module.exports = { reply };
