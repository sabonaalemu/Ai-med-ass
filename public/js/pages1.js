import { h, api, toast, md, localNow, localDate, fmtApptTime, fmtDT, LEVEL_COLOR, store } from './ui.js';

const go = (hash) => { location.hash = hash; };
const errToast = (e) => toast(e.message, true);

// ---------- shared: today's doses list ----------
export function doseList(doses, rerender) {
  if (!doses.length) return h('div', { class: 'empty' }, 'No medications scheduled today.');
  const mark = async (d, status) => {
    try { await api('/meds/log', { method: 'POST', body: { med_id: d.med_id, scheduled_for: d.scheduled_for, status } }); toast(status === 'taken' ? `Logged ${d.name} ✔` : `Skipped ${d.name}`); rerender(); } catch (e) { errToast(e); }
  };
  const cls = { taken: 'green', skipped: 'amber', missed: 'red', due: 'orange', upcoming: '' };
  return h('div', { class: 'list' }, doses.map((d) => h('div', { class: 'item' },
    h('div', null, h('strong', null, d.name), ' ', h('span', { class: 'muted' }, d.dose || ''), h('div', { class: 'small muted' }, d.time)),
    h('div', { class: 'row' },
      h('span', { class: `chip ${cls[d.status] || ''}` }, d.status),
      (d.status === 'taken' || d.status === 'skipped') ? null : [
        h('button', { class: 'btn small', onclick: () => mark(d, 'taken') }, 'Take'),
        h('button', { class: 'btn ghost small', onclick: () => mark(d, 'skipped') }, 'Skip')]))));
}

// ---------- Dashboard ----------
export async function dashboard(view) {
  const d = await api('/dashboard?now=' + localNow());
  const triage = d.lastSymptomCheck && d.lastSymptomCheck.result;
  view.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'row between' }, h('div', null, h('h2', { style: 'font-size:1.5rem' }, `Hello, ${d.user.name.split(' ')[0]} 👋`), h('div', { class: 'muted' }, 'Here is your health overview for today.')),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => go('#/symptoms') }, 'Check symptoms'), h('button', { class: 'btn ghost', onclick: () => go('#/assistant') }, 'Ask the assistant'))),
    d.alerts.length ? h('div', { class: `banner ${LEVEL_COLOR[d.alerts[0].level]}`, role: 'alert' }, h('h2', null, `Health alert: ${d.alerts[0].label}`), h('p', null, d.alerts[0].message),
      d.alerts.length > 1 ? h('p', { class: 'small' }, `+ ${d.alerts.length - 1} more in Monitoring`) : null) : null,
    h('div', { class: 'grid g4' }, d.vitals.length ? d.vitals.filter((v) => ['bp', 'glucose', 'heart_rate', 'spo2', 'weight', 'steps', 'sleep_hours'].includes(v.type)).map((v) =>
      h('div', { class: `tile ${v.status.level}` }, h('div', { class: 'lbl' }, v.label), h('div', { class: 'big' }, v.type === 'bp' ? `${v.value}/${v.value2}` : (['steps', 'heart_rate', 'spo2', 'glucose'].includes(v.type) ? Math.round(v.value) : Math.round(v.value * 10) / 10)), h('div', { class: 'small muted' }, v.unit)))
      : h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'No vitals yet'), h('div', { class: 'small muted' }, 'Log a reading in Monitoring or connect a device.'))),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, "Today's medications", d.adherence != null ? h('span', { class: 'chip green' }, `${d.adherence}% taken`) : null), doseList(d.doses, () => dashboard(view))),
      h('div', { class: 'stack' },
        h('section', { class: 'card' }, h('h2', null, 'Next appointment'),
          d.nextAppointment ? h('div', null, h('strong', null, d.nextAppointment.doctor), h('div', { class: 'muted' }, d.nextAppointment.specialty), h('div', null, fmtApptTime(d.nextAppointment.starts_at)))
            : h('div', null, h('div', { class: 'muted' }, 'Nothing scheduled.'), h('button', { class: 'btn small', style: 'margin-top:8px', onclick: () => go('#/appointments') }, 'Book a visit'))),
        h('section', { class: 'card' }, h('h2', null, 'Wellness snapshot'),
          d.wellness.bmi ? h('div', { class: 'row' }, h('span', { class: 'chip' }, `BMI ${d.wellness.bmi} · ${d.wellness.bmiCategory}`), h('span', { class: 'chip' }, `${d.wellness.calorieTarget} kcal/day`), h('span', { class: 'chip' }, `${d.wellness.water_l} L water`))
            : h('div', { class: 'muted' }, 'Complete your profile to see targets.')),
        h('section', { class: 'card' }, h('h2', null, 'Last symptom check'),
          triage ? h('div', null, h('span', { class: `badge ${LEVEL_COLOR[triage.level]}` }, triage.label), ' ', h('span', { class: 'small muted' }, fmtDT(d.lastSymptomCheck.at.replace(' ', 'T') + 'Z')), h('div', { class: 'small', style: 'margin-top:6px' }, (triage.conditions[0] ? `Top match: ${triage.conditions[0].name}` : 'No strong match')))
            : h('div', { class: 'muted' }, 'No checks yet.'))))));
}

