// Doctor & nurse screens + patient "care team" page.
import { h, api, toast, fmtDT, fmtD, fmtApptTime, LEVEL_COLOR, lineChart, localNow, store } from './ui.js';

const errT = (e) => toast(e.message, true);
const pidFromHash = () => Number(new URLSearchParams((location.hash.split('?')[1]) || '').get('id'));
const openPatient = (id) => { location.hash = `#/patient?id=${id}`; };
const dlg = () => document.getElementById('dlg');
const closeDlg = () => dlg().close();
const lvlChip = (l) => h('span', { class: `chip ${LEVEL_COLOR[l] || ''}` }, l === 'ok' ? 'stable' : l);
const prioChip = (p) => h('span', { class: `chip ${p === 'urgent' ? 'red' : p === 'high' ? 'orange' : ''}` }, p);
const utc = (s) => (s ? s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z') : s);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const tile = (label, value, sub, cls = '') => h('div', { class: `tile ${cls}` }, h('div', { class: 'lbl' }, label), h('div', { class: 'big' }, value), sub ? h('div', { class: 'small muted' }, sub) : null);
function openDialog(...kids) { const d = dlg(); d.replaceChildren(...kids, h('div', { class: 'row', style: 'margin-top:14px;justify-content:flex-end' }, h('button', { class: 'btn ghost', onclick: closeDlg }, 'Close'))); d.showModal(); }

// ---------- dashboard (doctor + nurse) ----------
export async function staffDashboard(view) {
  const d = await api('/staff/dashboard');
  const isDoc = d.role === 'doctor';
  const done = async (t) => { try { await api('/staff/tasks/' + t.id, { method: 'PUT', body: { status: 'done' } }); toast('Task completed ✔'); staffDashboard(view); } catch (e) { errT(e); } };
  view.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'row between' }, h('div', null, h('h2', { style: 'font-size:1.5rem' }, `${isDoc ? '' : ''}Hello, ${d.name.replace(/^(Dr\.|Nurse)\s+/, '')} 👋`), h('div', { class: 'muted' }, isDoc ? `${d.specialty || 'Doctor'} · clinical overview` : `Nursing${d.ward ? ' · ' + d.ward : ''} · ward overview`)),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { location.hash = '#/patients'; } }, 'My patients'), h('button', { class: 'btn ghost', onclick: () => { location.hash = '#/tasks'; } }, 'Tasks'))),
    d.stats.critical ? h('div', { class: 'banner red', role: 'alert' }, h('h2', null, `🚨 ${d.stats.critical} patient${d.stats.critical > 1 ? 's' : ''} with critical readings`), h('p', null, 'Review the alert list below now.')) : null,
    h('div', { class: 'grid g4' }, tile('Patients', d.stats.patients), tile('With alerts', d.stats.alerts, `${d.stats.critical} critical`, d.stats.critical ? 'critical' : d.stats.alerts ? 'watch' : 'ok'),
      isDoc ? tile("Today's visits", d.stats.todayAppointments) : null, tile('Open tasks', d.stats.openTasks)),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Patients needing attention'),
        d.alerting.length ? h('div', { class: 'list' }, d.alerting.map((p) => h('div', { class: 'item' },
          h('div', null, h('strong', null, p.name), ' ', h('span', { class: 'muted small' }, `${p.age ?? '?'}y`), h('div', { class: 'small' }, p.alerts.map((a) => `${a.label} ${a.value}${a.value2 ? '/' + a.value2 : ''}`).join(' · '))),
          h('div', { class: 'row' }, lvlChip(p.alertLevel), h('button', { class: 'btn small', onclick: () => openPatient(p.id) }, 'Open'))))) : h('div', { class: 'empty' }, 'No active alerts 🎉')),
      h('section', { class: 'card' }, h('h2', null, 'Open tasks'),
        d.tasks.length ? h('div', { class: 'list' }, d.tasks.map((t) => h('div', { class: 'item' },
          h('div', null, h('strong', null, t.title), h('div', { class: 'small muted' }, `${t.patient}${t.due_at ? ' · due ' + fmtApptTime(t.due_at) : ''}`)),
          h('div', { class: 'row' }, prioChip(t.priority), h('button', { class: 'btn ghost small', onclick: () => openPatient(t.patient_id) }, 'Chart'), h('button', { class: 'btn small', onclick: () => done(t) }, 'Done'))))) : h('div', { class: 'empty' }, 'Nothing pending.'))),
    isDoc ? h('section', { class: 'card' }, h('h2', null, "Today's appointments"),
      d.todayAppts.length ? h('div', { class: 'list' }, d.todayAppts.map((a) => h('div', { class: 'item' },
        h('div', null, h('strong', null, a.starts_at.slice(11)), ' · ', a.patient, a.reason ? h('div', { class: 'small muted' }, a.reason) : null),
        h('div', { class: 'row' }, h('span', { class: `chip ${a.status === 'completed' ? 'green' : a.status === 'no_show' ? 'red' : ''}` }, a.status.replace('_', ' ')), h('button', { class: 'btn ghost small', onclick: () => openPatient(a.patient_id) }, 'Open chart'))))) : h('div', { class: 'empty' }, 'No appointments today.')) : null));
}

