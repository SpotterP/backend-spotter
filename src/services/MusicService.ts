import { HydratedDocument } from 'mongoose';
import { config } from '../config/config';
import Logging from '../library/Logging';
import MusicConnection, { IMusicConnection } from '../models/MusicConnection';
import WorkoutSession from '../models/WorkoutSession';
import SessionService from './SessionService';

// Musica en el entreno (tarjeta #276): conectar la cuenta de Spotify, elegir la playlist del
// entreno y guardar las canciones que sonaron durante un entrenamiento.
//
// Reglas que cumple este servicio:
//  - Los tokens de Spotify viven SOLO aqui, en la base de datos: nunca salen en una respuesta.
//  - El proveedor (Spotify) queda aislado aqui para poder cambiarlo o añadir otro sin tocar la app.
//  - Si Spotify no esta configurado o no responde, las rutas que hablan con Spotify responden 503.
//  - Un codigo rechazado por Spotify responde 422 (error de datos del cliente).
//  - Sin cuenta conectada, las rutas que la necesitan responden 409.

const PROVIDER = 'spotify';

// Tiempo maximo por peticion a Spotify: ni un cuelgue de Spotify puede dejar colgada una peticion
const timeoutMs = () => config.spotify.timeoutMs;

type ConnectionDocument = HydratedDocument<IMusicConnection>;

// Error con estado HTTP, como usa el ErrorHandler del resto de la API
const httpError = (message: string, status: number, code?: string) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

// Lo que se responde cuando Spotify no contesta o contesta mal
const unavailable = () => httpError('Spotify no responde: inténtalo más tarde', 503);

// La integracion esta configurada si hay client id y client secret en el .env
export const configured = (): boolean => Boolean(config.spotify.clientId && config.spotify.clientSecret);

// Exige la integracion configurada: si no, 503
const requireConfigured = () => {
    if (!configured()) {
        throw httpError('La integración con Spotify no está configurada', 503);
    }
};

const tokenUrl = () => `${config.spotify.accountsBaseUrl}/api/token`;
const revokeUrl = () => `${config.spotify.accountsBaseUrl}/api/revoke`;
const apiUrl = (path: string) => `${config.spotify.apiBaseUrl}${path}`;
const basicAuth = () => `Basic ${Buffer.from(`${config.spotify.clientId ?? ''}:${config.spotify.clientSecret ?? ''}`).toString('base64')}`;

// Datos publicos de la conexion: los que puede ver la app. Nunca los tokens
const publicMusic = (connection: { provider: string; accountName: string; playlistId?: string | null; playlistName?: string | null }) => ({
    provider: connection.provider,
    accountName: connection.accountName,
    playlist: connection.playlistId ? { id: connection.playlistId, name: connection.playlistName ?? '' } : null
});

// Estado de la conexion del usuario: { music: null } si no hay ninguna cuenta conectada
export const getStatus = async (userId: string) => {
    const connection = await MusicConnection.findOne({ userId }).lean();

    return { music: connection ? publicMusic(connection) : null };
};

// Respuesta de Spotify al canjear un codigo o al renovar el token
type TokenReply = {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
};

// Respuesta de Spotify con el perfil de la cuenta (/me)
type ProfileReply = {
    id?: string;
    display_name?: string;
};

// Cambia el codigo de autorizacion por los tokens de Spotify, lee el perfil y guarda la conexion
// (sustituye la anterior si ya habia). Devuelve el estado publico, nunca los tokens.
export const connect = async (userId: string, code: string, redirectUri: string) => {
    requireConfigured();

    let reply: TokenReply;

    try {
        const response = await fetch(tokenUrl(), {
            method: 'POST',
            headers: { Authorization: basicAuth() },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri
            }),
            signal: AbortSignal.timeout(timeoutMs())
        });

        // Un codigo rechazado (caducado, ya usado, inventado) es un error de datos del cliente: 422
        if (response.status >= 400 && response.status < 500) {
            throw httpError('No se ha podido conectar con Spotify: revisa el código y vuelve a intentarlo', 422, 'SPOTIFY_AUTH_FAILED');
        }

        if (!response.ok) {
            throw unavailable();
        }

        reply = (await response.json()) as TokenReply;
    } catch (error) {
        // Un codigo rechazado ya viene con su estado: se deja pasar tal cual
        if ((error as { status?: number }).status) {
            throw error;
        }

        // Spotify no respondio o la respuesta no se pudo leer
        throw unavailable();
    }

    if (!reply?.access_token || !reply?.refresh_token || typeof reply.expires_in !== 'number') {
        throw httpError('No se ha podido conectar con Spotify: revisa el código y vuelve a intentarlo', 422, 'SPOTIFY_AUTH_FAILED');
    }

    // Perfil de la cuenta conectada: el id y el nombre que se enseñan en el perfil
    let profile: ProfileReply;

    try {
        const response = await fetch(apiUrl('/me'), {
            headers: { Authorization: `Bearer ${reply.access_token}` },
            signal: AbortSignal.timeout(timeoutMs())
        });

        if (!response.ok) {
            throw unavailable();
        }

        profile = (await response.json()) as ProfileReply;
    } catch (error) {
        if ((error as { status?: number }).status) {
            throw error;
        }

        throw unavailable();
    }

    if (!profile?.id) {
        throw unavailable();
    }

    const accountId = String(profile.id);
    const accountName = profile.display_name?.trim() || accountId;

    // Un usuario solo tiene una conexion: si ya tenia otra, se sustituye (upsert)
    const saved = await MusicConnection.findOneAndUpdate(
        { userId },
        {
            $set: {
                provider: PROVIDER,
                accountId,
                accountName,
                accessToken: reply.access_token,
                refreshToken: reply.refresh_token,
                expiresAt: new Date(Date.now() + reply.expires_in * 1000),
                playlistId: null,
                playlistName: null,
                connectedAt: new Date()
            }
        },
        { upsert: true, new: true }
    );

    return { music: publicMusic(saved) };
};

