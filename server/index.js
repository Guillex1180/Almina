// Panel Administrativo de Condominios — Conjunto Residencial Almina
// Node.js + Express + PostgreSQL. Un solo servicio: API + frontend estático.
// Variables de entorno: DATABASE_URL (Railway), JWT_SECRET, ENCRYPTION_KEY,
// ADMIN_EMAIL / ADMIN_PASSWORD, ADMIN1_EMAIL / ADMIN1_PASSWORD.
const express = require('express');
const path = require('path');
const jwt = require('jsonwebtoken');
const { pool, migrate, audit } = require('./db');
const { encrypt, decrypt, mask, hashPassword, verifyPassword, otpCode, hashOtp } = require('./crypto');
const { seedAdmins, seedData } = require('./seed');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (!process.env.JWT_SECRET) console.warn('[SECURITY] JWT_SECRET no configurado: usa un secreto real en Railway.');
const SESSION_MINUTES = 30;

function ip(req) { return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim(); }
function signToken(email) { return jwt.sign({ email, jti: Math.random().toString(36).slice(2) }, JWT_SECRET, { expiresIn: `${SESSION_MINUTES}m` }); }
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sesión requerida' });
  try { req.adminEmail = jwt.verify(token, JWT_SECRET).email; next(); }
  catch { return res.status(401).json({ error: 'Sesión expirada' }); }
}
const dec = (row, fields) => { const o = { ...row }; for (const f of fields) if (o[f]) o[f] = decrypt(o[f]); return o; };

// ---------- Salud ----------
app.get('/api/health', (req, res) => res.json({ ok: true, service: 'panel-administrativo-almina', time: new Date().toISOString() }));

// ---------- Auth: login -> OTP -> JWT ----------
app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const { rows } = await pool.query('SELECT * FROM admins WHERE email=$1', [email]);
  const admin = rows[0];
  if (admin && admin.locked_until && new Date(admin.locked_until) > new Date()) {
    return res.status(429).json({ error: `Cuenta bloqueada temporalmente. Intenta de nuevo después de las ${new Date(admin.locked_until).toLocaleTimeString('es-MX')}.` });
  }
  const ok = admin && verifyPassword(password, admin.password_salt, admin.password_hash);
  if (!ok) {
    if (admin) {
      const fails = admin.failed_attempts + 1;
      const lock = fails >= 5 ? `, locked_until=NOW() + INTERVAL '15 minutes'` : '';
      await pool.query(`UPDATE admins SET failed_attempts=$2 ${lock} WHERE email=$1`, [email, fails]);
      if (fails >= 5) await audit(email, ip(req), 'login_bloqueo', `Bloqueo temporal tras ${fails} intentos fallidos`);
    }
    await audit(email, ip(req), 'login_fallido', 'Intento de inicio de sesión fallido');
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }
  await pool.query('UPDATE admins SET failed_attempts=0, locked_until=NULL WHERE email=$1', [email]);
  const code = otpCode();
  await pool.query('DELETE FROM otp_challenges WHERE admin_email=$1', [email]);
  await pool.query('INSERT INTO otp_challenges (admin_email, code_hash, expires_at) VALUES ($1,$2,NOW() + INTERVAL \'5 minutes\')', [email, hashOtp(code)]);
  // Sin SMTP configurado, el código se escribe en los logs del servidor (privados en Railway).
  console.log(`[OTP] Código de verificación para ${email} (válido 5 min): ${code}`);
  await audit(email, ip(req), 'login_otp_emitido', 'Se emitió reto OTP');
  // Modo pruebas: si SHOW_OTP_ON_SCREEN=true, el código se muestra en pantalla
  // (como en la versión de pruebas). Quítalo poniendo SHOW_OTP_ON_SCREEN=false.
  const showOtp = process.env.SHOW_OTP_ON_SCREEN === 'true';
  res.json({ otp_required: true, delivery: showOtp ? 'screen' : 'log', test_code: showOtp ? code : undefined, message: showOtp ? 'Código de pruebas mostrado en pantalla.' : 'Te enviamos un código OTP. Si no tienes SMTP configurado, revisa los logs del servidor en Railway.' });
});

