import { h, api, toast, localDate, fmtD, fmtDT, LEVEL_COLOR, lineChart, download, store } from './ui.js';

const errToast = (e) => toast(e.message, true);

// ---------- EHR ----------
const EHR_TYPES = { condition: 'Conditions', allergy: 'Allergies', lab: 'Lab results', immunization: 'Immunizations', procedure: 'Procedures', visit: 'Visits', note: 'Notes' };
export async function records(view, filter = '') {
  const { records: rows } = await api('/ehr' + (filter ? `?type=${filter}` : ''));
  const type = h('select', null, Object.entries(EHR_TYPES).map(([k, v]) => h('option', { value: k }, v.replace(/s$/, ''))));
  const title = h('input', { required: true, maxlength: 200, placeholder: 'e.g. HbA1c / Penicillin / Hypertension' });
  const detail = h('input', { maxlength: 2000, placeholder: 'Result, reaction, notes…' });
  const date = h('input', { type: 'date', value: localDate(), max: localDate() });
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
    try { const txt = await file.files[0].text(); const r = await api('/ehr/import', { method: 'POST', body: JSON.parse(txt) }); toast(`Imported ${r.imported} records`); records(view, filter); } catch (e) { errToast(e); }
  } });
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Health record', h('span', { class: 'row' },
      h('button', { class: 'btn ghost small', onclick: async () => { try { download('medassist-fhir.json', JSON.stringify(await api('/ehr/export'), null, 2)); } catch (e) { errToast(e); } } }, 'Export FHIR'),
      h('button', { class: 'btn ghost small', onclick: () => file.click() }, 'Import FHIR'), file)),
      h('div', { class: 'tabs', style: 'margin-bottom:12px' }, [['', 'All'], ...Object.entries(EHR_TYPES)].map(([k, v]) => h('button', { class: 'toggle', 'aria-pressed': String(filter === k), onclick: () => records(view, k) }, v))),
      rows.length ? h('div', { class: 'list' }, rows.map((r) => h('div', { class: 'item' },
        h('div', null, h('span', { class: 'chip' }, r.type), ' ', h('strong', null, r.title), r.detail ? h('div', { class: 'small muted' }, r.detail) : null, h('div', { class: 'small muted' }, `${fmtD(r.date)}${r.source !== 'manual' ? ' · ' + r.source : ''}`)),
        h('button', { class: 'btn ghost small', onclick: async () => { if (confirm('Delete this record?')) { await api('/ehr/' + r.id, { method: 'DELETE' }); records(view, filter); } } }, 'Delete')))) : h('div', { class: 'empty' }, 'No records.')),
    h('section', { class: 'card' }, h('h2', null, 'Add record'), h('form', { class: 'form cols', onsubmit: async (e) => { e.preventDefault(); try { await api('/ehr', { method: 'POST', body: { type: type.value, title: title.value, detail: detail.value, date: date.value } }); toast('Record added'); records(view, filter); } catch (er) { errToast(er); } } },
      h('label', null, 'Type', type), h('label', null, 'Title', title), h('label', null, 'Details', detail), h('label', null, 'Date', date), h('button', { class: 'btn', type: 'submit' }, 'Add'))),
    h('p', { class: 'small muted' }, 'Records are exchanged as HL7 FHIR R4 Bundles, so you can import from or export to other EHR systems that support FHIR.')));
}

