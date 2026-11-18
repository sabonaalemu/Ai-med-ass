'use strict';
const { callClaude, hasKey } = require('./ai');

const KINDS = ['skin', 'wound', 'xray', 'lab_report', 'other'];
const PROMPTS = {
  skin: 'This is a photo of a skin area. Describe visible features (color, borders, symmetry, size cues, texture) and apply ABCDE criteria if a mole/lesion is visible.',
  wound: 'This is a photo of a wound or injury. Describe visible features and signs of infection (redness spreading, pus, swelling) or need for stitches.',
  xray: 'This is a medical imaging study (e.g. chest X-ray). Describe notable visible findings in plain language. State clearly that only a radiologist can interpret imaging.',
  lab_report: 'This is a photo of a lab report. Read out the key values that appear out of range and explain in plain language what they may mean.',
  other: 'This is a health-related image. Describe what is visible and any concerns.',
};

const GUIDE = {
  skin: ['Asymmetry, irregular Borders, multiple Colors, Diameter > 6mm, or Evolving (changing) moles need a dermatologist review.', 'Bleeding, itching or rapid growth of a lesion should be checked soon.'],
  wound: ['Spreading redness, pus, fever or increasing pain suggest infection – see a clinician.', 'Deep, gaping or bleeding wounds may need stitches within hours.'],
  xray: ['Imaging must be interpreted by a radiologist. Bring the images and report to your doctor.'],
  lab_report: ['Discuss out-of-range values with the doctor who ordered the test.'],
  other: ['Share this image with a clinician for a proper assessment.'],
};

async function analyze({ base64, mime, kind, note }) {
  if (hasKey()) {
    const system = 'You are a careful clinical-image assistant for a patient app. You never diagnose. Reply with ONLY a JSON object: {"summary": string, "findings": string[], "concerns": string[], "urgency": "self-care"|"doctor"|"urgent"|"emergency", "recommendations": string[], "confidence": "low"|"moderate"|"high"}. Be conservative: when unsure, raise urgency and lower confidence.';
    const text = await callClaude({
      system, maxTokens: 1000,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mime, data: base64 } },
        { type: 'text', text: `${PROMPTS[kind] || PROMPTS.other}${note ? `\nPatient note: ${note}` : ''}` },
      ] }],
    });
    const m = text.match(/\{[\s\S]*\}/);
    let parsed;
    try { parsed = JSON.parse(m ? m[0] : text); } catch { parsed = { summary: text, findings: [], concerns: [], urgency: 'doctor', recommendations: ['Share this image with a clinician.'], confidence: 'low' }; }
    return { mode: 'ai', ...parsed, disclaimer: 'AI image analysis is informational only and can miss serious conditions. It is not a diagnosis.' };
  }
  // Offline mode: no image understanding available – be honest about it.
  return {
    mode: 'offline', summary: 'Offline mode: automated image interpretation is unavailable because no AI key is configured. Your image was stored, but it was not analysed.',
    findings: [], concerns: [], urgency: 'doctor', confidence: 'low',
    recommendations: [...(GUIDE[kind] || GUIDE.other), 'Set ANTHROPIC_API_KEY on the server to enable AI image analysis.'],
    disclaimer: 'No analysis was performed. Please consult a clinician.',
  };
}

module.exports = { analyze, KINDS };
