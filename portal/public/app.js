// Frontend del Portal de Residente — vanilla JS, token JWT en localStorage.
const api = async (p, opts = {}) => {
  const r = await fetch(p, { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('token') || '') }, ...opts });
  if (r.status === 401) { logout(true); throw new Error('Sesión expirada'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Error del servidor');
  return d;
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 });
const badge = (t, cls) => `<span class="badge ${cls}">${esc(t)}</span>`;
let email = '';

function showApp() {
  $('#login-view').hidden = true; $('#app').hidden = false;
  $('#otp-form').hidden = true; $('#login-form').hidden = false;
  $('#who').textContent = email;
  showView('home');
}
function logout(expired) {
  localStorage.removeItem('token');
  $('#app').hidden = true; $('#login-view').hidden = false;
  $('#login-form').hidden = false; $('#otp-form').hidden = true;
  if (expired) alert('Tu sesión expiró. Inicia sesión de nuevo.');
}
$('#logout').onclick = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch {} logout(); };
$('#back-login').onclick = () => { $('#otp-form').hidden = true; $('#login-form').hidden = false; };

$('#login-form').onsubmit = async e => {
  e.preventDefault();
  email = $('#email').value.trim().toLowerCase();
  const err = $('#login-error'); err.hidden = true;
  try {
    const d = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: $('#password').value }) });
    if (d.otp_required) {
      $('#login-form').hidden = true; $('#otp-form').hidden = false;
      if (d.test_code) { $('#otp-test-value').textContent = d.test_code; $('#otp-test-code').hidden = false; $('#otp').value = d.test_code; }
      else { $('#otp-test-code').hidden = true; }
      $('#otp').focus();
    }
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
};
$('#otp-form').onsubmit = async e => {
  e.preventDefault();
  try {
    const d = await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code: $('#otp').value }) });
    localStorage.setItem('token', d.token); email = d.email; showApp();
  } catch (ex) { const err = $('#login-error'); err.textContent = ex.message; err.hidden = false; $('#otp-form').hidden = true; $('#login-form').hidden = false; }
};

