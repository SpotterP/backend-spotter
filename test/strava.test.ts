import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { findRawDocuments, insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la integracion con Strava (tarjeta #173), por HTTP contra la API de verdad:
//  - GET /users/me/strava: estado de la cuenta conectada
//  - POST /users/me/strava: cambiar el codigo de autorizacion por tokens de Strava
//  - DELETE /users/me/strava: desconectar y borrar los tokens
//  - POST /users/me/sessions: enviar el entrenamiento a Strava como entrenamiento de fuerza,
//    con reintentos automaticos si Strava falla, sin duplicar nunca una actividad
// Los tokens de Strava solo viven en el servidor: la API nunca los devuelve.
//
// Strava se simula con un servidor HTTP local: se levanta en el puerto del test y la API se
// arranca apontandola (STRAVA_API_URL y STRAVA_OAUTH_URL).

type Json = Record<string, any>;

// Una peticion que el mock de Strava ha recibido
type StravaRequest = { method: string; url: URL; headers: http.IncomingHttpHeaders; body: string };

// Respuesta que el mock de Strava debe dar a la siguiente peticion
type StravaReply = { status?: number; body?: Json; raw?: string };

interface StravaMock {
    url: string;
    // Las peticiones de la API de Strava (activities, deauthenticate, athlete) que ha recibido
    apiRequests: StravaRequest[];
    // Las peticiones de oauth/token que ha recibido
    tokenRequests: StravaRequest[];
    close: () => Promise<void>;
}

let strava: StravaMock;
// Si se pone, la siguiente respuesta de oauth/token sale con ese estado (el resto sale 200)
let tokenReply: StravaReply | null = null;
// Si se pone, la siguiente peticion de oauth/token se cuelga y no responde nunca (para probar el tiempo limite)
let tokenHang = false;
// Si se pone, el siguiente POST de activity sale con ese estado
let activityReply: StravaReply | null = null;

let server: TestServer;
let bench: string; // un ejercicio del catalogo para poder guardar entrenamientos por HTTP
const stamp = Date.now();

const PASSWORD = 'seminari7-test';

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json): Promise<{ status: number; body: any }> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

// Levanta el servidor HTTP que hace de Strava. Atiende oauth/token y el resto de rutas de la API
const startStravaMock = async (): Promise<StravaMock> => {
    const apiRequests: StravaRequest[] = [];
    const tokenRequests: StravaRequest[] = [];

    const mock: StravaMock = {
        url: '',
        apiRequests,
        tokenRequests,
        close: async () => {}
    };

    const readBody = (req: http.IncomingMessage) =>
        new Promise<string>((resolve) => {
            let body = '';

            req.on('data', (chunk) => (body += chunk));
            req.on('end', () => resolve(body));
        });

    const httpServer = http.createServer(async (req, res) => {
        const raw = await readBody(req);
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const request: StravaRequest = { method: req.method ?? 'GET', url, headers: req.headers, body: raw };

        // El intercambio del codigo (oauth/token) se puede fallar, colgar o responder mal a proposito
        if (url.pathname === '/oauth/token') {
            tokenRequests.push(request);

            if (tokenHang) {
                // No se responde nunca: la API tiene que cortarla por su tiempo limite
                return;
            }

            const reply = tokenReply;
            tokenReply = null;

            if (reply) {
                res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
                res.end(reply.raw ?? JSON.stringify(reply.body));

                return;
            }

            // El codigo invalido de ese test se rechaza siempre; el resto de codigos valen.
            // Se mira el cuerpo ANTES de responder, para no perder la respuesta en camino
            const requested = raw ? (JSON.parse(raw) as { code?: string }).code : undefined;

            if (requested === 'codigo-malo') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'El codigo de autorizacion no es valido' }));

                return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    access_token: `access-${tokenRequests.length}`,
                    refresh_token: `refresh-${tokenRequests.length}`,
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    athlete: { id: 2659941, firstname: 'Marta', lastname: 'Robles' }
                })
            );

            return;
        }

        apiRequests.push(request);

        if (req.method === 'POST' && url.pathname === '/activities') {
            const reply = activityReply;
            activityReply = null;

            if (reply && reply.status !== 201) {
                res.writeHead(reply.status ?? 500, { 'Content-Type': 'application/json' });
                res.end(reply.raw ?? JSON.stringify(reply.body ?? { message: 'fallo de Strava' }));

                return;
            }

            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 9000 + apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities').length, success: true }));

            return;
        }

        if (req.method === 'GET' && url.pathname === '/athlete') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 2659941, firstname: 'Marta', lastname: 'Robles' }));

            return;
        }

        if (req.method === 'POST' && url.pathname === '/deauthenticate') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true }));

            return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'not found' }));
    });

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    mock.url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    mock.close = () => new Promise<void>((resolve) => httpServer.close(() => resolve()));

    return mock;
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Guarda un entrenamiento terminado por HTTP con un ejercicio y una serie
const saveSession = async (user: Json, startedAt = new Date().toISOString()) => {
    const finishedAt = new Date(new Date(startedAt).getTime() + 3600000).toISOString();

    return call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt,
        finishedAt,
        exercises: [{ exercise: bench, sets: [{ reps: 10, weight: 50 }] }]
    });
};