app.post('/api/auth/verify', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const code = String(req.body.code || '').trim();
  const { rows } = await pool.query('SELECT * FROM otp_challenges WHERE admin_email=$1 AND used=FALSE AND expires_at>NOW() ORDER BY id DESC LIMIT 1', [email]);
  const ch = rows[0];
  if (!ch || ch.code_hash !== hashOtp(code)) {
    await audit(email, ip(req), 'otp_fallido', 'Código OTP incorrecto o vencido');
    return res.status(401).json({ error: 'Código OTP incorrecto o vencido.' });
  }
  await pool.query('UPDATE otp_challenges SET used=TRUE WHERE id=$1', [ch.id]);
  await audit(email, ip(req), 'login_exitoso', 'Inicio de sesión con 2FA completado');
  res.json({ token: signToken(email), email, expires_in_minutes: SESSION_MINUTES });
});

app.get('/api/auth/me', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT email, name FROM admins WHERE email=$1', [req.adminEmail]);
  res.json(rows[0] || { email: req.adminEmail });
});
app.post('/api/auth/logout', auth, async (req, res) => { await audit(req.adminEmail, ip(req), 'logout', 'Cierre de sesión'); res.json({ ok: true }); });

// ---------- Dashboard ----------
app.get('/api/dashboard', auth, async (req, res) => {
  const q = async (s, p = []) => (await pool.query(s, p)).rows[0];
  const month = await q(`SELECT COALESCE(SUM(amount),0)::float AS total FROM payments WHERE status='Aprobado' AND date_trunc('month', created_at)=date_trunc('month', NOW())`);
  const caja = await q(`SELECT COALESCE(SUM(amount),0)::float AS total FROM payments WHERE status='Aprobado'`);
  const adeudos = await q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::float AS total FROM charges WHERE status IN ('Pendiente','Vencida')`);
  const visitas = await q(`SELECT COUNT(*)::int AS n FROM passes WHERE status='Activo'`);
  const inc = await q(`SELECT COUNT(*)::int AS n FROM incidents WHERE status!='Resuelta'`);
  const units = await q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='Moroso')::int AS morosos FROM units`);
  const recent = await pool.query(`SELECT action, admin_email, created_at FROM audit_log ORDER BY id DESC LIMIT 8`);
  res.json({ cobranza_mes: month.total, saldo_caja: caja.total, adeudos: adeudos.n, adeudos_total: adeudos.total, visitas_activas: visitas.n, incidencias_abiertas: inc.n, unidades: units.total, morosos: units.morosos, actividad: recent.rows });
});

