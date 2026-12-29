import mongoose from 'mongoose';
import { config } from '../config/config';
import Logging from '../library/Logging';
import StravaConnection from '../models/StravaConnection';
import WorkoutSession, { type StravaSyncStatus } from '../models/WorkoutSession';

// Integracion con Strava (tarjeta #173): conectar la cuenta con OAuth y mandar cada entrenamiento
// terminado como una actividad de fuerza ("WeightTraining").
//
// Reglas que cumple este servicio:
//  - Los tokens de Strava viven SOLO aqui, en la base de datos: nunca salen en una respuesta.
//  - Guardar un entrenamiento nunca falla por Strava: si Strava falla o no responde a tiempo,
//    el entrenamiento se guarda igual (201) y se queda 'pending' para reintentarlo despues.
//  - Solo entran en la sincronizacion los entrenamientos guardados con Strava conectado. Lo que
//    se guarda sin conexion queda 'not_applicable' y nunca se manda, ni al conectar despues.
//  - No se duplican actividades. Strava no guarda ningun id nuestro, asi que si un envio se queda
//    sin respuesta (pudo crearse o no), antes de repetirlo se busca en las actividades de la
//    persona. Si no se puede mirar, no se repite.
//  - Un entrenamiento pendiente lo manda una sola peticion a la vez: se 'reclama' con una
//    escritura atomica de 'pending' a 'syncing' y solo quien gana la escritura lo envia.

// Nombre de las actividades que crea Spotter. Tambien sirve para reconocerlas al buscarlas
const ACTIVITY_NAME = 'Entrenamiento de Spotter';

// Permiso para crear actividades (sin el no se puede conectar) y para leerlas (evita duplicados)
const WRITE_SCOPE = 'activity:write';
const READ_SCOPE = 'activity:read';

// Tiempo maximo por peticion a Strava: ni un colgajo de Strava puede dejar colgada una peticion
const STRAVA_TIMEOUT_MS = 10_000;

// Cuanto tiempo se le da a un reintento de la sincronizacion antes de dejarlo para la proxima vez
const SYNC_TIMEOUT_MS = 8_000;

// Un envio que lleva mas de este tiempo en 'syncing' se quedo a medias (por ejemplo, se reinicio la API)
const STALE_SYNC_MS = 5 * 60_000;

// STRAVA_OAUTH_URL puede venir como la url completa del token (https://www.strava.com/oauth/token,
// el valor por defecto) o como base (https://www.strava.com). Se quita el tramo /oauth o
// /oauth/token del final, asi /oauth/token y /oauth/revoke se montan una sola vez.
const oauthBase = (): string => config.strava.oauthUrl.replace(/(\/oauth(\/token)?)+$/, '');
const tokenUrl = (): string => `${oauthBase()}/oauth/token`;
const revokeUrl = (): string => `${oauthBase()}/oauth/revoke`;

// La integracion esta configurada si hay client id y client secret en el .env
export const configured = (): boolean => Boolean(config.strava.clientId && config.strava.clientSecret);

// Estado con el que nace un entrenamiento nuevo: 'pending' solo si el usuario tiene Strava
// conectado en este momento; si no, 'not_applicable' (y no se manda nunca)
export const initialSyncStatus = async (userId: string): Promise<StravaSyncStatus> => {
    const connected = configured() && Boolean(await StravaConnection.exists({ user: userId }));

    return connected ? 'pending' : 'not_applicable';
};

// Estado de la conexion del usuario: si esta conectada, sus datos de atleta y, si la integracion
// no esta configurada, la url de autorizacion para que el cliente pueda guiar al usuario.
// Nunca incluye los tokens.
export const getStatus = async (userId: string) => {
    const connection = await StravaConnection.findOne({ user: userId }).lean();

    if (!connection) {
        return {
            connected: false,
            configured: configured(),
            ...(config.strava.clientId ? { clientId: config.strava.clientId } : {}),
            ...(config.strava.clientId ? { authorizeUrl: buildAuthorizeUrl() } : {})
        };
    }

    return {
        connected: true,
        configured: configured(),
        athleteId: connection.athleteId,
        athleteName: connection.athleteName
    };
};

