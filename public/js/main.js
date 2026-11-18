import { h, api, toast, store, localNow } from './ui.js';
import * as P1 from './pages1.js';
import * as P2 from './pages2.js';
import * as P3 from './pages3.js';
import * as P4 from './pages4.js';

const PATIENT_ROUTES = [
  ['dashboard', '🏠', 'Dashboard', (v) => P1.dashboard(v)],
  ['symptoms', '🩺', 'Symptom checker', (v) => P1.symptoms(v)],
  ['assistant', '💬', 'AI assistant', (v) => P1.assistant(v)],
  ['medications', '💊', 'Medications', (v) => P1.medications(v)],
  ['appointments', '📅', 'Appointments', (v) => P1.appointments(v)],
  ['careteam', '🧑‍⚕️', 'My care team', (v) => P3.careTeam(v)],
  ['records', '📁', 'Health records', (v) => P2.records(v)],
  ['imaging', '🖼️', 'Image analysis', (v) => P2.imaging(v)],
  ['monitoring', '📈', 'Monitoring', (v) => P2.monitoring(v)],
  ['wellness', '🥗', 'Diet & wellness', (v) => P2.wellness(v)],
  ['devices', '⌚', 'Wearables', (v) => P2.devices(v)],
  ['profile', '👤', 'Profile', (v) => P2.profile(v, logout)],
];
const staffCommon = (first) => [
  ['dashboard', '🏠', 'Dashboard', (v) => P3.staffDashboard(v)],
  ['patients', '🧑‍🤝‍🧑', 'My patients', (v) => P3.staffPatients(v)],
  ['patient', '', 'Patient chart', (v) => P3.staffPatient(v), true],
  ...first,
  ['tasks', '✅', 'Tasks', (v) => P3.staffTasks(v)],
  ['profile', '👤', 'Profile', (v) => P3.staffProfile(v, logout)],
];
const DOCTOR_ROUTES = staffCommon([['schedule', '📅', 'Appointments', (v) => P3.staffAppointments(v)]]);
const NURSE_ROUTES = staffCommon([]);
const ADMIN_ROUTES = [
  ['dashboard', '📊', 'Overview', (v) => P4.adminOverview(v)],
  ['users', '👥', 'Users & approvals', (v) => P4.adminUsers(v)],
  ['doctors', '🩺', 'Doctor directory', (v) => P4.adminDoctors(v)],
  ['audit', '🛡️', 'Audit log', (v) => P4.adminAudit(v)],
  ['profile', '👤', 'Profile', (v) => P3.staffProfile(v, logout)],
];
const routesFor = () => ({ admin: ADMIN_ROUTES, doctor: DOCTOR_ROUTES, nurse: NURSE_ROUTES }[store.user && store.user.role] || PATIENT_ROUTES);
const $ = (id) => document.getElementById(id);

function logout() { store.token = null; store.user = null; location.hash = ''; showAuth(); }
window.addEventListener('ma:logout', () => { if (store.token) { toast('Session expired – please sign in again', true); logout(); } });

