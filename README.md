# Panel Administrativo de Condominios — Conjunto Residencial Almina

Panel administrativo (español) para la gestión integral de un condominio, listo para desplegar en **Railway** con datos reales y base de datos PostgreSQL persistente.

> **Este proyecto es independiente de Muse.** No es la versión de demostración: guarda datos en PostgreSQL, las contraseñas solo existen como hash PBKDF2 y la PII se cifra con AES-256.

## Qué incluye

- **Login de administrador** con correo + contraseña, **2FA/OTP** (código de 6 dígitos), bloqueo temporal tras 5 intentos fallidos, sesiones **JWT de 30 minutos** y cierre por inactividad de 15 minutos (con contador visible).
- **Dashboard** con KPIs: cobranza del mes, saldo en caja, adeudos vencidos, visitas activas, incidencias abiertas y actividad reciente.
- **Padrón** de unidades y residentes con PII cifrada AES-256, datos enmascarados y botón **Revelar** auditado.
- **Finanzas**: cuotas ordinarias, extraordinarias y multas, **recargo del 5%** en cuotas vencidas, comprobantes **SPEI** con clave de rastreo cifrada, conciliación (aprobar/rechazar) y estados de cuenta.
- **Accesos y caseta**: pases QR, bitácora Dentro/Salió y paquetería.
- **Calendario maestro** de 6 amenidades (Cancha de Pádel, Salón de Eventos, Salón de Adultos, Salón de Jóvenes, Gym/Gimnasio, Alberca) con bloqueo por adeudo, aprobar/rechazar/reprogramar y bloqueo por mantenimiento.
- **Incidencias** y **vecino problemático**: expediente cifrado, reincidencia, evidencias y estatus; sancionar con multa genera el cargo en Finanzas.
- **Noticias/comunicados** con urgencia y programación, **encuestas** y **centro de notificaciones** (Alta/Media/Informativa).
- **Seguridad**: estado de cifrado por tabla, bitácora de auditoría (IP, fecha, hora, acción), cambio de contraseña por cuenta y **respaldo cifrado** descargable (JSON, PII sigue cifrada).
- **Dos administradores autorizados**: `admin@almina.com` y `admin1@almina.com`, cada uno con su propio bloqueo, OTP y sesión. La barra lateral muestra el correo de la sesión.

Datos de ejemplo: Residencial Bosque Real / Conjunto Residencial Almina, CDMX — 12 unidades (Torre A, Depto 402, etc.), cuota mensual de $4,620.

## Stack

Node.js 20+ · Express · PostgreSQL (`pg`) · JWT · AES-256-GCM + PBKDF2 (solo `crypto` de Node, sin dependencias nativas). El mismo servicio sirve la API (`/api/*`) y el frontend (`public/`).

## Seguridad: contraseñas

**NUNCA hay contraseñas en texto plano en este repositorio.** Las contraseñas de administrador se configuran únicamente por **variables de entorno** y se guardan solo como hash PBKDF2 (100 000 iteraciones, SHA-512) con sal aleatoria:

| Variable | Descripción |
|---|---|
| `ADMIN_EMAIL` | Correo del administrador principal (por defecto `admin@almina.com`) |
| `ADMIN_PASSWORD` | Contraseña del administrador principal (**obligatoria**) |
| `ADMIN1_EMAIL` | Correo del segundo administrador (por defecto `admin1@almina.com`) |
| `ADMIN1_PASSWORD` | Contraseña de Admin1. Si se deja vacía, usa la misma que `ADMIN_PASSWORD` |
| `JWT_SECRET` | Secreto para firmar los JWT (**obligatorio en producción**) |
| `ENCRYPTION_KEY` | Llave AES-256 en hexadecimal, 64 caracteres (**obligatoria en producción**; sin ella los datos cifrados no sobreviven a un reinicio) |
| `DATABASE_URL` | La inyecta Railway al añadir PostgreSQL |
| `PORT` | Lo inyecta Railway |

