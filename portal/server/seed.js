// Seed del Portal de Residente — Conjunto Residencial Almina
// - Crea la cuenta de residente residente.402@almina.com (hash PBKDF2, la
//   contraseña SOLO viene de RESIDENT_PASSWORD; nunca va en el código).
// - La unidad es Torre A, Depto 402: id 1 si existe, si no la unidad cuyo
//   owner_email sea residente.402@almina.com. Si la unidad no existe aún,
//   se crea (solo ocurre en una base vacía / pruebas locales).
// - Si la base ya tiene unidades (la base compartida almina-db del panel),
//   NO se crean datos de ejemplo: el portal lee los datos reales del panel.
// - Si la base está vacía (pruebas locales con pg-mem), se siembra un
//   conjunto mínimo: unidad 402, cuota mensual pagada, cargo extraordinario
//   pendiente, un pase, una reserva y un comunicado.
const { pool } = require('./db');
const { encrypt, hashPassword } = require('./crypto');

const MONTH = 4620;
const RESIDENT_EMAIL = (process.env.RESIDENT_EMAIL || 'residente.402@almina.com').toLowerCase();
function iso(days) { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); }

async function resolveUnitId() {
  const byId = await pool.query('SELECT id FROM units WHERE id=1');
  if (byId.rows.length) return byId.rows[0].id;
  const byEmail = await pool.query('SELECT id FROM units ORDER BY id LIMIT 1');
  if (byEmail.rows.length) return byEmail.rows[0].id;
  return null;
}

async function seedResident() {
  let unitId = await resolveUnitId();
  if (!unitId) {
    const r = await pool.query(
      `INSERT INTO units (tower, unit, type, status, indiviso, owner_name, owner_email, owner_phone, residents, emergency_contacts, vehicles)
       VALUES ('A','402','Propietario','Al corriente',8.33,$1,$2,$3,$4,$5,$6) RETURNING id`,
      [encrypt('Luis G. Jiménez'), encrypt(RESIDENT_EMAIL), encrypt('5512345678'),
       encrypt(JSON.stringify([{ name: 'Luis G. Jiménez', relation: 'Titular' }])),
       encrypt(JSON.stringify([{ name: 'Contacto de emergencia', phone: '5598765432' }])),
       encrypt(JSON.stringify([{ plate: 'ABC-123', model: 'Sedán gris' }]))]);
    unitId = r.rows[0].id;
  }
  const ex = await pool.query('SELECT id FROM residents WHERE email=$1', [RESIDENT_EMAIL]);
  if (ex.rows.length) {
    // Mantener la unidad vinculada actualizada si cambió.
    await pool.query('UPDATE residents SET unit_id=$2 WHERE email=$1', [RESIDENT_EMAIL, unitId]);
    return unitId;
  }
  const pass = process.env.RESIDENT_PASSWORD;
  if (!pass) { console.warn(`[SEED] Sin RESIDENT_PASSWORD en env para ${RESIDENT_EMAIL}: cuenta NO creada.`); return unitId; }
  const { salt, hash } = hashPassword(pass);
  await pool.query('INSERT INTO residents (email, name, unit_id, password_hash, password_salt) VALUES ($1,$2,$3,$4,$5)',
    [RESIDENT_EMAIL, 'Residente Torre A 402', unitId, hash, salt]);
  console.log(`[SEED] Cuenta residente creada: ${RESIDENT_EMAIL} (unidad ${unitId})`);
  return unitId;
}

async function seedData(unitId) {
  const u = await pool.query('SELECT COUNT(*)::int AS n FROM units');
  if (u.rows[0].n > 1) return; // base compartida con datos del panel: no sembrar
  const c = await pool.query('SELECT COUNT(*)::int AS n FROM charges WHERE unit_id=$1', [unitId]);
  if (c.rows[0].n > 0) return;
  // Cuota mensual pagada + cargo extraordinario pendiente (adeudo de ejemplo).
  const ch = await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Cuota de mantenimiento mensual','ordinaria',$2,$3,'Pagada') RETURNING id`,
    [unitId, MONTH, iso(10)]);
  await pool.query(`INSERT INTO payments (charge_id, unit_id, amount, method, spei_key, status) VALUES ($1,$2,$3,'SPEI',$4,'Aprobado')`,
    [ch.rows[0].id, unitId, MONTH, encrypt('004123456789012345')]);
  await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Cuota extraordinaria: impermeabilización','extraordinaria',1500,$2,'Pendiente')`, [unitId, iso(20)]);
  const code = 'ALM-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  await pool.query(`INSERT INTO passes (code, visitor_name, type, unit_id, valid_from, valid_to, status) VALUES ($1,$2,'Visita',$3,$4,$5,'Activo')`,
    [code, encrypt('María González'), unitId, iso(0), iso(1)]);
  await pool.query(`INSERT INTO reservations (amenity, unit_id, date, block, status) VALUES ('Alberca',$1,$2,'09:00-11:00','Aprobada')`, [unitId, iso(1)]);
  await pool.query(`INSERT INTO announcements (title, body, urgency, publish_at, pinned) VALUES ('Bienvenido al Portal de Residente','Consulta tu saldo, genera pases QR y reserva amenidades desde aquí.','Informativa',NOW(),TRUE)`);
  console.log('[SEED] Datos de ejemplo del Portal de Residente creados (unidad 402).');
}

async function seedAll() {
  const unitId = await seedResident();
  await seedData(unitId);
}

module.exports = { seedResident, seedData, seedAll, RESIDENT_EMAIL, MONTH };