// ---------- auth screen ----------
function showAuth(mode = 'login', startRole = 'patient') {
  $('shell').hidden = true; $('auth').hidden = false;
  let role = startRole;
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pw = h('input', { type: 'password', required: true, minlength: mode === 'login' ? 1 : 8, autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
  const name = h('input', { required: true, minlength: 2, autocomplete: 'name' });
  const dob = h('input', { type: 'date', max: new Date().toISOString().slice(0, 10) });
  const sex = h('select', null, [['', '—'], ['male', 'Male'], ['female', 'Female'], ['other', 'Other']].map(([v, l]) => h('option', { value: v }, l)));
  const specialty = h('input', { placeholder: 'e.g. Cardiology', maxlength: 80 });
  const license = h('input', { placeholder: 'Professional licence number', maxlength: 60 });
  const ward = h('input', { placeholder: 'e.g. General Ward, ICU', maxlength: 80 });
  const phone = h('input', { type: 'tel', placeholder: '+251…', maxlength: 30, autocomplete: 'tel' });
  const specLabel = h('label', null, 'Specialty', specialty), wardLabel = h('label', null, 'Ward / department', ward);
  const staffFields = h('div', { class: 'form', hidden: role === 'patient' }, h('div', { class: 'form cols' }, specLabel, wardLabel, h('label', null, 'Licence number', license), h('label', null, 'Phone', phone)),
    h('div', { class: 'notice' }, 'Doctor and nurse accounts are reviewed by an administrator before you can sign in.'));
  const patFields = h('div', { class: 'form cols', hidden: role !== 'patient' }, h('label', null, 'Date of birth', dob), h('label', null, 'Sex', sex));
  const applyRole = () => { staffFields.hidden = role === 'patient'; patFields.hidden = role !== 'patient'; specLabel.hidden = role !== 'doctor'; wardLabel.hidden = role !== 'nurse'; specialty.required = role === 'doctor'; license.required = role !== 'patient'; };
  const LABELS = { patient: '🧑 Patient', doctor: '🩺 Doctor', nurse: '💉 Nurse' };
  const seg = h('div', { class: 'seg three', role: 'group', 'aria-label': 'Account type' }, ['patient', 'doctor', 'nurse'].map((r) => { const b = h('button', { type: 'button', 'aria-pressed': String(r === role), onclick: () => { role = r; seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); applyRole(); } }, LABELS[r]); return b; }));
  applyRole();
  const err = h('div', { class: 'error', role: 'alert' }), okMsg = h('div', { class: 'banner green', role: 'status', hidden: true });
  const btn = h('button', { class: 'btn', type: 'submit' }, mode === 'login' ? 'Sign in' : 'Create account');
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try {
      if (mode === 'login') { const r = await api('/auth/login', { method: 'POST', body: { email: email.value, password: pw.value } }); store.token = r.token; store.user = r.user; start(); return; }
      const body = { role, email: email.value, password: pw.value, name: name.value, ...(role === 'patient' ? { dob: dob.value || undefined, sex: sex.value || undefined } : { specialty: role === 'doctor' ? specialty.value : undefined, license_no: license.value, ward: role === 'nurse' ? ward.value : undefined, phone: phone.value || undefined }) };
      const r = await api('/auth/register', { method: 'POST', body });
      if (r.pending) { form.hidden = true; seg.hidden = true; okMsg.hidden = false; okMsg.replaceChildren(h('h2', null, 'Application received'), h('p', null, r.message)); return; }
      store.token = r.token; store.user = r.user; start();
    } catch (er) { err.textContent = er.message; } finally { btn.disabled = false; }
  } },
  mode === 'register' ? h('label', null, 'Full name', name) : null, h('label', null, 'Email', email), h('label', null, mode === 'register' ? 'Password (min 8 characters)' : 'Password', pw),
  mode === 'register' ? [patFields, staffFields] : null, err, btn);
  const fill = (e, p) => { email.value = e; pw.value = p; };
  api('/health').then((hh) => { if (hh.demo && mode === 'login') $('auth').querySelector('.quick').append(...[['Patient', 'demo@medassist.app', 'Demo1234!'], ['Doctor', 'doctor@medassist.app', 'Doctor1234!'], ['Nurse', 'nurse@medassist.app', 'Nurse1234!'], ['Admin', 'admin@medassist.app', 'Admin1234!']].map(([l, e, p]) => h('button', { type: 'button', class: 'btn ghost small', onclick: () => fill(e, p) }, `Demo ${l}`))); }).catch(() => {});
  $('auth').replaceChildren(h('div', { class: 'card auth-card' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, '+'), 'MedAssist'), h('p', { class: 'sub' }, mode === 'login' ? 'Sign in to your account' : 'Create your account – choose your role'), mode === 'register' ? seg : null, okMsg, form,
    h('p', { class: 'small muted', style: 'text-align:center;margin-bottom:0' }, mode === 'login' ? ['New here? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); showAuth('register'); } }, 'Create an account')] : ['Have an account? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); showAuth('login'); } }, 'Sign in')]),
    mode === 'login' ? h('p', { class: 'small muted', style: 'text-align:center;margin:6px 0 0' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); showForgot(); } }, 'Forgot password?')) : null,
    mode === 'login' ? h('div', { class: 'quick' }) : null));
  (mode === 'login' ? email : name).focus?.();
}

function authCard(title, ...kids) {
  $('shell').hidden = true; $('auth').hidden = false;
  $('auth').replaceChildren(h('div', { class: 'card auth-card' }, h('div', { class: 'brand' }, h('span', { class: 'logo' }, '+'), 'MedAssist'), h('p', { class: 'sub' }, title), ...kids));
}
function showForgot() {
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const msg = h('div', { class: 'small', role: 'status' });
  authCard('Reset your password', h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); try { const r = await api('/auth/forgot', { method: 'POST', body: { email: email.value } }); msg.textContent = r.message; } catch (er) { msg.textContent = er.message; } } },
    h('label', null, 'Email', email), h('button', { class: 'btn', type: 'submit' }, 'Send reset link'), msg),
  h('p', { class: 'small', style: 'text-align:center' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); showAuth(); } }, 'Back to sign in')));
}
function showReset(token) {
  const pw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  const err = h('div', { class: 'error', role: 'alert' });
  authCard('Choose a new password', h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; try { await api('/auth/reset', { method: 'POST', body: { token, password: pw.value } }); toast('Password updated – please sign in'); location.hash = ''; showAuth(); } catch (er) { err.textContent = er.message; } } },
    h('label', null, 'New password (min 8 characters)', pw), err, h('button', { class: 'btn', type: 'submit' }, 'Update password')));
}

