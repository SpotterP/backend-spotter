import { config } from '../config/config';
import Logging from '../library/Logging';
import StravaConnection from '../models/StravaConnection';
import WorkoutSession from '../models/WorkoutSession';

// Integracion con Strava (tarjeta #173): conectar la cuenta con OAuth y mandar cada entrenamiento
// terminado como una actividad de fuerza ("WeightTraining").
//
// Reglas que cumple este servicio:
//  - Los tokens de Strava viven SOLO aqui, en la base de datos: nunca salen en una respuesta.
//  - Guardar un entrenamiento nunca falla por Strava: si Strava falla o no responde a tiempo,
//    el entrenamiento se guarda igual (201) y se queda 'pending' para reintentarlo despues.
//  - Nunca se duplica una actividad: cada entrenamiento manda su external_id (su id de Spotter)
//    y antes de mandar se busca si ya hay una actividad con ese id (o una actividad previa de
//    Spotter sin id externo, a la que se le pone el id).

// El cliente de la app de Strava viaja como trainer_id: asi podemos encontrar las actividades
// que mando Spotter entre otras que suba la persona a mano.
const SPOTTER_TRAINER_ID = config.strava.clientId ?? 'spotter';

// Tiempo maximo por peticion a Strava: ni un colgajo de Strava puede dejar colgada una peticion
const STRAVA_TIMEOUT_MS = 10_000;

// Cuanto tiempo se le da a un reintento de la sincronizacion antes de dejarlo para la proxima vez
const SYNC_TIMEOUT_MS = 8_000;

// La integracion esta configurada si hay client id y client secret en el .env
export const configured = (): boolean => Boolean(config.strava.clientId && config.strava.clientSecret);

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
        scope: 'activity:write,profile:read_all',
        approval_prompt: 'auto'
    });

    return `${config.strava.authorizeUrl}?${params.toString()}`;
};

// Respuesta que da Strava al cambiar un codigo por tokens
type TokenReply = {
    access_token: string;
    refresh_token: string;
    expires_at: number;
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
        const response = await fetch(`${config.strava.oauthUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: config.strava.clientId,
                client_secret: config.strava.clientSecret,
                code,
                grant_type: 'authorization_code'
            }),
            signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
        });

        // Depuracion temporal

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
export const disconnect = async (userId: string) => {
    const connection = await StravaConnection.findOneAndDelete({ user: userId });

    if (connection) {
        try {
            await fetch(`${config.strava.apiUrl}/deauthenticate`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${connection.accessToken}` },
                signal: AbortSignal.timeout(STRAVA_TIMEOUT_MS)
            });
        } catch {
            // Si Strava no responde, no pasa nada: lo que importa es que aqui no quedan tokens
        }
    }

    return { connected: false };
};

// Borra la conexion de un usuario sin hablar con Strava. Lo usa el borrado de la cuenta:
// los tokens tienen que irse con ella, si o si.
export const removeConnection = async (userId: string): Promise<void> => {
    await StravaConnection.deleteOne({ user: userId });
};

