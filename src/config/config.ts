import dotenv from 'dotenv';
import type { SignOptions } from 'jsonwebtoken';

dotenv.config({ quiet: true });

// Lee una variable del .env que es obligatoria.
// Si falta, el servidor no arranca y dice cuál es, en lugar de fallar más tarde sin explicación.
const required = (name: string) => {
    const value = process.env[name];

    if (!value) {
        throw new Error(`Falta la variable ${name} en el .env (cópiala de env.example)`);
    }

    return value;
};

const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/seminari7';

// Origenes que pueden llamar a la API desde el navegador, separados por comas (la web y el backoffice).
// Por defecto, los de desarrollo (Vite y Angular). '*' sigue valiendo, pero sin cookies: el navegador
// no deja enviar credenciales a un origen comodin, y la cookie del refresh token las necesita.
const CORS_ORIGIN_DEFAULT = 'http://localhost:5173,http://localhost:4200';
const corsRaw = (process.env.CORS_ORIGIN || CORS_ORIGIN_DEFAULT).trim();
const CORS_ORIGIN: '*' | string[] =
    corsRaw === '*'
        ? '*'
        : corsRaw
              .split(',')
              .map((origin) => origin.trim())
              .filter(Boolean);

const SERVER_PORT = process.env.SERVER_PORT ? Number(process.env.SERVER_PORT) : 1337;

// Direccion en la que escucha el servidor. Se deja SIN valor por defecto a proposito: si la
// variable no existe, el servidor se comporta igual que antes de que esta opcion existiera.
// Sin direccion, Node escucha en todas las interfaces ("::", que en Linux cubre IPv4 e IPv6).
// Con "0.0.0.0" escucha solo por IPv4; con "127.0.0.1", solo desde la propia maquina.
const SERVER_HOST = process.env.HOST;

// Secretos con los que se firman los tokens. Son dos distintos para que un refresh token
// no sirva como access token ni al revés.
const JWT_SECRET = required('JWT_SECRET');
const JWT_REFRESH_SECRET = required('JWT_REFRESH_SECRET');

// Servidor de ficheros de las fotos y GIFs de los ejercicios. Habla el protocolo S3, asi que las
// cuatro variables son las mismas que usaria MinIO o Amazon S3. Sin ellas el servidor no arranca:
// es preferible a arrancar y descubrir en la primera subida que no hay donde guardar nada.
const S3_ENDPOINT = required('S3_ENDPOINT');
const S3_PUBLIC_URL = required('S3_PUBLIC_URL');
const S3_KEY = required('S3_KEY');
const S3_SECRET = required('S3_SECRET');

// El bucket tiene valor por defecto: el del servidor de ficheros del equipo
const S3_BUCKET = process.env.S3_BUCKET || 'exercise-media';
const S3_REGION = process.env.S3_REGION || 'us-east-1';
// Las fotos de los usuarios van aparte, a un bucket sin lectura publica
const S3_PRIVATE_BUCKET = process.env.S3_PRIVATE_BUCKET || 'user-photos';

// Cada cuantos segundos se reintentan los archivos que no se pudieron borrar del servidor de ficheros
// (por defecto, cada hora). Con 0 solo se reintenta al arrancar. Los tests lo bajan para no esperar una hora.
const rawRetry = process.env.PENDING_DELETION_RETRY_SECONDS?.trim();
const PENDING_DELETION_RETRY_SECONDS = rawRetry && Number(rawRetry) >= 0 ? Math.min(Number(rawRetry), 86_400 * 7) : 3600;

if (S3_PRIVATE_BUCKET === S3_BUCKET) {
    throw new Error('S3_PRIVATE_BUCKET no puede ser el mismo que S3_BUCKET, que es de lectura pública');
}

