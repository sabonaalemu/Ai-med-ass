'use strict';
const { db } = require('../db');
function audit(userId, action, detail, ip) {
  try { db.prepare('INSERT INTO audit_log (user_id,action,detail,ip) VALUES (?,?,?,?)').run(userId || null, action, detail ? String(detail).slice(0, 300) : null, ip ? String(ip).slice(0, 64) : null); } catch (e) { console.error('audit failed', e.message); }
}
module.exports = { audit };