// ---------- Medical imaging ----------
export async function imaging(view) {
  let dataUrl = null, filename = '';
  const kind = h('select', null, [['skin', 'Skin / mole'], ['wound', 'Wound / injury'], ['xray', 'X-ray / scan'], ['lab_report', 'Lab report'], ['other', 'Other']].map(([v, l]) => h('option', { value: v }, l)));
  const note = h('input', { maxlength: 500, placeholder: 'Anything the AI should know? (location, how long, symptoms)' });
  const prev = h('img', { class: 'preview', alt: 'Selected image preview', hidden: true });
  const out = h('div');
  const go = h('button', { class: 'btn', disabled: true, onclick: async () => {
    go.disabled = true; go.textContent = 'Analysing…';
    try { const r = await api('/imaging', { method: 'POST', body: { image: dataUrl, kind: kind.value, note: note.value, filename } }); out.replaceChildren(resultCard(r.result)); loadHist(); } catch (e) { errToast(e); } finally { go.textContent = 'Analyse image'; go.disabled = false; }
  } }, 'Analyse image');
  const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', onchange: () => {
    const f = pick.files[0]; if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast('Image must be under 5 MB', true); pick.value = ''; return; }
    const rd = new FileReader(); rd.onload = () => { dataUrl = rd.result; filename = f.name; prev.src = dataUrl; prev.hidden = false; go.disabled = false; }; rd.readAsDataURL(f);
  } });
  const hist = h('div');
  function resultCard(r) {
    const lvl = r.urgency || 'doctor';
    return h('div', { class: 'stack' },
      r.mode === 'offline' ? h('div', { class: 'notice' }, 'Running in offline mode – the image was NOT analysed. Add an ANTHROPIC_API_KEY on the server to enable AI analysis.') : null,
      h('div', { class: `banner ${LEVEL_COLOR[lvl] || 'blue'}` }, h('h2', null, `Suggested urgency: ${lvl}`), h('p', null, r.summary), r.confidence ? h('p', { class: 'small' }, `Confidence: ${r.confidence}`) : null),
      r.findings && r.findings.length ? h('section', { class: 'card' }, h('h2', null, 'Observations'), h('ul', { style: 'margin:0;padding-left:18px' }, r.findings.map((f) => h('li', null, f)))) : null,
      r.concerns && r.concerns.length ? h('section', { class: 'card' }, h('h2', null, 'Possible concerns'), h('ul', { style: 'margin:0;padding-left:18px' }, r.concerns.map((f) => h('li', null, f)))) : null,
      r.recommendations && r.recommendations.length ? h('section', { class: 'card' }, h('h2', null, 'Recommendations'), h('ul', { style: 'margin:0;padding-left:18px' }, r.recommendations.map((f) => h('li', null, f)))) : null,
      h('p', { class: 'small muted' }, r.disclaimer));
  }
  async function loadHist() {
    const { analyses } = await api('/imaging/history');
    hist.replaceChildren(h('section', { class: 'card' }, h('h2', null, 'Previous analyses'), analyses.length ? h('div', { class: 'list' }, analyses.slice(0, 8).map((a) => h('div', { class: 'item' }, h('div', null, h('strong', null, a.filename || 'image'), h('div', { class: 'small muted' }, `${a.kind} · ${fmtDT(a.created_at.replace(' ', 'T') + 'Z')}`)), h('span', { class: `badge ${LEVEL_COLOR[a.result.urgency] || ''}` }, a.result.mode === 'offline' ? 'not analysed' : a.result.urgency)))) : h('div', { class: 'empty' }, 'Nothing yet.')));
  }
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Medical image analysis'),
      h('div', { class: 'stack' }, h('div', { class: 'notice' }, 'Images are processed securely and never used to diagnose. For anything worrying, see a clinician. Avoid uploading images of other people.'),
        h('div', { class: 'form cols' }, h('label', null, 'Image type', kind), h('label', null, 'Photo or scan', pick)), prev, h('label', null, 'Context (optional)', note), h('div', null, go))),
    out, hist));
  loadHist();
}