// ---------- Padrón ----------
app.get('/api/units', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM units ORDER BY tower, unit');
  const out = rows.map(r => {
    const d = dec(r, ['owner_name', 'owner_email', 'owner_phone']);
    return { ...d, owner_name: mask(d.owner_name, 'name'), owner_email: mask(d.owner_email, 'email'), owner_phone: mask(d.owner_phone, 'phone') };
  });
  const charges = await pool.query(`SELECT unit_id, COALESCE(SUM(amount),0)::float AS adeudo FROM charges WHERE status IN ('Pendiente','Vencida') GROUP BY unit_id`);
  const map = Object.fromEntries(charges.rows.map(c => [c.unit_id, c.adeudo]));
  res.json(out.map(u => ({ ...u, adeudo: map[u.id] || 0 })));
});
app.post('/api/units/:id/reveal', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM units WHERE id=$1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Unidad no encontrada' });
  const d = dec(rows[0], ['owner_name', 'owner_email', 'owner_phone', 'ine', 'residents', 'emergency_contacts', 'vehicles']);
  await audit(req.adminEmail, ip(req), 'reveal_pii', `Reveló datos de unidad ${d.tower} ${d.unit} (${req.body.field || 'todos'})`);
  res.json({ ...d, residents: JSON.parse(d.residents || '[]'), emergency_contacts: JSON.parse(d.emergency_contacts || '[]'), vehicles: JSON.parse(d.vehicles || '[]') });
});
app.post('/api/units', auth, async (req, res) => {
  const b = req.body;
  const r = await pool.query(`INSERT INTO units (tower, unit, type, status, indiviso, owner_name, owner_email, owner_phone, residents, emergency_contacts, vehicles)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [b.tower, b.unit, b.type || 'Propietario', b.status || 'Al corriente', b.indiviso || 0,
     encrypt(b.owner_name || ''), encrypt(b.owner_email || ''), encrypt(b.owner_phone || ''),
     encrypt(JSON.stringify(b.residents || [])), encrypt(JSON.stringify(b.emergency_contacts || [])), encrypt(JSON.stringify(b.vehicles || []))]);
  await audit(req.adminEmail, ip(req), 'unit_creada', `Unidad ${b.tower} ${b.unit}`);
  res.json({ id: r.rows[0].id });
});
app.put('/api/units/:id', auth, async (req, res) => {
  const b = req.body;
  await pool.query(`UPDATE units SET type=$2, status=$3, indiviso=$4, owner_name=$5, owner_email=$6, owner_phone=$7 WHERE id=$1`,
    [req.params.id, b.type, b.status, b.indiviso, encrypt(b.owner_name || ''), encrypt(b.owner_email || ''), encrypt(b.owner_phone || '')]);
  await audit(req.adminEmail, ip(req), 'unit_actualizada', `Unidad id ${req.params.id}`);
  res.json({ ok: true });
});
app.delete('/api/units/:id', auth, async (req, res) => {
  await pool.query('DELETE FROM units WHERE id=$1', [req.params.id]);
  await audit(req.adminEmail, ip(req), 'unit_eliminada', `Unidad id ${req.params.id}`);
  res.json({ ok: true });
});

// ---------- Finanzas ----------
app.get('/api/finances', auth, async (req, res) => {
  const charges = await pool.query(`SELECT c.*, u.tower, u.unit FROM charges c JOIN units u ON u.id=c.unit_id ORDER BY c.created_at DESC`);
  const payments = await pool.query(`SELECT p.*, u.tower, u.unit FROM payments p JOIN units u ON u.id=p.unit_id ORDER BY p.created_at DESC`);
  const withSurcharge = charges.rows.map(c => ({ ...c, amount: Number(c.amount), total_con_recargo: c.status === 'Vencida' ? Number((Number(c.amount) * 1.05).toFixed(2)) : Number(c.amount) }));
  res.json({ charges: withSurcharge, payments: payments.rows.map(p => ({ ...p, amount: Number(p.amount), spei_key: p.spei_key ? mask(decrypt(p.spei_key), 'spei') : null })) });
});
app.post('/api/charges', auth, async (req, res) => {
  const b = req.body;
  const r = await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,$2,$3,$4,$5,'Pendiente') RETURNING id`,
    [b.unit_id, b.concept, b.kind || 'ordinaria', b.amount, b.due_date || null]);
  await audit(req.adminEmail, ip(req), 'cargo_creado', `${b.concept} $${b.amount}`);
  res.json({ id: r.rows[0].id });
});
app.post('/api/payments', auth, async (req, res) => {
  const b = req.body;
  const r = await pool.query(`INSERT INTO payments (charge_id, unit_id, amount, method, spei_key, proof_name, status) VALUES ($1,$2,$3,$4,$5,$6,'En revisión') RETURNING id`,
    [b.charge_id || null, b.unit_id, b.amount, b.method || 'SPEI', b.spei_key ? encrypt(b.spei_key) : null, b.proof_name || null]);
  res.json({ id: r.rows[0].id });
});
app.post('/api/payments/:id/review', auth, async (req, res) => {
  const approve = req.body.approve === true;
  const { rows } = await pool.query('SELECT * FROM payments WHERE id=$1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Comprobante no encontrado' });
  await pool.query(`UPDATE payments SET status=$2 WHERE id=$1`, [req.params.id, approve ? 'Aprobado' : 'Rechazado']);
  if (approve && rows[0].charge_id) await pool.query(`UPDATE charges SET status='Pagada' WHERE id=$1`, [rows[0].charge_id]);
  await audit(req.adminEmail, ip(req), approve ? 'spei_aprobado' : 'spei_rechazado', `Comprobante id ${req.params.id}`);
  res.json({ ok: true });
});
app.post('/api/payments/:id/reveal-spei', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT spei_key FROM payments WHERE id=$1', [req.params.id]);
  if (!rows[0]?.spei_key) return res.json({ spei_key: null });
  await audit(req.adminEmail, ip(req), 'reveal_spei', `Reveló clave SPEI del comprobante ${req.params.id}`);
  res.json({ spei_key: decrypt(rows[0].spei_key) });
});

