// Frontend del Panel Administrativo — vanilla JS, token JWT en localStorage.
const api = async (p, opts = {}) => {
  const r = await fetch(p, { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('token') || '') }, ...opts });
  if (r.status === 401) { logout(true); throw new Error('Sesión expirada'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Error del servidor');
  return d;
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 });
const badge = (t, cls) => `<span class="badge ${cls}">${esc(t)}</span>`;
let email = '', idleTimer = null, idleLeft = 900;

function resetIdle() {
  idleLeft = 900;
  clearInterval(idleTimer);
  idleTimer = setInterval(() => {
    idleLeft -= 1;
    const el = $('#idle'); if (el) el.textContent = `Cierre por inactividad en ${Math.floor(idleLeft / 60)}:${String(idleLeft % 60).padStart(2, '0')}`;
    if (idleLeft <= 0) { alert('Sesión cerrada por inactividad.'); logout(); }
  }, 1000);
}
['click', 'keydown'].forEach(e => document.addEventListener(e, () => { if (!$('#app').hidden) resetIdle(); }, true));

function showApp() {
  $('#login-view').hidden = true; $('#app').hidden = false;
  $('#otp-form').hidden = true; $('#login-form').hidden = false;
  $('#who').textContent = email;
  resetIdle(); showView('dashboard');
}
function logout(expired) {
  localStorage.removeItem('token'); clearInterval(idleTimer);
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

const TITLES = { dashboard: 'Dashboard', units: 'Padrón de unidades y residentes', finances: 'Finanzas y conciliación SPEI', access: 'Accesos y caseta', reservations: 'Calendario maestro de amenidades', incidents: 'Incidencias', conduct: 'Vecino problemático — expedientes', comms: 'Noticias, comunicados y encuestas', notifications: 'Centro de notificaciones', security: 'Seguridad, auditoría y respaldos' };
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => showView(b.dataset.view));
async function showView(v) {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $('#view-title').textContent = TITLES[v] || v;
  const el = $('#view'); el.innerHTML = '<p class="muted">Cargando…</p>';
  try { el.innerHTML = await VIEWS[v](); } catch (ex) { el.innerHTML = `<div class="error">${esc(ex.message)}</div>`; }
  window.scrollTo(0, 0);
}

