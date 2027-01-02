# EA-Proyecto-Backend

## Instalar las dependencias

```
npm install
```

Antes de arrancar, copia la plantilla de variables de entorno. Sin `JWT_SECRET` y `JWT_REFRESH_SECRET` la API
no arranca:

```
cp env.example .env
```

## Ejecutar

Mientras programas, arranca la API en modo desarrollo; se reinicia sola cada vez que guardas un archivo:

```
npm run dev
```

Comprueba que responde en <http://localhost:1337/ping> (debe devolver `{"hello":"world"}`). La
documentación de la API está en <http://localhost:1337/api-docs>.

Para ejecutar la versión compilada, como en un servidor:

```
npm run build
npm start
```

`npm run build` compila de TypeScript a JavaScript en `build/`. Si cambias el código, vuelve a ejecutarlo
antes de `npm start`.

Para analizar el código con Oxlint (solo `src/`, porque `build/` es código generado):

```
npm run lint
```

Y para aplicar las correcciones automáticas que tenga:

```
npm run lint:fix
```

### Hook de Git: linter antes de cada commit

Al hacer `npm install` se activa solo un hook de Git (`.githooks/pre-commit`, lo configura el script `prepare`).
Antes de cada `git commit` pasa `npm run lint`: si el linter encuentra un error, el commit se cancela y dice qué arreglar.
Si hace falta, se puede saltar una vez con `git commit --no-verify`, pero lo normal es arreglar el aviso.

## Endpoints

Todo salvo `/auth/*`, `/ping` y `/api-docs` pide el token en la cabecera `Authorization: Bearer <token>`.

| Método | Ruta | Quién puede | Qué hace |
|---|---|---|---|
| POST | `/auth/register` | cualquiera | Crea un usuario `USER`: 201 `{ user }`, sin token |
| POST | `/auth/login` | cualquiera | Devuelve `{ token, user }` y el refresh token en la cookie HttpOnly `refreshToken`, o 401. La app (`X-Client: mobile`) lo recibe como `refreshToken` en el cuerpo |
| POST | `/auth/keycloak` | cualquiera | Entra con `{ accessToken }` de Keycloak (ver "Entrar con Keycloak"): 200 igual que `/auth/login`, 401 si el token no vale, 503 si Keycloak no está configurado o no responde |
| POST | `/auth/admin/login` | solo `ADMIN` | Login del backoffice: 200 igual que `/auth/login`, 401 si las credenciales no son correctas, 403 si el usuario no es `ADMIN` |
| POST | `/auth/forgot-password` | cualquiera | Pide el correo para recuperar la contraseña con `{ email }`: **204 exista el email o no** (no revela qué emails están registrados). Con límite de intentos |
| POST | `/auth/reset-password` | cualquiera | Elige la contraseña nueva con `{ token, newPassword }` (8 caracteres o más): 204. Token no válido, ya usado o caducado: **400** con `code: INVALID_RESET_TOKEN`. Cierra todas las sesiones. Con límite de intentos |
| POST | `/auth/refresh` | su refresh token | Devuelve un `{ token }` nuevo o 401. Un navegador manda la cookie (sin cuerpo); la app, `{ refreshToken }` con `X-Client: mobile` |
| GET | `/users` | cualquier sesión | Lista de usuarios: solo `_id` y `name`. Un `ADMIN` ve todos; el resto, solo los activos |
| POST | `/users` | `ADMIN` | Crea un usuario: 201 `{ user }` |
| GET | `/users/me` | cualquier sesión | Mi perfil: `{ user }` con `_id`, `name`, `email` y `role` |
| PUT | `/users/me` | cualquier sesión | Edita mi nombre y/o mi email (al menos uno): 200 `{ user }`. El rol no se puede cambiar (422) y un email repetido da 409 |
| PUT | `/users/me/password` | cualquier sesión | Cambia mi contraseña con `{ currentPassword, newPassword }` (8 caracteres o más): 204. Si la actual no es correcta, **400** con `code: WRONG_PASSWORD` (no es un 401, para que los clientes no cierren la sesión). Cierra todas las sesiones: hay que volver a entrar. Con límite de intentos |
| GET | `/users/:userId` | `ADMIN` | Devuelve `{ user }` o 404 |
| PUT | `/users/:userId` | `ADMIN` | Actualiza el usuario; devuelve `{ user }` y 404 si no existe |
| DELETE | `/users/:userId` | `ADMIN` | Borrado lógico (`isDeleted`): 204 o 404. Un admin no puede borrarse a sí mismo |
| PATCH | `/users/:userId/restore` | `ADMIN` | Recupera el usuario borrado (`isDeleted: false`): 200 o 404; 409 si ya hay otro activo con el mismo nombre/email |
| DELETE | `/users/:userId/hard` | `ADMIN` | Borrado definitivo de la base de datos: 204 o 404 |
| GET | `/exercises` | cualquier sesión | Lista paginada de ejercicios, con buscador (por el nombre en español, inglés o catalán) y filtro por categoría. Un `ADMIN` ve todos; el resto, solo los activos |
| POST | `/exercises` | `ADMIN` | Crea un ejercicio: 201 `{ exercise }` |
| GET | `/exercises/:exerciseId` | cualquier sesión | Devuelve `{ exercise }` o 404. Si el ejercicio está borrado, 404 para quien no es `ADMIN` |
| PUT | `/exercises/:exerciseId` | `ADMIN` | Actualiza el ejercicio; devuelve `{ exercise }` y 404 si no existe o está borrado |
| DELETE | `/exercises/:exerciseId` | `ADMIN` | Borrado lógico (`isDeleted`): 204 o 404 |
| PATCH | `/exercises/:exerciseId/restore` | `ADMIN` | Recupera el ejercicio borrado (`isDeleted: false`): 200 o 404; 409 si ya hay otro activo con el mismo nombre/email |
| DELETE | `/exercises/:exerciseId/hard` | `ADMIN` | Borrado definitivo; lo quita también de las rutinas: 204 o 404 |
| GET | `/workouts` | cualquier sesión | Lista paginada de rutinas, con buscador y filtro por día. Un `ADMIN` ve todas; el resto, solo las activas |
| POST | `/workouts` | `ADMIN` | Crea una rutina: 201 `{ workout }` |
| GET | `/workouts/:workoutId` | cualquier sesión | Devuelve `{ workout }` con sus ejercicios completos. Si la rutina está borrada, 404 para quien no es `ADMIN` |
| PUT | `/workouts/:workoutId` | `ADMIN` | Actualiza la rutina; devuelve `{ workout }` y 404 si no existe o está borrada |
| DELETE | `/workouts/:workoutId` | `ADMIN` | Borrado lógico (`isDeleted`): 204 o 404 |
| PATCH | `/workouts/:workoutId/restore` | `ADMIN` | Recupera la rutina borrado (`isDeleted: false`): 200 o 404; 409 si ya hay otro activo con el mismo nombre/email |
| DELETE | `/workouts/:workoutId/hard` | `ADMIN` | Borrado definitivo de la base de datos: 204 o 404 |
| GET | `/users/me/progress` | `USER` | Resumen de mis entrenamientos: cuántos, los días entrenados y los ejercicios más hechos |
| GET | `/users/me/progress/exercises/:exerciseId` | `USER` | Mis récords y mi evolución en un ejercicio (ver "Estadísticas por ejercicio"). 404 si el ejercicio no existe o está borrado; 200 con todo a 0 si nunca lo he hecho |
| GET | `/workout-templates` | cualquier sesión | Las plantillas de rutina (full body, empuje, tirón, pierna), por nombre, con sus ejercicios completos y sus series y repeticiones |
| POST | `/workout-templates/:templateId/copy` | `USER` | Copia una plantilla a mis rutinas: 201 `{ workout }` con una rutina nueva que es mía. 404 si la plantilla no existe o está borrada |
| GET | `/users/me/music` | `USER` | Estado de mi cuenta de música: `{ music: null }` si no hay ninguna conectada, o `{ music: { provider, accountName, playlist } }` (`playlist` es `{ id, name }` o null). Nunca devuelve tokens (ver "Música en el entreno") |
| POST | `/users/me/music/spotify` | `USER` | Conectar con Spotify con `{ code, redirectUri }`: 200 `{ music }`, 422 si el body no vale o Spotify rechaza el código, 503 si Spotify no está configurado o no responde |
| DELETE | `/users/me/music` | `USER` | Desconectar: revoca en Spotify (mejor esfuerzo) y borra la conexión guardada: 204 siempre |
| GET | `/users/me/music/playlists` | `USER` | Mis playlists de Spotify: 200 `{ playlists: [{ id, name, tracks }] }`. Sin conexión 409; Spotify caído 503 |
| PUT | `/users/me/music/playlist` | `USER` | Elige la playlist del entreno con `{ playlistId }`: 200 `{ music }`. Sin conexión 409, playlist inexistente o de otra persona 404, body inválido 422 |
| POST | `/users/me/sessions/{sessionId}/music` | `USER` | Guarda las canciones que sonaron en Spotify durante el entreno (entre `startedAt` y `finishedAt`, con 5 minutos de margen y hasta 50): 200 `{ session }` con `tracks`. Entreno de otra persona o inexistente 404, sin conexión 409, Spotify caído 503 |
| GET | `/ping` | cualquiera | Healthcheck: `{ hello: 'world' }` |

