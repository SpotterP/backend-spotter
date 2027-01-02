import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, findRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la música en el entreno (tarjeta #276) por HTTP contra la API de verdad:
//  - S1: conectar y desconectar la cuenta de Spotify desde el perfil
//  - S2: elegir la playlist del entreno que va a empezar
//  - S3: guardar y ver las canciones de un entrenamiento terminado
//
// Spotify se simula con un servidor HTTP local: la API se arranca apuntando a él
// (SPOTIFY_API_BASE_URL y SPOTIFY_ACCOUNTS_BASE_URL). Así no sale nada a la red ni se usan
// claves reales. Los tokens de Spotify solo viven en el servidor: la API nunca los devuelve.

type Json = Record<string, any>;

// Una peticion que el mock de Spotify ha recibido
type SpotifyRequest = { method: string; url: URL; headers: http.IncomingHttpHeaders; body: string };

interface SpotifyMock {
    url: string;
    requests: SpotifyRequest[];
    close: () => Promise<void>;
}

// Respuesta tal cual la da Spotify en /me/player/recently-played
const played = (playedAt: string, title: string, artists: string[]): Json => ({
    played_at: playedAt,
    track: { name: title, artists: artists.map((name) => ({ name })) }
});

let spotify: SpotifyMock;

// Si es true, el mock responde 500 a todo (Spotify caido)
let down = false;
// Si es true, /api/revoke responde 500 (para probar que desconectar es mejor esfuerzo)
let revokeFails = false;
// Canciones que devuelve /me/player/recently-played
let recentlyPlayed: Json[] = [];
// Playlists del usuario en Spotify
const PLAYLISTS = [
    { id: 'pl1', name: 'Entreno', owner: { id: 'spotify-marta' }, tracks: { total: 3 } },
    { id: 'pl2', name: 'Carrera', owner: { id: 'spotify-marta' }, tracks: { total: 5 } },
    { id: 'ajena', name: 'De otra persona', owner: { id: 'otro' }, tracks: { total: 1 } }
];
// Nombre de cuenta que devuelve /me segun el codigo canjeado
const profilesByCode: Record<string, string> = { 'codigo-marta-dos': 'Marta Dos' };
// Tokens emitidos y a que nombre de cuenta corresponden
const tokenProfiles = new Map<string, string>();
let issuedTokens = 0;

const EXPECTED_BASIC = `Basic ${Buffer.from('test-client:test-secret').toString('base64')}`;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json): Promise<{ status: number; body: any; text: string }> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    let parsed: any = null;

    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = null;
    }

    return { status: response.status, body: parsed, text };
};

const readBody = (req: http.IncomingMessage) =>
    new Promise<string>((resolve) => {
        let body = '';

        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => resolve(body));
    });