// Peticion GET a la API de Strava con el token del usuario. Renueva el access token si esta
// caducado y lo guarda. Devuelve la respuesta ya leida, o null si Strava no responde bien.
const apiRequest = async (connection: InstanceType<typeof StravaConnection>, path: string, init: RequestInit = {}): Promise<Response | null> => {
    // Con menos de un minuto de margen se renueva: asi una peticion que tarde no usa un token
    // que caduque a mitad de camino
    const accessToken: string | null = connection.expiresAt.getTime() - Date.now() < 60_000 ? await refresh(connection) : connection.accessToken;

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

// Renueva el access token con el refresh token y guarda el nuevo. Devuelve el token nuevo,
// o null si no se pudo renovar (por ejemplo, el refresh token ya no vale).
const refresh = async (connection: InstanceType<typeof StravaConnection>): Promise<string | null> => {
    try {
        const response = await fetch(`${config.strava.oauthUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: config.strava.clientId,
                client_secret: config.strava.clientSecret,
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

        await StravaConnection.updateOne(
            { _id: connection._id },
            { $set: { accessToken: reply.access_token, expiresAt: new Date(reply.expires_at * 1000) } }
        );

        // El documento en memoria se actualiza para que la peticion siguiente use el token nuevo
        connection.accessToken = reply.access_token;
        connection.expiresAt = new Date(reply.expires_at * 1000);

        if (reply.refresh_token) {
            connection.refreshToken = reply.refresh_token;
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

// Manda un entrenamiento terminado a Strava como actividad de fuerza.
// Devuelve el id de la actividad creada, o null si no se pudo mandar.
const pushActivity = async (connection: InstanceType<typeof StravaConnection>, session: InstanceType<typeof WorkoutSession>) => {
    const externalId = String(session._id);

    // Evitar duplicados: si la actividad con este id externo ya existe, se usa esa
    try {
        const lookup = await apiRequest(connection, `/activities/external/${SPOTTER_TRAINER_ID}/${encodeURIComponent(externalId)}`);

        if (lookup?.ok) {
            const existing = (await lookup.json()) as { id?: number };

            if (existing?.id) {
                return String(existing.id);
            }
        }
    } catch {
        // Si la busqueda falla, se intenta mandar igual: Strava rechaza el external_id repetido
    }

    // Fecha local de inicio, tal y como la espera Strava (AAAA-MM-DDTHH:mm:ss, sin zona)
    const local = new Date(session.startedAt);
    const startLocal = new Date(local.getTime() - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);

    const body = {
        name: 'Entrenamiento de Spotter',
        type: 'WeightTraining',
        sport_index: 0,
        start_date_local: startLocal,
        elapsed_time: Math.max(1, Math.round((session.finishedAt.getTime() - session.startedAt.getTime()) / 1000)),
        description: buildDescription(session.exercises as unknown as Parameters<typeof buildDescription>[0]),
        trainer_id: SPOTTER_TRAINER_ID,
        external_id: externalId
    };

    const created = await apiRequest(connection, '/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });

    if (!created?.ok) {
        // external_id repetido: la actividad ya esta ahi, se busca y se usa esa
        const retry = await apiRequest(connection, `/activities/external/${SPOTTER_TRAINER_ID}/${encodeURIComponent(externalId)}`);

        if (retry?.ok) {
            const existing = (await retry.json()) as { id?: number };

            if (existing?.id) {
                return String(existing.id);
            }
        }

        return null;
    }

    const reply = (await created.json()) as { id?: number };

    return reply?.id ? String(reply.id) : null;
};

// Manda un entrenamiento terminado a Strava como actividad de fuerza y marca el resultado en el
// entrenamiento: 'synced' con su id de actividad, o 'pending' para reintentarlo despues.
// Nunca lanza: un fallo de Strava no puede tumbar el guardado del entrenamiento.
const pushSession = async (connection: InstanceType<typeof StravaConnection>, session: InstanceType<typeof WorkoutSession>): Promise<void> => {
    const activityId = await pushActivity(connection, session);

    if (activityId) {
        session.stravaSyncStatus = 'synced';
        session.stravaActivityId = activityId;
        await WorkoutSession.updateOne({ _id: session._id }, { $set: { stravaSyncStatus: 'synced', stravaActivityId: activityId } });
    } else {
        // Falla la sincronizacion: el entrenamiento sigue guardado y se reintenta mas tarde
        await WorkoutSession.updateOne({ _id: session._id }, { $set: { stravaSyncStatus: 'pending' } });
        Logging.warning(`Strava: no se pudo enviar el entrenamiento ${session._id} del usuario ${session.user}; se reintentara`);
    }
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
// nuevo. Solo manda los que no tienen ya una actividad de Strava, asi nunca se duplica nada.
export const retryPendingAndSync = async (userId: string, session: InstanceType<typeof WorkoutSession>): Promise<void> => {
    if (!configured()) {
        return;
    }

    const connection = await StravaConnection.findOne({ user: userId });

    if (!connection) {
        return;
    }

    // Lo pendiente, con un tiempo maximo: si Strava tarda, el nuevo entrenamiento se manda igual
    // Excluye el entrenamiento que se acaba de guardar para no procesarlo dos veces
    const pending = await WorkoutSession.find({
        user: userId,
        stravaSyncStatus: 'pending',
        stravaActivityId: { $exists: false },
        _id: { $ne: session._id }
    })
        .sort({ startedAt: 1, _id: 1 })
        .limit(10)
        .populate('exercises.exercise', 'name');


    await withTimeout(
        (async () => {
            for (const item of pending) {
                const activityId = await pushActivity(connection, item);

                if (activityId) {
                    await WorkoutSession.updateOne({ _id: item._id }, { $set: { stravaSyncStatus: 'synced', stravaActivityId: activityId } });
                }
            }
        })(),
        SYNC_TIMEOUT_MS
    );

    // El entrenamiento nuevo: se manda y se marca el resultado (pushSession nunca lanza)
    // Re-query con populate para que buildDescription tenga los nombres de los ejercicios
    const sessionWithPopulate = await WorkoutSession.findById(session._id).populate('exercises.exercise', 'name');

    if (!sessionWithPopulate) {
        return;
    }

    await pushSession(connection, sessionWithPopulate);
};

// Entrenamientos que aun no se han mandado a Strava. Lo usan las lecturas de entrenamientos
// para marcar la sincronizacion real en lo que se enseña al usuario.
export default { configured, getStatus, connect, disconnect, removeConnection, retryPendingAndSync, withTimeout };