### Quién ve qué

Los listados de ejercicios, rutinas y usuarios, y el detalle de ejercicios y rutinas, son la misma ruta
para todo el mundo; lo que cambia es el contenido según el rol que va dentro del token:

- **`ADMIN`**: consulta todo, también los elementos borrados (`isDeleted: true`).
- **Cualquier otra sesión**: solo los elementos **activos**. Un elemento borrado no sale en los listados y su
  detalle responde 404, como si no existiera.

Un elemento está **activo** cuando su campo `isDeleted` es `false`. El borrado es siempre lógico: el documento
sigue en MongoDB con `isDeleted: true` y `deletedAt` con la fecha, y se puede recuperar con `PATCH /:id/restore` (`isDeleted` vuelve a `false`).
Las escrituras (`POST` y `PUT`) son solo de `ADMIN`.

Sin sesión, cualquier ruta salvo `/auth/*`, `/ping` y `/api-docs` responde 401: el token se comprueba antes de
mirar el rol, y un rol insuficiente responde 403. Un usuario borrado tampoco puede entrar: `POST /auth/login`
y `POST /auth/refresh` responden 401 con sus credenciales, como si no existiera.

Los cuerpos que se envían:

- **Ejercicios** (catálogo): `name` y `category` (una de `CHEST`, `BACK`, `LEGS`, `SHOULDERS`, `ARMS`, `CORE`, `CARDIO`).
- **Rutinas**: `name`, `description` (opcional), `days` (lista de `MONDAY` a `SUNDAY`, puede estar vacía) y
  `exercises`, una lista de `{ exercise, sets, reps }`: el id del ejercicio del catálogo y sus series y repeticiones
  en esa rutina. El orden de la lista es el orden de la rutina, y al leer cada `exercise` sale como objeto completo.
  Cada rutina tiene un dueño (`owner`) y el nombre es único por usuario.
