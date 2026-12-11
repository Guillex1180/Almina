// Prueba local SIN Postgres real: usa pg-mem (solo dev, no se despliega).
// Uso: SHOW_OTP_ON_SCREEN=true node test-local.js
// Arranca el servidor con la BD en memoria y prueba login/OTP/API del portal.
const { newDb } = require('pg-mem');
const db = newDb();
db.public.registerFunction({ name: 'current_setting', args: ['text'], returns: 'text', implementation: () => '' });
const pgMem = db.adapters.createPg();
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...args) { if (req === 'pg') return pgMem; return origLoad.call(this, req, ...args); };

process.env.JWT_SECRET = 'test-secret';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.SHOW_OTP_ON_SCREEN = 'true'; // modo pruebas: el OTP viene en la respuesta
const TEST_PASSWORD = require('crypto').randomBytes(12).toString('base64') + 'A1!';
process.env.RESIDENT_PASSWORD = TEST_PASSWORD; // generada aleatoria en cada ejecución, nunca va al repo
process.env.PORT = '3102';

require('./server/index.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await sleep(1500);
  const base = 'http://localhost:3102';
  const j = async (p, o = {}) => { const r = await fetch(base + p, { headers: { 'Content-Type': 'application/json', ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}) }, method: o.method || 'GET', body: o.body ? JSON.stringify(o.body) : undefined }); const d = await r.json().catch(() => ({})); return { status: r.status, d }; };
  const results = [];
  const check = (name, ok, extra = '') => { results.push([ok ? 'OK  ' : 'FALLO', name, extra]); console.log(`${ok ? 'OK  ' : 'FALLO'} ${name} ${extra}`); };
  try {
    let r = await j('/api/health'); check('health', r.status === 200 && r.d.ok && r.d.service === 'portal-residente-almina');
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'residente.402@almina.com', password: 'mala' } }); check('login rechaza contraseña mala', r.status === 401);
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'residente.402@almina.com', password: TEST_PASSWORD } }); check('login correcto pide OTP', r.status === 200 && r.d.otp_required, `delivery=${r.d.delivery}`);
    check('OTP en pantalla en modo pruebas', !!r.d.test_code && /^\d{6}$/.test(r.d.test_code));
    const otp = r.d.test_code;
    r = await j('/api/auth/verify', { method: 'POST', body: { email: 'residente.402@almina.com', code: '000000' } }); check('OTP incorrecto rechazado', r.status === 401);
    r = await j('/api/auth/verify', { method: 'POST', body: { email: 'residente.402@almina.com', code: otp } }); check('OTP correcto crea sesión JWT', r.status === 200 && !!r.d.token, r.d.email || '');
    const token = r.d.token;
    r = await j('/api/auth/me', { token }); check('sesión ligada a unidad 402', r.status === 200 && r.d.unit_id === 1, `unit_id=${r.d.unit_id}`);
    r = await j('/api/dashboard', { token }); check('dashboard: cuota mensual $4,620', r.status === 200 && r.d.monthly_fee === 4620, `monthly_fee=${r.d.monthly_fee}`);
    check('dashboard: adeudo $1,500 (extraordinaria pendiente)', r.d.adeudo === 1500, `adeudo=${r.d.adeudo}`);
    check('dashboard: cargos y pagos listados', r.d.charges.length === 2 && r.d.payments.length === 1, `cargos=${r.d.charges.length} pagos=${r.d.payments.length}`);
    check('dashboard: clave SPEI enmascarada', r.d.payments[0].spei_key.includes('••••'));
    r = await j('/api/reservations', { method: 'POST', token, body: { amenity: 'Alberca', date: '2026-12-20', block: '09:00-11:00' } }); check('reserva bloqueada por adeudo', r.status === 400, r.d.error || '');
    r = await j('/api/payments', { method: 'POST', token, body: { amount: 1500, spei_key: '004999888777666555', proof_name: 'comprobante.pdf' } }); check('comprobante SPEI enviado', r.status === 200 && !!r.d.id, `id=${r.d.id}`);
    // Simular conciliación: el cargo extraordinario queda pagado y se libera la reserva.
    const pool = require('./server/db').pool;
    await pool.query("UPDATE charges SET status='Pagada' WHERE unit_id=1 AND kind='extraordinaria'");
    r = await j('/api/dashboard', { token }); check('adeudo en 0 tras pagar', r.d.adeudo === 0 && r.d.al_corriente === true, `adeudo=${r.d.adeudo}`);
    r = await j('/api/reservations', { method: 'POST', token, body: { amenity: 'Alberca', date: '2026-12-20', block: '09:00-11:00' } }); check('reserva creada sin adeudo', r.status === 200 && !!r.d.id, `id=${r.d.id}`);
    r = await j('/api/reservations', { method: 'POST', token, body: { amenity: 'Alberca', date: '2026-12-20', block: '09:00-11:00' } }); check('reserva duplicada rechazada (choque)', r.status === 400);
    r = await j('/api/passes', { method: 'POST', token, body: { visitor_name: 'Prueba Visitante', type: 'Visita', valid_from: '2026-12-11', valid_to: '2026-12-12' } }); check('pase creado con código ALM-', r.status === 200 && /^ALM-/.test(r.d.code), r.d.code || '');
    r = await j('/api/passes', { token }); check('lista de pases de mi unidad', r.status === 200 && r.d.length >= 2, `n=${r.d.length}`);
    r = await j('/api/announcements', { token }); check('comunicados', r.status === 200 && r.d.length >= 1, `n=${r.d.length}`);
    r = await j('/api/incidents', { method: 'POST', token, body: { title: 'Prueba de incidencia', category: 'Mantenimiento', description: 'Prueba local' } }); check('incidencia reportada', r.status === 200 && !!r.d.id);
    r = await j('/api/incidents', { token }); check('incidencias listadas', r.status === 200 && r.d.some(i => i.title === 'Prueba de incidencia'));
    r = await j('/api/profile', { token }); check('perfil: Torre A 402 con residentes y vehículos', r.status === 200 && r.d.tower === 'A' && r.d.unit === '402' && r.d.residents.length >= 1 && r.d.vehicles.length >= 1, `residentes=${r.d.residents.length}`);
    check('perfil: PII enmascarada', r.d.owner_email.includes('•••'));
    r = await j('/', {}); check('frontend servido', r.status === 200);
    const fails = results.filter(x => x[0] === 'FALLO').length;
    console.log(fails === 0 ? '\nTODAS LAS PRUEBAS PASARON' : `\n${fails} PRUEBAS FALLARON`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error('Error en pruebas:', e); process.exit(1); }
})();