// La url a la que se manda al usuario a autorizar la app (pantalla de Strava)
const buildAuthorizeUrl = () => {
    const params = new URLSearchParams({
        client_id: config.strava.clientId ?? '',
        redirect_uri: config.mail.webUrl,
        response_type: 'code',
        scope: `${WRITE_SCOPE},${READ_SCOPE}`,
        approval_prompt: 'auto'
    });

    return `${config.strava.authorizeUrl}?${params.toString()}`;
};

// Respuesta que da Strava al cambiar un codigo por tokens (o al renovarlos)
type TokenReply = {
    access_token: string;
    refresh_token: string;
    expires_at: number;
    scope?: string;
    athlete?: { id?: number; firstname?: string; lastname?: string };
};

// Cambia el codigo de autorizacion por los tokens de Strava y guarda la conexion del usuario.
// Devuelve el estado para responder al cliente (nunca los tokens). Si el codigo no vale o
// Strava responde mal, lanza un 422 con su codigo.
export const connect = async (userId: string, code: string) => {
    if (!configured()) {
        throw Object.assign(new Error('La integración con Strava no está configurada'), { status: 503 });
    }

    let reply: TokenReply;

    try {
        const response = await fetch(tokenUrl(), {
            method: 'POST',
            body: new URLSearchParams({
                client_id: config.strava.clientId ?? '',
                client_secret: config.strava.clientSecret ?? '',
                code,
                grant_type: 'authorization_code'
            }),
            signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
        });

        if (!response.ok) {
            // El codigo no vale (caduco, ya usado, inventado): es un error de datos del cliente
            throw Object.assign(new Error('No se ha podido conectar con Strava: revisa el código y vuelve a intentarlo'), { status: 422, code: 'STRAVA_AUTH_FAILED' });
        }

        reply = (await response.json()) as TokenReply;
    } catch (error) {
        // Un codigo rechazado ya viene con su status: se deja pasar tal cual
        if ((error as { status?: number }).status === 422) {
            throw error;
        }

        // Strava no respondio o la respuesta no se pudo leer
        throw Object.assign(new Error('Strava no responde: inténtalo más tarde'), { status: 503 });
    }

    if (!reply?.access_token || !reply?.refresh_token || typeof reply.expires_at !== 'number') {
        throw Object.assign(new Error('No se ha podido conectar con Strava: revisa el código y vuelve a intentarlo'), { status: 422, code: 'STRAVA_AUTH_FAILED' });
    }

    // En la pantalla de Strava se pueden desmarcar permisos: sin el de crear actividades no sirve conectar
    if (reply.scope && !reply.scope.split(/[ ,]+/).includes(WRITE_SCOPE)) {
        throw Object.assign(new Error('Para conectar con Strava hay que dar permiso para subir actividades'), { status: 422, code: 'STRAVA_SCOPE_MISSING' });
    }

    const athleteId = String(reply.athlete?.id ?? '');
    const athleteName = [reply.athlete?.firstname, reply.athlete?.lastname].filter(Boolean).join(' ').trim();

    // Un usuario solo tiene una conexion: si ya tenia otra, se sustituye (upsert)
    await StravaConnection.findOneAndUpdate(
        { user: userId },
        {
            $set: {
                accessToken: reply.access_token,
                refreshToken: reply.refresh_token,
                expiresAt: new Date(reply.expires_at * 1000),
                athleteId,
                athleteName: athleteName || 'Atleta de Strava'
            }
        },
        { upsert: true, new: true }
    );

    return { connected: true, athleteId, athleteName: athleteName || 'Atleta de Strava' };
};

// Desconecta la cuenta: borra los tokens guardados y avisa a Strava de que ya no queramos
// sus datos (best effort: si Strava falla, los tokens locales ya se han borrado igual).
// Los entrenamientos sin mandar (pendientes o a medias) dejan de estarlo: no se mandan al reconectar.
export const disconnect = async (userId: string) => {
    const connection = await StravaConnection.findOneAndDelete({ user: userId });

    await WorkoutSession.updateMany(
        { user: userId, stravaSyncStatus: { $in: ['pending', 'syncing'] } },
        { $set: { stravaSyncStatus: 'not_applicable' }, $unset: { stravaAttemptAt: 1 } }
    );

    if (connection) {
        try {
            // Con el refresh token, que no caduca a las pocas horas como el de acceso
            const response = await fetch(revokeUrl(), {
                method: 'POST',
                headers: { Authorization: `Basic ${Buffer.from(`${config.strava.clientId}:${config.strava.clientSecret}`).toString('base64')}` },
                body: new URLSearchParams({ token: connection.refreshToken }),
                signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
            });

            if (!response.ok) {
                Logging.warning(`Strava: no se pudo revocar la autorizacion del usuario ${userId} (${response.status})`);
            }
        } catch {
            // Si Strava no responde, no pasa nada: lo que importa es que aqui no quedan tokens
            Logging.warning(`Strava: no respondio al revocar la autorizacion del usuario ${userId}`);
        }
    }

    return { connected: false };
};

