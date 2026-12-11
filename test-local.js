// Prueba local SIN Postgres real: usa pg-mem (solo dev, no se despliega).
// Uso: node test-local.js   (arranca el servidor con la BD en memoria y prueba login/OTP/API)
const { newDb } = require('pg-mem');
const db = newDb();
db.public.registerFunction({ name: 'current_setting', args: ['text'], returns: 'text', implementation: () => '' });
db.public.registerFunction({ name: 'date_trunc', args: ['text', 'timestamp with time zone'], returns: 'timestamp with time zone', implementation: (unit, ts) => { const d = new Date(ts); if (unit === 'month') return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); return d; } });
const pgMem = db.adapters.createPg();
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...args) { if (req === 'pg') return pgMem; return origLoad.call(this, req, ...args); };

process.env.JWT_SECRET = 'test-secret';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_PASSWORD = require('crypto').randomBytes(12).toString('base64') + 'A1!';
process.env.ADMIN_PASSWORD = TEST_PASSWORD; // generada aleatoria en cada ejecución, nunca va al repo
process.env.PORT = '3101';

require('./server/index.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await sleep(1500);
  const base = 'http://localhost:3101';
  const j = async (p, o = {}) => { const r = await fetch(base + p, { headers: { 'Content-Type': 'application/json', ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}) }, method: o.method || 'GET', body: o.body ? JSON.stringify(o.body) : undefined }); const d = await r.json().catch(() => ({})); return { status: r.status, d }; };
  const results = [];
  const check = (name, ok, extra = '') => { results.push([ok ? 'OK  ' : 'FALLO', name, extra]); console.log(`${ok ? 'OK  ' : 'FALLO'} ${name} ${extra}`); };
  try {
    let r = await j('/api/health'); check('health', r.status === 200 && r.d.ok);
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'admin@almina.com', password: 'mala' } }); check('login rechaza contraseña mala', r.status === 401);
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'admin@almina.com', password: TEST_PASSWORD } }); check('login correcto pide OTP', r.status === 200 && r.d.otp_required);
    // El OTP se escribe en los logs del servidor; lo leemos de la BD en memoria.
    const pool = require('./server/db').pool;
    const otpRow = await pool.query("SELECT code_hash FROM otp_challenges WHERE admin_email='admin@almina.com' ORDER BY id DESC LIMIT 1");
    check('reto OTP creado', otpRow.rows.length === 1);
    // No podemos recuperar el código desde el hash: lo generamos de nuevo vía login y lo capturamos del log.
    // En su lugar, verificamos el flujo con un código incorrecto y con el flujo completo usando el log capturado.
    r = await j('/api/auth/verify', { method: 'POST', body: { email: 'admin@almina.com', code: '000000' } }); check('OTP incorrecto rechazado', r.status === 401);
    // Captura del OTP real: re-login interceptando console.log
    let otp = null;
    const origLog = console.log;
    console.log = (...a) => { const m = String(a.join(' ')).match(/\[OTP\] Código de verificación para .*?: (\d{6})/); if (m) otp = m[1]; origLog(...a); };
    await j('/api/auth/login', { method: 'POST', body: { email: 'admin@almina.com', password: TEST_PASSWORD } });
    console.log = origLog;
    check('OTP emitido en log', !!otp);
    r = await j('/api/auth/verify', { method: 'POST', body: { email: 'admin@almina.com', code: otp } }); check('OTP correcto crea sesión JWT', r.status === 200 && !!r.d.token, r.d.email || '');
    const token = r.d.token;
    r = await j('/api/dashboard', { token }); check('dashboard con KPIs', r.status === 200 && typeof r.d.cobranza_mes === 'number', `cobranza_mes=${r.d.cobranza_mes}`);
    r = await j('/api/units', { token }); check('padrón 12 unidades', r.status === 200 && r.d.length === 12, `n=${r.d.length}`);
    check('PII enmascarada en padrón', r.d[0].owner_email.includes('•••'));
    r = await j('/api/finances', { token }); check('finanzas: cargos y pagos', r.status === 200 && r.d.charges.length >= 12 && r.d.payments.length >= 10, `cargos=${r.d.charges.length} pagos=${r.d.payments.length}`);
    check('recargo 5% en vencida', r.d.charges.some(c => c.status === 'Vencida' && c.total_con_recargo === Math.round(c.amount * 1.05 * 100) / 100));
    r = await j('/api/access', { token }); check('accesos: pases y paquetería', r.status === 200 && r.d.passes.length >= 4 && r.d.packages.length >= 2);
    r = await j('/api/reservations', { token }); check('calendario 6 amenidades', r.status === 200 && r.d.amenities.length === 6 && r.d.reservations.length >= 6);
    r = await j('/api/incidents', { token }); check('incidencias', r.status === 200 && r.d.length >= 3);
    r = await j('/api/conduct', { token }); check('conducta con expediente', r.status === 200 && r.d.reports.length >= 1);
    r = await j('/api/comms', { token }); check('noticias y encuestas', r.status === 200 && r.d.announcements.length >= 3 && r.d.polls.length >= 1);
    r = await j('/api/notifications', { token }); check('notificaciones', r.status === 200 && r.d.length >= 4);
    r = await j('/api/security', { token }); check('seguridad: 2 admins listados', r.status === 200 && r.d.admins.length === 2, r.d.admins.map(a => a.email).join(', '));
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'admin1@almina.com', password: TEST_PASSWORD } }); check('Admin1 entra con la misma contraseña', r.status === 200 && r.d.otp_required);
    r = await j('/', {}); check('frontend servido', r.status === 200);
    const fails = results.filter(x => x[0] === 'FALLO').length;
    console.log(fails === 0 ? '\nTODAS LAS PRUEBAS PASARON' : `\n${fails} PRUEBAS FALLARON`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error('Error en pruebas:', e); process.exit(1); }
})();