// ---------- Monitoring ----------
export async function monitoring(view, days = 30) {
  const s = await api('/monitoring/summary?days=' + days);
  const type = h('select', null, ['bp', 'glucose', 'heart_rate', 'spo2', 'weight', 'temperature', 'sleep_hours', 'steps'].map((t) => h('option', { value: t }, `${s.types[t].label} (${s.types[t].unit})`)));
  const v1 = h('input', { type: 'number', step: 'any', required: true, placeholder: 'Systolic' });
  const v2 = h('input', { type: 'number', step: 'any', placeholder: 'Diastolic' });
  type.addEventListener('change', () => { v2.hidden = type.value !== 'bp'; v1.placeholder = type.value === 'bp' ? 'Systolic' : 'Value'; });
  const order = ['bp', 'glucose', 'heart_rate', 'spo2', 'weight', 'temperature', 'sleep_hours', 'steps'].filter((t) => s.metrics[t]);
  view.replaceChildren(h('div', { class: 'stack' },
    s.alerts.length ? h('div', { class: 'stack' }, s.alerts.map((a) => h('div', { class: `banner ${LEVEL_COLOR[a.level]}`, role: 'alert' }, h('h2', null, `${a.label}: ${a.value}${a.value2 ? '/' + a.value2 : ''}`), h('p', null, a.message)))) : h('div', { class: 'banner green' }, h('h2', null, '✔ All readings in range'), h('p', null, 'No alerts based on your latest data.')),
    h('section', { class: 'card' }, h('h2', null, 'Log a reading'), h('form', { class: 'form cols', onsubmit: async (e) => {
      e.preventDefault();
      try { const r = await api('/readings', { method: 'POST', body: { type: type.value, value: v1.value, value2: type.value === 'bp' ? v2.value : undefined } }); toast(r.assessment.level === 'ok' ? 'Saved – in range ✔' : `Saved – ${r.assessment.msg}`, r.assessment.level === 'critical'); monitoring(view, days); } catch (er) { errToast(er); }
    } }, h('label', null, 'Measurement', type), h('label', null, 'Value', v1), h('label', null, ' ', v2), h('button', { class: 'btn', type: 'submit' }, 'Save'))),
    h('div', { class: 'row' }, [7, 30, 90].map((d) => h('button', { class: 'toggle', 'aria-pressed': String(d === days), onclick: () => monitoring(view, d) }, `${d} days`))),
    order.length ? h('div', { class: 'grid g2' }, order.map((t) => {
      const m = s.metrics[t];
      const ser = [{ data: m.series.map((p) => ({ t: p.t, v: p.v })) }];
      if (t === 'bp') ser.push({ data: m.series.map((p) => ({ t: p.t, v: p.v2 })) });
      return h('section', { class: 'card' }, h('h2', null, m.label, h('span', { class: `chip ${LEVEL_COLOR[m.status.level]}` }, m.status.level === 'ok' ? 'in range' : m.status.level)),
        h('div', { class: 'row' }, h('span', { class: 'big' }, t === 'bp' ? `${m.latest.value}/${m.latest.value2}` : (['steps', 'heart_rate', 'spo2', 'glucose'].includes(t) ? Math.round(m.latest.value) : m.latest.value)), h('span', { class: 'muted' }, m.unit), h('span', { class: 'chip' }, `${m.trend === 'rising' ? '↗' : m.trend === 'falling' ? '↘' : '→'} ${m.trend}`)),
        h('div', { class: 'small muted' }, `7-day avg ${m.avg7 ?? '–'} · range ${m.min}–${m.max} · via ${m.latest.source}`), lineChart(ser, { unit: m.unit }));
    })) : h('div', { class: 'card empty' }, 'No data yet. Log a reading above or connect a wearable in Devices.'),
    h('p', { class: 'small muted' }, 'Thresholds are general guidance. Your doctor may set different targets for your condition.')));
}

// ---------- Wellness ----------
export async function wellness(view, seed = 0) {
  const p = await api('/wellness/plan?seed=' + seed);
  const tile = (l, v, sub) => h('div', { class: 'tile' }, h('div', { class: 'lbl' }, l), h('div', { class: 'big' }, v), sub ? h('div', { class: 'small muted' }, sub) : null);
  view.replaceChildren(h('div', { class: 'stack' },
    p.warnings.map((w) => h('div', { class: 'notice' }, w, ' ', h('a', { href: '#/profile' }, 'Open profile'))),
    p.calorieTarget ? h('div', { class: 'grid g4' }, tile('BMI', p.bmi, p.bmiCategory), tile('Daily calories', p.calorieTarget, `Maintenance ${p.tdee} kcal`), tile('Protein', `${p.macros.protein_g} g`, `Carbs ${p.macros.carbs_g} g · Fat ${p.macros.fat_g} g`), tile('Water', `${p.water_l} L`, 'per day')) : null,
    h('section', { class: 'card' }, h('h2', null, "Today's meal plan", h('button', { class: 'btn ghost small', onclick: () => wellness(view, seed + 1) }, '🔀 Shuffle')),
      h('table', null, h('thead', null, h('tr', null, ['Meal', 'Suggestion', 'Servings', 'kcal', 'P/C/F (g)'].map((x) => h('th', null, x)))),
        h('tbody', null, p.meals.map((m) => h('tr', null, h('td', null, h('strong', null, m.meal[0].toUpperCase() + m.meal.slice(1))), h('td', null, m.item || m.note), h('td', null, m.servings ?? ''), h('td', null, m.kcal ?? ''), h('td', null, m.item ? `${m.protein}/${m.carbs}/${m.fat}` : ''))),
          h('tr', null, h('td', null, h('strong', null, 'Total')), h('td'), h('td'), h('td', null, h('strong', null, p.totalKcal)), h('td')))),
      h('p', { class: 'small muted' }, `Plan respects your conditions (${p.profile.conditions.join(', ') || 'none'}) and allergies (${p.profile.allergies.join(', ') || 'none'}).`)),
    h('section', { class: 'card' }, h('h2', null, 'Personalised tips'), h('ul', { style: 'margin:0;padding-left:18px;display:grid;gap:6px' }, p.tips.map((t) => h('li', null, t)))),
    h('p', { class: 'small muted' }, p.disclaimer)));
}