// ---------- Symptom checker ----------
export async function symptoms(view) {
  const { symptoms: list } = await api('/symptoms/list');
  const selected = new Set();
  const groups = [...new Set(list.map((s) => s.group))];
  const resultBox = h('div');
  const histBox = h('div');
  const count = h('span', { class: 'chip' }, '0 selected');
  const buttons = [];
  const search = h('input', { type: 'search', placeholder: 'Search symptoms…', 'aria-label': 'Search symptoms', oninput: () => buttons.forEach(({ b, s }) => { b.hidden = !s.label.toLowerCase().includes(search.value.toLowerCase()); }) });
  const sev = h('select', { id: 'sev' }, ['mild', 'moderate', 'severe'].map((x) => h('option', { value: x, selected: x === 'moderate' }, x[0].toUpperCase() + x.slice(1))));
  const dur = h('input', { id: 'dur', type: 'number', min: 0, max: 3650, value: 2 });
  const sel = (s) => { const b = h('button', { type: 'button', class: 'toggle', 'aria-pressed': 'false', onclick: () => { selected.has(s.id) ? selected.delete(s.id) : selected.add(s.id); b.setAttribute('aria-pressed', selected.has(s.id)); count.textContent = `${selected.size} selected`; } }, s.label); buttons.push({ b, s }); return b; };
  const check = h('button', { class: 'btn', onclick: async () => {
    if (!selected.size) return toast('Select at least one symptom', true);
    check.disabled = true;
    try { const r = await api('/symptoms/check', { method: 'POST', body: { symptoms: [...selected], severity: sev.value, durationDays: Number(dur.value) || 0 } }); renderResult(r); loadHistory(); resultBox.scrollIntoView({ behavior: 'smooth' }); } catch (e) { errToast(e); } finally { check.disabled = false; }
  } }, 'Check my symptoms');

  function renderResult(r) {
    resultBox.replaceChildren(h('div', { class: 'stack' },
      h('div', { class: `banner ${LEVEL_COLOR[r.level]}`, role: 'alert' }, h('h2', null, r.level === 'emergency' ? '🚨 ' + r.label : r.label), h('p', null, r.action), r.reasons.map((x) => h('p', { class: 'small' }, '• ' + x))),
      r.conditions.length ? h('section', { class: 'card' }, h('h2', null, 'Possible explanations'), h('p', { class: 'small muted' }, 'Ranked by how well they match what you reported. This is not a diagnosis.'),
        h('div', { class: 'list' }, r.conditions.map((c) => h('div', null, h('div', { class: 'row between' }, h('strong', null, c.name), h('span', { class: `chip ${c.likelihood === 'high' ? 'orange' : c.likelihood === 'moderate' ? 'amber' : ''}` }, `${c.likelihood} match`)),
          h('div', { class: 'small muted' }, c.desc), h('ul', { class: 'small', style: 'margin:6px 0 0;padding-left:18px' }, c.advice.map((a) => h('li', null, a))))))) : h('div', { class: 'notice' }, 'No specific condition matched strongly. Add more symptoms or talk to a clinician if you are concerned.'),
      h('section', { class: 'card' }, h('h2', null, 'Next steps'), h('ul', { style: 'margin:0;padding-left:18px' }, r.nextSteps.map((n) => h('li', null, n))),
        h('div', { class: 'row', style: 'margin-top:12px' }, r.level === 'doctor' || r.level === 'urgent' ? h('button', { class: 'btn', onclick: () => go('#/appointments') }, 'Book an appointment') : null, h('button', { class: 'btn ghost', onclick: () => go('#/assistant') }, 'Discuss with the assistant'))),
      h('p', { class: 'small muted' }, r.disclaimer)));
  }
  async function loadHistory() {
    const { history } = await api('/symptoms/history');
    histBox.replaceChildren(h('section', { class: 'card' }, h('h2', null, 'Recent checks'), history.length ? h('div', { class: 'list' }, history.slice(0, 6).map((x) => h('div', { class: 'item' },
      h('div', null, h('div', { class: 'small' }, x.symptoms.join(', ').replace(/_/g, ' ')), h('div', { class: 'small muted' }, fmtDT(x.created_at.replace(' ', 'T') + 'Z'))),
      h('span', { class: `badge ${LEVEL_COLOR[x.result.level]}` }, x.result.label)))) : h('div', { class: 'empty' }, 'No checks yet.')));
  }
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'What are you experiencing?', count),
      h('div', { class: 'stack' }, search, groups.map((g) => h('div', { class: 'symptom-group' }, h('h3', null, g), h('div', { class: 'chips' }, list.filter((s) => s.group === g).map(sel)))),
        h('div', { class: 'form cols' }, h('label', null, 'Overall severity', sev), h('label', null, 'Days since it started', dur), check))),
    resultBox, histBox));
  loadHistory();
}

