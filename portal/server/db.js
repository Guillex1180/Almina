// Conexión PostgreSQL (DATABASE_URL inyectada por Render) + migraciones.
// Reutiliza EXACTAMENTE el esquema del Panel Administrativo (misma base almina-db
// compartida): las tablas del panel se crean con IF NOT EXISTS, sin tocarlas.
// La única tabla nueva es `residents` (auth de residentes), creada idempotente.
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 10,
});

async function migrate() {
  const sql = `
  CREATE TABLE IF NOT EXISTS admins (
    id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
    failed_attempts INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS otp_challenges (
    id SERIAL PRIMARY KEY, admin_email TEXT NOT NULL, code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL, used BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY, admin_email TEXT, ip TEXT, action TEXT NOT NULL,
    details TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS units (
    id SERIAL PRIMARY KEY, tower TEXT NOT NULL, unit TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'Propietario', status TEXT NOT NULL DEFAULT 'Al corriente',
    indiviso NUMERIC(5,2) NOT NULL DEFAULT 0,
    owner_name TEXT, owner_email TEXT, owner_phone TEXT, ine TEXT,
    residents TEXT, emergency_contacts TEXT, vehicles TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(tower, unit));
  CREATE TABLE IF NOT EXISTS charges (
    id SERIAL PRIMARY KEY, unit_id INT REFERENCES units(id) ON DELETE CASCADE,
    concept TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'ordinaria',
    amount NUMERIC(12,2) NOT NULL, due_date DATE, status TEXT NOT NULL DEFAULT 'Pendiente',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY, charge_id INT REFERENCES charges(id), unit_id INT REFERENCES units(id),
    amount NUMERIC(12,2) NOT NULL, method TEXT NOT NULL DEFAULT 'SPEI',
    spei_key TEXT, proof_name TEXT, status TEXT NOT NULL DEFAULT 'En revisión',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS passes (
    id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, visitor_name TEXT,
    type TEXT NOT NULL DEFAULT 'Visita', unit_id INT REFERENCES units(id),
    valid_from DATE, valid_to DATE, status TEXT NOT NULL DEFAULT 'Activo',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS access_log (
    id SERIAL PRIMARY KEY, pass_id INT REFERENCES passes(id), visitor_name TEXT,
    event_type TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS packages (
    id SERIAL PRIMARY KEY, unit_id INT REFERENCES units(id), tracking TEXT,
    status TEXT NOT NULL DEFAULT 'En caseta',
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), delivered_at TIMESTAMPTZ);
  CREATE TABLE IF NOT EXISTS reservations (
    id SERIAL PRIMARY KEY, amenity TEXT NOT NULL, unit_id INT REFERENCES units(id),
    date DATE NOT NULL, block TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pendiente',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS incidents (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Áreas comunes',
    description TEXT, status TEXT NOT NULL DEFAULT 'Abierta', unit_id INT REFERENCES units(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS conduct_reports (
    id SERIAL PRIMARY KEY, unit_id INT REFERENCES units(id), description TEXT,
    classification TEXT NOT NULL DEFAULT 'Leve', status TEXT NOT NULL DEFAULT 'Abierto',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS conduct_evidence (
    id SERIAL PRIMARY KEY, report_id INT REFERENCES conduct_reports(id) ON DELETE CASCADE,
    note TEXT, filename TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS announcements (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT, urgency TEXT NOT NULL DEFAULT 'Informativa',
    publish_at TIMESTAMPTZ, pinned BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS polls (
    id SERIAL PRIMARY KEY, question TEXT NOT NULL, options JSONB NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'Abierta', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT, priority TEXT NOT NULL DEFAULT 'Informativa',
    category TEXT NOT NULL DEFAULT 'General', is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS security_settings (
    id INT PRIMARY KEY, two_factor BOOLEAN NOT NULL DEFAULT TRUE,
    inactivity_minutes INT NOT NULL DEFAULT 15, max_attempts INT NOT NULL DEFAULT 5,
    lock_minutes INT NOT NULL DEFAULT 15, password_min_length INT NOT NULL DEFAULT 10,
    encryption_status JSONB NOT NULL DEFAULT '{}');
  INSERT INTO security_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  -- Única tabla nueva del portal: auth de residentes (una fila por residente).
  CREATE TABLE IF NOT EXISTS residents (
    id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    unit_id INT REFERENCES units(id),
    password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
    failed_attempts INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  `;
  await pool.query(sql);
}

async function audit(adminEmail, ip, action, details) {
  try { await pool.query('INSERT INTO audit_log (admin_email, ip, action, details) VALUES ($1,$2,$3,$4)', [adminEmail || null, ip || null, action, details || null]); } catch (e) { console.error('audit failed', e.message); }
}

module.exports = { pool, migrate, audit };
