'use strict';
// Optional LLM layer (Anthropic Claude). With no ANTHROPIC_API_KEY the app runs in
// "offline mode": a rule-based assistant using the local knowledge base.
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const hasKey = () => !!process.env.ANTHROPIC_API_KEY;

async function callClaude({ system, messages, maxTokens = 900 }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}

const SAFETY_RULES = `You are MedAssist, an AI health assistant inside a patient web app.
Rules:
- You provide general health information and decision support, never a diagnosis or prescription.
- If anything suggests an emergency (chest pain with breathlessness, stroke signs, severe bleeding, anaphylaxis, suicidal thoughts, etc.) start your reply with "EMERGENCY:" and tell the user to call their local emergency number now.
- Be concise, warm and plain-spoken. Use short paragraphs or bullets. Ask at most one clarifying question.
- Use the patient context below when relevant (medications, allergies, conditions, vitals) and flag possible interactions or allergy conflicts for a pharmacist/doctor to confirm.
- Never invent test results or doses. When unsure, say so and recommend a clinician.
- End non-trivial medical answers with a one-line reminder that this is not a substitute for professional care.`;

module.exports = { callClaude, hasKey, SAFETY_RULES, MODEL };