// ---------- Assistant (text + voice) ----------
export async function assistant(view) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let speakOn = false, rec = null;
  const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const input = h('input', { type: 'text', placeholder: 'Describe your symptoms or ask a question…', 'aria-label': 'Message', maxlength: 2000, autocomplete: 'off' });
  const say = (t) => { if (!speakOn || !window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t.replace(/[*🚨•]/g, '')); u.lang = navigator.language || 'en-US'; speechSynthesis.speak(u); };
  const add = (role, text, meta) => { const m = h('div', { class: `msg ${role}` }, md(text), meta ? h('span', { class: 'meta' }, meta) : null); msgs.append(m); msgs.scrollTop = msgs.scrollHeight; return m; };
  const send = async (text) => {
    text = (text || input.value).trim(); if (!text) return;
    input.value = ''; add('user', text);
    const typing = h('div', { class: 'msg assistant' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')));
    msgs.append(typing); msgs.scrollTop = msgs.scrollHeight;
    try {
      const r = await api('/chat', { method: 'POST', body: { message: text } });
      typing.remove();
      add('assistant', r.reply, r.triage ? `Triage: ${r.triage.label}` : (r.source === 'claude' ? 'AI assistant' : 'Offline assistant'));
      say(r.reply);
    } catch (e) { typing.remove(); add('assistant', 'Sorry — ' + e.message); }
  };
  const mic = h('button', { class: 'btn ghost mic', type: 'button', 'aria-label': 'Speak', title: SR ? 'Speak your message' : 'Voice input is not supported in this browser', disabled: !SR, onclick: () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true;
    let finalText = '';
    rec.onstart = () => mic.classList.add('listening');
    rec.onresult = (ev) => { let t = ''; for (const r of ev.results) { t += r[0].transcript; if (r.isFinal) finalText = t; } input.value = t; };
    rec.onerror = (ev) => { if (ev.error !== 'no-speech' && ev.error !== 'aborted') toast('Voice input error: ' + ev.error, true); };
    rec.onend = () => { mic.classList.remove('listening'); rec = null; if (finalText.trim()) send(); };
    rec.start();
  } }, '🎤');
  const spk = h('button', { class: 'btn ghost', type: 'button', 'aria-pressed': 'false', title: 'Read replies aloud', disabled: !window.speechSynthesis, onclick: () => { speakOn = !speakOn; spk.setAttribute('aria-pressed', speakOn); spk.textContent = speakOn ? '🔊' : '🔇'; if (!speakOn) speechSynthesis.cancel(); } }, '🔇');
  const form = h('form', { class: 'composer', onsubmit: (e) => { e.preventDefault(); send(); } }, input, mic, spk, h('button', { class: 'btn', type: 'submit' }, 'Send'));
  const quick = ['I have a fever and sore throat', 'What medications am I taking?', 'Show my latest vitals', 'Give me nutrition advice', 'My next appointment'];
  view.replaceChildren(h('section', { class: 'card' },
    h('div', { class: 'row between', style: 'margin-bottom:10px' }, h('div', { class: 'chips' }, quick.map((q) => h('button', { class: 'toggle', onclick: () => send(q) }, q))),
      h('button', { class: 'btn ghost small', onclick: async () => { await api('/chat/history', { method: 'DELETE' }); msgs.replaceChildren(); add('assistant', 'Conversation cleared. How can I help?'); } }, 'Clear chat')),
    h('div', { class: 'chat' }, msgs, form)));
  try {
    const { messages } = await api('/chat/history');
    if (!messages.length) add('assistant', `Hi ${store.user.name.split(' ')[0]}, I'm your AI medical assistant. Tell me what you're feeling, or ask about your medications, vitals, appointments or nutrition. You can type or tap the 🎤 to talk.\n\nIn an emergency, call your local emergency number right away.`);
    messages.forEach((m) => add(m.role, m.content));
  } catch (e) { errToast(e); }
  input.focus();
}