const VIEWS = {
  async dashboard() {
    const d = await api('/api/dashboard');
    return `<div class="cards">
      <div class="card green"><b>${money(d.cobranza_mes)}</b><span>Cobranza del mes</span></div>
      <div class="card"><b>${money(d.saldo_caja)}</b><span>Saldo en caja</span></div>
      <div class="card red"><b>${d.adeudos}</b><span>Adeudos vencidos (${money(d.adeudos_total)})</span></div>
      <div class="card"><b>${d.visitas_activas}</b><span>Visitas activas</span></div>
      <div class="card amber"><b>${d.incidencias_abiertas}</b><span>Incidencias abiertas</span></div>
      <div class="card"><b>${d.unidades}</b><span>Unidades · ${d.morosos} morosas</span></div></div>
    <section><h3>Actividad reciente (bitácora)</h3><table><tr><th>Fecha</th><th>Admin</th><th>Acción</th></tr>
    ${d.actividad.map(a => `<tr><td>${new Date(a.created_at).toLocaleString('es-MX')}</td><td>${esc(a.admin_email || '—')}</td><td>${esc(a.action)}</td></tr>`).join('')}</table></section>`;
  },
  async units() {
    const units = await api('/api/units');
    return `<section><h3>Registrar unidad</h3><form id="uform" class="grid3">
      <input name="tower" placeholder="Torre (A)" required><input name="unit" placeholder="Depto (402)" required>
      <input name="owner_name" placeholder="Nombre del propietario" required>
      <input name="owner_email" placeholder="Correo" type="email"><input name="owner_phone" placeholder="Teléfono">
      <input name="indiviso" placeholder="Indiviso %" type="number" step="0.01">
      <button>Guardar unidad</button></form></section>
    <table><tr><th>Unidad</th><th>Propietario</th><th>Correo</th><th>Teléfono</th><th>Estatus</th><th>Adeudo</th><th></th></tr>
    ${units.map(u => `<tr><td>Torre ${esc(u.tower)} · ${esc(u.unit)}</td><td>${esc(u.owner_name)}</td><td>${esc(u.owner_email)}</td><td>${esc(u.owner_phone)}</td>
      <td>${u.status === 'Al corriente' ? badge(u.status, 'green') : badge(u.status, 'red')}</td><td>${money(u.adeudo)}</td>
      <td><button class="small" onclick="revealUnit(${u.id})">Revelar</button>
      <button class="small" onclick="delUnit(${u.id})">Eliminar</button></td></tr>`).join('')}</table>
    <div id="reveal"></div>`;
  },
  async finances() {
    const d = await api('/api/finances');
    const recargo = c => c.status === 'Vencida' ? c.total_con_recargo : c.amount;
    return `<section><h3>Registrar cuota</h3><form id="cform" class="grid3">
      <input name="unit_id" placeholder="ID de unidad" type="number" required>
      <input name="concept" placeholder="Concepto" required>
      <select name="kind"><option value="ordinaria">Ordinaria</option><option value="extraordinaria">Extraordinaria</option><option value="multa">Multa</option></select>
      <input name="amount" placeholder="Monto" type="number" step="0.01" required>
      <input name="due_date" type="date"><button>Crear cargo</button></form>
      <p class="muted small">Las cuotas vencidas llevan recargo del 5%.</p></section>
    <section><h3>Cargos</h3><table><tr><th>Unidad</th><th>Concepto</th><th>Tipo</th><th>Monto</th><th>Con recargo</th><th>Vence</th><th>Estatus</th></tr>
    ${d.charges.map(c => `<tr><td>${esc(c.tower)} ${esc(c.unit)}</td><td>${esc(c.concept)}</td><td>${esc(c.kind)}</td><td>${money(c.amount)}</td><td>${money(recargo(c))}</td><td>${c.due_date || '—'}</td><td>${badge(c.status, c.status === 'Pagada' ? 'green' : c.status === 'Vencida' ? 'red' : 'amber')}</td></tr>`).join('')}</table></section>
    <section><h3>Comprobantes SPEI por conciliar</h3><table><tr><th>Unidad</th><th>Monto</th><th>Clave de rastreo</th><th>Estatus</th><th></th></tr>
    ${d.payments.map(p => `<tr><td>${esc(p.tower)} ${esc(p.unit)}</td><td>${money(p.amount)}</td><td>${esc(p.spei_key || '—')}</td><td>${badge(p.status, p.status === 'Aprobado' ? 'green' : p.status === 'Rechazado' ? 'red' : 'amber')}</td>
      <td>${p.status === 'En revisión' ? `<button class="small" onclick="reviewPay(${p.id},true)">Aprobar</button><button class="small" onclick="reviewPay(${p.id},false)">Rechazar</button>` : ''}</td></tr>`).join('')}</table></section>`;
  },
  async access() {
    const d = await api('/api/access');
    return `<section><h3>Generar pase QR</h3><form id="pform" class="grid3">
      <input name="visitor_name" placeholder="Nombre del visitante" required>
      <select name="type"><option>Visita</option><option>Paquetería</option><option>Servicio</option></select>
      <input name="unit_id" placeholder="ID de unidad" type="number" required><button>Generar pase</button></form></section>
    ${lastPass ? `<section><h3>Pase creado — QR para escanear</h3>${qrHtml(lastPass.code, lastPass.visitor_name)}</section>` : ''}
    <div id="qr-box"></div>
    <section><h3>Pases</h3><table><tr><th>Código</th><th>Visitante</th><th>Tipo</th><th>Unidad</th><th>Estatus</th><th></th></tr>
    ${d.passes.map(p => `<tr><td>${esc(p.code)}</td><td>${esc(p.visitor_name)}</td><td>${esc(p.type)}</td><td>${esc(p.tower)} ${esc(p.unit)}</td><td>${badge(p.status, p.status === 'Activo' ? 'green' : 'gray')}</td>
      <td><button class="small" onclick="showPassQR('${esc(p.code)}','${esc(p.visitor_name)}')">Ver QR</button>${p.status === 'Activo' ? ` <button class="small" onclick="accessEvent(${p.id},'Dentro')">Dentro</button><button class="small" onclick="accessEvent(${p.id},'Salió')">Salió</button>` : ''}</td></tr>`).join('')}</table></section>
    <div class="grid2"><section><h3>Bitácora de hoy</h3><table><tr><th>Visitante</th><th>Evento</th><th>Hora</th></tr>
    ${d.log.map(l => `<tr><td>${esc(l.visitor_name)}</td><td>${badge(l.event_type, l.event_type === 'Dentro' ? 'green' : 'gray')}</td><td>${new Date(l.created_at).toLocaleTimeString('es-MX')}</td></tr>`).join('')}</table></section>
    <section><h3>Paquetería</h3><table><tr><th>Guía</th><th>Unidad</th><th>Estatus</th><th></th></tr>
    ${d.packages.map(p => `<tr><td>${esc(p.tracking)}</td><td>${esc(p.tower)} ${esc(p.unit)}</td><td>${badge(p.status, p.status === 'Entregado' ? 'green' : 'amber')}</td><td>${p.status !== 'Entregado' ? `<button class="small" onclick="deliverPkg(${p.id})">Entregar</button>` : ''}</td></tr>`).join('')}</table></section></div>`;
  },
  async reservations() {
    const d = await api('/api/reservations');
    return `<section><h3>Nueva reserva</h3><form id="rform" class="grid3">
      <select name="amenity">${d.amenities.map(a => `<option>${a}</option>`).join('')}</select>
      <input name="unit_id" placeholder="ID de unidad" type="number" required>
      <input name="date" type="date" required>
      <select name="block"><option>09:00-11:00</option><option>12:00-14:00</option><option>16:00-18:00</option><option>18:00-20:00</option></select>
      <button>Reservar</button></form><p class="muted small">Aforo y duración según la amenidad. Las unidades con adeudo quedan bloqueadas.</p></section>
    <table><tr><th>Amenidad</th><th>Unidad</th><th>Fecha</th><th>Bloque</th><th>Estatus</th><th></th></tr>
    ${d.reservations.map(r => `<tr><td>${esc(r.amenity)}</td><td>${esc(r.tower)} ${esc(r.unit)}</td><td>${r.date}</td><td>${esc(r.block)}</td><td>${badge(r.status, r.status === 'Aprobada' ? 'green' : r.status === 'Bloqueada por mantenimiento' ? 'red' : 'amber')}</td>
      <td>${r.status === 'Pendiente' ? `<button class="small" onclick="revRes(${r.id},'Aprobada')">Aprobar</button><button class="small" onclick="revRes(${r.id},'Rechazada')">Rechazar</button>` : ''}
      <button class="small" onclick="revRes(${r.id},'Bloqueada por mantenimiento')">Bloquear</button></td></tr>`).join('')}</table>`;
  },
  async incidents() {
    const list = await api('/api/incidents');
    return `<section><h3>Registrar incidencia</h3><form id="iform" class="grid3">
      <input name="title" placeholder="Título" required><select name="category"><option>Áreas comunes</option><option>Seguridad</option><option>Convivencia</option><option>Mantenimiento</option></select>
      <input name="unit_id" placeholder="ID de unidad (opcional)" type="number">
      <input name="description" placeholder="Descripción"><button>Registrar</button></form></section>
    <table><tr><th>Título</th><th>Categoría</th><th>Descripción</th><th>Estatus</th><th></th></tr>
    ${list.map(i => `<tr><td>${esc(i.title)}</td><td>${esc(i.category)}</td><td>${esc(i.description)}</td><td>${badge(i.status, i.status === 'Resuelta' ? 'green' : i.status === 'En proceso' ? 'amber' : 'red')}</td>
      <td>${i.status !== 'Resuelta' ? `<button class="small" onclick="updInc(${i.id},'En proceso')">En proceso</button><button class="small" onclick="updInc(${i.id},'Resuelta')">Resolver</button>` : ''}</td></tr>`).join('')}</table>`;
  },
  async conduct() {
    const d = await api('/api/conduct');
    return `<section><h3>Abrir reporte de conducta</h3><form id="coform" class="grid3">
      <input name="unit_id" placeholder="ID de unidad" type="number" required>
      <select name="classification"><option>Leve</option><option>Moderada</option><option>Grave</option><option>Reincidente</option></select>
      <input name="description" placeholder="Descripción (se cifra con AES-256)" required><button>Abrir expediente</button></form></section>
    <table><tr><th>Unidad</th><th>Descripción</th><th>Clasificación</th><th>Reincidencia</th><th>Estatus</th><th></th></tr>
    ${d.reports.map(r => `<tr><td>${esc(r.tower)} ${esc(r.unit)}</td><td>${esc(r.description)}</td><td>${badge(r.classification, r.classification === 'Reincidente' ? 'red' : 'amber')}</td><td>${r.reincidencia} reportes</td><td>${badge(r.status, 'gray')}</td>
      <td><button class="small" onclick="updConduct(${r.id},'Sancionado con multa')">Multa aplicable</button><button class="small" onclick="updConduct(${r.id},'Cerrado')">Cerrar</button></td></tr>`).join('')}</table>
    <section><h3>Evidencias</h3><table><tr><th>Reporte</th><th>Nota</th><th>Archivo</th></tr>
    ${d.evidence.map(e => `<tr><td>#${e.report_id}</td><td>${esc(e.note)}</td><td>${esc(e.filename || '—')}</td></tr>`).join('')}</table></section>`;
  },
  async comms() {
    const d = await api('/api/comms');
    return `<section><h3>Publicar noticia / comunicado</h3><form id="aform" class="grid3">
      <input name="title" placeholder="Título" required><select name="urgency"><option>Alta</option><option>Media</option><option>Informativa</option></select>
      <input name="publish_at" type="datetime-local"><input name="body" placeholder="Contenido"><button>Publicar</button></form></section>
    <table><tr><th>Título</th><th>Urgencia</th><th>Publicación</th><th>Fijada</th></tr>
    ${d.announcements.map(a => `<tr><td>${esc(a.title)}</td><td>${badge(a.urgency, a.urgency === 'Alta' ? 'red' : a.urgency === 'Media' ? 'amber' : 'gray')}</td><td>${a.publish_at ? new Date(a.publish_at).toLocaleString('es-MX') : '—'}</td><td>${a.pinned ? '📌' : ''}</td></tr>`).join('')}</table>
    <section><h3>Encuestas</h3><form id="pollform" class="grid2"><input name="question" placeholder="Pregunta de la encuesta" required><input name="options" placeholder="Opciones separadas por coma"><button>Crear encuesta</button></form>
    <table><tr><th>Pregunta</th><th>Opciones / votos</th><th>Estatus</th><th></th></tr>
    ${d.polls.map(p => `<tr><td>${esc(p.question)}</td><td>${p.options.map(o => `${esc(o.text)} (${o.votes})`).join(', ')}</td><td>${badge(p.status, p.status === 'Abierta' ? 'green' : 'gray')}</td><td>${p.status === 'Abierta' ? `<button class="small" onclick="closePoll(${p.id})">Cerrar</button>` : ''}</td></tr>`).join('')}</table></section>`;
  },
  async notifications() {
    const list = await api('/api/notifications');
    const counts = p => list.filter(n => n.priority === p).length;
    return `<div class="cards"><div class="card red"><b>${counts('Alta')}</b><span>Alta</span></div><div class="card amber"><b>${counts('Media')}</b><span>Media</span></div><div class="card"><b>${counts('Informativa')}</b><span>Informativa</span></div></div>
    <table><tr><th>Prioridad</th><th>Título</th><th>Detalle</th><th>Categoría</th><th>Leída</th><th></th></tr>
    ${list.map(n => `<tr><td>${badge(n.priority, n.priority === 'Alta' ? 'red' : n.priority === 'Media' ? 'amber' : 'gray')}</td><td>${esc(n.title)}</td><td>${esc(n.body)}</td><td>${esc(n.category)}</td><td>${n.is_read ? '✓' : '—'}</td><td>${!n.is_read ? `<button class="small" onclick="readNotif(${n.id})">Marcar leída</button>` : ''}</td></tr>`).join('')}</table>`;
  },
  async security() {
    const d = await api('/api/security');
    return `<section><h3>Cuentas de administrador autorizadas</h3><table><tr><th>Correo</th><th>Nombre</th><th>Creada</th></tr>
    ${d.admins.map(a => `<tr><td>${esc(a.email)}</td><td>${esc(a.name)}</td><td>${new Date(a.created_at).toLocaleString('es-MX')}</td></tr>`).join('')}</table>
    <p class="muted small">Cada cuenta tiene su propio bloqueo por intentos, reto OTP y sesión. Cambiar la contraseña solo afecta a la cuenta de la sesión actual.</p></section>
    <section><h3>Cambiar mi contraseña</h3><form id="pwform" class="grid3">
      <input name="current" type="password" placeholder="Contraseña actual" required>
      <input name="next" type="password" placeholder="Contraseña nueva (mín. 10 caracteres)" required><button>Cambiar contraseña</button></form></section>
    <section><h3>Estado de cifrado por tabla</h3><table><tr><th>Tabla</th><th>Estado</th></tr>
    ${Object.entries(d.settings.encryption_status || {}).map(([t, s]) => `<tr><td>${esc(t)}</td><td>${badge(s, 'green')}</td></tr>`).join('')}</table>
    <p class="muted small">2FA: ${d.settings.two_factor ? 'activado' : 'desactivado'} · Inactividad: ${d.settings.inactivity_minutes} min · Bloqueo tras ${d.settings.max_attempts} intentos (${d.settings.lock_minutes} min).</p>
    <a href="/api/security/backup" target="_blank"><button>Descargar respaldo cifrado (JSON)</button></a></section>
    <section><h3>Bitácora de auditoría</h3><table><tr><th>Fecha</th><th>Admin</th><th>IP</th><th>Acción</th><th>Detalle</th></tr>
    ${d.audit.map(a => `<tr><td>${new Date(a.created_at).toLocaleString('es-MX')}</td><td>${esc(a.admin_email || '—')}</td><td>${esc(a.ip || '—')}</td><td>${esc(a.action)}</td><td>${esc(a.details || '')}</td></tr>`).join('')}</table></section>`;
  },
};