// ---------- Accesos / caseta ----------
app.get('/api/access', auth, async (req, res) => {
  const passes = await pool.query(`SELECT p.*, u.tower, u.unit FROM passes p LEFT JOIN units u ON u.id=p.unit_id ORDER BY p.created_at DESC`);
  const log = await pool.query(`SELECT * FROM access_log ORDER BY created_at DESC LIMIT 50`);
  const pkgs = await pool.query(`SELECT pk.*, u.tower, u.unit FROM packages pk LEFT JOIN units u ON u.id=pk.unit_id ORDER BY pk.received_at DESC`);
  res.json({
    passes: passes.rows.map(p => ({ ...p, visitor_name: mask(decrypt(p.visitor_name), 'name') })),
    log: log.rows.map(l => ({ ...l, visitor_name: mask(decrypt(l.visitor_name), 'name') })),
    packages: pkgs.rows.map(p => ({ ...p, tracking: mask(decrypt(p.tracking), 'spei') })),
  });
});
app.post('/api/passes', auth, async (req, res) => {
  const b = req.body;
  const code = 'ALM-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  const r = await pool.query(`INSERT INTO passes (code, visitor_name, type, unit_id, valid_from, valid_to, status) VALUES ($1,$2,$3,$4,$5,$6,'Activo') RETURNING id`,
    [code, encrypt(b.visitor_name || ''), b.type || 'Visita', b.unit_id, b.valid_from || new Date().toISOString().slice(0, 10), b.valid_to || new Date().toISOString().slice(0, 10)]);
  await audit(req.adminEmail, ip(req), 'pase_creado', `Pase ${code}`);
  res.json({ id: r.rows[0].id, code });
});
app.post('/api/passes/:id/access', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM passes WHERE id=$1', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Pase no encontrado' });
  const event = req.body.event === 'Salió' ? 'Salió' : 'Dentro';
  await pool.query(`INSERT INTO access_log (pass_id, visitor_name, event_type) VALUES ($1,$2,$3)`, [req.params.id, rows[0].visitor_name, event]);
  if (event === 'Salió') await pool.query(`UPDATE passes SET status='Usado' WHERE id=$1`, [req.params.id]);
  await audit(req.adminEmail, ip(req), 'acceso_registrado', `Pase ${rows[0].code}: ${event}`);
  res.json({ ok: true });
});
app.post('/api/packages', auth, async (req, res) => {
  const r = await pool.query(`INSERT INTO packages (unit_id, tracking, status) VALUES ($1,$2,'En caseta') RETURNING id`, [req.body.unit_id, encrypt(req.body.tracking || '')]);
  res.json({ id: r.rows[0].id });
});
app.post('/api/packages/:id/deliver', auth, async (req, res) => {
  await pool.query(`UPDATE packages SET status='Entregado', delivered_at=NOW() WHERE id=$1`, [req.params.id]);
  res.json({ ok: true });
});

// ---------- Reservas ----------
const AMENITIES = ['Cancha de Pádel', 'Salón de Eventos', 'Salón de Adultos', 'Salón de Jóvenes', 'Gym/Gimnasio', 'Alberca'];
app.get('/api/reservations', auth, async (req, res) => {
  const { rows } = await pool.query(`SELECT r.*, u.tower, u.unit FROM reservations r LEFT JOIN units u ON u.id=r.unit_id ORDER BY r.date DESC, r.block`);
  res.json({ amenities: AMENITIES, reservations: rows });
});
app.post('/api/reservations', auth, async (req, res) => {
  const b = req.body;
  const adeudo = await pool.query(`SELECT COUNT(*)::int AS n FROM charges WHERE unit_id=$1 AND status IN ('Pendiente','Vencida')`, [b.unit_id]);
  if (adeudo.rows[0].n > 0) return res.status(400).json({ error: 'La unidad tiene adeudos: la reserva queda bloqueada por adeudo.' });
  const choque = await pool.query(`SELECT COUNT(*)::int AS n FROM reservations WHERE amenity=$1 AND date=$2 AND block=$3 AND status IN ('Pendiente','Aprobada')`, [b.amenity, b.date, b.block]);
  if (choque.rows[0].n > 0) return res.status(400).json({ error: 'Ese bloque ya está reservado en esa amenidad.' });
  const r = await pool.query(`INSERT INTO reservations (amenity, unit_id, date, block, status) VALUES ($1,$2,$3,$4,'Pendiente') RETURNING id`, [b.amenity, b.unit_id, b.date, b.block]);
  res.json({ id: r.rows[0].id });
});
app.put('/api/reservations/:id', auth, async (req, res) => {
  const b = req.body;
  if (b.status) await pool.query(`UPDATE reservations SET status=$2 WHERE id=$1`, [req.params.id, b.status]);
  if (b.date && b.block) await pool.query(`UPDATE reservations SET date=$2, block=$3, status='Pendiente' WHERE id=$1`, [req.params.id, b.date, b.block]);
  await audit(req.adminEmail, ip(req), 'reserva_actualizada', `Reserva id ${req.params.id}: ${b.status || 'reprogramada'}`);
  res.json({ ok: true });
});