// ---------- Medications ----------
export async function medications(view) {
  const [{ medications: meds }, today] = await Promise.all([api('/meds'), api('/meds/today?now=' + localNow())]);
  const name = h('input', { required: true, maxlength: 120, placeholder: 'e.g. Metformin' });
  const dose = h('input', { maxlength: 60, placeholder: '500 mg' });
  const times = h('input', { value: '08:00', placeholder: '08:00, 20:00', pattern: '([01]\\d|2[0-3]):[0-5]\\d(\\s*,\\s*([01]\\d|2[0-3]):[0-5]\\d)*' });
  const notes = h('input', { maxlength: 500, placeholder: 'With food…' });
  const warn = h('div');
  const form = h('form', { class: 'form cols', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const r = await api('/meds', { method: 'POST', body: { name: name.value, dose: dose.value, times: times.value, notes: notes.value } });
      toast('Medication added');
      if (r.warnings.length) { await medications(view); view.prepend(h('div', { class: 'banner orange', role: 'alert' }, h('h2', null, 'Safety check'), r.warnings.map((w) => h('p', null, w)), h('p', { class: 'small' }, 'Confirm with your pharmacist or doctor.'))); }
      else medications(view);
    } catch (er) { errToast(er); }
  } }, h('label', null, 'Medication', name), h('label', null, 'Dose', dose), h('label', null, 'Times (24h, comma separated)', times), h('label', null, 'Notes', notes), h('button', { class: 'btn', type: 'submit' }, 'Add'));
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, "Today's schedule", today.adherence != null ? h('span', { class: 'chip green' }, `${today.adherence}% taken`) : null), doseList(today.doses, () => medications(view)),
      h('p', { class: 'small muted', style: 'margin-bottom:0' }, 'Reminders pop up while MedAssist is open. Allow browser notifications when asked.')),
    h('section', { class: 'card' }, h('h2', null, 'Add a medication'), form, warn),
    h('section', { class: 'card' }, h('h2', null, 'All medications'), meds.length ? h('div', { class: 'list' }, meds.map((m) => h('div', { class: 'item' },
      h('div', null, h('strong', null, m.name), ' ', h('span', { class: 'muted' }, m.dose || ''), h('div', { class: 'small muted' }, m.times.join(' · '), m.notes ? ` — ${m.notes}` : '')),
      h('div', { class: 'row' }, h('span', { class: `chip ${m.active ? 'green' : ''}` }, m.active ? 'active' : 'stopped'),
        h('button', { class: 'btn ghost small', onclick: async () => { await api('/meds/' + m.id, { method: 'PUT', body: { active: !m.active } }); medications(view); } }, m.active ? 'Stop' : 'Resume'),
        h('button', { class: 'btn ghost small', onclick: async () => { if (confirm(`Delete ${m.name}?`)) { await api('/meds/' + m.id, { method: 'DELETE' }); medications(view); } } }, 'Delete')))))
      : h('div', { class: 'empty' }, 'No medications yet.'))));
}