// ---------- patient list ----------
export async function staffPatients(view, q = '') {
  const { patients } = await api('/staff/patients' + (q ? `?q=${encodeURIComponent(q)}` : ''));
  const isDoc = store.user.role === 'doctor';
  const search = h('input', { type: 'search', placeholder: 'Search by name or email…', value: q, 'aria-label': 'Search patients' });
  let t; search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => staffPatients(view, search.value).then(() => document.querySelector('#view input[type=search]')?.focus()), 300); });
  const email = h('input', { type: 'email', placeholder: 'patient@email.com', 'aria-label': 'Patient email' });
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('div', { class: 'row between' }, h('div', { style: 'flex:1;min-width:220px' }, search),
      isDoc ? h('form', { class: 'row', onsubmit: async (e) => { e.preventDefault(); try { const r = await api('/staff/patients/add', { method: 'POST', body: { email: email.value } }); toast(`${r.patient.name} added to your care team`); staffPatients(view); } catch (er) { errT(er); } } }, email, h('button', { class: 'btn', type: 'submit' }, 'Add patient')) : null)),
    h('section', { class: 'card' }, h('h2', null, `Patients (${patients.length})`),
      patients.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Patient', 'Conditions', 'Status', 'Last symptom check', ''].map((x) => h('th', null, x)))),
        h('tbody', null, patients.map((p) => h('tr', null,
          h('td', null, h('strong', null, p.name), h('div', { class: 'small muted' }, `${p.age ?? '?'}y · ${p.sex || '—'}`)),
          h('td', null, p.conditions.length ? p.conditions.map((c) => h('span', { class: 'chip', style: 'margin:0 4px 4px 0' }, c)) : h('span', { class: 'muted' }, '—'), p.allergies.length ? h('div', { class: 'small', style: 'color:var(--red)' }, '⚠ ' + p.allergies.join(', ')) : null),
          h('td', null, lvlChip(p.alertLevel), p.alerts[0] ? h('div', { class: 'small muted' }, `${p.alerts[0].label} ${p.alerts[0].value}${p.alerts[0].value2 ? '/' + p.alerts[0].value2 : ''}`) : null),
          h('td', null, p.lastCheck ? [h('span', { class: `badge ${LEVEL_COLOR[p.lastCheck.level] || ''}` }, p.lastCheck.label), h('div', { class: 'small muted' }, fmtD(utc(p.lastCheck.at)))] : h('span', { class: 'muted' }, '—')),
          h('td', null, h('button', { class: 'btn small', onclick: () => openPatient(p.id) }, 'Open chart'))))))) : h('div', { class: 'empty' }, q ? 'No matches.' : 'No patients yet. Patients appear here when they book with you or are added to your care team.'))));
}

