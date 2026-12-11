// Seed: crea las 2 cuentas admin (hash PBKDF2, contraseñas SOLO por env)
// y datos de ejemplo de Residencial Bosque Real / Conjunto Residencial Almina.
const { pool } = require('./db');
const { encrypt, hashPassword } = require('./crypto');

const MONTH = 4620;
function iso(days) { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); }

async function seedAdmins() {
  const defs = [
    { email: (process.env.ADMIN_EMAIL || 'admin@almina.com').toLowerCase(), name: 'Administrador General', pass: process.env.ADMIN_PASSWORD },
    { email: (process.env.ADMIN1_EMAIL || 'admin1@almina.com').toLowerCase(), name: 'Admin1', pass: process.env.ADMIN1_PASSWORD || process.env.ADMIN_PASSWORD },
  ];
  for (const a of defs) {
    const ex = await pool.query('SELECT id FROM admins WHERE email=$1', [a.email]);
    if (ex.rows.length) continue;
    if (!a.pass) { console.warn(`[SEED] Sin contraseña en env para ${a.email}: cuenta NO creada. Configura ADMIN_PASSWORD / ADMIN1_PASSWORD.`); continue; }
    const { salt, hash } = hashPassword(a.pass);
    await pool.query('INSERT INTO admins (email, name, password_hash, password_salt) VALUES ($1,$2,$3,$4)', [a.email, a.name, hash, salt]);
    console.log(`[SEED] Cuenta admin creada: ${a.email}`);
  }
}

