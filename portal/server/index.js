// Portal de Residente — Conjunto Residencial Almina
// Node.js + Express + PostgreSQL. Un solo servicio: API + frontend estático.
// Comparte la MISMA base de datos que el Panel Administrativo (almina-db):
// lee unidades, cargos, pagos, pases, reservas, comunicados e incidencias
// del esquema del panel. Solo añade la tabla `residents` (auth de residentes).
// Variables de entorno: DATABASE_URL, JWT_SECRET, ENCRYPTION_KEY (la misma
// que el panel, para descifrar la PII), RESIDENT_EMAIL / RESIDENT_PASSWORD,
// SHOW_OTP_ON_SCREEN=true solo para pruebas (muestra el OTP en pantalla).
const express = require('express');
const path = require('path');
const jwt = require('jsonwebtoken');
const { pool, migrate, audit } = require('./db');
const { encrypt, decrypt, mask, hashPassword, verifyPassword, otpCode, hashOtp } = require('./crypto');
const { seedAll, RESIDENT_EMAIL, MONTH } = require('./seed');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (!process.env.JWT_SECRET) console.warn('[SECURITY] JWT_SECRET no configurado: usa un secreto real en Render.');
const SESSION_MINUTES = 30;
const AMENITIES = ['Cancha de Pádel', 'Salón de Eventos', 'Salón de Adultos', 'Salón de Jóvenes', 'Gym/Gimnasio', 'Alberca'];
const BLOCKS = ['09:00-11:00', '12:00-14:00', '16:00-18:00', '18:00-20:00'];

function ip(req) { return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim(); }
function signToken(email, unitId) { return jwt.sign({ email, unit_id: unitId, jti: Math.random().toString(36).slice(2) }, JWT_SECRET, { expiresIn: `${SESSION_MINUTES}m` }); }

// Auth del residente: resuelve su unidad desde la tabla residents.
async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sesión requerida' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const { rows } = await pool.query('SELECT * FROM residents WHERE email=$1', [payload.email]);
    if (!rows[0]) return res.status(401).json({ error: 'Sesión expirada' });
    req.residentEmail = rows[0].email;
    req.unitId = rows[0].unit_id;
    next();
  } catch { return res.status(401).json({ error: 'Sesión expirada' }); }
}

// Descifrado defensivo: si la llave no coincide (o el valor no es válido),
// decrypt devuelve '' y se muestra el valor enmascarado/placeholder.
function safeJson(enc) {
  try { const v = JSON.parse(decrypt(enc) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function safeText(enc) { const v = decrypt(enc); return v || ''; }

// ---------- Salud ----------
app.get('/api/health', (req, res) => res.json({ ok: true, service: 'portal-residente-almina', time: new Date().toISOString() }));

// ---------- Auth: login -> OTP -> JWT ----------
app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const { rows } = await pool.query('SELECT * FROM residents WHERE email=$1', [email]);
  const resident = rows[0];
  if (resident && resident.locked_until && new Date(resident.locked_until) > new Date()) {
    return res.status(429).json({ error: `Cuenta bloqueada temporalmente. Intenta de nuevo después de las ${new Date(resident.locked_until).toLocaleTimeString('es-MX')}.` });
  }
  const ok = resident && verifyPassword(password, resident.password_salt, resident.password_hash);
  if (!ok) {
    if (resident) {
      const fails = resident.failed_attempts + 1;
      const lock = fails >= 5 ? `, locked_until=NOW() + INTERVAL '15 minutes'` : '';
      await pool.query(`UPDATE residents SET failed_attempts=$2 ${lock} WHERE email=$1`, [email, fails]);
      if (fails >= 5) await audit(email, ip(req), 'resident_login_bloqueo', `Bloqueo temporal tras ${fails} intentos fallidos`);
    }
    await audit(email, ip(req), 'resident_login_fallido', 'Intento de inicio de sesión fallido (residente)');
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }
  await pool.query('UPDATE residents SET failed_attempts=0, locked_until=NULL WHERE email=$1', [email]);
  const code = otpCode();
  await pool.query('DELETE FROM otp_challenges WHERE admin_email=$1', [email]);
  await pool.query('INSERT INTO otp_challenges (admin_email, code_hash, expires_at) VALUES ($1,$2,NOW() + INTERVAL \'5 minutes\')', [email, hashOtp(code)]);
  console.log(`[OTP] Código de verificación para ${email} (válido 5 min): ${code}`);
  await audit(email, ip(req), 'resident_login_otp_emitido', 'Se emitió reto OTP (residente)');
  // Modo pruebas: si SHOW_OTP_ON_SCREEN=true, el código se muestra en pantalla.
  // Apagar con SHOW_OTP_ON_SCREEN=false cuando ya no sea de pruebas.
  const showOtp = process.env.SHOW_OTP_ON_SCREEN === 'true';
  res.json({ otp_required: true, delivery: showOtp ? 'screen' : 'log', test_code: showOtp ? code : undefined, message: showOtp ? 'Código de pruebas mostrado en pantalla.' : 'Te enviamos un código OTP. Revisa los logs del servidor.' });
});

app.post('/api/auth/verify', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const code = String(req.body.code || '').trim();
  const { rows } = await pool.query('SELECT * FROM otp_challenges WHERE admin_email=$1 AND used=FALSE AND expires_at>NOW() ORDER BY id DESC LIMIT 1', [email]);
  const ch = rows[0];
  if (!ch || ch.code_hash !== hashOtp(code)) {
    await audit(email, ip(req), 'resident_otp_fallido', 'Código OTP incorrecto o vencido (residente)');
    return res.status(401).json({ error: 'Código OTP incorrecto o vencido.' });
  }
  await pool.query('UPDATE otp_challenges SET used=TRUE WHERE id=$1', [ch.id]);
  const r = await pool.query('SELECT unit_id FROM residents WHERE email=$1', [email]);
  await audit(email, ip(req), 'resident_login_exitoso', 'Inicio de sesión con 2FA completado (residente)');
  res.json({ token: signToken(email, r.rows[0]?.unit_id || null), email, expires_in_minutes: SESSION_MINUTES });
});