// Borra la conexion de un usuario sin hablar con Strava. Lo usa el borrado de la cuenta:
// los tokens tienen que irse con ella, si o si.
export const removeConnection = async (userId: string): Promise<void> => {
    await StravaConnection.deleteOne({ user: userId });
};

// Un access token que valga, o null si no se puede renovar. Con menos de un minuto de margen se
// renueva: asi una peticion que tarde no usa un token que caduque a mitad de camino
const validToken = async (connection: InstanceType<typeof StravaConnection>): Promise<string | null> =>
    connection.expiresAt.getTime() - Date.now() < 60_000 ? refresh(connection) : connection.accessToken;

// Peticion a la API de Strava con el token del usuario. Renueva el access token si esta
// caducado y lo guarda. Devuelve la respuesta ya leida, o null si Strava no responde bien.
const apiRequest = async (connection: InstanceType<typeof StravaConnection>, path: string, init: RequestInit = {}): Promise<Response | null> => {
    const accessToken = await validToken(connection);

    if (!accessToken) {
        return null;
    }

    try {
        const response = await fetch(`${config.strava.apiUrl}${path}`, {
            ...init,
            headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) },
            signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
        });

        return response;
    } catch {
        return null;
    }
};

// Renueva el access token con el refresh token y guarda el nuevo. Strava puede rotar el refresh
// token al renovar: si manda uno nuevo, tambien se guarda (el anterior ya no vale). Devuelve el
// token de acceso nuevo, o null si no se pudo renovar (por ejemplo, el refresh token ya no vale).
const refresh = async (connection: InstanceType<typeof StravaConnection>): Promise<string | null> => {
    try {
        const response = await fetch(tokenUrl(), {
            method: 'POST',
            body: new URLSearchParams({
                client_id: config.strava.clientId ?? '',
                client_secret: config.strava.clientSecret ?? '',
                refresh_token: connection.refreshToken,
                grant_type: 'refresh_token'
            }),
            signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
        });

        if (!response.ok) {
            return null;
        }

        const reply = (await response.json()) as TokenReply;

        if (!reply?.access_token || typeof reply.expires_at !== 'number') {
            return null;
        }

        const expiresAt = new Date(reply.expires_at * 1000);
        const changes: { accessToken: string; expiresAt: Date; refreshToken?: string } = { accessToken: reply.access_token, expiresAt };

        if (reply.refresh_token) {
            changes.refreshToken = reply.refresh_token;
        }

        await StravaConnection.updateOne({ _id: connection._id }, { $set: changes });

        // El documento en memoria se actualiza para que la peticion siguiente use el token nuevo
        connection.accessToken = changes.accessToken;
        connection.expiresAt = expiresAt;

        if (changes.refreshToken) {
            connection.refreshToken = changes.refreshToken;
        }

        return reply.access_token;
    } catch {
        return null;
    }
};

// La descripcion de la actividad en Strava: un resumen de los ejercicios con sus series
const buildDescription = (exercises: { exercise: { name?: string } | null; sets: { reps: number; weight: number; type?: string }[] }[]) => {
    const lines = exercises.map(({ exercise, sets }) => {
        const name = exercise?.name ?? 'Ejercicio';

        return `${name}: ${sets.map((set) => `${set.reps}x${set.weight} kg`).join(', ')}`;
    });

    return lines.join('\n');
};

// La hora local del entrenamiento, como la espera Strava (AAAA-MM-DDTHH:mm:ss, sin zona)
const toLocalTime = (date: Date): string => date.toLocaleString('sv-SE', { timeZone: config.strava.timezone }).replace(' ', 'T');