- **Mis rutinas** (rol USER): `GET` y `POST /users/me/workouts`, y `GET`, `PUT` y `DELETE`
  `/users/me/workouts/:workoutId`. Cada usuario solo ve y toca las suyas; una rutina de otro responde 404.
- **Usuarios**: `name`, `email`, `password` (8 caracteres como mínimo) y `role` (`ADMIN` o `USER`).

## Plantillas de rutina

Rutinas ya hechas que un usuario copia a las suyas para no montarlas ejercicio a ejercicio. Las carga el seed (`templatesSeed` en `src/seed-data.ts`: Full body, Empuje, Tirón y Pierna); todavía no hay rutas para crearlas ni editarlas.

- `GET /workout-templates` las lista, ordenadas por nombre. Los ejercicios que ya no están en el catálogo no salen.
- `POST /workout-templates/:templateId/copy` crea una rutina **del usuario** con el nombre, la descripción y los ejercicios (con sus series y repeticiones) de la plantilla, y **sin días**. Si el usuario ya tiene una rutina activa con ese nombre, la copia se llama `Full body (2)`, `Full body (3)`... y no hay error de nombre repetido; si borra la rutina, el nombre vuelve a quedar libre.
- La copia es independiente: editarla no toca la plantilla ni las copias de otros.
- `npm run seed` crea las plantillas **aunque la base ya tenga datos**, siempre que no haya ninguna: así una base antigua las recibe sin tener que borrarla con `--reset`. `--reset` también borra las plantillas y las vuelve a crear.

## Estadísticas por ejercicio

`GET /users/me/progress/exercises/:exerciseId` calcula, con los entrenamientos guardados del usuario (no hace falta ningún modelo nuevo), su récord y su evolución en un ejercicio del catálogo. Responde `{ stats }` con:

- `maxWeight`: el peso más alto que ha levantado (0 si nunca lo ha hecho).
- `bestSet`: la serie con más peso `{ reps, weight, date }`. Con el mismo peso gana la de más repeticiones, y si siguen empatadas, la más antigua. `null` si nunca lo ha hecho.
- `totalVolume`: la suma de repeticiones × peso de todas sus series. `totalSets` y `sessions` (en cuántos entrenamientos lo ha hecho).
- `points`: **un punto por entrenamiento**, del más antiguo al más reciente, `{ date, sets, maxWeight, volume }` (la fecha es la de inicio del entrenamiento). Si el ejercicio sale dos veces en un mismo entrenamiento, se juntan en un punto. Un entrenamiento donde salió sin ninguna serie no cuenta.
- Solo cuentan los entrenamientos del propio usuario. Los pesos con decimales se redondean a 2 decimales al sumar.

## Pulsaciones

- `POST /users/me/heart-rate` con `{ bpm, date? }`: `bpm` entero de 30 a 220. Sin `date`, es hoy.
- `GET /users/me/heart-rate`: de la más reciente a la más antigua. `DELETE /users/me/heart-rate/:heartRateId`: borra una propia.
- Solo se guarda el número y el día. Salen en la descarga de datos (JSON) y se borran al eliminar la cuenta.

## Música en el entreno

Conecta la cuenta de una app de música (de momento **Spotify**) para enseñar la playlist del entreno que va a
empezar y las canciones que sonaron en un entreno terminado. La app nunca ve los tokens: el backend es el único
dueño de los tokens de Spotify y el proveedor queda aislado en `src/services/MusicService.ts`.

- `GET /users/me/music`: estado de la conexión. `{ music: null }` si no hay ninguna cuenta conectada, o
  `{ music: { provider, accountName, playlist } }` con la playlist elegida para el entreno (`null` si no hay).
  Nunca devuelve los tokens. Sin sesión, 401; con un rol que no es `USER`, 403.
- `POST /users/me/music/spotify` con `{ code, redirectUri }`: canjea en Spotify el código de autorización que la app
  recibió en su URL de vuelta, lee la cuenta (`/me`) y guarda la conexión (sustituye la anterior y quita la
  playlist elegida). Responde 200 `{ music }`; 422 si el body no vale o Spotify rechaza el código; 503 si Spotify no
  está configurado o no responde.
- `DELETE /users/me/music`: revoca la autorización en Spotify (mejor esfuerzo: si Spotify falla, la conexión local
  se borra igual) y borra la conexión guardada. Responde 204 siempre que haya sesión `USER`.
- `GET /users/me/music/playlists`: playlists de la cuenta conectada en Spotify, con su número de canciones:
  200 `{ playlists: [{ id, name, tracks }] }`. Sin conexión 409.
- `PUT /users/me/music/playlist` con `{ playlistId }`: comprueba que la playlist es de la cuenta conectada en
  Spotify y la guarda como playlist del entreno: 200 `{ music }`. Sin conexión 409, playlist inexistente o de otra
  persona 404, body inválido 422.
- `POST /users/me/sessions/{sessionId}/music`: coge las canciones que sonaron en Spotify (`/me/player/recently-played`)
  entre `startedAt` y `finishedAt` del entrenamiento, con un margen de 5 minutos en cada lado y un tope de 50
  canciones, y las guarda en el entrenamiento: 200 `{ session }` con `tracks` (`[{ title, artist, playedAt }]`).
  Repetir la llamada sustituye las canciones guardadas. Entrenamiento de otra persona o inexistente 404; sin
  conexión 409; Spotify caído 503.
- El objeto `session` de las respuestas de entrenamientos (`POST`/`GET /users/me/sessions`, `GET
  /users/me/sessions/:id` y las de amigas) incluye `tracks`, la lista vacía si no tiene canciones.
