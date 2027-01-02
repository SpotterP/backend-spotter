# Configurar Nightmail, el servidor propio de correo

Lo que la API manda por correo hoy es **solo el enlace de restablecer la contraseña** (`POST /auth/forgot-password`).
Hasta ahora ese envío dependía de la cuenta de Gmail del equipo. Desde la tarjeta #223 sale por **Nightmail**
([`anomalyco/nightmail`](https://github.com/anomalyco/nightmail)), el servidor propio del equipo.

```
API de Spotter ──HTTPS + Bearer──> Nightmail (API) ──SES──> buzón de Marta
```

Gmail no aparece en ninguna parte del código: no hay cuenta de Google, ni credenciales de Google, ni segunda vía.

## Cómo elige la API por dónde mandar

`src/services/MailService.ts` usa la **primera** vía que esté configurada, y solo esa:

| Orden | Vía | Cuándo se usa | Variables |
|---|---|---|---|
| 1 | **Nightmail** (API HTTP) | `NIGHTMAIL_API_URL` **y** `NIGHTMAIL_API_KEY` están puestas | `NIGHTMAIL_API_URL`, `NIGHTMAIL_API_KEY`, `NIGHTMAIL_TIMEOUT_MS` |
| 2 | SMTP | Nightmail no está y `SMTP_HOST` está | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_TIMEOUT_MS` |
| 3 | Consola (solo desarrollo) | Ninguna de las dos | — |
| — | Ninguna (solo producción) | Ninguna de las dos | — |

- Si una vía está configurada y **falla**, la API **no** reintenta por otra: apunta el fallo en el log y ya está.
- El remitente de las dos primeras vías es `SMTP_FROM`. En producción tiene que ser un **dominio verificado en Nightmail**.
- La respuesta de `POST /auth/forgot-password` es **204 siempre** (exista el email o no, y falle o no el correo): no se
  filtra qué cuentas existen y un correo caído no rompe la recuperación de contraseña.

## Qué manda la API a Nightmail

`POST {NIGHTMAIL_API_URL}/v1/emails/send`, con `Authorization: Bearer {NIGHTMAIL_API_KEY}` y:

```json
{
  "from": "Spotter <no-reply@tu-dominio-verificado>",
  "to": ["marta@example.com"],
  "subject": "Restablece tu contraseña de Spotter",
  "text": "… http://tu-web/restablecer?token=…"
}
```

- Nightmail contesta **202** (`{ "id": "eml_…", "status": "queued" }`): encolado, no entregado.
- Si contesta `4xx`/`5xx`, la API apunta `HTTP <status>` y el cuerpo de error (`error.code`, `requestId`) en el log.
- **No se manda `Idempotency-Key`** a propósito: Nightmail deduplica por clave durante semanas, y una clave fija
  convertiría dos «he olvidado mi contraseña» seguidos en un solo correo. La API no reintenta sola, así que no la necesita.
- Contrato completo: `api/openapi.json` del repo de Nightmail (`/v1/emails/send`, esquema `SendEmailInput`).

## Configuración paso a paso (lo que hay que hacer una vez)

### 1. Tener Nightmail arriba, con una URL pública HTTPS

- Instalación self-hosted: `api/README.md` del repo de Nightmail (Docker o Cloudflare). **Esto queda fuera de esta
  tarjeta**: lo instala quien lleve despliegue, junto con su base de datos y su sign-in OIDC.
- Anota la URL pública, por ejemplo `https://mail.tu-dominio.com`. Será `NIGHTMAIL_API_URL`, **sin barra final**.

### 2. Verificar el dominio remitente en el espacio de Nightmail

- Panel → **Domains** → añadir el dominio (o subdominio) desde el que firmará Spotter.
- Publicar los registros DNS que da Nightmail (SPF, DKIM y el de DMARC si toca) y esperar a **Verified**.
- El `from` de los correos tiene que ser de ese dominio, o de un subdominio suyo, o Nightmail los rechaza.

### 3. Crear una clave de API que solo envíe

- Panel → **API keys** → crear una clave de tipo **Send only**, restringida a ese dominio. No hace falta una clave de
  administración: la API de Spotter solo envía.
- Guardarla en el gestor de secretos del despliegue (nunca en git, nunca en la app ni en la web).

### 4. Poner las variables en el entorno de la API

```dotenv
NIGHTMAIL_API_URL=https://mail.tu-dominio.com
NIGHTMAIL_API_KEY=<clave send-only>
NIGHTMAIL_TIMEOUT_MS=10000
SMTP_FROM=Spotter <no-reply@tu-dominio-verificado>

# Para que Nightmail sea la única vía, dejar el SMTP vacío en producción:
SMTP_HOST=
SMTP_USER=
SMTP_PASS=
```

`NIGHTMAIL_TIMEOUT_MS` es el tiempo máximo por petición: si Nightmail no contesta en ese tiempo, el fallo va al log y
la conexión se suelta (no queda colgada).

### 5. Comprobar que sale de verdad

1. `POST /auth/forgot-password` con el email de una cuenta real → **204**.
2. Mirar el buzón: el correo tiene que llegar desde el dominio verificado, con el enlace y el código de siempre.
3. En Nightmail, **Emails** (o `GET /v1/emails`) tiene que aparecer el envío con estado `queued`/`sent`.
4. Abrir el enlace y cambiar la contraseña: `POST /auth/reset-password` → **204**, y el login con la nueva → **200**.
5. Si quieres probar sin buzón real, manda a los simuladores de SES: `success@simulator.amazonses.com`,
   `bounce@simulator.amazonses.com`, `complaint@simulator.amazonses.com`.

## Entorno local

- Sin `NIGHTMAIL_*` y sin `SMTP_HOST`, el correo se escribe en la consola de la API (`[correo de prueba] Para: …`): se ve
  el enlace y el código, y los tests lo leen de ahí. No hace falta ningún servidor de correo para desarrollar.
- Los tests no salen a la red: `test/mail-nightmail.test.ts` usa un doble HTTP local de la API de Nightmail y
  `test/mail-smtp.test.ts` un doble de SMTP.

## Errores típicos

| Log / respuesta | Qué significa | Qué mirar |
|---|---|---|
| `HTTP 401` | Clave ausente, revocada o mal copiada | `NIGHTMAIL_API_KEY` en el entorno |
| `HTTP 403` con `DOMAIN_NOT_VERIFIED` / `SENDER_*` | El `from` no es de un dominio verificado | dominio y `SMTP_FROM` |
| `HTTP 422` | Body inválido (subject vacío, destinatario raro…) | el `code` del log y el contrato |
| `HTTP 429` | Límite diario del espacio (según su sender score) | límites del espacio en Nightmail |
| `HTTP 503` | Nightmail no está disponible | salud del despliegue de Nightmail |
| `No se pudo enviar el correo a … por Nightmail` | No hubo respuesta (red, DNS, timeout) | URL, red y `NIGHTMAIL_TIMEOUT_MS` |
| `NIGHTMAIL_API_URL y NIGHTMAIL_API_KEY (o SMTP_HOST) no estan en el .env` | Producción sin ninguna vía | variables del entorno |

En todos los casos el correo **no** se manda por otra vía: no hay cuenta de Gmail de reserva.

## Lo que queda fuera de esta tarjeta

- Instalar/desplegar Nightmail, su base de datos y su sign-in (despliegue).
- DNS del dominio remitente (despliegue).
- El arte de las plantillas: hoy el correo es texto plano; si se quiere HTML, se añade aquí sin tocar Nightmail.

## Checklist

- [ ] Nightmail desplegado con URL HTTPS.
- [ ] Dominio remitente verificado (SPF/DKIM) y en **Verified**.
- [ ] Clave **send-only** creada y guardada en el gestor de secretos.
- [ ] `NIGHTMAIL_API_URL`, `NIGHTMAIL_API_KEY`, `SMTP_FROM` puestas en el entorno de la API.
- [ ] `SMTP_HOST` vacío en producción (para que no haya plan B).
- [ ] `POST /auth/forgot-password` → 204, correo recibido y contraseña restablecida con el enlace.
- [ ] El envío aparece en Nightmail y no hay ningún error en el log de la API.