const elapsedSeconds = (session: InstanceType<typeof WorkoutSession>): number =>
    Math.max(1, Math.round((session.finishedAt.getTime() - session.startedAt.getTime()) / 1000));

// Busca en las actividades de la persona la que ya se creo para este entrenamiento: mismo nombre,
// hora y duracion. Devuelve su id, null si no esta, o undefined si no se ha podido mirar
// (Strava no responde o la persona no dio permiso de lectura).
const findActivity = async (connection: InstanceType<typeof StravaConnection>, session: InstanceType<typeof WorkoutSession>): Promise<string | null | undefined> => {
    // Un dia de margen por cada lado: el filtro de Strava va en segundos UTC
    const start = Math.floor(session.startedAt.getTime() / 1000);
    const response = await apiRequest(connection, `/athlete/activities?after=${start - 86_400}&before=${start + 86_400}&per_page=100`);

    if (!response?.ok) {
        return undefined;
    }

    const activities = (await response.json()) as { id: number; name?: string; elapsed_time?: number; start_date_local?: string }[];
    const found = activities.find(
        (activity) =>
            activity.name === ACTIVITY_NAME &&
            activity.elapsed_time === elapsedSeconds(session) &&
            activity.start_date_local?.slice(0, 19) === toLocalTime(session.startedAt)
    );

    return found ? String(found.id) : null;
};

// Resultado de un envio: el id de la actividad, 'rejected' si seguro que no se creo (se puede
// repetir sin miedo) o 'unknown' si no lo sabemos
type PushResult = { activityId: string } | 'rejected' | 'unknown';

// Manda un entrenamiento terminado a Strava como actividad de fuerza.
const pushActivity = async (connection: InstanceType<typeof StravaConnection>, session: InstanceType<typeof WorkoutSession>): Promise<PushResult> => {
    // Sin token no llega a salir nada hacia Strava
    if (!(await validToken(connection))) {
        return 'rejected';
    }

    const created = await apiRequest(connection, '/activities', {
        method: 'POST',
        body: new URLSearchParams({
            name: ACTIVITY_NAME,
            sport_type: 'WeightTraining',
            start_date_local: toLocalTime(session.startedAt),
            elapsed_time: String(elapsedSeconds(session)),
            description: buildDescription(session.exercises as unknown as Parameters<typeof buildDescription>[0])
        })
    });

    if (!created?.ok) {
        // Con un 4xx Strava no ha creado nada. Con un 5xx o sin respuesta, no se sabe
        return created && created.status < 500 ? 'rejected' : 'unknown';
    }

    const reply = (await created.json()) as { id?: number };

    return reply?.id ? { activityId: String(reply.id) } : 'unknown';
};

// Que entrenamientos se pueden mandar: los pendientes y los que se quedaron a medias
const canBeClaimed = () => ({
    $or: [{ stravaSyncStatus: 'pending' as const }, { stravaSyncStatus: 'syncing' as const, stravaAttemptAt: { $lt: new Date(Date.now() - STALE_SYNC_MS) } }]
});

// Reclama un entrenamiento para mandarlo: pasa a 'syncing' en una sola escritura atomica. Solo
// gana una peticion; si otra ya lo tiene (o ya se mando), devuelve null. Devuelve el documento
// de antes del cambio: si trae stravaAttemptAt, hay un envio anterior sin confirmar.
const claimPending = (sessionId: mongoose.Types.ObjectId): Promise<InstanceType<typeof WorkoutSession> | null> =>
    WorkoutSession.findOneAndUpdate({ _id: sessionId, ...canBeClaimed() }, { $set: { stravaSyncStatus: 'syncing', stravaAttemptAt: new Date() } }, { new: false })
        .select<InstanceType<typeof WorkoutSession>>('+stravaAttemptAt')
        .populate('exercises.exercise', 'name')
        .exec() as Promise<InstanceType<typeof WorkoutSession> | null>;