- **Los tokens de Spotify solo viven en el servidor** (modelo `MusicConnection`, colección `musicconnections`, una por
  usuario): la API nunca los devuelve y se borran con la cuenta (`DELETE /users/me` y el borrado definitivo de un
  admin). Si el access token caduca se renueva solo con el refresh token.
- Configuración: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI`, `SPOTIFY_API_BASE_URL`
  (por defecto `https://api.spotify.com/v1`), `SPOTIFY_ACCOUNTS_BASE_URL` (por defecto `https://accounts.spotify.com`)
  y `SPOTIFY_TIMEOUT_MS` (por defecto 15000), ver `env.example`. Sin client id o client secret, las rutas que
  hablan con Spotify responden 503.

## Seguridad

- **Límite de intentos:** `POST /auth/login`, `/auth/admin/login`, `/auth/keycloak` y `/auth/register` aceptan 10 peticiones por IP cada 15 minutos
  (`AUTH_RATE_LIMIT_MAX` y `AUTH_RATE_LIMIT_WINDOW_MINUTES`). `/auth/refresh` acepta 6 veces más, porque se llama solo cada vez que caduca el token
  y varias personas pueden compartir IP. Al pasarse, la API responde `429` con `{ message, code: 'TOO_MANY_REQUESTS' }` y la cabecera
  `Retry-After` (segundos que faltan). Los contadores están en memoria: se reinician al reiniciar la API.
- **Entrenamientos compartidos:** `GET /shared/sessions/:token` es la única ruta pública de la API: solo lectura, sin email ni datos del perfil.
  Acepta 60 peticiones por IP cada 15 minutos (`SHARED_RATE_LIMIT_MAX` y `SHARED_RATE_LIMIT_WINDOW_MINUTES`) y responde `429` al pasarse.
  El enlace se crea y se quita con `POST` y `DELETE /users/me/sessions/:sessionId/share`.