// ---------- Devices ----------
export async function devices(view) {
  const { providers, connected, oauth } = await api('/wearables');
  const oq = new URLSearchParams((location.hash.split('?')[1]) || '').get('oauth');
  if (oq) { toast(oq === 'ok' ? 'Fitbit connected ✔' : `Fitbit sign-in ${oq}`, oq !== 'ok'); history.replaceState(null, '', '#/devices'); }
  const base = location.origin;
  const card = (p) => {
    const c = connected.find((x) => x.provider === p.id);
    const tokenIn = h('input', { type: 'password', placeholder: 'Fitbit access token (optional)', 'aria-label': 'Fitbit access token' });
    const connect = async (mode) => { try { const r = await api('/wearables/connect', { method: 'POST', body: { provider: p.id, mode, access_token: mode === 'token' ? tokenIn.value : undefined } }); if (r.error) toast(`Connected, but sync failed: ${r.error}`, true); else toast(`${p.name} connected${r.synced ? ` – ${r.synced} readings` : ''}`); devices(view); } catch (e) { errToast(e); } };
    return h('section', { class: 'card' }, h('h2', null, p.name, c ? h('span', { class: 'chip green' }, `connected · ${c.mode}`) : h('span', { class: 'chip' }, 'not connected')),
      h('p', { class: 'small muted' }, p.how),
      c ? h('div', { class: 'stack' },
        h('div', { class: 'small muted' }, c.last_sync ? `Last sync: ${fmtDT(c.last_sync)}` : 'Never synced'),
        c.mode === 'push' || p.id === 'apple_health' || p.id === 'garmin' || p.id === 'google_fit' ? h('div', null, h('div', { class: 'small' }, 'Your personal ingest endpoint:'), h('pre', null, `curl -X POST ${base}/api/ingest \\\n  -H "x-device-token: ${c.ingest_token}" \\\n  -H "content-type: application/json" \\\n  -d '{"readings":[{"type":"heart_rate","value":72,"recorded_at":"${new Date().toISOString()}"}]}'`)) : null,
        h('div', { class: 'row' }, c.mode !== 'push' ? h('button', { class: 'btn small', onclick: async () => { try { const r = await api(`/wearables/${p.id}/sync`, { method: 'POST' }); toast(`Synced ${r.synced} readings`); devices(view); } catch (e) { errToast(e); } } }, 'Sync now') : null,
          h('button', { class: 'btn ghost small', onclick: async () => { if (confirm(`Disconnect ${p.name}?`)) { await api('/wearables/' + p.id, { method: 'DELETE' }); devices(view); } } }, 'Disconnect')))
        : h('div', { class: 'stack' }, p.id === 'fitbit' ? tokenIn : null,
          h('div', { class: 'row' }, p.id === 'fitbit' && oauth.fitbit ? h('button', { class: 'btn small', onclick: async () => { try { location.href = (await api('/oauth/fitbit/start')).url; } catch (e) { errToast(e); } } }, 'Sign in with Fitbit') : null, h('button', { class: p.id === 'fitbit' && oauth.fitbit ? 'btn ghost small' : 'btn small', onclick: () => connect('demo') }, 'Connect with demo data'), p.id === 'fitbit' ? h('button', { class: 'btn ghost small', onclick: () => connect('token') }, 'Use token') : null, h('button', { class: 'btn ghost small', onclick: () => connect('push') }, 'Push via API'))));
  };
  view.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'notice' }, 'Demo mode generates realistic sample steps, sleep, SpO₂ and heart-rate data. Real data arrives through Fitbit tokens or by pushing JSON from Apple Health / Garmin / Health Connect bridges to your personal ingest URL.'),
    h('div', { class: 'grid g2' }, providers.map(card)),
    h('section', { class: 'card' }, h('h2', null, 'Ingest payload format'), h('pre', null, '{ "readings": [\n  { "type": "heart_rate", "value": 72, "recorded_at": "2026-10-28T08:00:00Z" },\n  { "type": "steps", "value": 8421, "recorded_at": "2026-10-28T00:00:00Z" },\n  { "type": "sleep_hours", "value": 7.2, "recorded_at": "2026-10-28T06:00:00Z" },\n  { "type": "bp", "value": 128, "value2": 82, "recorded_at": "2026-10-28T07:00:00Z" }\n] }'),
      h('p', { class: 'small muted' }, 'Types: heart_rate, steps, sleep_hours, spo2, glucose, bp, weight, temperature.'))));
}