// Catalogo de ejercicios que importa `npm run import-exercises`: repo ExerciseGymGifsDB en una version fija
// (un tag), para que un cambio ajeno no nos cambie el catalogo sin darnos cuenta. Subir de version es decision nuestra.
const CATALOG_REF = process.env.CATALOG_REF || 'v1.2.0';
const CATALOG_BASE_URL = (process.env.CATALOG_BASE_URL || `https://raw.githubusercontent.com/JahelCuadrado/ExerciseGymGifsDB/${CATALOG_REF}`).replace(/\/$/, '');
const CATALOG_CONCURRENCY = Number(process.env.CATALOG_CONCURRENCY) || 6;
// Traduccion al catalan con la IA del backend (helmcode): tiempo maximo por peticion, que lleva un lote de ~40 cadenas
// y por eso es mayor que el de helmcode (15 s)
const CATALOG_TRANSLATE_TIMEOUT_MS = Number(process.env.CATALOG_TRANSLATE_TIMEOUT_MS) > 0 ? Number(process.env.CATALOG_TRANSLATE_TIMEOUT_MS) : 60000;
// Modulo (.ts/.js) con las correcciones a mano del catalan. Solo para tests u operacion: por defecto, src/data/catalan-overrides.ts
const CATALOG_OVERRIDES_FILE = process.env.CATALOG_OVERRIDES_FILE?.trim() || undefined;
// Sincronizacion automatica dentro del servidor: cada cuantas horas (decimales permitidos). Sin valor o <= 0, desactivada.
// La primera pasada llega tras CATALOG_SYNC_START_DELAY_SECONDS desde que el servidor escucha.
// Entre 1 minuto y un año: un valor diminuto machacaria al catalogo de origen y uno enorme desborda los temporizadores
const rawHours = Number(process.env.CATALOG_SYNC_HOURS);
const CATALOG_SYNC_HOURS = rawHours > 0 ? Math.min(Math.max(rawHours, 1 / 60), 24 * 365) : 0;
const rawDelay = process.env.CATALOG_SYNC_START_DELAY_SECONDS?.trim();
const CATALOG_SYNC_START_DELAY_SECONDS = rawDelay && Number(rawDelay) >= 0 ? Math.min(Number(rawDelay), 86_400) : 60;

// En produccion los secretos tienen que ser largos. Los de ejemplo del env.example sirven
// para clase, pero con ellos cualquiera podria firmar tokens falsos. Si son cortos, el
// servidor no arranca y dice cual hay que cambiar.
const MIN_SECRET_LENGTH = 32;

if (process.env.NODE_ENV === 'production') {
    for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET']) {
        if ((process.env[name] ?? '').length < MIN_SECRET_LENGTH) {
            throw new Error(`En produccion ${name} tiene que tener al menos ${MIN_SECRET_LENGTH} caracteres`);
        }
    }
}

// Cuantos proxies hay delante de la API (por ejemplo 1 con Caddy). Con 0 no se confia en
// ninguno. Hace falta para que el limite de intentos use la IP real del cliente y no la del proxy.
const TRUST_PROXY = process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : 0;

// Limite de peticiones por IP a la ruta publica de entrenamientos compartidos: cuantas y en cuantos minutos.
// Es mas alto que el de login: abrir un enlace no es probar contraseñas, pero el codigo se podria adivinar a base de probar.
const SHARED_RATE_LIMIT_MAX = process.env.SHARED_RATE_LIMIT_MAX ? Number(process.env.SHARED_RATE_LIMIT_MAX) : 60;
const SHARED_RATE_LIMIT_WINDOW_MINUTES = process.env.SHARED_RATE_LIMIT_WINDOW_MINUTES ? Number(process.env.SHARED_RATE_LIMIT_WINDOW_MINUTES) : 15;

// Limite de intentos por IP en login, registro y refresh: cuantos y en cuantos minutos.
const AUTH_RATE_LIMIT_MAX = process.env.AUTH_RATE_LIMIT_MAX ? Number(process.env.AUTH_RATE_LIMIT_MAX) : 10;
const AUTH_RATE_LIMIT_WINDOW_MINUTES = process.env.AUTH_RATE_LIMIT_WINDOW_MINUTES
    ? Number(process.env.AUTH_RATE_LIMIT_WINDOW_MINUTES)
    : 15;