// ---------- Incidencias y conducta ----------
app.get('/api/incidents', auth, async (req, res) => {
  const { rows } = await pool.query(`SELECT i.*, u.tower, u.unit FROM incidents i LEFT JOIN units u ON u.id=i.unit_id ORDER BY i.created_at DESC`);
  res.json(rows.map(r => ({ ...r, description: decrypt(r.description) })));
});
app.post('/api/incidents', auth, async (req, res) => {
  const r = await pool.query(`INSERT INTO incidents (title, category, description, status, unit_id) VALUES ($1,$2,$3,'Abierta',$4) RETURNING id`,
    [req.body.title, req.body.category || 'Áreas comunes', encrypt(req.body.description || ''), req.body.unit_id || null]);
  res.json({ id: r.rows[0].id });
});
app.put('/api/incidents/:id', auth, async (req, res) => {
  await pool.query(`UPDATE incidents SET status=$2 WHERE id=$1`, [req.params.id, req.body.status]);
  await audit(req.adminEmail, ip(req), 'incidencia_actualizada', `Incidencia id ${req.params.id}: ${req.body.status}`);
  res.json({ ok: true });
});
app.get('/api/conduct', auth, async (req, res) => {
  const reports = await pool.query(`SELECT c.*, u.tower, u.unit FROM conduct_reports c LEFT JOIN units u ON u.id=c.unit_id ORDER BY c.created_at DESC`);
  const ev = await pool.query('SELECT * FROM conduct_evidence ORDER BY created_at DESC');
  const counts = await pool.query(`SELECT unit_id, COUNT(*)::int AS n FROM conduct_reports GROUP BY unit_id`);
  const map = Object.fromEntries(counts.rows.map(c => [c.unit_id, c.n]));
  res.json({
    reports: reports.rows.map(r => ({ ...r, description: mask(decrypt(r.description), 'name'), reincidencia: map[r.unit_id] || 0 })),
    evidence: ev.rows.map(e => ({ ...e, note: mask(decrypt(e.note), 'name') })),
  });
});
app.post('/api/conduct', auth, async (req, res) => {
  const r = await pool.query(`INSERT INTO conduct_reports (unit_id, description, classification, status) VALUES ($1,$2,$3,'Abierto') RETURNING id`,
    [req.body.unit_id, encrypt(req.body.description || ''), req.body.classification || 'Leve']);
  await audit(req.adminEmail, ip(req), 'conducta_reporte', `Reporte de conducta id ${r.rows[0].id}`);
  res.json({ id: r.rows[0].id });
});
app.post('/api/conduct/:id/evidence', auth, async (req, res) => {
  const r = await pool.query(`INSERT INTO conduct_evidence (report_id, note, filename) VALUES ($1,$2,$3) RETURNING id`,
    [req.params.id, encrypt(req.body.note || ''), req.body.filename || null]);
  res.json({ id: r.rows[0].id });
});
app.put('/api/conduct/:id', auth, async (req, res) => {
  const b = req.body;
  await pool.query(`UPDATE conduct_reports SET classification=COALESCE($2,classification), status=COALESCE($3,status) WHERE id=$1`, [req.params.id, b.classification || null, b.status || null]);
  if (b.classification === 'Multa aplicable' || b.status === 'Sancionado con multa') {
    const { rows } = await pool.query('SELECT unit_id FROM conduct_reports WHERE id=$1', [req.params.id]);
    if (rows[0]) await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Multa por conducta','multa',800,CURRENT_DATE + INTERVAL '15 days','Pendiente')`, [rows[0].unit_id]);
  }
  await audit(req.adminEmail, ip(req), 'conducta_actualizada', `Expediente id ${req.params.id}`);
  res.json({ ok: true });
});