// ---------- Profile ----------
export async function profile(view, onLogout) {
  const { user: u } = await api('/me');
  store.user = u;
  const f = (k, props) => h('input', { value: u[k] ?? '', ...props });
  const name = f('name', { required: true }), dob = f('dob', { type: 'date', max: localDate() }), height = f('height_cm', { type: 'number', min: 40, max: 260, step: 'any' }), weight = f('weight_kg', { type: 'number', min: 2, max: 500, step: 'any' });
  const sel = (k, opts) => h('select', null, opts.map(([v, l]) => h('option', { value: v, selected: (u[k] || '') === v }, l)));
  const sex = sel('sex', [['', '—'], ['male', 'Male'], ['female', 'Female'], ['other', 'Other']]);
  const activity = sel('activity', [['sedentary', 'Sedentary'], ['light', 'Lightly active'], ['moderate', 'Moderately active'], ['active', 'Very active']]);
  const goal = sel('goal', [['lose', 'Lose weight'], ['maintain', 'Maintain'], ['gain', 'Gain weight']]);
  const conds = h('input', { value: u.conditions.join(', '), placeholder: 'Hypertension, Asthma' });
  const allergies = h('input', { value: u.allergies.join(', '), placeholder: 'Penicillin, Peanuts' });
  const emailRem = h('input', { type: 'checkbox', checked: u.email_reminders, style: 'width:auto' });
  const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true }), npw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
  const { events } = await api('/audit');
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Your profile'), h('form', { class: 'form cols', onsubmit: async (e) => {
      e.preventDefault();
      try { const r = await api('/me', { method: 'PUT', body: { name: name.value, dob: dob.value || null, sex: sex.value || null, height_cm: height.value || null, weight_kg: weight.value || null, activity: activity.value, goal: goal.value, conditions: conds.value, allergies: allergies.value, email_reminders: emailRem.checked } }); store.user = r.user; toast('Profile saved'); } catch (er) { errToast(er); }
    } }, h('label', null, 'Name', name), h('label', null, 'Email', h('input', { value: u.email, disabled: true })), h('label', null, 'Date of birth', dob), h('label', null, 'Sex', sex), h('label', null, 'Height (cm)', height), h('label', null, 'Weight (kg)', weight),
      h('label', null, 'Activity level', activity), h('label', null, 'Goal', goal), h('label', null, 'Chronic conditions', conds), h('label', null, 'Allergies', allergies),
      h('label', { style: 'grid-template-columns:auto 1fr;align-items:center;gap:8px' }, emailRem, `Email me medication & appointment reminders (${u.tz})`), h('button', { class: 'btn', type: 'submit' }, 'Save profile'))),
    h('section', { class: 'card' }, h('h2', null, 'Change password'), h('form', { class: 'form cols', onsubmit: async (e) => { e.preventDefault(); try { await api('/me/password', { method: 'POST', body: { current: cur.value, password: npw.value } }); cur.value = npw.value = ''; toast('Password changed'); } catch (er) { errToast(er); } } }, h('label', null, 'Current password', cur), h('label', null, 'New password', npw), h('button', { class: 'btn', type: 'submit' }, 'Update'))),
    h('section', { class: 'card' }, h('h2', null, 'Recent account activity'), events.length ? h('div', { class: 'list' }, events.slice(0, 8).map((x) => h('div', { class: 'item small' }, h('span', null, x.action.replace(/_/g, ' '), x.detail ? ` – ${x.detail}` : ''), h('span', { class: 'muted' }, fmtDT(x.created_at.replace(' ', 'T') + 'Z'))))) : h('div', { class: 'empty' }, 'No activity.')),
    h('section', { class: 'card' }, h('h2', null, 'Privacy & data'), h('p', { class: 'small muted' }, 'Your data is stored on this server. You can export your health record as FHIR from the Records page, or permanently delete your account and all data below.'),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: onLogout }, 'Sign out'), h('button', { class: 'btn danger', onclick: async () => { if (prompt('Type DELETE to permanently erase your account and all data.') === 'DELETE') { await api('/me', { method: 'DELETE' }); onLogout(); } } }, 'Delete my account')))));
}