const startSpotifyMock = async (): Promise<SpotifyMock> => {
    const requests: SpotifyRequest[] = [];
    const mock: SpotifyMock = { url: '', requests, close: async () => {} };

    const httpServer = http.createServer(async (req, res) => {
        const raw = await readBody(req);
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const request: SpotifyRequest = { method: req.method ?? 'GET', url, headers: req.headers, body: raw };

        requests.push(request);

        const json = (status: number, body: Json) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };

        if (down) {
            json(500, { error: { status: 500, message: 'Server error' } });
            return;
        }

        // Canje del codigo y renovacion del token: exige la autenticacion basica del cliente
        if (req.method === 'POST' && url.pathname === '/api/token') {
            if (req.headers.authorization !== EXPECTED_BASIC) {
                json(401, { error: 'invalid_client' });
                return;
            }

            const form = Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>;

            if (form.grant_type === 'authorization_code') {
                if (form.code === 'codigo-malo') {
                    json(400, { error: 'invalid_grant', error_description: 'Invalid authorization code' });
                    return;
                }

                issuedTokens += 1;
                const access = `access-${issuedTokens}`;
                const refresh = `refresh-${issuedTokens}`;
                tokenProfiles.set(access, profilesByCode[form.code] ?? 'Marta');

                json(200, { access_token: access, refresh_token: refresh, expires_in: 3600, token_type: 'Bearer', scope: 'playlist-read-private user-read-recently-played' });
                return;
            }

            if (form.grant_type === 'refresh_token') {
                if (!form.refresh_token || form.refresh_token.startsWith('refresh-caducado')) {
                    json(400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
                    return;
                }

                issuedTokens += 1;
                const access = `access-refresh-${issuedTokens}`;
                tokenProfiles.set(access, 'Marta');

                json(200, { access_token: access, refresh_token: `refresh-rotado-${issuedTokens}`, expires_in: 3600, token_type: 'Bearer' });
                return;
            }

            json(400, { error: 'unsupported_grant_type' });
            return;
        }

        // Revocar el token: puede fallar a proposito para probar que desconectar es mejor esfuerzo
        if (req.method === 'POST' && url.pathname === '/api/revoke') {
            if (revokeFails) {
                json(500, { error: { status: 500, message: 'Server error' } });
                return;
            }

            res.writeHead(200);
            res.end();
            return;
        }

        // El resto de rutas piden un token de acceso valido
        const authorization = req.headers.authorization ?? '';

        if (!authorization.startsWith('Bearer access-')) {
            json(401, { error: { status: 401, message: 'Invalid access token' } });
            return;
        }

        const accessToken = authorization.slice('Bearer '.length);
        const accountName = tokenProfiles.get(accessToken) ?? 'Marta';
        const accountId = accountName === 'Marta Dos' ? 'spotify-marta-dos' : 'spotify-marta';

        if (req.method === 'GET' && url.pathname === '/v1/me') {
            json(200, { id: accountId, display_name: accountName });
            return;
        }

        if (req.method === 'GET' && url.pathname === '/v1/me/playlists') {
            const limit = Number(url.searchParams.get('limit') ?? '20');

            if (limit > 50) {
                json(400, { error: { status: 400, message: 'Invalid limit' } });
                return;
            }

            json(200, { items: PLAYLISTS, total: PLAYLISTS.length, limit, offset: 0, next: null });
            return;
        }

        if (req.method === 'GET' && url.pathname.startsWith('/v1/playlists/')) {
            const id = decodeURIComponent(url.pathname.slice('/v1/playlists/'.length));
            const playlist = PLAYLISTS.find((item) => item.id === id);

            if (!playlist) {
                json(404, { error: { status: 404, message: 'Resource not found' } });
                return;
            }

            json(200, playlist);
            return;
        }

        if (req.method === 'GET' && url.pathname === '/v1/me/player/recently-played') {
            const limit = Number(url.searchParams.get('limit') ?? '20');

            if (limit > 50) {
                json(400, { error: { status: 400, message: 'Invalid limit' } });
                return;
            }

            json(200, { items: recentlyPlayed, limit, next: null, cursors: { after: '', before: '' } });
            return;
        }

        json(404, { error: { status: 404, message: 'Resource not found' } });
    });

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));

    const address = httpServer.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    mock.url = `http://127.0.0.1:${port}`;
    mock.close = async () => {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };

    return mock;
};

const PASSWORD = 'seminari7-test';
let server: TestServer;
let stamp = Date.now();

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp++}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Cambia un campo de un documento por la puerta de atras (por ejemplo, caducar el token de Spotify)
const updateRaw = async (collection: string, filter: Record<string, unknown>, changes: Record<string, unknown>) => {
    const connection = await mongoose.createConnection(server.mongoUrl).asPromise();

    try {
        await connection.collection(collection).updateOne(filter, { $set: changes });
    } finally {
        await connection.close();
    }
};

// Conecta la cuenta de Spotify de un usuario por HTTP
const connect = async (user: Json, code = 'codigo-bueno', redirectUri = 'spotter://callback') =>
    call(server.baseUrl, 'POST', '/users/me/music/spotify', user.token, { code, redirectUri });

// Deja el mock en su estado normal (ni caido, ni fallando al revocar, sin canciones)
const resetSpotify = () => {
    down = false;
    revokeFails = false;
    recentlyPlayed = [];
};

before(async () => {
    spotify = await startSpotifyMock();

    server = await startTestServer({
        SPOTIFY_CLIENT_ID: 'test-client',
        SPOTIFY_CLIENT_SECRET: 'test-secret',
        SPOTIFY_REDIRECT_URI: 'spotter://callback',
        SPOTIFY_API_BASE_URL: `${spotify.url}/v1`,
        SPOTIFY_ACCOUNTS_BASE_URL: spotify.url,
        SPOTIFY_TIMEOUT_MS: '5000'
    });
});

after(async () => {
    await server?.close();
    await spotify?.close();
});

