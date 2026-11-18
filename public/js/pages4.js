// Administrator console: overview, users & approvals, doctor directory, audit log.
import { h, api, toast, fmtDT, lineChart, LEVEL_COLOR, store } from './ui.js';

const errT = (e) => toast(e.message, true);
const utc = (s) => (s ? s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z') : s);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const dlg = () => document.getElementById('dlg');
const closeDlg = () => dlg().close();
function openDialog(...kids) { const d = dlg(); d.replaceChildren(...kids, h('div', { class: 'row', style: 'margin-top:14px;justify-content:flex-end' }, h('button', { class: 'btn ghost', onclick: closeDlg }, 'Close'))); d.showModal(); }
const tile = (label, value, sub, cls = '') => h('div', { class: `tile ${cls}` }, h('div', { class: 'lbl' }, label), h('div', { class: 'big' }, value), sub ? h('div', { class: 'small muted' }, sub) : null);
const statusChip = (s) => h('span', { class: `chip ${s === 'active' ? 'green' : s === 'pending' ? 'amber' : 'red'}` }, s);
const roleChip = (r) => h('span', { class: `chip ${r === 'admin' ? 'red' : r === 'doctor' ? 'blue' : r === 'nurse' ? 'green' : ''}` }, r);

async function setStatus(u, status, after) {
  try { await api('/admin/users/' + u.id, { method: 'PUT', body: { status } }); toast(`${u.name}: ${status}`); after(); } catch (e) { errT(e); }
}

// ---------- overview ----------
export async function adminOverview(view) {
  const s = await api('/admin/stats');
  const total = Object.values(s.triageLevels).reduce((a, b) => a + b, 0) || 1;
  const colors = { 'self-care': 'var(--green)', doctor: 'var(--blue)', urgent: 'var(--orange)', emergency: 'var(--red)' };
  view.replaceChildren(h('div', { class: 'stack' },
    h('div', null, h('h2', { style: 'font-size:1.5rem' }, 'Administration'), h('div', { class: 'muted' }, 'Platform overview and approvals')),
    s.pending.length ? h('section', { class: 'card', style: 'border-color:var(--amber)' }, h('h2', null, `Waiting for approval (${s.pending.length})`),
      h('div', { class: 'list' }, s.pending.map((u) => h('div', { class: 'item' },
        h('div', null, h('strong', null, u.name), ' ', roleChip(u.role), h('div', { class: 'small muted' }, `${u.email}${u.specialty ? ' · ' + u.specialty : ''}${u.ward ? ' · ' + u.ward : ''} · licence ${u.license_no || '—'}`)),
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => setStatus(u, 'active', () => adminOverview(view)) }, 'Approve'), h('button', { class: 'btn ghost small', onclick: () => { if (confirm(`Reject ${u.name}? The account will be suspended.`)) setStatus(u, 'suspended', () => adminOverview(view)); } }, 'Reject')))))) : null,
    h('div', { class: 'grid g4' }, tile('Patients', s.users.patient), tile('Doctors', s.users.doctor), tile('Nurses', s.users.nurse), tile('Admins', s.users.admin),
      tile('Pending', s.pending.length, null, s.pending.length ? 'watch' : 'ok'), tile('Suspended', s.suspended), tile('Open tasks', s.openTasks)),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'New sign-ups (14 days)'), lineChart([{ data: s.signups14d }], { w: 420, hgt: 130 })),
      h('section', { class: 'card' }, h('h2', null, 'Symptom checks (14 days)'), lineChart([{ data: s.checks14d }], { w: 420, hgt: 130 }))),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Triage outcomes (30 days)'), h('div', { class: 'stack', style: 'gap:10px' }, Object.entries(s.triageLevels).map(([k, n]) =>
        h('div', null, h('div', { class: 'row between small' }, h('span', null, k), h('span', { class: 'muted' }, n)), h('div', { style: 'height:10px;border-radius:99px;background:var(--surface2);overflow:hidden' }, h('div', { style: `height:100%;width:${Math.round((n / total) * 100)}%;background:${colors[k]}` })))))),
      h('section', { class: 'card' }, h('h2', null, 'Appointments'), h('div', { class: 'grid g4' }, tile('Booked', s.appointments.booked), tile('Completed', s.appointments.completed), tile('Cancelled', s.appointments.cancelled), tile('No-show', s.appointments.noShow)))),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Platform activity'), h('div', { class: 'list' }, [['Symptom checks', s.activity.symptomChecks], ['Chat messages', s.activity.chatMessages], ['Image analyses', s.activity.imageAnalyses], ['Health readings', s.activity.readings], ['Active medications', s.activity.medications]].map(([l, n]) => h('div', { class: 'item' }, h('span', null, l), h('strong', null, n))))),
      h('section', { class: 'card' }, h('h2', null, 'System'), h('div', { class: 'list' }, [['AI engine', s.system.ai], ['Email delivery', s.system.mail], ['Node.js', s.system.node], ['Uptime', `${s.system.uptimeMin} min`]].map(([l, n]) => h('div', { class: 'item' }, h('span', null, l), h('strong', null, n))))))));
}

