// Cifrado AES-256-GCM para PII + hash PBKDF2 para contraseñas + OTP.
// La llave de cifrado NUNCA se guarda en el código: viene de ENCRYPTION_KEY (64 hex).
const crypto = require('crypto');

function getKey() {
  const hex = process.env.ENCRYPTION_KEY;
  if (hex && /^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  if (!global.__ephemeralKey) {
    global.__ephemeralKey = crypto.randomBytes(32);
    console.warn('[SECURITY] ENCRYPTION_KEY no configurada: se usa una llave efímera. Los datos cifrados NO sobrevivirán a un reinicio. Configura ENCRYPTION_KEY en Railway.');
  }
  return global.__ephemeralKey;
}

function encrypt(plain) {
  if (plain === null || plain === undefined) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}
function decrypt(enc) {
  if (!enc) return '';
  try {
    const buf = Buffer.from(enc, 'base64');
    const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), ct = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch { return ''; }
}
function mask(value, kind) {
  const v = String(value || '');
  if (!v) return '—';
  if (kind === 'email') { const [u, d] = v.split('@'); return (u ? u.slice(0, 2) + '•••' : '•••') + '@' + (d || ''); }
  if (kind === 'phone') return v.length > 4 ? '••• ••• ' + v.slice(-4) : '•••';
  if (kind === 'plate') return v.length > 3 ? '•••-' + v.slice(-3) : '•••';
  if (kind === 'spei') return v.length > 4 ? '••••' + v.slice(-4) : '••••';
  // nombre: primera letra de cada palabra
  return v.split(' ').map(w => w ? w[0] + '•••' : '').join(' ');
}
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, s, 100000, 64, 'sha512').toString('hex');
  return { salt: s, hash };
}
function verifyPassword(password, salt, hash) {
  const h = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512');
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
function otpCode() { return String(Math.floor(100000 + Math.random() * 900000)); }
function hashOtp(code) { return crypto.createHash('sha256').update(code).digest('hex'); }

module.exports = { encrypt, decrypt, mask, hashPassword, verifyPassword, otpCode, hashOtp };