const MEAL_AI_RATE_LIMIT_MAX = process.env.MEAL_AI_RATE_LIMIT_MAX ? Number(process.env.MEAL_AI_RATE_LIMIT_MAX) : 5;
const MEAL_AI_RATE_LIMIT_WINDOW_MINUTES = process.env.MEAL_AI_RATE_LIMIT_WINDOW_MINUTES
    ? Number(process.env.MEAL_AI_RATE_LIMIT_WINDOW_MINUTES)
    : 15;
const MEAL_AI_GLOBAL_RATE_LIMIT_MAX = process.env.MEAL_AI_GLOBAL_RATE_LIMIT_MAX
    ? Number(process.env.MEAL_AI_GLOBAL_RATE_LIMIT_MAX)
    : 60;
const MEAL_AI_GLOBAL_RATE_LIMIT_WINDOW_MINUTES = process.env.MEAL_AI_GLOBAL_RATE_LIMIT_WINDOW_MINUTES
    ? Number(process.env.MEAL_AI_GLOBAL_RATE_LIMIT_WINDOW_MINUTES)
    : 60;

const HELMCODE_API_KEY = process.env.HELMCODE_API_KEY;
const HELMCODE_BASE_URL = (process.env.HELMCODE_BASE_URL || 'https://api.helmcode.com/v1').replace(/\/+$/, '');
const HELMCODE_MODEL = process.env.HELMCODE_MODEL || 'qwen4-35b-a3b';
const HELMCODE_TIMEOUT_MS = process.env.HELMCODE_TIMEOUT_MS ? Number(process.env.HELMCODE_TIMEOUT_MS) : 15000;
// Whisper transcribe el audio a texto. Tiene su propio tiempo maximo porque un audio largo tarda mas.
const HELMCODE_WHISPER_MODEL = process.env.HELMCODE_WHISPER_MODEL || 'whisper';
const HELMCODE_WHISPER_TIMEOUT_MS = process.env.HELMCODE_WHISPER_TIMEOUT_MS ? Number(process.env.HELMCODE_WHISPER_TIMEOUT_MS) : 30000;
// Limites de la estimacion por audio: tope de fichero, longitud del texto y numero de alimentos (un dia entero)
const MEAL_AUDIO_MAX_BYTES = process.env.MEAL_AUDIO_MAX_BYTES ? Number(process.env.MEAL_AUDIO_MAX_BYTES) : 15 * 1024 * 1024;
const MEAL_AUDIO_MAX_DESCRIPTION = process.env.MEAL_AUDIO_MAX_DESCRIPTION ? Number(process.env.MEAL_AUDIO_MAX_DESCRIPTION) : 2000;
const MEAL_AUDIO_MAX_ITEMS = process.env.MEAL_AUDIO_MAX_ITEMS ? Number(process.env.MEAL_AUDIO_MAX_ITEMS) : 16;
// Limites de la estimacion por foto: tope del fichero y numero de alimentos reconocidos en la imagen.
const MEAL_PHOTO_MAX_BYTES = process.env.MEAL_PHOTO_MAX_BYTES ? Number(process.env.MEAL_PHOTO_MAX_BYTES) : 10 * 1024 * 1024;
const MEAL_PHOTO_MAX_ITEMS = process.env.MEAL_PHOTO_MAX_ITEMS ? Number(process.env.MEAL_PHOTO_MAX_ITEMS) : 8;
// USDA: en local, si no hay clave, se usa DEMO_KEY, la clave pública de prueba de api.data.gov
// (no es secreta, pero tiene pocas peticiones por hora). Así la estimación funciona al hacer pull.
// En producción no: allí hace falta una clave propia.
const USDA_FDC_API_KEY = process.env.USDA_FDC_API_KEY || (process.env.NODE_ENV === 'production' ? undefined : 'DEMO_KEY');
const USDA_FDC_BASE_URL = (process.env.USDA_FDC_BASE_URL || 'https://api.nal.usda.gov/fdc/v1').replace(/\/+$/, '');
const MEAL_AI_MAX_DESCRIPTION = process.env.MEAL_AI_MAX_DESCRIPTION ? Number(process.env.MEAL_AI_MAX_DESCRIPTION) : 500;
const MEAL_AI_MAX_CONCURRENCY = process.env.MEAL_AI_MAX_CONCURRENCY ? Number(process.env.MEAL_AI_MAX_CONCURRENCY) : 4;