// ---------- Noticias, encuestas, notificaciones ----------
app.get('/api/comms', auth, async (req, res) => {
  const ann = await pool.query('SELECT * FROM announcements ORDER BY pinned DESC, publish_at DESC');
  const polls = await pool.query('SELECT * FROM polls ORDER BY created_at DESC');
  res.json({ announcements: ann.rows, polls: polls.rows });
});
app.post('/api/announcements', auth, async (req, res) => {
  const r = await pool.query(`INSERT INTO announcements (title, body, urgency, publish_at, pinned) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [req.body.title, req.body.body, req.body.urgency || 'Informativa', req.body.publish_at || new Date().toISOString(), !!req.body.pinned]);
  res.json({ id: r.rows[0].id });
});
app.post('/api/polls', auth, async (req, res) => {
  const opts = (req.body.options || []).map(t => ({ text: t, votes: 0 }));
  const r = await pool.query(`INSERT INTO polls (question, options, status) VALUES ($1,$2,'Abierta') RETURNING id`, [req.body.question, JSON.stringify(opts)]);
  res.json({ id: r.rows[0].id });
});
app.post('/api/polls/:id/close', auth, async (req, res) => {
  await pool.query(`UPDATE polls SET status='Cerrada' WHERE id=$1`, [req.params.id]);
  res.json({ ok: true });
});
app.get('/api/notifications', auth, async (req, res) => {
  const { priority } = req.query;
  const { rows } = await pool.query(priority ? 'SELECT * FROM notifications WHERE priority=$1 ORDER BY created_at DESC' : 'SELECT * FROM notifications ORDER BY created_at DESC', priority ? [priority] : []);
  res.json(rows);
});
app.post('/api/notifications/:id/read', auth, async (req, res) => {
  await pool.query('UPDATE notifications SET is_read=TRUE WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
});

// ---------- Seguridad, auditoría, respaldo ----------
app.get('/api/security', auth, async (req, res) => {
  const admins = await pool.query('SELECT email, name, created_at FROM admins ORDER BY email');
  const settings = await pool.query('SELECT * FROM security_settings WHERE id=1');
  const auditRows = await pool.query('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100');
  res.json({ admins: admins.rows, settings: settings.rows[0], audit: auditRows.rows });
});
app.post('/api/security/change-password', auth, async (req, res) => {
  const { current, next } = req.body;
  if (!next || next.length < 10) return res.status(400).json({ error: 'La contraseña nueva debe tener al menos 10 caracteres.' });
  const { rows } = await pool.query('SELECT * FROM admins WHERE email=$1', [req.adminEmail]);
  if (!rows[0] || !verifyPassword(current, rows[0].password_salt, rows[0].password_hash)) return res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
  const { salt, hash } = hashPassword(next);
  await pool.query('UPDATE admins SET password_hash=$2, password_salt=$3 WHERE email=$1', [req.adminEmail, hash, salt]);
  await audit(req.adminEmail, ip(req), 'password_cambiada', 'Cambio de contraseña de la cuenta de sesión');
  res.json({ ok: true });
});
app.get('/api/security/backup', auth, async (req, res) => {
  const tables = ['units', 'charges', 'payments', 'passes', 'reservations', 'incidents', 'conduct_reports', 'announcements', 'notifications'];
  const out = { condominio: 'Conjunto Residencial Almina', generado: new Date().toISOString(), por: req.adminEmail, nota: 'La PII sigue cifrada con AES-256 en este respaldo.' };
  for (const t of tables) out[t] = (await pool.query(`SELECT * FROM ${t} ORDER BY id`)).rows;
  await audit(req.adminEmail, ip(req), 'respaldo_generado', 'Respaldo cifrado generado');
  res.setHeader('Content-Disposition', 'attachment; filename="respaldo-almina.json"');
  res.json(out);
});

// ---------- Frontend (SPA) ----------
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Error interno del servidor' }); });

(async () => {
  try {
    await migrate();
    await seedAdmins();
    await seedData();
    app.listen(PORT, '0.0.0.0', () => console.log(`Panel Almina escuchando en puerto ${PORT}`));
  } catch (e) { console.error('Error al arrancar:', e); process.exit(1); }
})();
