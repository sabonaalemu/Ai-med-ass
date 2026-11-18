'use strict';
// Pluggable mailer: SMTP (implicit TLS or plain), JSON webhook, or console/outbox fallback.
const net = require('net');
const tls = require('tls');

const outbox = []; // last messages (dev / tests)
const cfg = () => ({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 465, secure: process.env.SMTP_SECURE !== '0',
  user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: process.env.MAIL_FROM || 'MedAssist <no-reply@medassist.local>',
  webhook: process.env.MAIL_WEBHOOK_URL,
});

function smtpSend({ host, port, secure, user, pass, from }, to, subject, text) {
  return new Promise((resolve, reject) => {
    const sock = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    let buf = '', step = 0, done = false;
    const email = (from.match(/<([^>]+)>/) || [null, from])[1];
    const clean = (x) => String(x).replace(/[\r\n]+/g, ' ');
    const msg = [`From: ${clean(from)}`, `To: ${clean(to)}`, `Subject: ${clean(subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text.replace(/^\./gm, '..')].join('\r\n');
    const cmds = [null, `EHLO medassist`];
    if (user) cmds.push('AUTH LOGIN', Buffer.from(user).toString('base64'), Buffer.from(pass || '').toString('base64'));
    cmds.push(`MAIL FROM:<${email}>`, `RCPT TO:<${clean(to)}>`, 'DATA', msg + '\r\n.', 'QUIT');
    const fail = (e) => { if (!done) { done = true; sock.destroy(); reject(e); } };
    sock.setTimeout(15000, () => fail(new Error('SMTP timeout')));
    sock.on('error', fail);
    sock.on('data', (d) => {
      buf += d.toString();
      while (/\r?\n/.test(buf)) {
        const line = buf.slice(0, buf.search(/\r?\n/)); buf = buf.slice(buf.search(/\r?\n/)).replace(/^\r?\n/, '');
        if (/^\d{3}-/.test(line)) continue; // multi-line reply continues
        const code = Number(line.slice(0, 3));
        if (code >= 400) return fail(new Error('SMTP: ' + line));
        step++;
        if (step >= cmds.length) { if (!done) { done = true; sock.end(); resolve(); } return; }
        sock.write(cmds[step] + '\r\n');
      }
    });
  });
}

async function send(to, subject, text) {
  const c = cfg();
  outbox.push({ to, subject, text, at: new Date().toISOString() });
  if (outbox.length > 50) outbox.shift();
  try {
    if (c.host) await smtpSend(c, to, subject, text);
    else if (c.webhook) {
      const r = await fetch(c.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: c.from, to, subject, text }), signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('webhook ' + r.status);
    } else console.log(`[mail:console] to=${to} subject="${subject}"\n${text}\n`);
    return true;
  } catch (e) { console.error('mail failed:', e.message); return false; }
}

module.exports = { send, outbox };