// ---------- users ----------
export async function adminUsers(view, f = {}) {
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { users } = await api('/admin/users' + (qs ? '?' + qs : ''));
  const reload = (n = {}) => adminUsers(view, { ...f, ...n });
  const q = h('input', { type: 'search', placeholder: 'Search name or email…', value: f.q || '', 'aria-label': 'Search users' });
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => adminUsers(view, { ...f, q: q.value }).then(() => document.querySelector('#view input[type=search]')?.focus()), 300); });
  const sel = (key, opts) => h('select', { 'aria-label': key, onchange: (e) => reload({ [key]: e.target.value }) }, [['', `All ${key}s`], ...opts.map((o) => [o, cap(o)])].map(([v, l]) => h('option', { value: v, selected: (f[key] || '') === v }, l)));

  const createUser = () => {
    const r = h('select', null, ['patient', 'doctor', 'nurse', 'admin'].map((x) => h('option', { value: x }, cap(x))));
    const i = (ph, props) => h('input', { placeholder: ph, ...props });
    const name = i('Full name', { required: true }), email = i('Email', { type: 'email', required: true }), pw = i('Temporary password (min 8)', { type: 'password', required: true, minlength: 8 }), spec = i('Specialty (doctors)'), lic = i('Licence no.'), ward = i('Ward (nurses)');
    openDialog(h('h2', null, 'Create user'), h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); try { await api('/admin/users', { method: 'POST', body: { role: r.value, name: name.value, email: email.value, password: pw.value, specialty: spec.value, license_no: lic.value, ward: ward.value } }); closeDlg(); toast('User created'); reload(); } catch (er) { errT(er); } } },
      h('label', null, 'Role', r), name, email, pw, spec, lic, ward, h('button', { class: 'btn', type: 'submit' }, 'Create')));
  };

  const teamDialog = async (u) => {
    const { team } = await api('/admin/team?patient_id=' + u.id);
    const all = (await api('/admin/users?status=active')).users.filter((x) => x.role === 'doctor' || x.role === 'nurse');
    const pick = h('select', null, all.filter((s) => !team.some((m) => m.id === s.id)).map((s) => h('option', { value: s.id }, `${s.name} (${s.role})`)));
    openDialog(h('h2', null, `Care team – ${u.name}`), team.length ? h('div', { class: 'list' }, team.map((m) => h('div', { class: 'item' }, h('span', null, `${m.name} (${m.role})`), h('button', { class: 'btn ghost small', onclick: async () => { await api(`/admin/team?patient_id=${u.id}&staff_id=${m.id}`, { method: 'DELETE' }); closeDlg(); teamDialog(u); } }, 'Remove')))) : h('p', { class: 'muted' }, 'No staff assigned.'),
      h('div', { class: 'row', style: 'margin-top:10px' }, pick, h('button', { class: 'btn small', onclick: async () => { if (!pick.value) return; try { await api('/admin/team', { method: 'POST', body: { patient_id: u.id, staff_id: Number(pick.value) } }); closeDlg(); toast('Assigned'); teamDialog(u); } catch (e) { errT(e); } } }, 'Assign')));
  };

  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('div', { class: 'row between' }, h('div', { class: 'row', style: 'flex:1' }, h('div', { style: 'flex:1;min-width:200px' }, q), sel('role', ['patient', 'doctor', 'nurse', 'admin']), sel('status', ['active', 'pending', 'suspended'])), h('button', { class: 'btn', onclick: createUser }, '+ Create user'))),
    h('section', { class: 'card' }, h('h2', null, `Users (${users.length})`),
      users.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['User', 'Role', 'Status', 'Joined', 'Actions'].map((x) => h('th', null, x)))),
        h('tbody', null, users.map((u) => { const me = u.id === store.user.id; return h('tr', null,
          h('td', null, h('strong', null, u.name), h('div', { class: 'small muted' }, u.email), (u.specialty || u.ward || u.license_no) ? h('div', { class: 'small muted' }, [u.specialty, u.ward, u.license_no && `lic ${u.license_no}`].filter(Boolean).join(' · ')) : null),
          h('td', null, roleChip(u.role)), h('td', null, statusChip(u.status)), h('td', { class: 'small muted' }, fmtDT(utc(u.created_at))),
          h('td', null, h('div', { class: 'row' }, me ? h('span', { class: 'muted small' }, 'you') : [
            u.status === 'pending' ? h('button', { class: 'btn small', onclick: () => setStatus(u, 'active', reload) }, 'Approve') : null,
            u.status === 'active' ? h('button', { class: 'btn ghost small', onclick: () => setStatus(u, 'suspended', reload) }, 'Suspend') : null,
            u.status === 'suspended' ? h('button', { class: 'btn ghost small', onclick: () => setStatus(u, 'active', reload) }, 'Reactivate') : null,
            u.role === 'patient' ? h('button', { class: 'btn ghost small', onclick: () => teamDialog(u) }, 'Care team') : null,
            h('button', { class: 'btn ghost small', onclick: async () => { try { await api(`/admin/users/${u.id}/reset-password`, { method: 'POST' }); toast('Reset link emailed'); } catch (e) { errT(e); } } }, 'Reset pw'),
            h('button', { class: 'btn ghost small', onclick: async () => { const r = prompt(`Change role for ${u.name} (patient / doctor / nurse / admin):`, u.role); if (r && r !== u.role) { try { await api('/admin/users/' + u.id, { method: 'PUT', body: { role: r.trim().toLowerCase() } }); toast('Role updated'); reload(); } catch (e) { errT(e); } } } }, 'Role'),
            h('button', { class: 'btn ghost small', onclick: async () => { if (confirm(`Permanently delete ${u.name} and all their data?`)) { try { await api('/admin/users/' + u.id, { method: 'DELETE' }); toast('Deleted'); reload(); } catch (e) { errT(e); } } } }, 'Delete')]))); })))) : h('div', { class: 'empty' }, 'No users match.'))));
}