// ---------- patient chart ----------
export async function staffPatient(view) {
  const id = pidFromHash();
  if (!id) { location.hash = '#/patients'; return; }
  const c = await api('/staff/patients/' + id);
  const me = c.me, isDoc = me.role === 'doctor';
  const p = c.patient;
  const reload = () => staffPatient(view);
  const act = (fn, msg) => async (e) => { e && e.preventDefault && e.preventDefault(); try { await fn(); if (msg) toast(msg); reload(); } catch (er) { errT(er); } };

  // vitals
  const vt = ['bp', 'glucose', 'heart_rate', 'spo2', 'weight', 'temperature'].filter((t) => c.metrics[t]);
  const vType = h('select', null, [['bp', 'Blood pressure'], ['glucose', 'Glucose'], ['heart_rate', 'Heart rate'], ['spo2', 'SpO₂'], ['temperature', 'Temperature'], ['weight', 'Weight']].map(([v, l]) => h('option', { value: v }, l)));
  const v1 = h('input', { type: 'number', step: 'any', required: true, placeholder: 'Systolic' }), v2 = h('input', { type: 'number', step: 'any', placeholder: 'Diastolic' });
  vType.addEventListener('change', () => { v2.hidden = vType.value !== 'bp'; v1.placeholder = vType.value === 'bp' ? 'Systolic' : 'Value'; });
  const vitalsForm = h('form', { class: 'form cols', onsubmit: async (e) => { e.preventDefault(); try { const r = await api(`/staff/patients/${id}/readings`, { method: 'POST', body: { type: vType.value, value: v1.value, value2: vType.value === 'bp' ? v2.value : undefined } }); const a = r.saved[0].assessment; toast(a.level === 'ok' ? 'Vitals saved – in range ✔' : `Saved – ${a.msg}`, a.level === 'critical'); reload(); } catch (er) { errT(er); } } },
    h('label', null, 'Record vitals', vType), h('label', null, ' ', v1), h('label', null, ' ', v2), h('button', { class: 'btn', type: 'submit' }, 'Save'));

  // prescribe (doctor)
  const rxName = h('input', { required: true, placeholder: 'Medication', maxlength: 120 }), rxDose = h('input', { placeholder: 'Dose e.g. 500 mg', maxlength: 60 }), rxTimes = h('input', { value: '08:00', placeholder: '08:00, 20:00' }), rxNotes = h('input', { placeholder: 'Instructions', maxlength: 500 });
  const prescribe = async (override) => {
    const r = await api(`/staff/patients/${id}/prescriptions`, { method: 'POST', body: { name: rxName.value, dose: rxDose.value, times: rxTimes.value, notes: rxNotes.value, override } }).catch((er) => { throw er; });
    return r;
  };
  const rxForm = h('form', { class: 'form cols', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/staff/patients/' + id + '/prescriptions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + store.token }, body: JSON.stringify({ name: rxName.value, dose: rxDose.value, times: rxTimes.value, notes: rxNotes.value }) });
      const j = await res.json();
      if (res.status === 409 && j.requires_override) {
        openDialog(h('h2', { style: 'color:var(--red)' }, '⚠ Safety check'), j.warnings.map((w) => h('p', null, w)), h('p', { class: 'small muted' }, 'Prescribing despite a warning is recorded in the audit log.'),
          h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: async () => { try { await prescribe(true); closeDlg(); toast('Prescribed (override logged)'); reload(); } catch (er) { errT(er); } } }, 'Prescribe anyway')));
        return;
      }
      if (!res.ok) throw new Error(j.error || 'Failed');
      toast('Prescription saved ✔'); reload();
    } catch (er) { errT(er); }
  } }, h('label', null, 'Medication', rxName), h('label', null, 'Dose', rxDose), h('label', null, 'Times', rxTimes), h('label', null, 'Instructions', rxNotes), h('button', { class: 'btn', type: 'submit' }, 'Prescribe'));

  // notes
  const kinds = isDoc ? [['progress', 'Progress note'], ['soap', 'SOAP note'], ['consult', 'Consult']] : [['nursing', 'Nursing note'], ['handover', 'Handover']];
  const nKind = h('select', null, kinds.map(([v, l]) => h('option', { value: v }, l)));
  const nBody = h('textarea', { required: true, minlength: 2, maxlength: 4000, placeholder: isDoc ? 'Subjective / Objective / Assessment / Plan…' : 'Observations, care given, patient response…' });
  const nShare = h('input', { type: 'checkbox', style: 'width:auto' });
  const noteForm = h('form', { class: 'form', onsubmit: act(() => api(`/staff/patients/${id}/notes`, { method: 'POST', body: { kind: nKind.value, body: nBody.value, shared: nShare.checked } }), 'Note saved') },
    h('div', { class: 'form cols' }, h('label', null, 'Type', nKind), h('label', { style: 'grid-template-columns:auto 1fr;align-items:center;gap:8px;padding-top:20px' }, nShare, 'Share with patient')), nBody, h('div', null, h('button', { class: 'btn', type: 'submit' }, 'Add note')));

  // tasks
  const teamStaff = c.team.filter((s) => s.id !== 0);
  const tTitle = h('input', { required: true, minlength: 2, maxlength: 200, placeholder: isDoc ? 'Order / task, e.g. Recheck BP in 1h' : 'Task' });
  const tPrio = h('select', null, ['normal', 'high', 'urgent'].map((x) => h('option', { value: x }, cap(x))));
  const tWho = h('select', null, h('option', { value: '' }, 'Anyone on the team'), teamStaff.map((s) => h('option', { value: s.id }, `${s.name} (${s.role})`)));
  const tDue = h('input', { type: 'datetime-local' });
  const taskForm = h('form', { class: 'form cols', onsubmit: act(() => api(`/staff/patients/${id}/tasks`, { method: 'POST', body: { title: tTitle.value, priority: tPrio.value, assigned_to: tWho.value || undefined, due_at: tDue.value || undefined } }), 'Task created') },
    h('label', null, 'Task', tTitle), h('label', null, 'Priority', tPrio), h('label', null, 'Assign to', tWho), h('label', null, 'Due', tDue), h('button', { class: 'btn', type: 'submit' }, 'Create'));

  // records
  const rType = h('select', null, ['condition', 'allergy', 'lab', 'immunization', 'procedure', 'visit', 'note'].map((x) => h('option', { value: x }, cap(x)))), rTitle = h('input', { required: true, maxlength: 200, placeholder: 'e.g. HbA1c' }), rDetail = h('input', { maxlength: 2000, placeholder: 'Result / details' });
  const recForm = h('form', { class: 'form cols', onsubmit: act(() => api(`/staff/patients/${id}/records`, { method: 'POST', body: { type: rType.value, title: rTitle.value, detail: rDetail.value } }), 'Record added') },
    h('label', null, 'Type', rType), h('label', null, 'Title', rTitle), h('label', null, 'Details', rDetail), h('button', { class: 'btn', type: 'submit' }, 'Add'));

  // care team
  const addWho = h('select', null, h('option', { value: '' }, 'Add staff…'));
  const teamCard = h('section', { class: 'card' }, h('h2', null, 'Care team'),
    h('div', { class: 'list' }, c.team.map((s) => h('div', { class: 'item' }, h('div', null, h('strong', null, s.name), h('div', { class: 'small muted' }, s.role === 'doctor' ? (s.specialty || 'Doctor') : `Nurse${s.ward ? ' · ' + s.ward : ''}`)),
      isDoc && s.id !== me.id ? h('button', { class: 'btn ghost small', onclick: act(() => api(`/staff/patients/${id}/team/${s.id}`, { method: 'DELETE' }), 'Removed') }, 'Remove') : null))),
    isDoc ? h('div', { class: 'row', style: 'margin-top:10px' }, addWho, h('button', { class: 'btn small', onclick: act(() => { if (!addWho.value) throw new Error('Choose a staff member'); return api(`/staff/patients/${id}/team`, { method: 'POST', body: { staff_id: Number(addWho.value) } }); }, 'Added to care team') }, 'Add')) : null);
  if (isDoc) api('/staff/colleagues').then(({ staff }) => addWho.append(...staff.filter((s) => !c.team.some((t) => t.id === s.id)).map((s) => h('option', { value: s.id }, `${s.name} (${s.role})`)))).catch(() => {});

  view.replaceChildren(h('div', { class: 'stack' },
    h('div', null, h('button', { class: 'btn ghost small', onclick: () => { location.hash = '#/patients'; } }, '← Patients')),
    h('section', { class: 'card' }, h('div', { class: 'row between' }, h('div', null, h('h2', { style: 'font-size:1.3rem;display:block' }, p.name), h('div', { class: 'muted' }, `${p.age ?? '?'} years · ${p.sex || '—'} · ${p.email}${p.phone ? ' · ' + p.phone : ''}`)),
      h('div', { class: 'row' }, p.height_cm ? h('span', { class: 'chip' }, `${p.height_cm} cm`) : null, p.weight_kg ? h('span', { class: 'chip' }, `${p.weight_kg} kg`) : null)),
      h('div', { class: 'row', style: 'margin-top:10px' }, p.conditions.map((x) => h('span', { class: 'chip blue' }, x)), p.allergies.map((x) => h('span', { class: 'chip red' }, '⚠ ' + x)), !p.conditions.length && !p.allergies.length ? h('span', { class: 'muted small' }, 'No conditions or allergies recorded') : null)),
    c.alerts.length ? h('div', { class: 'stack' }, c.alerts.slice(0, 3).map((a) => h('div', { class: `banner ${LEVEL_COLOR[a.level]}`, role: 'alert' }, h('h2', null, `${a.label}: ${a.value}${a.value2 ? '/' + a.value2 : ''}`), h('p', null, a.message)))) : null,
    h('section', { class: 'card' }, h('h2', null, 'Vitals'), vitalsForm,
      vt.length ? h('div', { class: 'grid g3', style: 'margin-top:14px' }, vt.map((t) => { const m = c.metrics[t]; const ser = [{ data: m.series.map((x) => ({ t: x.t, v: x.v })) }]; if (t === 'bp') ser.push({ data: m.series.map((x) => ({ t: x.t, v: x.v2 })) });
        return h('div', { class: `tile ${m.status.level}` }, h('div', { class: 'row between' }, h('div', { class: 'lbl' }, m.label), lvlChip(m.status.level)), h('div', { class: 'big' }, t === 'bp' ? `${m.latest.value}/${m.latest.value2}` : Math.round(m.latest.value * 10) / 10, h('span', { class: 'small muted' }, ' ' + m.unit)), h('div', { class: 'small muted' }, `${fmtDT(m.latest.at)} · ${m.latest.source.replace(/:\d+$/, '')}`), lineChart(ser, { w: 300, hgt: 100 })); })) : h('div', { class: 'empty' }, 'No readings yet.')),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Medications'), c.medications.length ? h('div', { class: 'list' }, c.medications.map((m) => h('div', { class: 'item' },
        h('div', null, h('strong', null, m.name), ' ', h('span', { class: 'muted' }, m.dose || ''), h('div', { class: 'small muted' }, `${m.times.join(' · ')}${m.prescriber ? ' · by ' + m.prescriber : ''}`)),
        h('div', { class: 'row' }, h('span', { class: `chip ${m.active ? 'green' : ''}` }, m.active ? 'active' : 'stopped'), isDoc ? h('button', { class: 'btn ghost small', onclick: act(() => api(`/staff/patients/${id}/prescriptions/${m.id}`, { method: 'PUT', body: { active: !m.active } })) }, m.active ? 'Stop' : 'Resume') : null)))) : h('div', { class: 'empty' }, 'No medications.'),
        isDoc ? h('div', { style: 'margin-top:12px' }, h('h3', { style: 'margin-bottom:8px' }, 'New prescription'), rxForm) : null),
      h('section', { class: 'card' }, h('h2', null, 'Notes'), noteForm,
        c.notes.length ? h('div', { class: 'list', style: 'margin-top:12px' }, c.notes.map((n) => h('div', null, h('div', { class: 'row between' }, h('span', null, h('strong', null, n.author), ' ', h('span', { class: 'chip' }, n.kind), n.shared ? h('span', { class: 'chip green', style: 'margin-left:4px' }, 'shared') : null), h('span', { class: 'small muted' }, fmtDT(utc(n.created_at)))), h('div', { style: 'white-space:pre-wrap;margin-top:4px' }, n.body)))) : h('div', { class: 'empty' }, 'No notes yet.'))),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Tasks & orders'), taskForm,
        c.tasks.length ? h('div', { class: 'list', style: 'margin-top:12px' }, c.tasks.map((t) => h('div', { class: 'item' }, h('div', null, h('strong', { style: t.status === 'done' ? 'text-decoration:line-through;opacity:.6' : '' }, t.title), h('div', { class: 'small muted' }, `${t.assignee ? '→ ' + t.assignee : 'unassigned'}${t.due_at ? ' · due ' + fmtApptTime(t.due_at) : ''}`)),
          h('div', { class: 'row' }, prioChip(t.priority), h('button', { class: 'btn ghost small', onclick: act(() => api('/staff/tasks/' + t.id, { method: 'PUT', body: { status: t.status === 'done' ? 'open' : 'done' } })) }, t.status === 'done' ? 'Reopen' : 'Done'))))) : null),
      h('section', { class: 'card' }, h('h2', null, 'Health record'), recForm,
        c.records.length ? h('div', { class: 'list', style: 'margin-top:12px' }, c.records.slice(0, 12).map((r) => h('div', null, h('span', { class: 'chip' }, r.type), ' ', h('strong', null, r.title), r.detail ? h('div', { class: 'small muted' }, r.detail) : null, h('div', { class: 'small muted' }, fmtD(r.date))))) : null)),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Recent symptom checks'), c.checks.length ? h('div', { class: 'list' }, c.checks.map((k) => h('div', { class: 'item' }, h('div', null, h('div', { class: 'small' }, (k.symptoms || []).join(', ').replace(/_/g, ' ')), h('div', { class: 'small muted' }, `${k.top ? 'Top match: ' + k.top + ' · ' : ''}${fmtDT(utc(k.created_at))}`)), h('span', { class: `badge ${LEVEL_COLOR[k.level] || ''}` }, k.label)))) : h('div', { class: 'empty' }, 'None.')),
      h('div', { class: 'stack' }, h('section', { class: 'card' }, h('h2', null, 'Appointments'), c.appointments.length ? h('div', { class: 'list' }, c.appointments.slice(0, 5).map((a) => h('div', { class: 'item' }, h('div', null, h('strong', null, a.doctor), h('div', { class: 'small muted' }, `${fmtApptTime(a.starts_at)}${a.reason ? ' · ' + a.reason : ''}`)), h('span', { class: `chip ${a.status === 'completed' ? 'green' : ''}` }, a.status.replace('_', ' '))))) : h('div', { class: 'empty' }, 'None.')), teamCard))));
}