// Conecta a un usuario con Strava por HTTP (codigo valido).
// Ojo: no puede llamarse 'connect', porque con ese nombre la funcion se llama a si misma
// en vez de a esta (la funcion se referencia por su nombre, no por su alcance)
const conectar = async (user: Json) => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/strava', user.token, { code: 'codigo-valido' });

    assert.equal(reply.status, 200, `no se pudo conectar a Strava: ${JSON.stringify(reply.body)}`);

    return reply.body as Json;
};

before(async () => {
    strava = await startStravaMock();

    // La API se apunta al mock de Strava: OAuth y API son la misma direccion local aqui
    server = await startTestServer({ STRAVA_CLIENT_ID: 'spotter-test', STRAVA_CLIENT_SECRET: 'secreto-test', STRAVA_API_URL: strava.url, STRAVA_OAUTH_URL: strava.url });

    // Hace falta un ejercicio del catalogo para poder guardar entrenamientos por HTTP
    const admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD });
    const created = await call(server.baseUrl, 'POST', '/exercises', logged.body.token, { name: 'Press banca', category: 'CHEST' });

    assert.equal(created.status, 201, JSON.stringify(created.body));
    bench = created.body.exercise._id;
});

after(async () => {
    await server.close();
    await strava.close();
});

describe('GET /users/me/strava', () => {
    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/strava');

        assert.equal(reply.status, 401, `sin token deberia dar 401: ${JSON.stringify(reply.body)}`);
    });

    it('sin conectar dice conectado false y la url de autorizacion', async () => {
        const ana = await createUser('Estando');

        const reply = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.connected, false);
        assert.equal(reply.body.configured, true);
        assert.equal(reply.body.clientId, 'spotter-test');
        assert.ok(String(reply.body.authorizeUrl).startsWith('https://www.strava.com/oauth/authorize'), `authorizeUrl: ${reply.body.authorizeUrl}`);
    });

    it('despues de conectar dice conectado true con el atleta, y nunca sale ningun token', async () => {
        const ana = await createUser('Conectada');

        try {
            const connected = await conectar(ana);

            assert.equal(connected.connected, true);
            assert.equal(connected.athleteId, '2659941');
            assert.equal(connected.athleteName, 'Marta Robles');

            const reply = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

            assert.equal(reply.status, 200, JSON.stringify(reply.body));
            assert.equal(reply.body.connected, true);
            assert.equal(reply.body.athleteId, '2659941');
            assert.equal(reply.body.athleteName, 'Marta Robles');

            const texto = JSON.stringify(reply.body).toLowerCase();

            assert.ok(!texto.includes('access') && !texto.includes('refresh') && !texto.includes('secreto'), `la respuesta no debe traer tokens: ${JSON.stringify(reply.body)}`);
        } catch (error) {
            // Imprimir el output del servidor para depurar
            throw error;
        }
    });
});