async function revealUnit(id) {
  const d = await api(`/api/units/${id}/reveal`, { method: 'POST', body: JSON.stringify({ field: 'todos' }) });
  $('#reveal').innerHTML = `<section><h3>Datos revelados (queda en bitácora)</h3><p><b>${esc(d.owner_name)}</b> · ${esc(d.owner_email)} · ${esc(d.owner_phone)}</p><p class="muted small">Residentes: ${esc(JSON.stringify(d.residents))} · Emergencia: ${esc(JSON.stringify(d.emergency_contacts))} · Vehículos: ${esc(JSON.stringify(d.vehicles))}</p></section>`;
}
async function delUnit(id) { if (confirm('¿Eliminar esta unidad?')) { await api('/api/units/' + id, { method: 'DELETE' }); showView('units'); } }
async function reviewPay(id, approve) { await api(`/api/payments/${id}/review`, { method: 'POST', body: JSON.stringify({ approve }) }); showView('finances'); }
async function accessEvent(id, event) { await api(`/api/passes/${id}/access`, { method: 'POST', body: JSON.stringify({ event }) }); showView('access'); }
async function deliverPkg(id) { await api(`/api/packages/${id}/deliver`, { method: 'POST' }); showView('access'); }
async function revRes(id, status) { await api('/api/reservations/' + id, { method: 'PUT', body: JSON.stringify({ status }) }); showView('reservations'); }
async function updInc(id, status) { await api('/api/incidents/' + id, { method: 'PUT', body: JSON.stringify({ status }) }); showView('incidents'); }
async function updConduct(id, status) { await api('/api/conduct/' + id, { method: 'PUT', body: JSON.stringify({ status }) }); showView('conduct'); }
async function closePoll(id) { await api(`/api/polls/${id}/close`, { method: 'POST' }); showView('comms'); }
async function readNotif(id) { await api(`/api/notifications/${id}/read`, { method: 'POST' }); showView('notifications'); }