app.get('/api/auth/me', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT email, name, unit_id FROM residents WHERE email=$1', [req.residentEmail]);
  res.json(rows[0] || { email: req.residentEmail });
});
app.post('/api/auth/logout', auth, async (req, res) => { await audit(req.residentEmail, ip(req), 'resident_logout', 'Cierre de sesión (residente)'); res.json({ ok: true }); });

// ---------- Dashboard financiero de mi unidad ----------
app.get('/api/dashboard', auth, async (req, res) => {
  const u = await pool.query('SELECT * FROM units WHERE id=$1', [req.unitId]);
  const unit = u.rows[0];
  if (!unit) return res.status(404).json({ error: 'Unidad no encontrada' });
  const charges = await pool.query('SELECT * FROM charges WHERE unit_id=$1 ORDER BY created_at DESC', [req.unitId]);
  const payments = await pool.query('SELECT * FROM payments WHERE unit_id=$1 ORDER BY created_at DESC', [req.unitId]);
  const withSurcharge = charges.rows.map(c => ({ ...c, amount: Number(c.amount), total_con_recargo: c.status === 'Vencida' ? Number((Number(c.amount) * 1.05).toFixed(2)) : Number(c.amount) }));
  const adeudo = withSurcharge.filter(c => c.status === 'Pendiente' || c.status === 'Vencida')
    .reduce((s, c) => s + c.total_con_recargo, 0);
  const ownerName = safeText(unit.owner_name);
  res.json({
    unit: { tower: unit.tower, unit: unit.unit, status: unit.status, owner_name: ownerName ? mask(ownerName, 'name') : '—' },
    monthly_fee: MONTH,
    adeudo: Number(adeudo.toFixed(2)),
    al_corriente: adeudo === 0,
    charges: withSurcharge,
    payments: payments.rows.map(p => ({ ...p, amount: Number(p.amount), spei_key: p.spei_key ? mask(decrypt(p.spei_key), 'spei') : null })),
  });
});

// Subir comprobante SPEI (nombre del archivo + clave de rastreo; queda En revisión).
app.post('/api/payments', auth, async (req, res) => {
  const b = req.body;
  if (!b.amount || Number(b.amount) <= 0) return res.status(400).json({ error: 'Monto inválido.' });
  const r = await pool.query(`INSERT INTO payments (charge_id, unit_id, amount, method, spei_key, proof_name, status) VALUES ($1,$2,$3,'SPEI',$4,$5,'En revisión') RETURNING id`,
    [b.charge_id || null, req.unitId, b.amount, b.spei_key ? encrypt(b.spei_key) : null, b.proof_name || null]);
  await audit(req.residentEmail, ip(req), 'resident_spei_subido', `Comprobante SPEI $${b.amount} (unidad ${req.unitId})`);
  res.json({ id: r.rows[0].id });
});