describe('POST /users/me/strava', () => {
    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/strava', undefined, { code: 'cualquiera' });

        assert.equal(reply.status, 401, JSON.stringify(reply.body));
    });

    it('sin codigo, vacio o que no es texto responde 422', async () => {
        const ana = await createUser('Codigos');

        // Guardar el contador actual para comprobar que no se incrementa
        const antes = strava.tokenRequests.length;

        for (const body of [{}, { code: '' }, { code: '   ' }, { code: 42 }, { code: null }]) {
            const reply = await call(server.baseUrl, 'POST', '/users/me/strava', ana.token, body);

            assert.equal(reply.status, 422, `body ${JSON.stringify(body)} deberia dar 422: ${JSON.stringify(reply.body)}`);
        }

        assert.equal(strava.tokenRequests.length, antes, 'con un codigo invalido no se debe llamar a Strava');
    });

    it('si Strava rechaza el codigo responde 422 y no deja nada guardado', async () => {
        const ana = await createUser('Invalida');

        // El mock de Strava rechaza el codigo 'codigo-malo' (como hace Strava con uno invalido)
        const reply = await call(server.baseUrl, 'POST', '/users/me/strava', ana.token, { code: 'codigo-malo' });

        assert.equal(reply.status, 422, `un codigo rechazado deberia dar 422: ${JSON.stringify(reply.body)}`);

        const estado = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

        assert.equal(estado.body.connected, false, 'un codigo rechazado no debe dejar la cuenta conectada');

        const tokens = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(tokens.length, 0, 'un codigo rechazado no debe guardar tokens');
    });

    it('un codigo valido conecta y guarda los tokens solo en el servidor', async () => {
        const ana = await createUser('Valida');

        const connected = await conectar(ana);

        assert.equal(connected.connected, true);
        assert.equal(connected.athleteId, '2659941');
        assert.equal(connected.athleteName, 'Marta Robles');

        const guardados = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(guardados.length, 1, 'deberia quedar una conexion guardada');
        assert.ok(guardados[0].accessToken.startsWith('access-'), 'el access token deberia estar guardado en la base');
        assert.ok(guardados[0].refreshToken.startsWith('refresh-'), 'el refresh token deberia estar guardado en la base');
        assert.ok(guardados[0].expiresAt instanceof Date, 'la caducidad del token deberia estar guardada como fecha');

        const texto = JSON.stringify(connected).toLowerCase();

        assert.ok(!texto.includes('access-1') && !texto.includes('refresh-1'), `la respuesta no debe traer los tokens: ${JSON.stringify(connected)}`);
    });
});

describe('DELETE /users/me/strava', () => {
    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/strava');

        assert.equal(reply.status, 401, JSON.stringify(reply.body));
    });

    it('borra los tokens y responde conectado false; desconectar dos veces no falla', async () => {
        const ana = await createUser('Desconecta');

        await conectar(ana);

        const reply = await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.connected, false);

        const guardados = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(guardados.length, 0, 'la conexion deberia haber desaparecido de la base');

        const estado = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

        assert.equal(estado.body.connected, false);

        const otraVez = await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        assert.equal(otraVez.status, 200, `desconectar sin estar conectado no deberia fallar: ${JSON.stringify(otraVez.body)}`);
        assert.equal(otraVez.body.connected, false);
    });

    it('desconectar deja de enviar los entrenamientos a Strava', async () => {
        const ana = await createUser('YaNoEnvia');

        await conectar(ana);
        await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        const antes = strava.apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities').length;

        const guardado = await saveSession(ana);

        assert.equal(guardado.status, 201, JSON.stringify(guardado.body));

        const despues = strava.apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities').length;

        assert.equal(despues, antes, 'tras desconectar no se debe enviar nada a Strava');
    });
});