async function seedData() {
  const u = await pool.query('SELECT COUNT(*)::int AS n FROM units');
  if (u.rows[0].n > 0) return;
  const units = [
    ['A', '402', 'Luis G. Jiménez', 'residente.402@almina.com', '5512345678', 'Al corriente'],
    ['A', '401', 'María Fernanda Ruiz', 'maria.ruiz@example.com', '5511112233', 'Al corriente'],
    ['A', '403', 'Carlos Mendoza', 'carlos.mendoza@example.com', '5522223344', 'Moroso'],
    ['A', '501', 'Ana Paola Torres', 'ana.torres@example.com', '5533334455', 'Al corriente'],
    ['A', '502', 'Jorge Hernández', 'jorge.h@example.com', '5544445566', 'Al corriente'],
    ['B', '101', 'Sofía Delgado', 'sofia.d@example.com', '5555556677', 'Al corriente'],
    ['B', '102', 'Ricardo Vega', 'ricardo.v@example.com', '5566667788', 'Moroso'],
    ['B', '201', 'Lucía Fernández', 'lucia.f@example.com', '5577778899', 'Al corriente'],
    ['B', '202', 'Diego Ramírez', 'diego.r@example.com', '5588889900', 'Al corriente'],
    ['B', '301', 'Valeria Ortiz', 'valeria.o@example.com', '5599990011', 'Al corriente'],
    ['B', '302', 'Andrés Morales', 'andres.m@example.com', '5500001122', 'Al corriente'],
    ['B', '303', 'Camila Reyes', 'camila.r@example.com', '5510102030', 'Al corriente'],
  ];
  const ids = [];
  for (const [tower, unit, name, email, phone, status] of units) {
    const r = await pool.query(
      `INSERT INTO units (tower, unit, type, status, indiviso, owner_name, owner_email, owner_phone, residents, emergency_contacts, vehicles)
       VALUES ($1,$2,'Propietario',$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [tower, unit, status, 8.33, encrypt(name), encrypt(email), encrypt(phone),
       encrypt(JSON.stringify([{ name, relation: 'Titular' }])),
       encrypt(JSON.stringify([{ name: 'Contacto de emergencia', phone: '5598765432' }])),
       encrypt(JSON.stringify([{ plate: 'ABC-123', model: 'Sedán gris' }]))]);
    ids.push(r.rows[0].id);
  }
  // Cuotas del mes: todos al corriente menos 403 y B-102 (morosos, con recargo del 5%)
  for (let i = 0; i < ids.length; i++) {
    const moroso = [2, 6].includes(i);
    await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Cuota de mantenimiento mensual','ordinaria',$2,$3,$4)`,
      [ids[i], MONTH, iso(10), moroso ? 'Vencida' : 'Pagada']);
    if (!moroso) {
      const c = await pool.query('SELECT id FROM charges WHERE unit_id=$1 ORDER BY id DESC LIMIT 1', [ids[i]]);
      await pool.query(`INSERT INTO payments (charge_id, unit_id, amount, method, spei_key, status) VALUES ($1,$2,$3,'SPEI',$4,'Aprobado')`,
        [c.rows[0].id, ids[i], MONTH, encrypt('004123456789012345')]);
    }
  }
  // Cuota extraordinaria + multa de ejemplo
  await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Cuota extraordinaria: impermeabilización','extraordinaria',1500,$2,'Pendiente')`, [ids[0], iso(20)]);
  await pool.query(`INSERT INTO charges (unit_id, concept, kind, amount, due_date, status) VALUES ($1,'Multa: ruido después de las 22:00','multa',800,$2,'Pendiente')`, [ids[2], iso(5)]);
  // Pases QR + bitácora + paquetería
  const passes = [
    ['María González', 'Visita', ids[0], 'Activo'], ['DHL — Paquete 8842', 'Paquetería', ids[1], 'Activo'],
    ['Plomero — Servicio', 'Servicio', ids[3], 'Activo'], ['Familia Torres', 'Visita', ids[4], 'Usado'],
  ];
  for (const [name, type, uid, st] of passes) {
    const code = 'ALM-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    const r = await pool.query(`INSERT INTO passes (code, visitor_name, type, unit_id, valid_from, valid_to, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [code, encrypt(name), type, uid, iso(0), iso(1), st]);
    await pool.query(`INSERT INTO access_log (pass_id, visitor_name, event_type) VALUES ($1,$2,'Dentro')`, [r.rows[0].id, encrypt(name)]);
    if (st === 'Usado') await pool.query(`INSERT INTO access_log (pass_id, visitor_name, event_type) VALUES ($1,$2,'Salió')`, [r.rows[0].id, encrypt(name)]);
  }
  await pool.query(`INSERT INTO packages (unit_id, tracking, status) VALUES ($1,$2,'En caseta')`, [ids[0], encrypt('AMZ-992811')]);
  await pool.query(`INSERT INTO packages (unit_id, tracking, status) VALUES ($1,$2,'Entregado')`, [ids[1], encrypt('DHL-554433')]);
  // Reservas de las 6 amenidades
  const amens = ['Cancha de Pádel', 'Salón de Eventos', 'Salón de Adultos', 'Salón de Jóvenes', 'Gym/Gimnasio', 'Alberca'];
  for (let i = 0; i < amens.length; i++) {
    await pool.query(`INSERT INTO reservations (amenity, unit_id, date, block, status) VALUES ($1,$2,$3,$4,$5)`,
      [amens[i], ids[i % ids.length], iso(i - 1), ['09:00-11:00', '12:00-14:00', '16:00-18:00', '18:00-20:00'][i % 4], i === 1 ? 'Pendiente' : 'Aprobada']);
  }
  // Incidencias + vecino problemático
  await pool.query(`INSERT INTO incidents (title, category, description, status, unit_id) VALUES ('Fuga de agua en pasillo','Áreas comunes',$1,'En proceso',$2)`, [encrypt('Fuga en el pasillo del piso 4, Torre A.'), ids[0]]);
  await pool.query(`INSERT INTO incidents (title, category, description, status, unit_id) VALUES ('Luz fundida en estacionamiento','Seguridad',$1,'Abierta',$2)`, [encrypt('Luminaria fundida en el sótano 1.'), ids[5]]);
  await pool.query(`INSERT INTO incidents (title, category, description, status, unit_id) VALUES ('Ruido excesivo nocturno','Convivencia',$1,'Resuelta',$2)`, [encrypt('Música alta después de las 23:00.'), ids[2]]);
  const cr = await pool.query(`INSERT INTO conduct_reports (unit_id, description, classification, status) VALUES ($1,$2,'Reincidente','Abierto') RETURNING id`,
    [ids[2], encrypt('Tercer reporte por ruido nocturno en el mes. Se aplicó multa.')]);
  await pool.query(`INSERT INTO conduct_evidence (report_id, note, filename) VALUES ($1,$2,'reporte-ruido.pdf')`, [cr.rows[0].id, encrypt('Bitácora de caseta con horas registradas.')]);
  // Noticias + encuesta + notificaciones
  await pool.query(`INSERT INTO announcements (title, body, urgency, publish_at, pinned) VALUES ('Corte de agua programado','El próximo martes habrá corte de agua de 09:00 a 13:00 por mantenimiento.','Alta',NOW(),TRUE)`);
  await pool.query(`INSERT INTO announcements (title, body, urgency, publish_at, pinned) VALUES ('Asamblea general de vecinos','Asamblea el sábado 20 de diciembre, 11:00, Salón de Eventos.','Media',NOW(),FALSE)`);
  await pool.query(`INSERT INTO announcements (title, body, urgency, publish_at, pinned) VALUES ('Nueva app del condominio','Ya puedes reservar amenidades y generar pases QR desde el portal.','Informativa',NOW(),FALSE)`);
  await pool.query(`INSERT INTO polls (question, options, status) VALUES ('¿Apruebas el presupuesto 2027 de mantenimiento?',$1,'Abierta')`, [JSON.stringify([{ text: 'Sí', votes: 8 }, { text: 'No', votes: 2 }])]);
  const notifs = [
    ['SPEI por conciliar', 'Hay 1 comprobante SPEI pendiente de revisión.', 'Alta', 'Finanzas'],
    ['Reserva pendiente', 'Reserva del Salón de Eventos por aprobar.', 'Media', 'Reservas'],
    ['Incidencia abierta', 'Luz fundida en estacionamiento, sótano 1.', 'Media', 'Incidencias'],
    ['Nuevo pase QR', 'Se generó un pase de visita para Torre A, Depto 402.', 'Informativa', 'Accesos'],
  ];
  for (const [t, b, p, c] of notifs) await pool.query(`INSERT INTO notifications (title, body, priority, category) VALUES ($1,$2,$3,$4)`, [t, b, p, c]);
  await pool.query(`UPDATE security_settings SET encryption_status=$1 WHERE id=1`, [JSON.stringify({ units: 'AES-256', charges: 'AES-256', passes: 'AES-256', payments: 'AES-256', conduct_reports: 'AES-256', audit_log: 'AES-256' })]);
  console.log('[SEED] Datos de ejemplo de Residencial Bosque Real creados (12 unidades).');
}

module.exports = { seedAdmins, seedData };