describe('Música: conectar la cuenta (S1)', () => {
    let marta: Json;
    let admin: Json;

    before(async () => {
        marta = await createUser('Marta');
        admin = await createUser('Admin');

        await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    });

    it('GET /users/me/music sin conexión devuelve { music: null }', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/music', marta.token);

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, { music: null });
    });

    it('sin token responde 401 y con rol ADMIN 403', async () => {
        for (const [method, route, body] of [
            ['GET', '/users/me/music', undefined],
            ['POST', '/users/me/music/spotify', { code: 'codigo-bueno', redirectUri: 'spotter://callback' }],
            ['DELETE', '/users/me/music', undefined],
            ['GET', '/users/me/music/playlists', undefined],
            ['PUT', '/users/me/music/playlist', { playlistId: 'pl1' }]
        ] as [string, string, Json | undefined][]) {
            const anonymous = await call(server.baseUrl, method, route, undefined, body);
            assert.equal(anonymous.status, 401, `${method} ${route} sin token deberia dar 401: ${anonymous.text}`);

            const forbidden = await call(server.baseUrl, method, route, admin.token, body);
            assert.equal(forbidden.status, 403, `${method} ${route} con ADMIN deberia dar 403: ${forbidden.text}`);
        }
    });

    it('POST connect con body inválido responde 422 y no llama a Spotify', async () => {
        const before = spotify.requests.length;

        for (const body of [{}, { code: 'codigo-bueno' }, { code: '', redirectUri: 'spotter://callback' }, { code: 'codigo-bueno', redirectUri: '' }]) {
            const reply = await call(server.baseUrl, 'POST', '/users/me/music/spotify', marta.token, body);

            assert.equal(reply.status, 422, `deberia dar 422 con ${JSON.stringify(body)}: ${reply.text}`);
        }

        assert.equal(spotify.requests.length, before, 'no deberia haberse llamado a Spotify');
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) }), 0);
    });

    it('POST connect con un código rechazado por Spotify responde 422 en español y no guarda nada', async () => {
        const reply = await connect(marta, 'codigo-malo');

        assert.equal(reply.status, 422, reply.text);
        assert.match(reply.body.message, /spotify/i);
        assert.match(reply.body.message, /código|codigo/i);
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) }), 0);
    });

    it('POST connect guarda la conexión, canjea el código con el redirectUri y nunca devuelve tokens', async () => {
        const before = spotify.requests.length;
        const reply = await connect(marta, 'codigo-bueno', 'spotter://callback');

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, { music: { provider: 'spotify', accountName: 'Marta', playlist: null } });
        assert.ok(!reply.text.includes('access-'), `la respuesta lleva el access token: ${reply.text}`);
        assert.ok(!reply.text.includes('refresh-'), `la respuesta lleva el refresh token: ${reply.text}`);

        // La peticion de token lleva la autenticacion basica, el codigo y el redirectUri
        const sent = spotify.requests.slice(before);
        const tokenRequest = sent.find((item) => item.url.pathname === '/api/token');

        assert.ok(tokenRequest, 'deberia haberse canjeado el codigo en /api/token');
        assert.equal(tokenRequest.headers.authorization, EXPECTED_BASIC);
        const form = Object.fromEntries(new URLSearchParams(tokenRequest.body)) as Record<string, string>;
        assert.equal(form.grant_type, 'authorization_code');
        assert.equal(form.code, 'codigo-bueno');
        assert.equal(form.redirect_uri, 'spotter://callback');

        // En la base de datos queda una conexion con todos sus campos y sin la playlist todavía
        const docs = await findRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) });

        assert.equal(docs.length, 1);
        const doc = docs[0] as Json;
        assert.equal(doc.provider, 'spotify');
        assert.equal(doc.accountId, 'spotify-marta');
        assert.equal(doc.accountName, 'Marta');
        assert.ok(doc.accessToken, 'falta el access token');
        assert.ok(doc.refreshToken, 'falta el refresh token');
        assert.ok(doc.expiresAt instanceof Date && doc.expiresAt.getTime() > Date.now(), 'expiresAt deberia estar en el futuro');
        assert.ok(doc.connectedAt instanceof Date, 'falta connectedAt');
        assert.ok(!doc.playlistId, 'no deberia tener playlist todavia');
    });

    it('GET /users/me/music muestra la cuenta conectada sin tokens', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/music', marta.token);

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, { music: { provider: 'spotify', accountName: 'Marta', playlist: null } });
        assert.ok(!reply.text.includes('access-'), 'la respuesta lleva el access token');
        assert.ok(!reply.text.includes('refresh-'), 'la respuesta lleva el refresh token');
    });

    it('GET /users/me/music/playlists devuelve las playlists del usuario con su número de canciones', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/music/playlists', marta.token);

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, {
            playlists: [
                { id: 'pl1', name: 'Entreno', tracks: 3 },
                { id: 'pl2', name: 'Carrera', tracks: 5 },
                { id: 'ajena', name: 'De otra persona', tracks: 1 }
            ]
        });
    });

    it('GET /users/me/music/playlists y PUT playlist sin conexión responden 409', async () => {
        const luis = await createUser('Luis');

        const list = await call(server.baseUrl, 'GET', '/users/me/music/playlists', luis.token);
        assert.equal(list.status, 409, list.text);

        const select = await call(server.baseUrl, 'PUT', '/users/me/music/playlist', luis.token, { playlistId: 'pl1' });
        assert.equal(select.status, 409, select.text);
    });

    it('PUT /users/me/music/playlist con body inválido responde 422', async () => {
        for (const body of [{}, { playlistId: '' }, { playlistId: 3 }]) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me/music/playlist', marta.token, body);

            assert.equal(reply.status, 422, `deberia dar 422 con ${JSON.stringify(body)}: ${reply.text}`);
        }
    });

    it('PUT /users/me/music/playlist con una playlist que no existe o es de otra persona responde 404', async () => {
        for (const playlistId of ['no-existe', 'ajena']) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me/music/playlist', marta.token, { playlistId });

            assert.equal(reply.status, 404, `deberia dar 404 con ${playlistId}: ${reply.text}`);
        }
    });

    it('PUT /users/me/music/playlist guarda la playlist del entreno y GET la muestra (S2)', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me/music/playlist', marta.token, { playlistId: 'pl1' });

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, { music: { provider: 'spotify', accountName: 'Marta', playlist: { id: 'pl1', name: 'Entreno' } } });

        const status = await call(server.baseUrl, 'GET', '/users/me/music', marta.token);

        assert.equal(status.status, 200);
        assert.deepEqual(status.body, { music: { provider: 'spotify', accountName: 'Marta', playlist: { id: 'pl1', name: 'Entreno' } } });

        const docs = await findRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) });

        assert.equal(docs[0]?.playlistId, 'pl1');
        assert.equal(docs[0]?.playlistName, 'Entreno');
    });

    it('reconectar la cuenta sustituye la conexión anterior y quita la playlist elegida', async () => {
        const reply = await connect(marta, 'codigo-marta-dos');

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body, { music: { provider: 'spotify', accountName: 'Marta Dos', playlist: null } });

        const docs = await findRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) });

        assert.equal(docs.length, 1, 'solo puede haber una conexion por usuario');
        assert.equal(docs[0]?.accountName, 'Marta Dos');
        assert.ok(!docs[0]?.playlistId, 'la playlist anterior no deberia seguir');

        // Se vuelve a conectar la cuenta original de Marta para el resto de pruebas
        const again = await connect(marta);

        assert.equal(again.status, 200, again.text);
    });

    it('renueva el access token caducado con el refresh token y guarda el nuevo', async () => {
        await updateRaw('musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) }, { expiresAt: new Date(Date.now() - 60_000) });
        const before = spotify.requests.length;
        const reply = await call(server.baseUrl, 'GET', '/users/me/music/playlists', marta.token);

        assert.equal(reply.status, 200, reply.text);

        const sent = spotify.requests.slice(before);
        const refreshRequest = sent.find((item) => item.url.pathname === '/api/token');
        assert.ok(refreshRequest, 'deberia haber pedido un token nuevo');

        const form = Object.fromEntries(new URLSearchParams(refreshRequest.body)) as Record<string, string>;
        assert.equal(form.grant_type, 'refresh_token');

        const playlistsRequest = sent.find((item) => item.url.pathname === '/v1/me/playlists');
        assert.ok(playlistsRequest, 'deberia haber pedido las playlists');
        assert.match(String(playlistsRequest.headers.authorization), /^Bearer access-refresh-/);

        const docs = await findRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) });
        assert.match(String(docs[0]?.accessToken), /^access-refresh-/);
        assert.ok((docs[0]?.expiresAt as Date).getTime() > Date.now());
    });

    it('con Spotify caído las rutas que hablan con Spotify responden 503', async () => {
        down = true;

        try {
            const list = await call(server.baseUrl, 'GET', '/users/me/music/playlists', marta.token);
            assert.equal(list.status, 503, list.text);

            const select = await call(server.baseUrl, 'PUT', '/users/me/music/playlist', marta.token, { playlistId: 'pl1' });
            assert.equal(select.status, 503, select.text);

            const luis = await createUser('Luis');
            const connectReply = await connect(luis);
            assert.equal(connectReply.status, 503, connectReply.text);
            assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(luis.user._id) }), 0);

            // El estado guardado se sigue pudiendo leer sin hablar con Spotify
            const status = await call(server.baseUrl, 'GET', '/users/me/music', marta.token);
            assert.equal(status.status, 200, status.text);
            assert.equal(status.body.music.provider, 'spotify');
        } finally {
            down = false;
        }
    });

    it('DELETE /users/me/music revoca en Spotify, borra la conexión y responde 204 siempre', async () => {
        const before = spotify.requests.length;
        const first = await call(server.baseUrl, 'DELETE', '/users/me/music', marta.token);

        assert.equal(first.status, 204, first.text);
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) }), 0);

        const revoke = spotify.requests.slice(before).find((item) => item.url.pathname === '/api/revoke');
        assert.ok(revoke, 'deberia haber revocado el token en Spotify');
        assert.equal(revoke.headers.authorization, EXPECTED_BASIC);

        const status = await call(server.baseUrl, 'GET', '/users/me/music', marta.token);
        assert.deepEqual(status.body, { music: null });

        // Sin conexion tambien responde 204
        const second = await call(server.baseUrl, 'DELETE', '/users/me/music', marta.token);
        assert.equal(second.status, 204, second.text);

        // Aunque Spotify falle al revocar, la conexion local se borra igual
        assert.equal((await connect(marta)).status, 200);
        revokeFails = true;
        const failed = await call(server.baseUrl, 'DELETE', '/users/me/music', marta.token);
        revokeFails = false;

        assert.equal(failed.status, 204, failed.text);
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(marta.user._id) }), 0);
    });

    it('al borrar la cuenta se borra también la conexión de música', async () => {
        const nora = await createUser('Nora');

        assert.equal((await connect(nora)).status, 200);
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(nora.user._id) }), 1);

        const deleted = await call(server.baseUrl, 'DELETE', '/users/me', nora.token, { password: PASSWORD });

        assert.equal(deleted.status, 204, deleted.text);
        assert.equal(await countRawDocuments(server.mongoUrl, 'musicconnections', { userId: new mongoose.Types.ObjectId(nora.user._id) }), 0);
    });
});

