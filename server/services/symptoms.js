'use strict';
const { SYMPTOMS, CONDITIONS, RED_FLAGS, RED_COMBOS, RED_FLAG_WHY, SYNONYMS } = require('./knowledge');

const LEVELS = ['self-care', 'doctor', 'urgent', 'emergency'];
const LEVEL_INFO = {
  'self-care': { label: 'Self-care', color: 'green', action: 'Your symptoms can usually be managed at home. Monitor and see a clinician if they worsen.' },
  doctor: { label: 'See a doctor soon', color: 'blue', action: 'Book an appointment within the next few days.' },
  urgent: { label: 'Seek care today', color: 'orange', action: 'Get assessed by a clinician today (urgent care or same-day appointment).' },
  emergency: { label: 'Emergency', color: 'red', action: 'Call your local emergency number now (e.g. 911 / 112 / 999; Ethiopia: 907) or go to the nearest emergency department.' },
};
const idx = (l) => LEVELS.indexOf(l);
const bump = (l) => LEVELS[Math.min(idx(l) + 1, 3)];

function ageFrom(dob) {
  if (!dob) return null;
  const d = new Date(dob); if (isNaN(d)) return null;
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 864e5));
}

/**
 * @param {string[]} symptoms ids
 * @param {{severity?:'mild'|'moderate'|'severe', durationDays?:number, age?:number|null, conditions?:string[]}} ctx
 */
function assess(symptoms, ctx = {}) {
  const valid = new Set(SYMPTOMS.map((s) => s.id));
  const sel = [...new Set(symptoms)].filter((s) => valid.has(s));
  const reasons = [];
  let level = 'self-care';

  // 1. Red flags
  const flags = sel.filter((s) => RED_FLAGS.includes(s));
  flags.forEach((f) => reasons.push(RED_FLAG_WHY[f]));
  RED_COMBOS.forEach((c) => { if (c.all.every((s) => sel.includes(s))) { flags.push(c.all.join('+')); reasons.push(c.why); } });
  if (flags.length) level = 'emergency';

  // 2. Score conditions
  const scored = [];
  for (const c of CONDITIONS) {
    let matched = 0, count = 0;
    for (const s of sel) if (c.w[s]) { matched += c.w[s]; count++; }
    if (matched < 3) continue;
    const coverage = matched / c.total;
    const precision = count / sel.length;
    const score = coverage * (0.55 + 0.45 * precision);
    scored.push({ id: c.id, name: c.name, urgency: c.urgency, desc: c.desc, advice: c.advice, score: Math.round(score * 100) / 100,
      likelihood: score >= 0.55 ? 'high' : score >= 0.3 ? 'moderate' : 'low',
      matched: sel.filter((s) => c.w[s]) });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 5);

  // 3. Level from plausible conditions (emergency conditions only escalate if reasonably likely)
  for (const c of top) {
    if (c.urgency === 'emergency' || c.likelihood === 'low') continue; // emergencies handled below
    // A merely "moderate" match can raise the level to "see a doctor", but only a strong match triggers same-day care.
    const cap = c.likelihood === 'high' ? 3 : 1;
    const target = LEVELS[Math.min(idx(c.urgency), cap)];
    if (idx(target) > idx(level)) level = target;
  }
  const emergCond = top.find((c) => c.urgency === 'emergency' && c.likelihood !== 'low');
  if (emergCond) { level = 'emergency'; reasons.push(`Your symptoms overlap with ${emergCond.name.toLowerCase()}, which needs emergency evaluation.`); }

  // 4. Modifiers
  if (level !== 'emergency') {
    if (ctx.severity === 'severe') { level = bump(level); reasons.push('You rated your symptoms as severe.'); }
    if (ctx.durationDays > 7 && level === 'self-care') { level = 'doctor'; reasons.push('Symptoms lasting more than a week should be checked.'); }
    const age = ctx.age;
    if (sel.includes('fever') && age != null && (age < 3 || age >= 75) && idx(level) < 2) { level = 'urgent'; reasons.push('Fever in very young or elderly people needs prompt assessment.'); }
    if (sel.includes('shortness_of_breath') && idx(level) < 2) { level = 'urgent'; reasons.push('Breathing difficulty should be assessed today.'); }
    const chronic = (ctx.conditions || []).map((c) => c.toLowerCase());
    if (chronic.some((c) => /diabet|heart|copd|asthma|kidney|cancer|hiv|immun/.test(c)) && sel.includes('fever') && idx(level) < 1) { level = 'doctor'; reasons.push('Fever with a chronic condition warrants a clinician review.'); }
  }
  if (!sel.length) level = 'self-care';

  return {
    level, ...LEVEL_INFO[level],
    reasons: [...new Set(reasons)],
    conditions: top,
    symptoms: sel,
    nextSteps: level === 'self-care' ? ['Rest and stay hydrated', 'Track your symptoms for 48 hours', 'Re-check here if anything changes'] :
      level === 'doctor' ? ['Book an appointment in the Appointments tab', 'Write down when symptoms started and what helps'] :
      level === 'urgent' ? ['Go to urgent care or book a same-day appointment', 'Bring your medication list'] :
      ['Call emergency services now', 'Do not drive yourself', 'Tell someone nearby'],
    disclaimer: 'This tool gives general information, not a diagnosis. It cannot replace a clinician. If you are worried, seek care.',
  };
}

// Extract symptom ids from free text.
function extractSymptoms(text) {
  const found = new Set();
  for (const [re, id] of SYNONYMS) if (re.test(text)) found.add(id);
  if (found.has('severe_headache')) found.delete('headache');
  return [...found];
}

module.exports = { assess, extractSymptoms, ageFrom, LEVEL_INFO };