describe('POST /users/me/sessions envia el entrenamiento a Strava', () => {
    it('un usuario conectado manda el entreno como entrenamiento de fuerza con fecha, duracion y ejercicios', async () => {
        const ana = await createUser('Entrena');

        await conectar(ana);

        const startedAt = '2026-12-20T10:00:00.000Z';
        const guardado = await saveSession(ana, startedAt);

        assert.equal(guardado.status, 201, JSON.stringify(guardado.body));

        const enviados = strava.apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities');
        const ultimo = enviados[enviados.length - 1];

        assert.ok(ultimo, 'deberia haberse enviado una actividad a Strava');

        const body = JSON.parse(ultimo.body);

        assert.equal(body.type, 'WeightTraining');
        assert.equal(body.trainer_id, 'spotter-test', 'el cliente se manda como trainer_id para poder encontrar la actividad despues');
        assert.equal(body.external_id, String(guardado.body.session._id), 'external_id lleva el id del entrenamiento de Spotter, para no duplicar');
        assert.equal(body.sport_index, 0, '0 es entrenamiento de fuerza en Strava');
        assert.equal(body.name, 'Entrenamiento de Spotter');
        assert.ok(String(body.description).includes('Press banca'), `la descripcion lleva los ejercicios: ${body.description}`);
        assert.equal(body.elapsed_time, 3600, 'un entreno de una hora son 3600 segundos');
        assert.ok(body.start_date_local.startsWith('2026-12-20'), `la fecha deberia ser la del entreno: ${body.start_date_local}`);
    });

    it('el estado del entrenamiento lleva la sincronizacion con Strava', async () => {
        const ana = await createUser('EstadoSync');

        await conectar(ana);

        try {
            const guardado = await saveSession(ana);

            assert.equal(guardado.status, 201, JSON.stringify(guardado.body));
            assert.equal(guardado.body.session.stravaSyncStatus, 'synced');
            assert.ok(guardado.body.session.stravaActivityId, 'deberia traer el id de la actividad de Strava');
        } catch (error) {
            throw error;
        }
    });

    it('si Strava falla se responde 201 igual y el entreno se guarda entero', async () => {
        const ana = await createUser('FallaStrava');

        await conectar(ana);

        activityReply = { status: 500, body: { message: 'fallo' } };

        const guardado = await saveSession(ana);

        assert.equal(guardado.status, 201, `el entreno se guarda aunque Strava falle: ${JSON.stringify(guardado.body)}`);
        assert.equal(guardado.body.session.stravaSyncStatus, 'pending');
        assert.equal(guardado.body.session.stravaActivityId, undefined, 'sin actividad creada no hay id');

        // El entrenamiento sigue entero en la base
        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${guardado.body.session._id}`, ana.token);

        assert.equal(leido.status, 200);
        assert.equal(leido.body.session.exercises.length, 1);
        assert.equal(leido.body.session.exercises[0].sets.length, 1);
    });

    it('el entrenamiento pendiente se reintenta al guardar otro, sin duplicar el ya enviado', async () => {
        const ana = await createUser('Reintento');

        await conectar(ana);

        // El primer entreno falla: queda pendiente
        activityReply = { status: 500, body: { message: 'fallo' } };

        const primero = await saveSession(ana, '2026-12-21T10:00:00.000Z');

        assert.equal(primero.status, 201);
        assert.equal(primero.body.session.stravaSyncStatus, 'pending');

        // Limpiar las peticiones previas para medir solo las del reintento
        strava.apiRequests.length = 0;

        // Al guardar el segundo, se reintenta el pendiente y se envia el nuevo: los dos, sin duplicados
        const segundo = await saveSession(ana, '2026-12-22T10:00:00.000Z');

        assert.equal(segundo.status, 201, JSON.stringify(segundo.body));
        assert.equal(segundo.body.session.stravaSyncStatus, 'synced');

        const enviados = strava.apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities');
        const externalIds = enviados.map((r) => JSON.parse(r.body).external_id);

        try {
            assert.ok(externalIds.includes(String(primero.body.session._id)), 'el pendiente deberia reintentarse al guardar otro entreno');
            assert.ok(externalIds.includes(String(segundo.body.session._id)), 'el nuevo entreno deberia enviarse');
            assert.equal(new Set(externalIds).size, externalIds.length, 'nunca se duplica una actividad');
        } catch (error) {
            throw error;
        }

        // El primero pasa a sincronizado
        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${primero.body.session._id}`, ana.token);

        assert.equal(leido.status, 200);
        assert.equal(leido.body.session.stravaSyncStatus, 'synced');
        assert.ok(leido.body.session.stravaActivityId, 'el reintentado deberia tener id de actividad de Strava');
    });

    it('sin conectar Strava se guarda el entreno y la sincronizacion queda pendiente', async () => {
        const ana = await createUser('SinConectar');

        const guardado = await saveSession(ana);

        assert.equal(guardado.status, 201, JSON.stringify(guardado.body));
        assert.equal(guardado.body.session.stravaSyncStatus, 'pending');
        assert.equal(guardado.body.session.stravaActivityId, undefined);
    });

    it('el token caducado se renueva solo con el refresh token', async () => {
        const ana = await createUser('Renueva');

        await conectar(ana);

        // La API se queda con el token viejo caducado por la puerta de atras (expiro hace 10 segundos)
        const connection = (await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) }))[0];

        assert.ok(connection, 'deberia existir la conexion guardada');

        // updateRawUser no vale aqui: la coleccion no es 'users'. Se actualiza con una conexion propia
        const conn = await mongoose.createConnection(server.mongoUrl).asPromise();
        await conn.collection('stravaconnections').updateOne({ _id: connection._id }, { $set: { expiresAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 10000) } });
        await conn.close();

        const guardado = await saveSession(ana);

        assert.equal(guardado.status, 201, JSON.stringify(guardado.body));
        assert.equal(guardado.body.session.stravaSyncStatus, 'synced');

        // Deberia haber pedido un token nuevo (un oauth/token despues del primero)
        assert.ok(strava.tokenRequests.length >= 2, `deberia haber renovado el token: ${strava.tokenRequests.length} peticiones`);

        const renovado = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(renovado[0].accessToken, `access-${strava.tokenRequests.length}`, 'el token renovado deberia quedar guardado');
        assert.ok(renovado[0].refreshToken, 'el refresh token no deberia desaparecer al renovar');
    });

    it('al borrar la cuenta tambien se van sus tokens de Strava', async () => {
        const ana = await createUser('Borrada');

        await conectar(ana);

        const borrado = await call(server.baseUrl, 'DELETE', '/users/me', ana.token, { password: PASSWORD });

        assert.equal(borrado.status, 204, JSON.stringify(borrado.body));

        const tokens = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(tokens.length, 0, 'al borrar la cuenta deberian desaparecer sus tokens de Strava');
    });

    it('los entrenamientos creados por la puerta de atras sin id externo se mandan con su id de base', async () => {
        // Un entrenamiento que se guardo por la puerta de atras (sin pasar por la sincronizacion):
        // se manda con el id del documento como external_id
        const ana = await createUser('PuertaDeAtras');

        await conectar(ana);

        const sessionId = await insertRawDocument(server.mongoUrl, 'workoutsessions', {
            user: new mongoose.Types.ObjectId(ana.user._id),
            startedAt: new Date('2026-12-23T10:00:00.000Z'),
            finishedAt: new Date('2026-12-23T11:00:00.000Z'),
            exercises: [{ exercise: new mongoose.Types.ObjectId(bench), sets: [{ reps: 8, weight: 40 }] }],
            stravaSyncStatus: 'pending'
        });

        const guardado = await saveSession(ana, '2026-12-24T10:00:00.000Z');

        assert.equal(guardado.status, 201);

        const enviados = strava.apiRequests.filter((r) => r.method === 'POST' && r.url.pathname === '/activities');
        const externalIds = enviados.map((r) => JSON.parse(r.body).external_id);

        assert.ok(externalIds.includes(sessionId), 'el entrenamiento pendiente deberia haberse mandado con su id de base');
    });
});