// Manda un entrenamiento pendiente a Strava, solo si esta peticion lo ha reclamado. Deja el
// resultado en el entrenamiento: 'synced' con su id de actividad, o 'pending' para reintentarlo
// despues (o 'not_applicable' si mientras tanto se desconecto la cuenta). Nunca lanza por Strava.
const pushClaimed = async (connection: InstanceType<typeof StravaConnection>, sessionId: mongoose.Types.ObjectId): Promise<void> => {
    const session = await claimPending(sessionId);

    if (!session) {
        // Otra peticion lo tiene o ya se mando: no se manda por segunda vez
        return;
    }

    let result: PushResult = 'unknown';

    try {
        // Si hay un envio anterior sin confirmar, puede que la actividad ya este en Strava
        const existing = session.stravaAttemptAt ? await findActivity(connection, session) : null;

        if (existing) {
            result = { activityId: existing };
        } else if (existing === null) {
            result = await pushActivity(connection, session);
        }
    } catch {
        result = 'unknown';
    }

    if (typeof result === 'object') {
        await WorkoutSession.updateOne({ _id: sessionId }, { $set: { stravaSyncStatus: 'synced', stravaActivityId: result.activityId }, $unset: { stravaAttemptAt: 1 } });

        return;
    }

    // Falla la sincronizacion: el entrenamiento sigue guardado y se reintenta mas tarde, salvo que
    // la cuenta ya no este conectada (en ese caso no se manda nunca)
    const stillConnected = Boolean(await StravaConnection.exists({ user: session.user }));

    // Si ya no esta en 'syncing' es que se desconecto mientras se enviaba: no se vuelve a poner pendiente
    await WorkoutSession.updateOne(
        { _id: sessionId, stravaSyncStatus: 'syncing' },
        {
            $set: { stravaSyncStatus: stillConnected ? 'pending' : 'not_applicable' },
            // Solo se olvida el intento si Strava lo rechazo: asi el siguiente se manda sin buscar antes
            ...(result === 'rejected' ? { $unset: { stravaAttemptAt: 1 } } : {})
        }
    );
    Logging.warning(`Strava: no se pudo enviar el entrenamiento ${sessionId} del usuario ${session.user}`);
};

// Envuelve una promesa de sincronizacion con un tiempo maximo: si Strava tarda demasiado,
// se deja para el siguiente reintento en vez de frenar la peticion del usuario.
export const withTimeout = async <T>(work: Promise<T>, timeoutMs: number): Promise<T | null> => {
    let timer: NodeJS.Timeout;

    try {
        return await Promise.race([
            work,
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), timeoutMs);
            })
        ]);
    } finally {
        clearTimeout(timer!);
    }
};

// Reintenta los entrenamientos pendientes de un usuario y manda el nuevo (tarjeta #173:
// "tolerar fallos y reintentar despues sin duplicar"). Se llama al guardar un entrenamiento
// nuevo. Cada entrenamiento se manda solo si esta peticion lo reclama, asi nunca se duplica nada.
export const retryPendingAndSync = async (userId: string, session: InstanceType<typeof WorkoutSession>): Promise<void> => {
    const connection = configured() ? await StravaConnection.findOne({ user: userId }) : null;

    if (!connection) {
        // Sin conexion no se manda nada. Si el entreno nuevo habia nacido pendiente y la cuenta se
        // desconecto justo antes de guardarlo, deja de estar pendiente
        await WorkoutSession.updateOne({ _id: session._id, stravaSyncStatus: 'pending' }, { $set: { stravaSyncStatus: 'not_applicable' } });

        return;
    }

    // Lo pendiente, con un tiempo maximo: si Strava tarda, el nuevo entrenamiento se manda igual.
    // Excluye el entrenamiento que se acaba de guardar: se trata abajo, por separado
    const pending = await WorkoutSession.find({
        user: userId,
        ...canBeClaimed(),
        stravaActivityId: { $exists: false },
        _id: { $ne: session._id }
    })
        .sort({ startedAt: 1, _id: 1 })
        .limit(10)
        .select('_id')
        .lean();

    await withTimeout(
        (async () => {
            for (const item of pending) {
                await pushClaimed(connection, item._id);
            }
        })(),
        SYNC_TIMEOUT_MS
    );

    // El entrenamiento nuevo: solo se manda si nace pendiente (con la cuenta conectada al guardarlo)
    // y esta peticion lo reclama. pushClaimed nunca lanza por Strava
    await pushClaimed(connection, session._id);
};

// Entrenamientos que aun no se han mandado a Strava. Lo usan las lecturas de entrenamientos
// para marcar la sincronizacion real en lo que se enseña al usuario.
export default { configured, initialSyncStatus, getStatus, connect, disconnect, removeConnection, retryPendingAndSync, withTimeout };