// Cuánto dura cada token, con el formato de la librería ms: '15m', '7d', '2s'...
// El tipo de expiresIn de jsonwebtoken solo acepta ese formato, por eso el "as".
const JWT_EXPIRES_IN = (process.env.JWT_EXPIRES_IN || '15m') as SignOptions['expiresIn'];
const JWT_REFRESH_EXPIRES_IN = (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as SignOptions['expiresIn'];

// Direccion de la web a la que lleva el enlace del correo de recuperar la contraseña
const WEB_URL = (process.env.WEB_URL || 'http://localhost:5173').replace(/\/+$/, '');

// Servidor de correo (SMTP) para enviar el correo de recuperar la contraseña. Si SMTP_HOST no esta,
// no se envia nada: en desarrollo el correo se escribe en la consola y en produccion no se envia.
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM || 'Spotter <no-reply@spotter.local>';
// Tiempo maximo para hablar con el servidor de correo. Sin esto, un servidor que no responde deja la
// peticion colgada hasta el limite de nodemailer (dos minutos): el correo no se espera, pero el proceso
// se queda con una conexion abierta. Con esto, el fallo se apunta en el log y se suelta la conexion.
const SMTP_TIMEOUT_MS = process.env.SMTP_TIMEOUT_MS ? Number(process.env.SMTP_TIMEOUT_MS) : 10000;

// Nightmail (servidor propio de correo del equipo, https://github.com/anomalyco/nightmail): API HTTP con
// clave. Si NIGHTMAIL_API_URL y NIGHTMAIL_API_KEY estan, los correos salen por ahi y no se usa SMTP ni
// ninguna otra via. Solo tiene sentido en despliegue: en local se sigue viendo el correo en la consola.
const NIGHTMAIL_API_URL = process.env.NIGHTMAIL_API_URL?.replace(/\/+$/, '');
const NIGHTMAIL_API_KEY = process.env.NIGHTMAIL_API_KEY;
const NIGHTMAIL_TIMEOUT_MS = process.env.NIGHTMAIL_TIMEOUT_MS ? Number(process.env.NIGHTMAIL_TIMEOUT_MS) : 10000;

// Keycloak (IAM): entradas con su access token (POST /auth/keycloak).
// Si KEYCLOAK_URL no esta, la ruta responde 503 en vez de fallar sin explicacion.
const KEYCLOAK_URL = process.env.KEYCLOAK_URL?.replace(/\/+$/, '');
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'spotter';
const KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'spotter-app';

// Strava (tarjeta #173): conectar la cuenta con OAuth y mandar los entrenamientos como actividades.
// STRAVA_CLIENT_ID y STRAVA_CLIENT_SECRET salen de la app que se crea en strava.com/settings/api.
// Sin client id la integracion esta desactivada: GET /users/me/strava dice configured: false.
// Los tokens de Strava solo viven en el servidor (modelo StravaConnection): nunca se devuelven.
const STRAVA_CLIENT_ID = process.env.STRAVA_CLIENT_ID;
const STRAVA_CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET;
const STRAVA_API_URL = (process.env.STRAVA_API_URL || 'https://www.strava.com/api/v3').replace(/\/+$/, '');
const STRAVA_OAUTH_URL = (process.env.STRAVA_OAUTH_URL || 'https://www.strava.com/oauth/token').replace(/\/+$/, '');
// Strava quiere la hora local del entrenamiento, y la API solo guarda fechas en UTC
const STRAVA_TIMEZONE = process.env.STRAVA_TIMEZONE || 'Europe/Madrid';
const STRAVA_AUTHORIZE_URL = (process.env.STRAVA_AUTHORIZE_URL || 'https://www.strava.com/oauth/authorize').replace(/\/+$/, '');

export const config = {
    keycloak: {
        issuer: KEYCLOAK_URL ? `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}` : undefined,
        clientId: KEYCLOAK_CLIENT_ID
    },
    mongo: {
        url: MONGO_URL
    },
    server: {
        port: SERVER_PORT,
        host: SERVER_HOST
    },
    cors: {
        origin: CORS_ORIGIN
    },
    mail: {
        webUrl: WEB_URL,
        host: SMTP_HOST,
        port: SMTP_PORT,
        user: SMTP_USER,
        pass: SMTP_PASS,
        from: SMTP_FROM,
        timeoutMs: SMTP_TIMEOUT_MS
    },
    nightmail: {
        apiUrl: NIGHTMAIL_API_URL,
        apiKey: NIGHTMAIL_API_KEY,
        timeoutMs: NIGHTMAIL_TIMEOUT_MS
    },
    security: {
        trustProxy: TRUST_PROXY,
        authRateLimitMax: AUTH_RATE_LIMIT_MAX,
        authRateLimitWindowMinutes: AUTH_RATE_LIMIT_WINDOW_MINUTES,
        sharedRateLimitMax: SHARED_RATE_LIMIT_MAX,
        sharedRateLimitWindowMinutes: SHARED_RATE_LIMIT_WINDOW_MINUTES,
        mealAiRateLimitMax: MEAL_AI_RATE_LIMIT_MAX,
        mealAiRateLimitWindowMinutes: MEAL_AI_RATE_LIMIT_WINDOW_MINUTES,
        mealAiGlobalRateLimitMax: MEAL_AI_GLOBAL_RATE_LIMIT_MAX,
        mealAiGlobalRateLimitWindowMinutes: MEAL_AI_GLOBAL_RATE_LIMIT_WINDOW_MINUTES
    },
    helmcode: {
        apiKey: HELMCODE_API_KEY,
        baseUrl: HELMCODE_BASE_URL,
        model: HELMCODE_MODEL,
        timeoutMs: HELMCODE_TIMEOUT_MS,
        whisperModel: HELMCODE_WHISPER_MODEL,
        whisperTimeoutMs: HELMCODE_WHISPER_TIMEOUT_MS,
        maxDescription: MEAL_AI_MAX_DESCRIPTION,
        maxConcurrency: MEAL_AI_MAX_CONCURRENCY,
        maxAudioBytes: MEAL_AUDIO_MAX_BYTES,
        maxAudioDescription: MEAL_AUDIO_MAX_DESCRIPTION,
        maxAudioItems: MEAL_AUDIO_MAX_ITEMS,
        maxPhotoBytes: MEAL_PHOTO_MAX_BYTES,
        maxPhotoItems: MEAL_PHOTO_MAX_ITEMS
    },
    nutritionData: {
        apiKey: USDA_FDC_API_KEY,
        baseUrl: USDA_FDC_BASE_URL
    },
    jwt: {
        secret: JWT_SECRET,
        refreshSecret: JWT_REFRESH_SECRET,
        expiresIn: JWT_EXPIRES_IN,
        refreshExpiresIn: JWT_REFRESH_EXPIRES_IN
    },
    storage: {
        endpoint: S3_ENDPOINT,
        publicUrl: S3_PUBLIC_URL,
        bucket: S3_BUCKET,
        privateBucket: S3_PRIVATE_BUCKET,
        region: S3_REGION,
        key: S3_KEY,
        secret: S3_SECRET,
        pendingDeletionRetrySeconds: PENDING_DELETION_RETRY_SECONDS
    },
    catalog: {
        baseUrl: CATALOG_BASE_URL,
        concurrency: CATALOG_CONCURRENCY,
        translateTimeoutMs: CATALOG_TRANSLATE_TIMEOUT_MS,
        overridesFile: CATALOG_OVERRIDES_FILE,
        syncHours: CATALOG_SYNC_HOURS,
        syncStartDelaySeconds: CATALOG_SYNC_START_DELAY_SECONDS
    },
    strava: {
        clientId: STRAVA_CLIENT_ID,
        clientSecret: STRAVA_CLIENT_SECRET,
        apiUrl: STRAVA_API_URL,
        oauthUrl: STRAVA_OAUTH_URL,
        authorizeUrl: STRAVA_AUTHORIZE_URL,
        timezone: STRAVA_TIMEZONE
    }
};