// ---------- Appointments ----------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function nextWorkday(days) { const d = new Date(); for (let i = 0; i < 8; i++) { if (days.includes(d.getDay())) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; } d.setDate(d.getDate() + 1); } return localDate(); }
export async function appointments(view) {
  const [{ doctors }, { appointments: appts }] = await Promise.all([api('/doctors'), api('/appointments')]);
  let doc = null, slot = null;
  const date = h('input', { type: 'date', min: localDate(), value: localDate() });
  const slotsBox = h('div', { class: 'chips' });
  const reason = h('input', { maxlength: 300, placeholder: 'Reason for visit (optional)' });
  const bookBtn = h('button', { class: 'btn', disabled: true, onclick: async () => {
    try { await api('/appointments', { method: 'POST', body: { doctor_id: doc.id, starts_at: slot, reason: reason.value, now: localNow() } }); toast('Appointment booked ✔'); appointments(view); } catch (e) { errToast(e); loadSlots(); }
  } }, 'Book appointment');
  const chosen = h('div', { class: 'muted' }, 'Choose a doctor to see availability.');
  async function loadSlots() {
    if (!doc) return; slot = null; bookBtn.disabled = true; slotsBox.replaceChildren(h('span', { class: 'muted' }, 'Loading…'));
    try {
      const { slots } = await api(`/doctors/${doc.id}/slots?date=${date.value}&now=${localNow()}`);
      slotsBox.replaceChildren(...(slots.length ? slots.map((s) => { const b = h('button', { class: 'toggle slot', 'aria-pressed': 'false', onclick: () => { slot = s; slotsBox.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true'); bookBtn.disabled = false; } }, s.slice(11)); return b; }) : [h('span', { class: 'muted' }, 'No free slots on this day.')]));
    } catch (e) { errToast(e); }
  }
  date.addEventListener('change', loadSlots);
  const cards = doctors.map((d) => { const b = h('button', { class: 'card', style: 'text-align:left;cursor:pointer;font:inherit;color:inherit', 'aria-pressed': 'false', onclick: () => { doc = d; date.value = nextWorkday(d.days); cards.forEach((c) => c.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true'); cards.forEach((c) => (c.style.borderColor = '')); b.style.borderColor = 'var(--primary)'; chosen.replaceChildren(h('strong', null, d.name), ' – ', d.specialty); loadSlots(); } },
    h('strong', null, d.name), h('div', { class: 'chip', style: 'margin:4px 0' }, d.specialty), h('div', { class: 'small muted' }, d.bio), h('div', { class: 'small', style: 'margin-top:6px' }, '🗓 ' + d.days.map((x) => DAYS[x]).join(', '))); return b; });
  function reschedule(a) {
    const dd = doctors.find((x) => x.id === a.doctor_id) || { days: [1, 2, 3, 4, 5] };
    const dt = h('input', { type: 'date', min: localDate(), value: a.starts_at.slice(0, 10) });
    const box = h('div', { class: 'chips' }); let pick = null;
    const ok = h('button', { class: 'btn', disabled: true, onclick: async () => { try { await api('/appointments/' + a.id, { method: 'PUT', body: { starts_at: pick, now: localNow() } }); document.getElementById('dlg').close(); toast('Appointment moved ✔'); appointments(view); } catch (e) { errToast(e); } } }, 'Confirm new time');
    const load = async () => { pick = null; ok.disabled = true; const { slots } = await api(`/doctors/${a.doctor_id}/slots?date=${dt.value}&now=${localNow()}`);
      box.replaceChildren(...(slots.length ? slots.map((x) => { const b = h('button', { class: 'toggle slot', 'aria-pressed': 'false', onclick: () => { pick = x; box.querySelectorAll('button').forEach((y) => y.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true'); ok.disabled = false; } }, x.slice(11)); return b; }) : [h('span', { class: 'muted' }, 'No free slots – pick another day (works: ' + dd.days.map((n) => DAYS[n]).join(', ') + ').')])); };
    dt.addEventListener('change', load);
    const wrap = h('div', { class: 'stack' }, h('h2', null, `Reschedule with ${a.doctor}`), h('label', null, 'New date', dt), box, ok);
    const d = document.getElementById('dlg'); d.replaceChildren(wrap, h('div', { class: 'row', style: 'margin-top:12px;justify-content:flex-end' }, h('button', { class: 'btn ghost', onclick: () => d.close() }, 'Close'))); d.showModal(); load();
  }
  const upcoming = appts.filter((a) => a.status === 'booked' && a.starts_at >= localNow());
  const past = appts.filter((a) => !(a.status === 'booked' && a.starts_at >= localNow()));
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Book a doctor'), h('div', { class: 'grid g3' }, cards),
      h('div', { class: 'stack', style: 'margin-top:16px' }, chosen, h('label', null, 'Date', date), slotsBox, h('label', null, 'Reason', reason), h('div', null, bookBtn))),
    h('section', { class: 'card' }, h('h2', null, 'Upcoming'), upcoming.length ? h('div', { class: 'list' }, upcoming.map((a) => h('div', { class: 'item' },
      h('div', null, h('strong', null, a.doctor), ' ', h('span', { class: 'muted' }, a.specialty), h('div', null, fmtApptTime(a.starts_at)), a.reason ? h('div', { class: 'small muted' }, a.reason) : null),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost small', onclick: () => reschedule(a) }, 'Reschedule'),
        h('button', { class: 'btn ghost small', onclick: async () => { if (confirm('Cancel this appointment?')) { await api('/appointments/' + a.id, { method: 'DELETE' }); appointments(view); } } }, 'Cancel'))))) : h('div', { class: 'empty' }, 'No upcoming appointments.')),
    past.length ? h('section', { class: 'card' }, h('h2', null, 'History'), h('div', { class: 'list' }, past.slice(0, 10).map((a) => h('div', { class: 'item' }, h('div', null, h('strong', null, a.doctor), h('div', { class: 'small muted' }, fmtApptTime(a.starts_at))), h('span', { class: 'chip' }, a.status === 'booked' ? 'completed' : a.status))))) : null));
}