- **Proxy:** detrás de Caddy hay que poner `TRUST_PROXY=1`; si no, todas las peticiones parecen venir de la IP del proxy y el límite las cuenta juntas.
- **Cabeceras:** [helmet](https://helmetjs.github.io/) añade las cabeceras de seguridad y quita `X-Powered-By`.
- **CORS:** `CORS_ORIGIN` es una lista de orígenes separados por comas (por defecto `http://localhost:5173,http://localhost:4200`). Solo esos orígenes pueden llamar a la API y enviar cookies (`Access-Control-Allow-Credentials: true`). Con `*` se acepta cualquier origen pero sin credenciales, y en producción la API arranca avisando en el log.
- **Refresh token en cookie:** a un navegador el refresh token le llega en una cookie `HttpOnly`, `SameSite=Strict`, `Path=/auth` (y `Secure` en producción), así que un script de la página no puede leerlo. El cliente web tiene que enviar credenciales (`withCredentials` / `credentials: 'include'`) y su origen estar en `CORS_ORIGIN`. La app móvil no usa cookies: envía `X-Client: mobile` y sigue recibiendo y enviando el refresh token en el cuerpo.
- **Secretos:** con `NODE_ENV=production`, `JWT_SECRET` y `JWT_REFRESH_SECRET` tienen que tener al menos 32 caracteres; si no, la API no arranca y dice cuál cambiar.

## Entrar con Keycloak (IAM)

Keycloak gestiona las identidades y los roles; la API comprueba su access token y abre la sesión de Spotter de siempre.
El login con contraseña sigue funcionando igual; el login con Google y GitHub pasa a ser dentro de Keycloak.

```
web / app  ──1──>  Keycloak  ──2──>  Google o GitHub
    │                  │
    │<──3── token ─────┘
    └──4──>  API de Spotter  (comprueba el token y devuelve la sesión de siempre)
```

### Cómo está implementado

**Keycloak** (carpeta `keycloak/`)

- `docker-compose.yml` lo arranca en Docker, así que no hay que instalar Java.
- `spotter-realm.json` es toda la configuración y se importa al crear el contenedor: los roles `USER` y `ADMIN`, el cliente
  `spotter-app` (público, con sus direcciones de vuelta), los usuarios de prueba y los proveedores `google` y `github`.

**Backend** (`POST /auth/keycloak` con `{ "accessToken": "..." }`)

- `src/routes/Auth.ts` y `src/controllers/Auth.ts`: la ruta, con validación Joi y el límite de intentos del login.
- `src/utils/keycloak.ts`: comprueba el token con las claves públicas del realm (firma RS256, emisor, audiencia y caducidad,
  y que sea un access token). Las claves se guardan 10 minutos, así no se pregunta a Keycloak en cada entrada.
- `src/services/AuthService.ts` (`keycloakLogin`): exige el email verificado, busca la cuenta por email (o la crea), le copia
  el rol y devuelve lo mismo que `/auth/login`.
- Respuestas: 401 si el token no vale y 503 si no hay `KEYCLOAK_URL` o Keycloak no contesta.

**Web** (`webapp-spotter`) y **app** (`app-spotter`): Authorization Code + PKCE.

1. Generan un `state` y un `code_verifier` y abren Keycloak.
2. Keycloak vuelve con un `code` (la web a `/login`, la app a `spotter://callback`).
3. Comprueban el `state`, cambian el `code` por el access token y se lo mandan a la API. El token de Keycloak no se guarda.

En la web está en `src/auth/keycloak.ts`; en la app, en `lib/services/keycloak_sign_in_service.dart`.
El botón solo sale si se les pasa la dirección de Keycloak.

- **Roles:** `ADMIN` si el usuario tiene ese rol del realm y `USER` si no. Se copian a Spotter **cada vez que entra**, así que un cambio en Keycloak se nota en la siguiente entrada con Keycloak, no antes.
- Las cuentas se emparejan por email. Si cambia el rol se cierran las sesiones que hubiera, y si la cuenta pasa a `ADMIN` además se le cambia la contraseña.
- Cerrar sesión en Spotter no cierra la sesión de Keycloak.

### Crear las apps de Google y GitHub (una sola vez)

Las claves **no son del usuario, son de la aplicación**: sirven para que Google y GitHub sepan que quien pide el login es
Spotter. Se crean una vez; luego cada persona entra con su cuenta y ya está.

**GitHub**

1. [github.com/settings/applications/new](https://github.com/settings/applications/new), con tu cuenta personal.
2. **Application name:** por ejemplo, `Spotter Keycloak local`. **Homepage URL:** `http://localhost:5173`.
3. **Redirect URI:** `http://localhost:8080/realms/spotter/broker/github/endpoint`
4. **Register application** y después **Generate a new client secret** (GitHub te pide confirmar que eres tú).

**Google**, en [console.cloud.google.com](https://console.cloud.google.com)

1. Crea un proyecto (o usa el del equipo, si tienes acceso).
2. **Google Auth Platform:** configura la pantalla de consentimiento con **Usuarios externos**.
3. **Público → Usuarios de prueba:** añade los Gmail que vayan a entrar. **Si no, Google no les deja**, porque la app está en modo prueba.
4. **Clientes → Crear cliente → Aplicación web.** Sirve también el cliente OAuth de `GOOGLE_CLIENT_ID` (el de la app móvil), añadiendo la URL a sus redirects.
5. **URIs de redireccionamiento autorizados:** `http://localhost:8080/realms/spotter/broker/google/endpoint`

El secreto de Google **solo se ve al crearlo**: cópialo en ese momento o tendrás que generar otro. Las dos URL tienen que ser
exactas. En otro servidor cambia solo el principio (`https://tu-keycloak`).

### Arrancarlo en local

Hace falta Docker Desktop y una MongoDB (si no tienes: `docker run -d --name spotter-mongo-prueba -p 127.0.0.1:27017:27017 mongo:8`).

En el `.env` del backend:

```
KEYCLOAK_URL=http://localhost:8080
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
```

Los secretos se quedan en el `.env`, que está en `.gitignore`. Nunca en `env.example`, en el realm ni en un commit: el repo
es público. Si tu `.env` es antiguo, comprueba que tenga también `S3_ENDPOINT`, `S3_PUBLIC_URL`, `S3_KEY` y `S3_SECRET`
(valen los de `env.example`): sin ellas la API no arranca.

```bash
docker compose --env-file .env -f keycloak/docker-compose.yml up -d --force-recreate
npm run dev
```

- **`--env-file .env` hace falta:** con `-f keycloak/...`, Compose no lee el `.env` de la raíz él solo.
- **`--force-recreate` también**, si el contenedor ya existía: el realm solo se importa al crearlo.
- Sin las claves de Google y GitHub, Keycloak arranca igual y los botones salen, pero dan error.

En `webapp-spotter`, pon `VITE_KEYCLOAK_URL=http://localhost:8080` en su `.env` y arranca con `npm run dev`.

### Probarlo

1. Abre <http://localhost:5173>, pulsa **Entrar con Keycloak** y elige Google, GitHub o un usuario de prueba
   (`marta@example.com`, `carlos@example.com` (ADMIN) y `laura@example.com`, contraseña `seminari7`).
2. Tienes que acabar en **Inicio** con tu nombre.

Para probar el otro proveedor no basta con cerrar sesión en Spotter, porque la de Keycloak sigue abierta: usa una ventana de
incógnito o recrea el contenedor. Si GitHub te da el correo de la uni y Google el Gmail, salen dos cuentas distintas.

El panel de Keycloak está en <http://localhost:8080> (`admin` / `admin`), realm `spotter`.

Para probar solo la API, sin navegador, pide un token y mándalo a `POST /auth/keycloak`:

```
curl -s http://localhost:8080/realms/spotter/protocol/openid-connect/token \
  -d grant_type=password -d client_id=spotter-app -d scope=openid \
  -d username=marta@example.com -d password=seminari7
```

En el móvil, los pasos están en el README de `app-spotter` (`adb reverse` para los puertos 8080 y 1337, sin usar
`10.0.2.2` con Keycloak). Esto **todavía no se ha probado en un dispositivo**.

### Si algo falla

| Lo que ves | Qué suele ser |
|---|---|
| Google: `redirect_uri_mismatch` | La URL de redirección no es exactamente la de arriba |
| Google: acceso bloqueado | Tu correo no está en los usuarios de prueba |
| Los botones salen pero dan error | Faltan las claves, o no recreaste Keycloak |
| La API responde 503 en `/auth/keycloak` | Falta `KEYCLOAK_URL`, o Keycloak está apagado |
| La API responde 401 con un token recién sacado | El `KEYCLOAK_URL` de la API no es la misma dirección que usa el cliente |
| La API no arranca y pide `S3_ENDPOINT` | `.env` antiguo |
| No sale el botón en la web | Falta `VITE_KEYCLOAK_URL`, o no reiniciaste Vite |

### Límites y seguridad

- El compose es solo para desarrollo. En un servidor real hace falta HTTPS, base de datos propia, sin usuarios de prueba y sin `directAccessGrantsEnabled` en el cliente.
- El email que dan los proveedores se da por verificado (`trustEmail`). De GitHub se pide el scope `user:email` y se usa la dirección principal de la cuenta. **Keycloak no comprueba que esté verificada**: nos fiamos de GitHub, que [no deja autorizar aplicaciones OAuth sin verificar el email](https://docs.github.com/en/account-and-profile/reference/email-addresses-reference#unverified-email-address-restrictions). Si se quiere comprobar por nuestra cuenta, hay que pedir la verificación desde Keycloak (con un servidor de correo).
- La app móvil vuelve por `spotter://callback`, un esquema que otra app instalada podría reclamar. PKCE impide que use un código ajeno; en producción es mejor un enlace `https` verificado (App Links / Universal Links).
- Si en Keycloak ya hay un usuario con ese email (por ejemplo, `marta@example.com` del realm de pruebas), Keycloak pide confirmar la cuenta con su contraseña antes de enlazar el proveedor.

### Usuarios que ya existían en MongoDB

No hay migración: no se toca ningún documento hasta que la persona entra con Keycloak.

- En la primera entrada se enlaza con su cuenta por el email verificado: mismo `_id`, mismos datos y misma contraseña, que sigue sirviendo en `/auth/login`.
- **Un `ADMIN` de MongoDB que no tenga el rol `ADMIN` en Keycloak baja a `USER` al entrar.** Antes de que entre hay que darle el rol en el panel de Keycloak.
- Si alguien registró antes una cuenta `USER` con un email ajeno (el registro no verifica emails), esa contraseña sigue valiendo.
- Una cuenta borrada (borrado lógico) no se recupera: se crea una nueva.

## Recuperar la contraseña

1. `POST /auth/forgot-password` con el email. Si es de un usuario activo, se le envía un correo con un **enlace** (`WEB_URL/restablecer?token=...`) y el mismo **código** para pegarlo en la app. Caducan en 1 hora y son de un solo uso. Pedir otro correo anula el anterior.
2. `POST /auth/reset-password` con el token y la contraseña nueva. Se gasta el token y se cierran todas las sesiones del usuario.

- En la base solo se guarda el **hash** del token (`passwordResetTokenHash`) y su caducidad, nunca el token.
- El correo se envía por la API de **Nightmail** (el servidor propio del equipo, `anomalyco/nightmail`) si `NIGHTMAIL_API_URL` y `NIGHTMAIL_API_KEY` están en el `.env`: `POST {NIGHTMAIL_API_URL}/v1/emails/send` con `Bearer` y `{from, to, subject, text}`. El dominio de `SMTP_FROM` tiene que estar verificado en el espacio de Nightmail. **Nightmail es la única vía**: no hay cuenta de Gmail ni segunda ruta, y si rechaza el correo (4xx/5xx) la API responde igual (204) y apunta en el log el código y el `requestId`.
- Sin Nightmail, el correo se envía por **SMTP** si `SMTP_HOST` está en el `.env` (ver `env.example`). Sin ninguno de los dos: **en desarrollo el correo se escribe en la consola de la API**, así se prueba sin servidor de correo, y **en producción no se envía** y se avisa en el log (el correo no se escribe porque el enlace da acceso a la cuenta).
- `NIGHTMAIL_TIMEOUT_MS` / `SMTP_TIMEOUT_MS` (por defecto 10000) son el tiempo máximo que espera la API antes de dar el envío por perdido, para que un servidor de correo caído no deje la conexión colgada.
- La configuración completa de Nightmail (desplegarlo, verificar el dominio remitente, crear la clave send-only y poner las variables) está en [`docs/nightmail.md`](docs/nightmail.md).
- Un token que no vale responde 400 y no 401, porque los clientes entienden un 401 como "tu sesión ya no vale".
- Los dos endpoints tienen el límite de intentos del login, para que nadie los use para llenar de correos a otra persona. El contador es por IP: no hay todavía un límite por email.
- Al desplegar hay que poner `WEB_URL` (la web de producción) y los datos del servidor de correo.

## Tiempo real (Socket.IO)

La API avisa en tiempo real cuando un usuario guarda un entrenamiento. Socket.IO va sobre el mismo servidor y el mismo puerto que la API.
Swagger no documenta los sockets, así que se explica aquí.

- **Conexión:** hay que enviar el access token en el handshake, `io(url, { auth: { token } })`. Sin token, o con uno caducado o falso, la conexión se rechaza con un error.
- **Sala:** al conectar, cada usuario entra en su sala personal `user:<id>`. Solo recibe sus propios avisos.
- **Evento `session:created`:** lo recibe el usuario cuando guarda un entrenamiento con `POST /users/me/sessions`. Trae el entrenamiento guardado.
  Si el usuario no tiene ninguna conexión abierta, el entrenamiento se guarda igual (201).

Ejemplo de cliente (con `socket.io-client`):

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost:1337', { auth: { token } });

socket.on('session:created', (session) => console.log('Entrenamiento nuevo', session));
socket.on('connect_error', (error) => console.log('No se pudo conectar:', error.message));
```

## Estimar comidas con IA en local

`POST /users/me/meals/estimate` usa dos servicios externos: **Helmcode** (el modelo Qwen 4, `qwen4-35b-a3b`, que entiende la descripción) y
**USDA FoodData Central** (de donde salen las calorías). Para probarlo en tu ordenador después de un `git pull`:

1. Si tu `.env` es antiguo, vuelve a copiar `env.example` (o añade las variables que te falten).
2. **USDA no necesita nada**: si `USDA_FDC_API_KEY` está vacía, en local se usa `DEMO_KEY`, la clave pública de prueba
   (unas 30 peticiones por hora; cada estimación hace hasta 8). Si te quedas corto, pide una clave gratis en <https://api.data.gov/signup/>.
3. **Helmcode sí necesita la clave del equipo**: pídela por privado y pega en tu `.env` la línea `HELMCODE_API_KEY=...`.
   **Nunca** la pongas en `env.example`, en un commit, en la web ni en la app: el repo es público y la robarían.
4. `npm run dev`. Si falta la clave, la consola lo avisa al arrancar y la estimación responde 503 (el catálogo manual sigue funcionando).

La web y la app ya apuntan a `http://localhost:1337` en local, así que no hay que tocar nada más: en **Comidas**, escribe
`200 g de pasta cocida con salsa de tomate`, pulsa **Estimar calorías**, revisa los gramos y confirma.

`POST /users/me/meals/estimate-audio` hace lo mismo a partir de una nota de voz (multipart/form-data, campo `audio`).
Helmcode la transcribe con Whisper y reparte cada alimento entre desayuno, comida, cena y snack. No guarda nada: igual que
el texto, la propuesta se confirma luego con `POST /users/me/meals/batch`, una llamada por comida. El audio no se almacena.

## Servidor de ficheros (fotos y GIFs)

Las fotos y los GIFs de los ejercicios no van en MongoDB: van a un servidor de ficheros propio, compatible con S3 (como MinIO), que
está en la carpeta [`storage/`](storage/README.md). Es un proyecto aparte, con su propio `package.json` y su propia imagen de Docker.
En su README está cómo arrancarlo, cómo lo usa la API, cómo meterlo en el compose del VPS y cómo hacer la copia de seguridad.

Las **fotos de los entrenamientos** (`/users/me/sessions/:sessionId/photos`) van a otro bucket, `S3_PRIVATE_BUCKET` (por defecto `user-photos`), que **no** debe estar en `STORAGE_PUBLIC_BUCKETS`: no tienen dirección pública y solo se leen a través de la API, con la sesión de su dueño o, si la foto es `FRIENDS`, con la de una amiga (`/users/me/friends/:friendId/sessions`). Si el bucket no existe, la API lo crea al subir la primera foto. Al subirlas se les quitan la ubicación y el resto de metadatos, sin recomprimir la imagen.

Las **fotos de progreso** (`/users/me/progress-photos`) van al mismo bucket privado, `S3_PRIVATE_BUCKET`, y tampoco tienen dirección pública:

- `POST`: sube una foto JPG o PNG de hasta 10 MB. Se le quitan la ubicación y el resto de metadatos, igual que a las de los entrenamientos.
- `GET`: lista mis fotos, la más reciente primero.
- `GET /:photoId`: devuelve solo la imagen, y únicamente con la sesión de su dueño.
- `DELETE /:photoId`: la borra.

Se borran con la cuenta (`DELETE /users/me` y el borrado definitivo de un admin, `DELETE /users/:userId/hard` o `DELETE /users/hard`). En `GET /users/me/export` salen solo como metadatos (`_id`, `date`, `contentType` y `createdAt`): ni la imagen, ni la clave del fichero, ni ninguna URL.

### Borrados pendientes

Si el servidor de ficheros falla al borrar una cuenta (`DELETE /users/me` o el borrado definitivo de un admin, `DELETE /users/:userId/hard` o `DELETE /users/hard`), el borrado de la cuenta termina igual: 204 en `DELETE /users/me` y `DELETE /users/:userId/hard`, y 200 con el número de borrados en `DELETE /users/hard`. Los ficheros que no se pudieron borrar (avatar, fotos de entrenamientos y fotos de progreso) quedan apuntados en una cola de reintentos en MongoDB (colección de borrados pendientes) y la API los vuelve a intentar al arrancar y cada `PENDING_DELETION_RETRY_SECONDS` segundos (por defecto `3600`; con `0`, solo al arrancar; un valor inválido o negativo vuelve a `3600` y uno de más de 7 días se queda en `604800`). Un fichero que ya no existe cuenta como borrado.

## Importar el catálogo de ejercicios

`npm run import-exercises` trae los ~1300 ejercicios del repo público [ExerciseGymGifsDB](https://github.com/JahelCuadrado/ExerciseGymGifsDB):
nombre e instrucciones en español e inglés, músculo, equipo y el GIF, que se **copia a nuestro servidor de ficheros** (nunca se usa su CDN).

- `npm run import-exercises -- --dry-run` solo cuenta lo que haría, sin escribir ni descargar nada.
- Se puede repetir: cada ejercicio se identifica por su `externalId`, así que no duplica ni vuelve a subir lo que ya está.
- No pisa lo que se corrige a mano: el nombre, el nombre en inglés y la categoría se fijan al crear; una imagen cambiada desde el backoffice (`mediaCustom`) no se toca; un ejercicio borrado no resucita. Los ejercicios creados a mano no se tocan.
- Si el nombre en español choca con otro (el catálogo repite 44), se le añade el nombre en inglés entre paréntesis.
- Si un GIF falla, el ejercicio se crea sin imagen, el comando sigue y termina con código 1; la siguiente pasada reintenta solo esa imagen.
- Si un ejercicio `gymgifsdb` ya no está en el catálogo, se marca como borrado (borrado lógico, nunca físico). Los ejercicios manuales no se tocan. **Freno:** si el catálogo viene vacío o se fueran a borrar más de la mitad de los ejercicios `gymgifsdb` activos, no se borra nada y el resumen trae un fallo con `id: "*"` (el comando termina con código 1). El resumen incluye `removed`.
- **Catalán** (`nameCa` e `instructionsCa`): el repo de origen solo trae español e inglés, así que el importador traduce del español al catalán con la IA que el backend ya usa (`HELMCODE_API_KEY`, `HELMCODE_BASE_URL`, `HELMCODE_MODEL`). Traduce las cadenas únicas de todo el catálogo en lotes de ~40 (las instrucciones se repiten mucho), con un reintento por lote; una pasada sin cambios no llama a la IA. Sin `HELMCODE_API_KEY` no se llama a nadie, se avisa una vez y los ejercicios se quedan sin catalán (los clientes muestran el español; no es un error). Si un lote falla, ese ejercicio queda sin catalán, sale en `failed` (código 1) y la siguiente pasada lo reintenta. Un `nameCa` corregido por un ADMIN desde el backoffice no se pisa, y `--dry-run` no llama a la IA: cuenta en `toTranslate` las cadenas por traducir. El resumen incluye `translated` y `toTranslate`.
- **Correcciones a mano del catalán**: se escriben en [`src/data/catalan-overrides.ts`](src/data/catalan-overrides.ts), por `externalId` (`{ name?, instructions? }`). Lo que esté ahí **gana siempre** sobre la IA y sobre lo guardado, en cada pasada. Es TypeScript (no JSON) porque el build de producción solo copia lo compilado. `CATALOG_OVERRIDES_FILE` apunta a otro módulo `.ts`/`.js` con el mismo export `catalanOverrides` (pensado para tests).
- Variables opcionales: `CATALOG_TRANSLATE_TIMEOUT_MS` (tiempo máximo por petición de traducción, por defecto 60000), `CATALOG_REF` (tag del catálogo, por defecto `v1.2.0`), `CATALOG_BASE_URL` y `CATALOG_CONCURRENCY` (por defecto 6).

### Sincronización automática

Para que Spotter se ponga al día solo cuando el catálogo añade o quita ejercicios, el servidor de la API puede ejecutar la misma importación periódicamente (Mongo está en una red privada, por eso no es un cron externo). Está **desactivada por defecto**:

- `CATALOG_SYNC_HOURS=168` la activa cada 168 horas (semanal); admite decimales y se limita entre 1 minuto y 1 año. Sin la variable (o con 0) no hace nada.
- `CATALOG_SYNC_START_DELAY_SECONDS` (por defecto 60): espera antes de la primera pasada, contada desde que el servidor escucha.
- Nunca hay dos pasadas a la vez: si una sigue en marcha, la siguiente se salta con un aviso. Un error en una pasada se registra y no afecta al servidor ni a las siguientes.
- Solo toca ejercicios `gymgifsdb` y aplica el mismo freno de seguridad que el comando.
- En producción hay que poner la variable (`CATALOG_SYNC_HOURS`) en el compose del backend.

## Estructura del proyecto

```
src/
  server.ts        Punto de entrada: conecta con MongoDB, registra middleware y rutas, y arranca el servidor
  socket.ts        Socket.IO: crea el servidor de sockets, una sala por usuario y emitToUser()
  seed.ts          Script que llena la base de datos con los datos de ejemplo
  migrate-roles.ts Script de una sola vez: pasa los roles antiguos (admin, user) a ADMIN y USER
  migrate-food-macros.ts Script de una sola vez: rellena la proteina, los hidratos y las grasas que les faltan a los alimentos del catalogo antiguo
  seed-data.ts     Los datos de ejemplo: usuarios, ejercicios y rutinas
  config/
    config.ts        Lee las variables de entorno y las reúne en un objeto config
    swagger.ts       Monta el documento de Swagger con los esquemas de Joi y las rutas
  library/
    Logging.ts       Mensajes de consola con fecha y color (info, warning, error)
  routes/          El mapa de URLs: qué petición va a qué controlador
    Auth.ts, Users.ts, Exercise.ts, Workout.ts, WorkoutTemplate.ts
  controllers/     Leen la petición (req), llaman al servicio y eligen la respuesta (res)
    Auth.ts, Users.ts, Exercise.ts, Workout.ts
  services/        Leen y escriben en la base de datos a través de los modelos. No saben que existe HTTP
    AuthService.ts, UserService.ts, ExerciseService.ts, WorkoutService.ts, MailService.ts (envío de correo)
  models/          Esquemas de Mongoose: qué campos tiene cada documento y de qué tipo
    User.ts, Exercise.ts, Workout.ts
  middleware/      Lo que se ejecuta entre la ruta y el controlador
    VerifyToken.ts   Comprueba el token de la cabecera Authorization y deja el usuario en req.user (401)
    RequireRole.ts   Deja pasar solo a un rol concreto (403)
    Joi.ts           Guardas: validan el body (422) y el id de la URL (400)
    SocketAuth.ts    Comprueba el token en la conexion de Socket.IO y la rechaza si no vale
    Cors.ts          Cabeceras de CORS, configuradas con CORS_ORIGIN
    RateLimit.ts     Límite de intentos por IP en login, registro, refresh y recuperar contraseña (429)
    Logger.ts        Escribe en consola cada petición y su código de respuesta
    ErrorHandler.ts  Convierte cualquier error en su código: 400, 401, 404, 409, 422 o 500
  types/           Tipos compartidos: el payload de los tokens, y req.user de Express
  utils/
    password.ts      Cifra y comprueba contraseñas con scrypt
```

## Tests

```
npm test
```

Levanta la API con un MongoDB en memoria y ejecuta la suite de tests de la API.

### Tests de contrato (Minim 2)

```
npm run test:contract
```

Comprueban que la API responde con la forma que documenta Swagger en `/api-docs`: llaman a los endpoints
de verdad y validan el JSON con `ajv` contra el esquema OpenAPI. Si un campo cambia de tipo o desaparece, el
test falla y dice qué dato no coincide. También cubren las respuestas de error.

El CI los ejecuta en su propio job (`Contract tests`), en paralelo al de lint, build y tests.

El trabajo del Minim 2 (qué había, qué se implementó y el registro de prompts de IA) está en
[IA_LOG.md](IA_LOG.md).