// ---------- Pases QR (solo mi unidad) ----------
app.get('/api/passes', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM passes WHERE unit_id=$1 ORDER BY created_at DESC', [req.unitId]);
  res.json(rows.map(p => ({ ...p, visitor_name: mask(decrypt(p.visitor_name), 'name') })));
});
app.post('/api/passes', auth, async (req, res) => {
  const b = req.body;
  if (!b.visitor_name) return res.status(400).json({ error: 'Falta el nombre del visitante.' });
  const code = 'ALM-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  const r = await pool.query(`INSERT INTO passes (code, visitor_name, type, unit_id, valid_from, valid_to, status) VALUES ($1,$2,$3,$4,$5,$6,'Activo') RETURNING id`,
    [code, encrypt(b.visitor_name), b.type || 'Visita', req.unitId, b.valid_from || new Date().toISOString().slice(0, 10), b.valid_to || b.valid_from || new Date().toISOString().slice(0, 10)]);
  await audit(req.residentEmail, ip(req), 'resident_pase_creado', `Pase ${code} (unidad ${req.unitId})`);
  res.json({ id: r.rows[0].id, code });
});

// ---------- Reservas de amenidades (solo mi unidad) ----------
app.get('/api/reservations', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM reservations WHERE unit_id=$1 ORDER BY date DESC, block', [req.unitId]);
  res.json({ amenities: AMENITIES, blocks: BLOCKS, reservations: rows });
});
app.post('/api/reservations', auth, async (req, res) => {
  const b = req.body;
  if (!AMENITIES.includes(b.amenity)) return res.status(400).json({ error: 'Amenidad no válida.' });
  const adeudo = await pool.query(`SELECT COUNT(*)::int AS n FROM charges WHERE unit_id=$1 AND status IN ('Pendiente','Vencida')`, [req.unitId]);
  if (adeudo.rows[0].n > 0) return res.status(400).json({ error: 'Tienes adeudos pendientes: la reserva queda bloqueada hasta ponerte al corriente.' });
  const choque = await pool.query(`SELECT COUNT(*)::int AS n FROM reservations WHERE amenity=$1 AND date=$2 AND block=$3 AND status IN ('Pendiente','Aprobada')`, [b.amenity, b.date, b.block]);
  if (choque.rows[0].n > 0) return res.status(400).json({ error: 'Ese bloque ya está reservado en esa amenidad.' });
  const r = await pool.query(`INSERT INTO reservations (amenity, unit_id, date, block, status) VALUES ($1,$2,$3,$4,'Pendiente') RETURNING id`, [b.amenity, req.unitId, b.date, b.block]);
  await audit(req.residentEmail, ip(req), 'resident_reserva_creada', `Reserva ${b.amenity} ${b.date} ${b.block}`);
  res.json({ id: r.rows[0].id });
});

// ---------- Comunicados ----------
app.get('/api/announcements', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM announcements ORDER BY pinned DESC, publish_at DESC');
  res.json(rows);
});

// ---------- Incidencias (solo mi unidad) ----------
app.get('/api/incidents', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM incidents WHERE unit_id=$1 OR unit_id IS NULL ORDER BY created_at DESC', [req.unitId]);
  res.json(rows.map(r => ({ ...r, description: safeText(r.description) })));
});
app.post('/api/incidents', auth, async (req, res) => {
  if (!req.body.title) return res.status(400).json({ error: 'Falta el título de la incidencia.' });
  const r = await pool.query(`INSERT INTO incidents (title, category, description, status, unit_id) VALUES ($1,$2,$3,'Abierta',$4) RETURNING id`,
    [req.body.title, req.body.category || 'Áreas comunes', encrypt(req.body.description || ''), req.unitId]);
  await audit(req.residentEmail, ip(req), 'resident_incidencia', `Incidencia id ${r.rows[0].id} (unidad ${req.unitId})`);
  res.json({ id: r.rows[0].id });
});

// ---------- Perfil de mi unidad ----------
app.get('/api/profile', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM units WHERE id=$1', [req.unitId]);
  const unit = rows[0];
  if (!unit) return res.status(404).json({ error: 'Unidad no encontrada' });
  const ownerName = safeText(unit.owner_name);
  const ownerEmail = safeText(unit.owner_email);
  const ownerPhone = safeText(unit.owner_phone);
  res.json({
    tower: unit.tower, unit: unit.unit, type: unit.type, status: unit.status,
    owner_name: ownerName ? mask(ownerName, 'name') : '—',
    owner_email: ownerEmail ? mask(ownerEmail, 'email') : '—',
    owner_phone: ownerPhone ? mask(ownerPhone, 'phone') : '—',
    residents: safeJson(unit.residents),
    emergency_contacts: safeJson(unit.emergency_contacts),
    vehicles: safeJson(unit.vehicles).map(v => ({ ...v, plate: v.plate ? mask(v.plate, 'plate') : v.plate })),
  });
});

// ---------- Frontend (SPA) ----------
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Error interno del servidor' }); });

(async () => {
  try {
    await migrate();
    await seedAll();
    app.listen(PORT, '0.0.0.0', () => console.log(`Portal Residente Almina escuchando en puerto ${PORT}`));
  } catch (e) { console.error('Error al arrancar:', e); process.exit(1); }
})();