// ---------- Pases QR ----------
let lastPass = null;
const qrUrl = code => 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(code);
function qrHtml(code, visitor) {
  const wa = 'https://wa.me/?text=' + encodeURIComponent(`Pase de visita — Conjunto Residencial Almina\nVisitante: ${visitor || ''}\nCódigo: ${code}`);
  return `<div class="qr-box"><img src="${qrUrl(code)}" alt="Código QR del pase ${esc(code)}" width="220" height="220"><p><b>${esc(code)}</b>${visitor ? ' · ' + esc(visitor) : ''}</p><p><a href="${qrUrl(code)}" target="_blank" rel="noopener"><button type="button" class="small">Descargar QR</button></a> <a href="${wa}" target="_blank" rel="noopener"><button type="button" class="small">Compartir por WhatsApp</button></a></p><p class="muted small">En caseta se valida con este código.</p></div>`;
}
function showPassQR(code, visitor) {
  const box = $('#qr-box');
  if (!box) return;
  box.innerHTML = `<section><h3>Pase — QR para escanear</h3>${qrHtml(code, visitor)}</section>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// Delegated form handling (los formularios se renderizan con innerHTML).
document.addEventListener('submit', async e => {
  const f = e.target; if (!f.id) return;
  const data = Object.fromEntries(new FormData(f));
  try {
    if (f.id === 'uform') { e.preventDefault(); data.indiviso = parseFloat(data.indiviso) || 0; await api('/api/units', { method: 'POST', body: JSON.stringify(data) }); showView('units'); }
    else if (f.id === 'cform') { e.preventDefault(); data.unit_id = +data.unit_id; data.amount = +data.amount; await api('/api/charges', { method: 'POST', body: JSON.stringify(data) }); showView('finances'); }
    else if (f.id === 'pform') { e.preventDefault(); data.unit_id = +data.unit_id; const r = await api('/api/passes', { method: 'POST', body: JSON.stringify(data) }); lastPass = { code: r.code, visitor_name: data.visitor_name }; showView('access'); }
    else if (f.id === 'rform') { e.preventDefault(); data.unit_id = +data.unit_id; await api('/api/reservations', { method: 'POST', body: JSON.stringify(data) }); showView('reservations'); }
    else if (f.id === 'iform') { e.preventDefault(); if (data.unit_id) data.unit_id = +data.unit_id; await api('/api/incidents', { method: 'POST', body: JSON.stringify(data) }); showView('incidents'); }
    else if (f.id === 'coform') { e.preventDefault(); data.unit_id = +data.unit_id; await api('/api/conduct', { method: 'POST', body: JSON.stringify(data) }); showView('conduct'); }
    else if (f.id === 'aform') { e.preventDefault(); await api('/api/announcements', { method: 'POST', body: JSON.stringify(data) }); showView('comms'); }
    else if (f.id === 'pollform') { e.preventDefault(); await api('/api/polls', { method: 'POST', body: JSON.stringify({ question: data.question, options: (data.options || '').split(',').map(s => s.trim()).filter(Boolean) }) }); showView('comms'); }
    else if (f.id === 'pwform') { e.preventDefault(); await api('/api/security/change-password', { method: 'POST', body: JSON.stringify(data) }); alert('Contraseña cambiada.'); }
  } catch (ex) { e.preventDefault(); alert(ex.message); }
});

if (localStorage.getItem('token')) { (async () => { try { const me = await api('/api/auth/me'); email = me.email; showApp(); } catch { localStorage.removeItem('token'); } })(); }