// ---------- doctor appointments ----------
export async function staffAppointments(view) {
  const { appointments: list } = await api('/staff/appointments');
  const groups = {};
  list.forEach((a) => { (groups[a.starts_at.slice(0, 10)] ||= []).push(a); });
  const update = (a, status) => {
    const notes = h('textarea', { placeholder: 'Visit notes (optional)', maxlength: 2000 }, a.notes || '');
    openDialog(h('h2', null, status === 'completed' ? 'Complete visit' : 'Mark no-show'), h('p', { class: 'muted' }, `${a.patient} · ${fmtApptTime(a.starts_at)}`), notes,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', onclick: async () => { try { await api('/staff/appointments/' + a.id, { method: 'PUT', body: { status, notes: notes.value } }); closeDlg(); toast('Saved'); staffAppointments(view); } catch (e) { errT(e); } } }, 'Save')));
  };
  view.replaceChildren(h('div', { class: 'stack' }, Object.keys(groups).length ? Object.entries(groups).map(([day, items]) => h('section', { class: 'card' }, h('h2', null, new Date(day + 'T12:00:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })),
    h('div', { class: 'list' }, items.map((a) => h('div', { class: 'item' }, h('div', null, h('strong', null, a.starts_at.slice(11)), ' · ', a.patient, a.reason ? h('div', { class: 'small muted' }, a.reason) : null, a.notes ? h('div', { class: 'small' }, '📝 ' + a.notes) : null),
      h('div', { class: 'row' }, h('span', { class: `chip ${a.status === 'completed' ? 'green' : a.status === 'no_show' ? 'red' : a.status === 'cancelled' ? '' : 'blue'}` }, a.status.replace('_', ' ')), h('button', { class: 'btn ghost small', onclick: () => openPatient(a.patient_id) }, 'Chart'),
        a.status === 'booked' ? [h('button', { class: 'btn small', onclick: () => update(a, 'completed') }, 'Complete'), h('button', { class: 'btn ghost small', onclick: () => update(a, 'no_show') }, 'No-show')] : null)))))) : h('div', { class: 'card empty' }, 'No upcoming appointments.')));
}

// ---------- tasks ----------
export async function staffTasks(view, status = 'open') {
  const { tasks } = await api('/staff/tasks?status=' + status);
  view.replaceChildren(h('div', { class: 'stack' }, h('div', { class: 'tabs' }, [['open', 'Open'], ['done', 'Completed'], ['all', 'All']].map(([k, l]) => h('button', { class: 'toggle', 'aria-pressed': String(status === k), onclick: () => staffTasks(view, k) }, l))),
    h('section', { class: 'card' }, tasks.length ? h('div', { class: 'list' }, tasks.map((t) => h('div', { class: 'item' },
      h('div', null, h('strong', { style: t.status === 'done' ? 'text-decoration:line-through;opacity:.6' : '' }, t.title), h('div', { class: 'small muted' }, `${t.patient} · ${t.assignee ? '→ ' + t.assignee : 'unassigned'} · by ${t.creator}${t.due_at ? ' · due ' + fmtApptTime(t.due_at) : ''}`), t.detail ? h('div', { class: 'small' }, t.detail) : null),
      h('div', { class: 'row' }, prioChip(t.priority), h('button', { class: 'btn ghost small', onclick: () => openPatient(t.patient_id) }, 'Chart'),
        h('button', { class: 'btn small', onclick: async () => { try { await api('/staff/tasks/' + t.id, { method: 'PUT', body: { status: t.status === 'done' ? 'open' : 'done' } }); staffTasks(view, status); } catch (e) { errT(e); } } }, t.status === 'done' ? 'Reopen' : 'Done'))))) : h('div', { class: 'empty' }, 'No tasks here.'))));
}

// ---------- staff profile (doctor + nurse + admin) ----------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export async function staffProfile(view, onLogout) {
  const isAdmin = store.user.role === 'admin';
  const [{ profile: u, doctor }, { events }] = await Promise.all([isAdmin ? api('/me').then((r) => ({ profile: r.user, doctor: null })) : api('/staff/profile'), api('/audit')]);
  store.user = u;
  const name = h('input', { value: u.name, required: true, minlength: 2 }), phone = h('input', { value: u.phone || '', maxlength: 30 }), ward = h('input', { value: u.ward || '', maxlength: 80 });
  const days = new Set(doctor ? doctor.days : []);
  const dayBtns = doctor ? DAYS.map((d, i) => { const b = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(days.has(i)), onclick: () => { days.has(i) ? days.delete(i) : days.add(i); b.setAttribute('aria-pressed', String(days.has(i))); } }, d); return b; }) : [];
  const sh = h('input', { type: 'number', min: 0, max: 23, value: doctor ? doctor.start_hour : 9 }), eh = h('input', { type: 'number', min: 1, max: 24, value: doctor ? doctor.end_hour : 17 }), bio = h('textarea', { maxlength: 500 }, doctor ? doctor.bio || '' : '');
  const cur = h('input', { type: 'password', required: true, autocomplete: 'current-password' }), npw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Your profile', h('span', { class: 'role-tag' }, u.role)),
      h('form', { class: 'form cols', onsubmit: async (e) => { e.preventDefault(); try { if (name.value !== u.name) await api('/me', { method: 'PUT', body: { name: name.value } }); if (!isAdmin) await api('/staff/profile', { method: 'PUT', body: { phone: phone.value, ward: u.role === 'nurse' ? ward.value : undefined } }); toast('Profile saved'); } catch (er) { errT(er); } } },
        h('label', null, 'Name', name), h('label', null, 'Email', h('input', { value: u.email, disabled: true })), !isAdmin ? h('label', null, 'Phone', phone) : null,
        u.role === 'nurse' ? h('label', null, 'Ward / department', ward) : null, u.specialty ? h('label', null, 'Specialty', h('input', { value: u.specialty, disabled: true })) : null, u.license_no ? h('label', null, 'Licence no.', h('input', { value: u.license_no, disabled: true })) : null,
        h('button', { class: 'btn', type: 'submit' }, 'Save'))),
    doctor ? h('section', { class: 'card' }, h('h2', null, 'Availability (what patients can book)'), h('div', { class: 'stack' }, h('div', { class: 'chips' }, dayBtns),
      h('div', { class: 'form cols' }, h('label', null, 'Start hour (0–23)', sh), h('label', null, 'End hour (1–24)', eh)), h('label', null, 'Bio shown to patients', bio),
      h('div', null, h('button', { class: 'btn', onclick: async () => { try { await api('/staff/profile', { method: 'PUT', body: { days: [...days], start_hour: Number(sh.value), end_hour: Number(eh.value), bio: bio.value } }); toast('Availability saved ✔'); } catch (er) { errT(er); } } }, 'Save availability')))) : null,
    h('section', { class: 'card' }, h('h2', null, 'Change password'), h('form', { class: 'form cols', onsubmit: async (e) => { e.preventDefault(); try { await api('/me/password', { method: 'POST', body: { current: cur.value, password: npw.value } }); cur.value = npw.value = ''; toast('Password changed'); } catch (er) { errT(er); } } }, h('label', null, 'Current password', cur), h('label', null, 'New password', npw), h('button', { class: 'btn', type: 'submit' }, 'Update'))),
    h('section', { class: 'card' }, h('h2', null, 'Recent account activity'), events.length ? h('div', { class: 'list' }, events.slice(0, 8).map((x) => h('div', { class: 'item small' }, h('span', null, x.action.replace(/_/g, ' '), x.detail ? ` – ${x.detail}` : ''), h('span', { class: 'muted' }, fmtDT(utc(x.created_at)))))) : h('div', { class: 'empty' }, 'No activity.')),
    h('div', null, h('button', { class: 'btn ghost', onclick: onLogout }, 'Sign out'))));
}