// ---------- doctor directory ----------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export async function adminDoctors(view) {
  const { doctors } = await api('/admin/doctors');
  const edit = (d) => {
    const days = new Set(d.days);
    const btns = DAYS.map((n, i) => { const b = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(days.has(i)), onclick: () => { days.has(i) ? days.delete(i) : days.add(i); b.setAttribute('aria-pressed', String(days.has(i))); } }, n); return b; });
    const sh = h('input', { type: 'number', min: 0, max: 23, value: d.start_hour }), eh = h('input', { type: 'number', min: 1, max: 24, value: d.end_hour }), spec = h('input', { value: d.specialty });
    openDialog(h('h2', null, d.name), h('div', { class: 'stack' }, h('label', null, 'Specialty', spec), h('div', { class: 'chips' }, btns), h('div', { class: 'form cols' }, h('label', null, 'Start hour', sh), h('label', null, 'End hour', eh)),
      h('button', { class: 'btn', onclick: async () => { try { await api('/admin/doctors/' + d.id, { method: 'PUT', body: { days: [...days], start_hour: Number(sh.value), end_hour: Number(eh.value), specialty: spec.value } }); closeDlg(); toast('Saved'); adminDoctors(view); } catch (e) { errT(e); } } }, 'Save')));
  };
  view.replaceChildren(h('section', { class: 'card' }, h('h2', null, `Doctor directory (${doctors.length})`), h('p', { class: 'small muted' }, 'Doctors with a login can also edit their own availability. Directory-only entries are managed here.'),
    h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Doctor', 'Specialty', 'Days', 'Hours', 'Account', ''].map((x) => h('th', null, x)))),
      h('tbody', null, doctors.map((d) => h('tr', null, h('td', null, h('strong', null, d.name)), h('td', null, d.specialty), h('td', null, d.days.map((i) => DAYS[i]).join(', ')), h('td', null, `${String(d.start_hour).padStart(2, '0')}:00–${String(d.end_hour).padStart(2, '0')}:00`),
        h('td', null, d.email ? [h('span', { class: 'small' }, d.email, ' '), statusChip(d.status)] : h('span', { class: 'muted small' }, 'directory only')), h('td', null, h('button', { class: 'btn ghost small', onclick: () => edit(d) }, 'Edit')))))))));
}

// ---------- audit ----------
export async function adminAudit(view, action = '') {
  const { events } = await api('/admin/audit?limit=150' + (action ? '&action=' + encodeURIComponent(action) : ''));
  const f = h('input', { type: 'search', placeholder: 'Filter by action, e.g. login, prescribed, admin_', value: action, 'aria-label': 'Filter audit log' });
  let t; f.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => adminAudit(view, f.value).then(() => document.querySelector('#view input[type=search]')?.focus()), 300); });
  view.replaceChildren(h('div', { class: 'stack' }, h('section', { class: 'card' }, f),
    h('section', { class: 'card' }, h('h2', null, 'Audit log'), events.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['When', 'Who', 'Action', 'Detail', 'IP'].map((x) => h('th', null, x)))),
      h('tbody', null, events.map((e) => h('tr', null, h('td', { class: 'small muted' }, fmtDT(utc(e.created_at))), h('td', null, e.name ? [e.name, ' ', roleChip(e.role)] : h('span', { class: 'muted' }, 'system / unknown')), h('td', null, h('code', null, e.action)), h('td', { class: 'small' }, e.detail || ''), h('td', { class: 'small muted' }, e.ip || ''))))))
      : h('div', { class: 'empty' }, 'No events.'))));
}