// ---------- shell + router ----------
function buildNav() {
  $('nav').replaceChildren(...routesFor().filter((r) => !r[4]).map(([id, icon, label]) => h('a', { href: `#/${id}`, 'data-id': id }, h('span', { 'aria-hidden': 'true' }, icon), label)));
}

async function renderLive() {
  if (!store.token) return;
  const id = (location.hash.match(/^#\/(\w+)/) || [])[1] || 'dashboard';
  const route = routesFor().find((r) => r[0] === id) || routesFor()[0];
  document.querySelectorAll('#nav a').forEach((a) => { if (a.dataset.id === route[0]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('pageTitle').textContent = route[2]; document.title = `${route[2]} · MedAssist`;
  $('sidebar').classList.remove('open');
  const view = $('view');
  view.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
  try { await route[3](view); } catch (e) { view.replaceChildren(h('div', { class: 'card error' }, e.message)); }
  view.focus({ preventScroll: true });
}

// ---------- reminders ----------
const shown = new Set();
let timer = null;
async function pollReminders() {
  if (!store.token || (store.user && store.user.role !== 'patient')) return;
  try {
    const r = await api('/reminders/due?now=' + localNow());
    for (const m of r.medications) {
      const key = `m${m.med_id}${m.scheduled_for}`; if (shown.has(key)) continue; shown.add(key);
      toast(`💊 Time to take ${m.name} ${m.dose || ''} (${m.time})`);
      if ('Notification' in window && Notification.permission === 'granted') new Notification('Medication reminder', { body: `${m.name} ${m.dose || ''} — ${m.time}` });
    }
    for (const a of r.appointments) {
      const key = `a${a.id}`; if (shown.has(key)) continue; shown.add(key);
      toast(`📅 Upcoming appointment with ${a.doctor} at ${a.starts_at.replace('T', ' ')}`);
      if ('Notification' in window && Notification.permission === 'granted') new Notification('Appointment reminder', { body: `${a.doctor} — ${a.starts_at.replace('T', ' ')}` });
    }
  } catch { /* offline or signed out */ }
}

async function start() {
  $('auth').hidden = true; $('shell').hidden = false;
  if (!store.user) { try { store.user = (await api('/me')).user; } catch { return logout(); } }
  // keep server-side reminders in the user's own time zone
  try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && store.user.tz !== tz) { store.user = (await api('/me', { method: 'PUT', body: { tz } })).user; } } catch { /* non-critical */ }
  buildNav();
  { const t = document.querySelector('.brand .role-tag'); if (t) t.remove(); if (store.user.role !== 'patient') document.querySelector('.brand').append(h('span', { class: 'role-tag' }, store.user.role)); }
  api('/health').then((x) => { $('aiBadge').textContent = x.ai.startsWith('claude') ? '🤖 AI: Claude' : '🤖 Offline rule engine'; }).catch(() => {});
  if ('Notification' in window && Notification.permission === 'default') setTimeout(() => Notification.requestPermission().catch(() => {}), 4000);
  clearInterval(timer); timer = setInterval(pollReminders, 30000); setTimeout(pollReminders, 1500);
  renderLive();
}

window.addEventListener('hashchange', () => { if (!/^#\/reset/.test(location.hash)) renderLive(); });
$('logoutBtn').addEventListener('click', logout);
$('menuBtn').addEventListener('click', () => { const o = $('sidebar').classList.toggle('open'); $('menuBtn').setAttribute('aria-expanded', o); });
$('emergencyBtn').addEventListener('click', () => {
  const d = $('dlg');
  d.replaceChildren(h('h2', { style: 'color:var(--red);font-size:1.3rem' }, '🚨 Emergency'), h('p', null, 'If someone is unconscious, not breathing, has chest pain, stroke signs, severe bleeding, or you are thinking of harming yourself, call your local emergency number now.'),
    h('ul', null, h('li', null, h('strong', null, 'Ethiopia: '), 'ambulance 907'), h('li', null, h('strong', null, 'EU / most of the world: '), '112'), h('li', null, h('strong', null, 'US / Canada: '), '911'), h('li', null, h('strong', null, 'UK: '), '999')),
    h('p', { class: 'small muted' }, 'MedAssist cannot contact emergency services for you.'), h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Close')));
  d.showModal();
});

const resetMatch = location.hash.match(/^#\/reset\?token=([a-f0-9]+)/);
if (resetMatch) showReset(resetMatch[1]); else if (store.token) start(); else showAuth();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => {});
