// Small DOM + API helpers. All user data is inserted as text nodes (no innerHTML) to prevent XSS.
export const store = {
  get token() { try { return localStorage.getItem('ma_token'); } catch { return null; } },
  set token(t) { try { t ? localStorage.setItem('ma_token', t) : localStorage.removeItem('ma_token'); } catch { /* storage blocked */ } },
  user: null,
};

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'for') el.setAttribute('for', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) return c.forEach(add);
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(store.token ? { authorization: 'Bearer ' + store.token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && store.token) window.dispatchEvent(new Event('ma:logout'));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function toast(msg, isErr = false) {
  const t = h('div', { class: 'toast' + (isErr ? ' err' : ''), role: 'status' }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), isErr ? 6000 : 4000);
}

const pad = (n) => String(n).padStart(2, '0');
export const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const localDate = () => localNow().slice(0, 10);
export const fmtDT = (s) => { if (!s) return ''; const d = new Date(s.length === 16 ? s : s); return isNaN(d) ? s : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
export const fmtD = (s) => { const d = new Date(s); return isNaN(d) ? s : d.toLocaleDateString([], { dateStyle: 'medium' }); };
export const fmtApptTime = (s) => { const d = new Date(s + ':00'); return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

// minimal markdown: **bold**, line breaks, bullets – built as DOM nodes
export function md(text) {
  const frag = document.createDocumentFragment();
  String(text).split('\n').forEach((line, i) => {
    if (i) frag.append(document.createElement('br'));
    line.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) frag.append(h('strong', null, part.slice(2, -2)));
      else if (part) frag.append(part);
    });
  });
  return frag;
}

export const LEVEL_COLOR = { ok: 'green', watch: 'amber', high: 'orange', critical: 'red', 'self-care': 'green', doctor: 'blue', urgent: 'orange', emergency: 'red' };

export function download(filename, text, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  document.body.append(a); a.click(); a.remove();
}

export function modal(content) {
  const d = document.getElementById('dlg');
  d.replaceChildren(content, h('div', { class: 'row', style: 'margin-top:16px;justify-content:flex-end' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Close')));
  d.showModal();
}

// ---- SVG line chart (series: [{data:[{t,v}], cls}]) ----
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };
export function lineChart(series, { w = 360, hgt = 130, unit = '' } = {}) {
  const pts = series.flatMap((x) => x.data.map((p) => p.v)).filter((v) => v != null);
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'chart', role: 'img', 'aria-label': 'Trend chart' });
  if (!pts.length) return svg;
  let min = Math.min(...pts), max = Math.max(...pts);
  if (min === max) { min -= 1; max += 1; }
  const nonNeg = min >= 0; const padv = (max - min) * 0.12; min -= padv; max += padv; if (nonNeg) min = Math.max(0, min);
  const L = 34, R = 8, T = 10, B = 20;
  const X = (i, n) => L + (n <= 1 ? (w - L - R) / 2 : (i * (w - L - R)) / (n - 1));
  const Y = (v) => T + (1 - (v - min) / (max - min)) * (hgt - T - B);
  [0, 0.5, 1].forEach((f) => {
    const y = T + f * (hgt - T - B);
    svg.append(s('line', { x1: L, x2: w - R, y1: y, y2: y, class: 'grid' }), s('text', { x: L - 4, y: y + 3, 'text-anchor': 'end' }, String(Math.round((max - f * (max - min)) * 10) / 10)));
  });
  series.forEach((ser, si) => {
    const n = ser.data.length;
    const d = ser.data.map((p, i) => `${i ? 'L' : 'M'}${X(i, n).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    if (si === 0 && n > 1) svg.append(s('path', { d: `${d}L${X(n - 1, n).toFixed(1)},${hgt - B}L${X(0, n).toFixed(1)},${hgt - B}Z`, class: 'ar' }));
    svg.append(s('path', { d, class: `ln ${si ? 'l2' : 'l1'}` }));
    const last = ser.data[n - 1];
    if (last) svg.append(s('circle', { cx: X(n - 1, n), cy: Y(last.v), r: 3.5, class: 'dot' }));
  });
  const first = series[0].data[0], last = series[0].data[series[0].data.length - 1];
  const dl = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  svg.append(s('text', { x: L, y: hgt - 4 }, dl(first.t)), s('text', { x: w - R, y: hgt - 4, 'text-anchor': 'end' }, dl(last.t)));
  return svg;
}