Generar secretos:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # para JWT_SECRET y ENCRYPTION_KEY (genera uno distinto para cada uno)
```

El código **OTP** se entrega por correo solo si se configura SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). Si no hay SMTP, el código se escribe en los **logs del servidor** (Railway → Deployments → View logs) y nunca se devuelve en la respuesta de la API.

## Despliegue en Railway (paso a paso)

1. **Sube este proyecto a GitHub** (repo `Guillex1180/Almina`, rama `main`):
   ```bash
   git add .
   git commit -m "Panel Administrativo Almina — versión desplegable para Railway"
   git push origin main
   ```
2. **Crea una cuenta en Railway** (https://railway.app) entrando con tu cuenta de GitHub. Prueba gratis de $5 por 30 días, sin tarjeta para empezar.
3. **New Project → Deploy from GitHub repo** → elige `Guillex1180/Almina` → **Deploy Now**.
4. **Añade PostgreSQL**: en el lienzo del proyecto, **New → Database → Add PostgreSQL**. Railway inyecta `DATABASE_URL` automáticamente en el servicio.
5. **Configura las variables de entorno** en el servicio (pestaña **Variables**):
   - `ADMIN_PASSWORD` = la contraseña que elijas para `admin@almina.com`
   - `ADMIN1_PASSWORD` = la contraseña de `admin1@almina.com` (o déjala vacía para usar la misma)
   - `JWT_SECRET` = un secreto generado como se indica arriba
   - `ENCRYPTION_KEY` = una llave de 64 caracteres hex generada como se indica arriba
   - (Opcional) `ADMIN_EMAIL` / `ADMIN1_EMAIL` si quieres otros correos, y las variables SMTP.
6. **Genera el dominio**: en el servicio, **Settings → Networking → Generate Domain**. Obtendrás una dirección `*.up.railway.app`.
7. **Redeploy** (si el primer despliegue fue antes de configurar las variables) y abre el dominio.
8. **Primer login**: entra con `admin@almina.com` y la contraseña de `ADMIN_PASSWORD`. El código OTP está en los logs del servicio en Railway (o en tu correo si configuraste SMTP). Cambia las contraseñas desde **Seguridad** cuando quieras; cada cuenta cambia solo la suya.

> Las tablas y los datos de ejemplo se crean automáticamente al arrancar (migración + seed). Si las cuentas admin ya existen, el seed no las sobrescribe: para cambiar una contraseña, usa **Seguridad → Cambiar mi contraseña** dentro del panel o borra la fila en la tabla `admins` y vuelve a desplegar con la nueva variable.

## Desarrollo local

```bash
cp .env.example .env   # rellena ADMIN_PASSWORD, JWT_SECRET y ENCRYPTION_KEY
# Necesitas PostgreSQL local y DATABASE_URL en .env, por ejemplo:
# DATABASE_URL=postgresql://postgres:postgres@localhost:5432/almina
npm install
npm start              # http://localhost:3000 — /api/health para verificar
```

## Estructura

```
server/
  index.js    API Express + rutas + arranque (migración + seed)
  db.js       Pool de PostgreSQL, migraciones y bitácora de auditoría
  crypto.js   AES-256-GCM, PBKDF2, OTP
  seed.js     Cuentas admin (por env) + datos de ejemplo de Bosque Real
public/
  index.html  Login + OTP + consola del panel
  app.js      SPA (dashboard, padrón, finanzas, accesos, calendario, incidencias, conducta, noticias, notificaciones, seguridad)
  styles.css
railway.json  Configuración de despliegue para Railway (Nixpacks, healthcheck)
Dockerfile    Alternativa para despliegue con contenedor
```

## Notas

- El OTP vence a los 5 minutos. Tras 5 intentos fallidos de contraseña, la cuenta se bloquea 15 minutos.
- El respaldo de **Seguridad** descarga un JSON con la PII todavía cifrada; para restaurarlo haría falta la misma `ENCRYPTION_KEY`.
- Costo orientativo en Railway: prueba de $5 (30 días); después el plan Hobby desde $5/mes. Verifica los precios vigentes en https://railway.app/pricing.