// Renueva el access token con el refresh token y guarda el nuevo. Spotify puede rotar el refresh
// token al renovar: si manda uno nuevo, tambien se guarda. Devuelve el token nuevo, o null si no
// se pudo renovar (por ejemplo, el refresh token ya no vale).
const refresh = async (connection: ConnectionDocument): Promise<string | null> => {
    try {
        const response = await fetch(tokenUrl(), {
            method: 'POST',
            headers: { Authorization: basicAuth() },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: connection.refreshToken
            }),
            signal: AbortSignal.timeout(timeoutMs())
        });

        if (!response.ok) {
            return null;
        }

        const reply = (await response.json()) as TokenReply;

        if (!reply?.access_token || typeof reply.expires_in !== 'number') {
            return null;
        }

        const expiresAt = new Date(Date.now() + reply.expires_in * 1000);
        const nextRefresh = reply.refresh_token || connection.refreshToken;

        await MusicConnection.updateOne({ _id: connection._id }, { $set: { accessToken: reply.access_token, refreshToken: nextRefresh, expiresAt } });

        connection.accessToken = reply.access_token;
        connection.refreshToken = nextRefresh;
        connection.expiresAt = expiresAt;

        return reply.access_token;
    } catch {
        return null;
    }
};

// Un access token que valga, o null si no se puede renovar. Con menos de un minuto de margen se
// renueva: asi una peticion que tarde no usa un token que caduque a mitad de camino
const validToken = async (connection: ConnectionDocument): Promise<string | null> =>
    connection.expiresAt.getTime() - Date.now() < 60_000 ? refresh(connection) : connection.accessToken;

// Peticion a la API de Spotify con el token del usuario. Renueva el access token si esta caducado.
// Devuelve la respuesta ya leida, o null si Spotify no responde.
const apiRequest = async (connection: ConnectionDocument, path: string, init: RequestInit = {}): Promise<Response | null> => {
    const accessToken = await validToken(connection);

    if (!accessToken) {
        return null;
    }

    try {
        return await fetch(apiUrl(path), {
            ...init,
            headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) },
            signal: AbortSignal.timeout(timeoutMs())
        });
    } catch {
        return null;
    }
};

// Carga la conexion del usuario. Si la integracion no esta configurada responde 503; si no hay
// cuenta conectada responde 409
const requireConnection = async (userId: string): Promise<ConnectionDocument> => {
    requireConfigured();

    const connection = await MusicConnection.findOne({ userId });

    if (!connection) {
        throw httpError('No hay ninguna cuenta de música conectada', 409);
    }

    return connection;
};

// Lee el cuerpo JSON de una respuesta, o null si no se puede
const readJson = async <T>(response: Response): Promise<T | null> => {
    try {
        return (await response.json()) as T;
    } catch {
        return null;
    }
};

// Playlists del usuario en Spotify, con el numero total de canciones de cada una
export const listPlaylists = async (userId: string) => {
    const connection = await requireConnection(userId);
    const response = await apiRequest(connection, '/me/playlists?limit=50');

    if (!response || !response.ok) {
        throw unavailable();
    }

    const data = await readJson<{ items?: { id?: string; name?: string; tracks?: { total?: number } }[] }>(response);

    if (!data) {
        throw unavailable();
    }

    const playlists = (data.items ?? [])
        .filter((item) => item && item.id)
        .map((item) => ({ id: String(item.id), name: item.name ?? '', tracks: Number(item.tracks?.total ?? 0) }));

    return { playlists };
};