describe('Música: canciones de un entreno terminado (S3)', () => {
    let marta: Json;
    let luis: Json;
    let bench: string;
    let sessionId: string;

    before(async () => {
        resetSpotify();

        const jefe = await createUser('Jefe');

        await setUserRole(server.mongoUrl, jefe.user.email, 'ADMIN');
        const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: jefe.user.email, password: PASSWORD });
        const created = await call(server.baseUrl, 'POST', '/exercises', logged.body.token, { name: 'Press banca', category: 'CHEST' });

        assert.equal(created.status, 201, JSON.stringify(created.body));
        bench = created.body.exercise._id;

        marta = await createUser('Marta');
        luis = await createUser('Luis');
    });

    const createSession = async (user: Json, startedAt = '2026-12-30T18:00:00.000Z', finishedAt = '2026-12-30T19:00:00.000Z') => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
            startedAt,
            finishedAt,
            exercises: [{ exercise: bench, sets: [{ reps: 10, weight: 50 }] }]
        });

        assert.equal(reply.status, 201, `no se pudo guardar el entreno: ${reply.text}`);

        return reply.body.session as Json;
    };

    it('el objeto session de las respuestas incluye tracks vacío si no tiene canciones', async () => {
        const created = await createSession(marta);

        sessionId = created._id;
        assert.deepEqual(created.tracks, []);

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);

        assert.equal(read.status, 200, read.text);
        assert.deepEqual(read.body.session.tracks, []);

        const list = await call(server.baseUrl, 'GET', '/users/me/sessions', marta.token);

        assert.equal(list.status, 200, list.text);
        assert.deepEqual(list.body.sessions[0].tracks, []);
    });

    it('POST /users/me/sessions/:sessionId/music sin conexión responde 409', async () => {
        const reply = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token);

        assert.equal(reply.status, 409, reply.text);
    });

    it('sesión de otra persona o inexistente responde 404, y un id inválido 400', async () => {
        const other = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, luis.token);
        assert.equal(other.status, 404, other.text);

        const missing = await call(server.baseUrl, 'POST', `/users/me/sessions/${new mongoose.Types.ObjectId()}/music`, luis.token);
        assert.equal(missing.status, 404, missing.text);

        const invalid = await call(server.baseUrl, 'POST', '/users/me/sessions/no-es-id/music', luis.token);
        assert.equal(invalid.status, 400, invalid.text);
    });

    it('guarda las canciones que sonaron entre el inicio y el fin, con 5 minutos de margen', async () => {
        assert.equal((await connect(marta)).status, 200);

        recentlyPlayed = [
            played('2026-12-30T19:06:00.000Z', 'Demasiado tarde', ['D']),
            played('2026-12-30T18:10:00.000Z', 'Uno', ['A']),
            played('2026-12-30T17:54:00.000Z', 'Demasiado pronto', ['D']),
            played('2026-12-30T17:56:00.000Z', 'Borde antes', ['A', 'B']),
            played('2026-12-30T19:04:00.000Z', 'Borde despues', ['C'])
        ];

        const before = spotify.requests.length;
        const reply = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token);

        assert.equal(reply.status, 200, reply.text);

        const expected = [
            { title: 'Borde antes', artist: 'A, B', playedAt: '2026-12-30T17:56:00.000Z' },
            { title: 'Uno', artist: 'A', playedAt: '2026-12-30T18:10:00.000Z' },
            { title: 'Borde despues', artist: 'C', playedAt: '2026-12-30T19:04:00.000Z' }
        ];

        assert.deepEqual(reply.body.session.tracks, expected);
        assert.equal(reply.body.session._id, sessionId);

        // Se pidio el historial reciente de Spotify con el tope de 50
        const recent = spotify.requests.slice(before).find((item) => item.url.pathname === '/v1/me/player/recently-played');
        assert.ok(recent, 'deberia haber pedido las canciones recientes');
        assert.equal(recent.url.searchParams.get('limit'), '50');

        // La lectura del entreno y el listado también traen las canciones
        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);
        assert.deepEqual(read.body.session.tracks, expected);

        const list = await call(server.baseUrl, 'GET', '/users/me/sessions', marta.token);
        assert.deepEqual(list.body.sessions[0].tracks, expected);
    });

    it('repetir la llamada sustituye las canciones guardadas', async () => {
        recentlyPlayed = [played('2026-12-30T18:30:00.000Z', 'Nueva', ['N'])];

        const reply = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token);

        assert.equal(reply.status, 200, reply.text);
        assert.deepEqual(reply.body.session.tracks, [{ title: 'Nueva', artist: 'N', playedAt: '2026-12-30T18:30:00.000Z' }]);

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);
        assert.deepEqual(read.body.session.tracks, [{ title: 'Nueva', artist: 'N', playedAt: '2026-12-30T18:30:00.000Z' }]);
    });

    it('como máximo guarda 50 canciones', async () => {
        recentlyPlayed = Array.from({ length: 60 }, (_, i) => {
            const seconds = String(i).padStart(2, '0');

            return played(`2026-12-30T18:00:${seconds}.000Z`, `Cancion ${i + 1}`, ['A']);
        });

        const reply = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token);

        assert.equal(reply.status, 200, reply.text);
        assert.equal(reply.body.session.tracks.length, 50);
    });

    it('con Spotify caído responde 503 y no cambia las canciones guardadas', async () => {
        recentlyPlayed = [played('2026-12-30T18:20:00.000Z', 'Guardada', ['G'])];

        assert.equal((await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token)).status, 200);

        down = true;

        try {
            const failed = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/music`, marta.token);

            assert.equal(failed.status, 503, failed.text);
        } finally {
            down = false;
        }

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);

        assert.deepEqual(read.body.session.tracks, [{ title: 'Guardada', artist: 'G', playedAt: '2026-12-30T18:20:00.000Z' }]);
    });
});
