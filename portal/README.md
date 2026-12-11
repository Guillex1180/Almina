# Portal de Residente — Conjunto Residencial Almina

Portal de residente (usuario) para Conjunto Residencial Almina, listo para
desplegar en **Render** (plan gratuito). Comparte la **misma base de datos
PostgreSQL** que el Panel Administrativo (`almina-db`): lee las unidades,
cargos, pagos, pases, reservas, comunicados e incidencias del esquema del
panel. No crea migraciones en conflicto: las tablas del panel se crean con
`IF NOT EXISTS` y solo añade la tabla `residents` (auth de residentes).

Panel Administrativo en vivo: https://almina-wj7l.onrender.com

## Qué incluye

- Login de residente (Torre A, Depto 402) con contraseña por env y OTP en dos
  pasos. En modo pruebas el código se muestra en pantalla.
- Tarjeta financiera: Al corriente / Adeudo, cuota mensual $4,620, cargos con
  recargo del 5% en vencidas, pagos SPEI y subida de comprobante SPEI
  (nombre de archivo + clave de rastreo; queda En revisión).
- Pases QR: crea pases Visita / Paquetería / Servicio y muestra el **QR real
  escaneable** (api.qrserver.com) con descarga y compartir por WhatsApp.
- Reservas de las 6 amenidades (Cancha de Pádel, Salón de Eventos, Salón de
  Adultos, Salón de Jóvenes, Gym/Gimnasio, Alberca) por fecha y bloque;
  bloqueadas si la unidad tiene adeudos.
- Tablón de comunicados con urgencia, reporte de incidencias y perfil de la
  unidad (residentes, contactos de emergencia, vehículos) descifrando la PII
  con la misma `ENCRYPTION_KEY` del panel.
- Corrección del bug del panel: `styles.css` incluye
  `[hidden]{display:none!important}` para que la vista de login desaparezca
  de verdad tras el login con OTP.

## Despliegue en Render (gratis)

El código vive en el mismo repositorio del panel
(`Guillex1180/Almina`), en la carpeta `portal/`. **Antes de desplegar, copia
esta carpeta a la raíz del repo como `portal/`** (o sube su contenido a esa
carpeta en GitHub), porque Render despliega desde un repositorio con
*Root Directory*.

1. En Render: **New → Web Service** → conecta el repo `Guillex1180/Almina`.
2. **Root Directory:** `portal` · **Runtime:** Node · **Build Command:**
   `npm install` · **Start Command:** `npm start` · **Health Check Path:**
   `/api/health` · **Plan:** Free · **Región:** Oregon (igual que el panel).
3. Base de datos: no crees otra. En el servicio, **Environment → Add
   Environment Variable → DATABASE_URL** y elige **Add Link → almina-db**
   (la base ya existente del panel). Render inyecta la `DATABASE_URL` de esa
   base compartida.
4. Variables de entorno (Environment → Add Environment Variable):
   - `RESIDENT_PASSWORD` — contraseña de residente.402@almina.com (obligatoria;
     sin ella la cuenta no se crea). Usa la misma del portal de Muse.
   - `JWT_SECRET` — **el mismo valor que el del Panel Administrativo**.
   - `ENCRYPTION_KEY` — **el mismo valor (64 hex) que el del Panel
     Administrativo**. Sin él no se puede descifrar la PII del panel.
   - `RESIDENT_EMAIL` — opcional, por defecto `residente.402@almina.com`.
   - `SHOW_OTP_ON_SCREEN` — `true` para pruebas (el OTP se muestra en
     pantalla y se prellena). **Apagar con `false` cuando ya no sea de
     pruebas.**
   - `NODE_ENV` — `production`.
5. **Deploy.** Render asigna la URL pública `https://<nombre>.onrender.com`.
   Verifica `https://<nombre>.onrender.com/api/health` → `{"ok":true,...}`.

Notas del plan gratuito: el servicio se duerme tras ~15 min sin uso y tarda
~50 s en despertar. La base `almina-db` gratis expira el 9 ene 2027 si no se
actualiza a pago.

## Desarrollo / pruebas locales

```bash
npm install
node test-local.js   # pruebas contra Postgres en memoria (pg-mem)
```

`test-local.js` cubre: health, login (rechaza contraseña mala), OTP en
pantalla en modo pruebas, OTP incorrecto rechazado, sesión JWT, dashboard
(cuota $4,620, adeudo, SPEI enmascarada), reserva bloqueada por adeudo,
comprobante SPEI, reserva sin adeudo y choque de horarios, pase QR con
código ALM-, comunicados, incidencias y perfil con PII enmascarada.

Para arrancar el servidor local con una base real:

```bash
DATABASE_URL=postgresql://... JWT_SECRET=... ENCRYPTION_KEY=... \
RESIDENT_PASSWORD=... npm start
```