// Elige la playlist del entreno. Comprueba en Spotify que la playlist es del usuario conectado:
// si no existe o es de otra persona responde 404
export const selectPlaylist = async (userId: string, playlistId: string) => {
    const connection = await requireConnection(userId);
    const response = await apiRequest(connection, `/playlists/${encodeURIComponent(playlistId)}`);

    if (!response) {
        throw unavailable();
    }

    if (response.status === 404) {
        throw httpError('Playlist no encontrada', 404);
    }

    if (!response.ok) {
        throw unavailable();
    }

    const playlist = await readJson<{ id?: string; name?: string; owner?: { id?: string } }>(response);

    if (!playlist) {
        throw unavailable();
    }

    // Solo vale una playlist del dueño de la cuenta conectada
    if (String(playlist.owner?.id ?? '') !== connection.accountId) {
        throw httpError('Playlist no encontrada', 404);
    }

    const name = playlist.name?.trim() || playlistId;

    await MusicConnection.updateOne({ _id: connection._id }, { $set: { playlistId, playlistName: name } });

    return { music: publicMusic({ provider: connection.provider, accountName: connection.accountName, playlistId, playlistName: name }) };
};

// Desconecta la cuenta: borra los tokens guardados y avisa a Spotify para que los revoque
// (mejor esfuerzo: si Spotify falla, los tokens locales ya se han borrado igual)
export const disconnect = async (userId: string): Promise<void> => {
    const connection = await MusicConnection.findOneAndDelete({ userId });

    if (!connection || !configured()) {
        return;
    }

    try {
        const response = await fetch(revokeUrl(), {
            method: 'POST',
            headers: { Authorization: basicAuth() },
            body: new URLSearchParams({ token: connection.refreshToken || connection.accessToken }),
            signal: AbortSignal.timeout(timeoutMs())
        });

        if (!response.ok) {
            Logging.warning(`Spotify: no se pudo revocar la autorizacion del usuario ${userId} (${response.status})`);
        }
    } catch {
        // Si Spotify no responde, no pasa nada: lo que importa es que aqui no quedan tokens
        Logging.warning(`Spotify: no respondio al revocar la autorizacion del usuario ${userId}`);
    }
};

// Borra la conexion de un usuario sin hablar con Spotify. Lo usa el borrado de la cuenta:
// los tokens tienen que irse con ella, si o si.
export const removeConnection = async (userId: string): Promise<void> => {
    await MusicConnection.deleteOne({ userId });
};

// Respuesta de Spotify a las canciones que han sonado recientemente
type RecentReply = {
    items?: {
        played_at?: string;
        track?: { name?: string; artists?: { name?: string }[] };
    }[];
};

// Cuantas canciones como maximo se guardan de un entrenamiento y cuanto margen se da a la ventana
const MAX_SESSION_TRACKS = 50;
const WINDOW_MARGIN_MS = 5 * 60_000;

// Coge de Spotify las canciones que sonaron durante el entrenamiento (entre startedAt y finishedAt,
// con 5 minutos de margen en cada lado, como maximo 50) y las guarda en el entrenamiento.
// Devuelve el entrenamiento actualizado, o null si no existe o es de otro usuario (el controlador
// responde 404). Repetir la llamada sustituye las canciones guardadas.
export const attachSessionTracks = async (userId: string, sessionId: string) => {
    const session = await SessionService.getSessionById(userId, sessionId);

    if (!session) {
        return null;
    }

    const connection = await requireConnection(userId);
    const response = await apiRequest(connection, `/me/player/recently-played?limit=${MAX_SESSION_TRACKS}`);

    if (!response || !response.ok) {
        throw unavailable();
    }

    const data = await readJson<RecentReply>(response);

    if (!data) {
        throw unavailable();
    }

    const from = session.startedAt.getTime() - WINDOW_MARGIN_MS;
    const to = session.finishedAt.getTime() + WINDOW_MARGIN_MS;

    const tracks = (data.items ?? [])
        .map((item) => {
            const playedAt = new Date(item?.played_at ?? '');
            const title = item?.track?.name?.trim() || '';
            const artist = (item?.track?.artists ?? [])
                .map((one) => one?.name?.trim())
                .filter(Boolean)
                .join(', ');

            return { playedAt, title, artist: artist || 'Artista desconocido' };
        })
        .filter((track) => track.title && !Number.isNaN(track.playedAt.getTime()))
        .filter((track) => track.playedAt.getTime() >= from && track.playedAt.getTime() <= to)
        // En orden cronologico, como sonaron en el entreno
        .sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime())
        .slice(0, MAX_SESSION_TRACKS)
        .map((track) => ({ title: track.title, artist: track.artist, playedAt: track.playedAt }));

    await WorkoutSession.updateOne({ _id: session._id, user: userId }, { $set: { tracks } });

    return SessionService.getSessionById(userId, sessionId);
};

export default { configured, getStatus, connect, listPlaylists, selectPlaylist, disconnect, removeConnection, attachSessionTracks };