// ---------- Pases QR ----------
let lastPass = null;
const qrUrl = code => 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(code);
function qrHtml(code, visitor) {
  const wa = 'https://wa.me/?text=' + encodeURIComponent(`Pase de visita — Conjunto Residencial Almina\nVisitante: ${visitor || ''}\nCódigo: ${code}`);
  return `<div class="qr-box"><img src="${qrUrl(code)}" alt="Código QR del pase ${esc(code)}" width="220" height="220"><p><b>${esc(code)}</b>${visitor ? ' · ' + esc(visitor) : ''}</p><p><a href="${qrUrl(code)}" target="_blank" rel="noopener"><button type="button" class="small">Descargar QR</button></a> <a href="${wa}" target="_blank" rel="noopener"><button type="button" class="small">Compartir por WhatsApp</button></a></p><p class="muted small">Muestra este código en caseta.</p></div>`;
}
function showPassQR(code, visitor) {
  const box = $('#qr-box');
  if (!box) return;
  box.innerHTML = `<section><h3>Pase — QR para escanear</h3>${qrHtml(code, visitor)}</section>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

const TITLES = { home: 'Inicio', passes: 'Pases QR', reservations: 'Reservas de amenidades', announcements: 'Avisos y comunicados', incidents: 'Incidencias', profile: 'Perfil de mi unidad' };
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => showView(b.dataset.view));
async function showView(v) {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $('#view-title').textContent = TITLES[v] || v;
  const el = $('#view'); el.innerHTML = '<p class="muted">Cargando…</p>';
  try { el.innerHTML = await VIEWS[v](); } catch (ex) { el.innerHTML = `<div class="error">${esc(ex.message)}</div>`; }
  window.scrollTo(0, 0);
}

const VIEWS = {
  async home() {
    const d = await api('/api/dashboard');
    return `
    <section class="balance ${d.al_corriente ? 'green' : 'red'}">
      <span>${d.al_corriente ? 'Al corriente' : 'Adeudo pendiente'}</span>
      <b>${money(d.adeudo)}</b>
      <p class="muted">Torre ${esc(d.unit.tower)}, Depto ${esc(d.unit.unit)} · Cuota mensual ${money(d.monthly_fee)}</p>
    </section>
    <section><h3>Subir comprobante SPEI</h3>
      <form id="speiform" class="grid2">
        <input name="amount" type="number" step="0.01" placeholder="Monto pagado" required>
        <input name="spei_key" placeholder="Clave de rastreo SPEI" required>
        <input name="proof_name" placeholder="Nombre del archivo del comprobante" required>
        <button>Enviar comprobante</button>
      </form>
      <p class="muted small">Queda en revisión hasta que administración lo concilie.</p>
    </section>
    <section><h3>Cargos</h3><table><tr><th>Concepto</th><th>Monto</th><th>Vence</th><th>Estatus</th></tr>
    ${d.charges.map(c => `<tr><td>${esc(c.concept)}</td><td>${money(c.status === 'Vencida' ? c.total_con_recargo : c.amount)}</td><td>${c.due_date ? String(c.due_date).slice(0, 10) : '—'}</td><td>${badge(c.status, c.status === 'Pagada' ? 'green' : c.status === 'Vencida' ? 'red' : 'amber')}</td></tr>`).join('')}</table></section>
    <section><h3>Mis pagos SPEI</h3><table><tr><th>Monto</th><th>Clave</th><th>Comprobante</th><th>Estatus</th></tr>
    ${d.payments.map(p => `<tr><td>${money(p.amount)}</td><td>${esc(p.spei_key || '—')}</td><td>${esc(p.proof_name || '—')}</td><td>${badge(p.status, p.status === 'Aprobado' ? 'green' : p.status === 'Rechazado' ? 'red' : 'amber')}</td></tr>`).join('') || '<tr><td colspan="4">Sin pagos registrados.</td></tr>'}</table></section>`;
  },
  async passes() {
    const list = await api('/api/passes');
    return `<section><h3>Generar pase QR</h3><form id="pform" class="grid2">
      <input name="visitor_name" placeholder="Nombre del visitante" required>
      <select name="type"><option>Visita</option><option>Paquetería</option><option>Servicio</option></select>
      <input name="valid_from" type="date" required>
      <input name="valid_to" type="date" required>
      <button>Generar pase</button></form></section>
    ${lastPass ? `<section><h3>Pase creado — QR para escanear</h3>${qrHtml(lastPass.code, lastPass.visitor_name)}</section>` : ''}
    <div id="qr-box"></div>
    <section><h3>Mis pases</h3><table><tr><th>Código</th><th>Visitante</th><th>Tipo</th><th>Vigencia</th><th>Estatus</th><th></th></tr>
    ${list.map(p => `<tr><td>${esc(p.code)}</td><td>${esc(p.visitor_name)}</td><td>${esc(p.type)}</td><td>${p.valid_from ? String(p.valid_from).slice(0, 10) : '—'} → ${p.valid_to ? String(p.valid_to).slice(0, 10) : '—'}</td><td>${badge(p.status, p.status === 'Activo' ? 'green' : 'gray')}</td><td><button class="small" onclick="showPassQR('${esc(p.code)}','${esc(p.visitor_name)}')">Ver QR</button></td></tr>`).join('') || '<tr><td colspan="6">Sin pases aún.</td></tr>'}</table></section>`;
  },
  async reservations() {
    const d = await api('/api/reservations');
    return `<section><h3>Nueva reserva</h3><form id="rform" class="grid2">
      <select name="amenity">${d.amenities.map(a => `<option>${a}</option>`).join('')}</select>
      <input name="date" type="date" required>
      <select name="block">${d.blocks.map(b => `<option>${b}</option>`).join('')}</select>
      <button>Reservar</button></form>
      <p class="muted small">Si tienes adeudos pendientes, la reserva queda bloqueada hasta ponerte al corriente.</p></section>
    <section><h3>Mis reservas</h3><table><tr><th>Amenidad</th><th>Fecha</th><th>Bloque</th><th>Estatus</th></tr>
    ${d.reservations.map(r => `<tr><td>${esc(r.amenity)}</td><td>${String(r.date).slice(0, 10)}</td><td>${esc(r.block)}</td><td>${badge(r.status, r.status === 'Aprobada' ? 'green' : r.status === 'Rechazada' ? 'red' : 'amber')}</td></tr>`).join('') || '<tr><td colspan="4">Sin reservas aún.</td></tr>'}</table></section>`;
  },
  async announcements() {
    const list = await api('/api/announcements');
    return list.map(a => `<section><h3>${esc(a.title)} ${badge(a.urgency, a.urgency === 'Alta' ? 'red' : a.urgency === 'Media' ? 'amber' : 'green')}</h3><p>${esc(a.body || '')}</p><p class="muted small">${a.publish_at ? new Date(a.publish_at).toLocaleString('es-MX') : ''}</p></section>`).join('') || '<p class="muted">Sin comunicados.</p>';
  },
  async incidents() {
    const list = await api('/api/incidents');
    return `<section><h3>Reportar incidencia</h3><form id="iform" class="grid2">
      <input name="title" placeholder="Título" required>
      <select name="category"><option>Áreas comunes</option><option>Seguridad</option><option>Convivencia</option><option>Mantenimiento</option></select>
      <input name="description" placeholder="Descripción">
      <button>Reportar</button></form></section>
    <section><h3>Mis incidencias</h3><table><tr><th>Título</th><th>Categoría</th><th>Descripción</th><th>Estatus</th></tr>
    ${list.map(i => `<tr><td>${esc(i.title)}</td><td>${esc(i.category)}</td><td>${esc(i.description)}</td><td>${badge(i.status, i.status === 'Resuelta' ? 'green' : i.status === 'En proceso' ? 'amber' : 'red')}</td></tr>`).join('') || '<tr><td colspan="4">Sin incidencias.</td></tr>'}</table></section>`;
  },
  async profile() {
    const p = await api('/api/profile');
    return `<section><h3>Torre ${esc(p.tower)}, Depto ${esc(p.unit)}</h3>
      <p><b>Titular:</b> ${esc(p.owner_name)}</p>
      <p><b>Correo:</b> ${esc(p.owner_email)}</p>
      <p><b>Teléfono:</b> ${esc(p.owner_phone)}</p>
      <p><b>Estatus:</b> ${badge(p.status, p.status === 'Al corriente' ? 'green' : 'red')}</p></section>
    <section><h3>Residentes autorizados</h3><ul>${p.residents.map(r => `<li>${esc(r.name)} (${esc(r.relation || '')})</li>`).join('') || '<li>—</li>'}</ul></section>
    <section><h3>Contactos de emergencia</h3><ul>${p.emergency_contacts.map(c => `<li>${esc(c.name)} · ${esc(c.phone || '')}</li>`).join('') || '<li>—</li>'}</ul></section>
    <section><h3>Vehículos</h3><ul>${p.vehicles.map(v => `<li>${esc(v.plate || '')} · ${esc(v.model || '')}</li>`).join('') || '<li>—</li>'}</ul></section>`;
  },
};

// Delegated form handling (los formularios se renderizan con innerHTML).
document.addEventListener('submit', async e => {
  const f = e.target; if (!f.id) return;
  const data = Object.fromEntries(new FormData(f));
  try {
    if (f.id === 'speiform') { e.preventDefault(); data.amount = +data.amount; await api('/api/payments', { method: 'POST', body: JSON.stringify(data) }); alert('Comprobante enviado. Queda en revisión.'); showView('home'); }
    else if (f.id === 'pform') { e.preventDefault(); const r = await api('/api/passes', { method: 'POST', body: JSON.stringify(data) }); lastPass = { code: r.code, visitor_name: data.visitor_name }; showView('passes'); }
    else if (f.id === 'rform') { e.preventDefault(); await api('/api/reservations', { method: 'POST', body: JSON.stringify(data) }); alert('Reserva registrada, pendiente de aprobación.'); showView('reservations'); }
    else if (f.id === 'iform') { e.preventDefault(); await api('/api/incidents', { method: 'POST', body: JSON.stringify(data) }); alert('Incidencia reportada.'); showView('incidents'); }
  } catch (ex) { e.preventDefault(); alert(ex.message); }
});

if (localStorage.getItem('token')) { (async () => { try { const me = await api('/api/auth/me'); email = me.email; showApp(); } catch { localStorage.removeItem('token'); } })(); }