// ---------- patient: care team & shared notes ----------
export async function careTeam(view) {
  const { team, notes, prescriptions } = await api('/care-team');
  view.replaceChildren(h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('h2', null, 'Your care team'), h('p', { class: 'small muted' }, 'These clinicians can view your health data. You can remove anyone at any time, and every view of your record is logged under Profile → recent activity.'),
      team.length ? h('div', { class: 'list' }, team.map((s) => h('div', { class: 'item' }, h('div', null, h('strong', null, s.name), h('div', { class: 'small muted' }, s.role === 'doctor' ? (s.specialty || 'Doctor') : `Nurse${s.ward ? ' · ' + s.ward : ''}`, s.phone ? ` · ${s.phone}` : '')),
        h('button', { class: 'btn ghost small', onclick: async () => { if (confirm(`Remove ${s.name} from your care team? They will lose access to your record.`)) { try { await api('/care-team/' + s.id, { method: 'DELETE' }); toast('Removed'); careTeam(view); } catch (e) { errT(e); } } } }, 'Remove')))) : h('div', { class: 'empty' }, 'No clinicians yet. Book an appointment to add a doctor.'),
      h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', onclick: () => { location.hash = '#/appointments'; } }, 'Book a doctor'))),
    h('div', { class: 'grid g2' },
      h('section', { class: 'card' }, h('h2', null, 'Notes shared with you'), notes.length ? h('div', { class: 'list' }, notes.map((n) => h('div', null, h('div', { class: 'row between' }, h('span', null, h('strong', null, n.author), ' ', h('span', { class: 'chip' }, n.kind)), h('span', { class: 'small muted' }, fmtDT(utc(n.created_at)))), h('div', { style: 'white-space:pre-wrap;margin-top:4px' }, n.body)))) : h('div', { class: 'empty' }, 'Nothing shared yet.')),
      h('section', { class: 'card' }, h('h2', null, 'Prescribed for you'), prescriptions.length ? h('div', { class: 'list' }, prescriptions.map((m) => h('div', { class: 'item' }, h('div', null, h('strong', null, m.name), ' ', h('span', { class: 'muted' }, m.dose || ''), h('div', { class: 'small muted' }, `${m.times.join(' · ')} · by ${m.prescriber}`)), h('span', { class: `chip ${m.active ? 'green' : ''}` }, m.active ? 'active' : 'stopped')))) : h('div', { class: 'empty' }, 'No prescriptions from your care team.')))));
}
