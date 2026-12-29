import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import path from 'node:path';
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
// arranca apontandola (STRAVA_API_URL y STRAVA_OAUTH_URL). Es tan estricta como la de verdad
// (https://developers.strava.com/docs/reference/): solo tiene las rutas que existen, rechaza los
// campos que no conoce y exige los obligatorios.

type Json = Record<string, any>;

// Una peticion que el mock de Strava ha recibido
type StravaRequest = { method: string; url: URL; headers: http.IncomingHttpHeaders; body: string };

// Respuesta que el mock de Strava debe dar a la siguiente peticion
// (con created, la actividad se crea aunque la respuesta sea un error: la respuesta se perdio)
type StravaReply = { status?: number; body?: Json; raw?: string; created?: boolean };

// Una actividad creada en el mock, con el token de quien la creo
type StravaActivity = { id: number; token: string; name: string; elapsed_time: number; start_date_local: string };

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
// Si es mayor que 0, cada POST de activity tarda esos milisegundos (para que dos peticiones se solapen)
let activityDelayMs = 0;
// Si se pone, leer las actividades responde 401, como cuando no se da el permiso activity:read
let readDenied = false;
// Las actividades que hay en el mock
const activities: StravaActivity[] = [];

// Campos de POST /activities segun la documentacion, y los que son obligatorios
const ACTIVITY_FIELDS = ['name', 'type', 'sport_type', 'start_date_local', 'elapsed_time', 'description', 'distance', 'trainer', 'commute', 'visibility'];
const REQUIRED_FIELDS = ['name', 'sport_type', 'start_date_local', 'elapsed_time'];

const form = (request: StravaRequest) => Object.fromEntries(new URLSearchParams(request.body)) as Record<string, string>;

// La hora con la que llega a Strava un entreno de diciembre (en España, una hora mas que en UTC)
const horaLocal = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 19);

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
            const requested = form(request).code;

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
                    // Con este codigo, la persona ha desmarcado el permiso para subir actividades
                    scope: requested === 'codigo-sin-permiso' ? 'read' : 'read,activity:write,activity:read',
                    athlete: { id: 2659941, firstname: 'Marta', lastname: 'Robles' }
                })
            );

            return;
        }

        apiRequests.push(request);

        if (req.method === 'POST' && url.pathname === '/activities') {
            if (activityDelayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, activityDelayMs));
            }

            const fields = form(request);
            const wrong = [...Object.keys(fields).filter((key) => !ACTIVITY_FIELDS.includes(key)), ...REQUIRED_FIELDS.filter((key) => !fields[key])];

            if (wrong.length > 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'Bad Request', errors: wrong.map((field) => ({ resource: 'Activity', field, code: 'invalid' })) }));

                return;
            }

            const reply = activityReply;
            activityReply = null;

            const activity = {
                id: 9001 + activities.length,
                token: req.headers.authorization ?? '',
                name: fields.name,
                elapsed_time: Number(fields.elapsed_time),
                // Strava devuelve la hora local con una Z al final
                start_date_local: `${fields.start_date_local}Z`
            };

            if (!reply || reply.created) {
                activities.push(activity);
            }

            if (reply && reply.status !== 201) {
                res.writeHead(reply.status ?? 500, { 'Content-Type': 'application/json' });
                res.end(reply.raw ?? JSON.stringify(reply.body ?? { message: 'fallo de Strava' }));

                return;
            }

            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(activity));

            return;
        }

        if (req.method === 'GET' && url.pathname === '/athlete/activities') {
            const mine = activities.filter(({ token }) => token === req.headers.authorization);

            res.writeHead(readDenied ? 401 : 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(readDenied ? { message: 'Authorization Error' } : mine));

            return;
        }

        if (req.method === 'GET' && url.pathname === '/athlete') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 2659941, firstname: 'Marta', lastname: 'Robles' }));

            return;
        }

        if (req.method === 'POST' && url.pathname === '/oauth/revoke') {
            res.writeHead(200);
            res.end();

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
        assert.equal(new URL(reply.body.authorizeUrl).searchParams.get('scope'), 'activity:write,activity:read');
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

    it('sin permiso para subir actividades responde 422 y no conecta', async () => {
        const ana = await createUser('SinPermiso');

        const reply = await call(server.baseUrl, 'POST', '/users/me/strava', ana.token, { code: 'codigo-sin-permiso' });

        assert.equal(reply.status, 422, JSON.stringify(reply.body));
        assert.equal(reply.body.code, 'STRAVA_SCOPE_MISSING');

        const estado = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

        assert.equal(estado.body.connected, false);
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

        const body = form(ultimo);

        assert.equal(guardado.body.session.stravaSyncStatus, 'synced', 'Strava deberia aceptar la actividad');
        assert.equal(body.sport_type, 'WeightTraining');
        assert.equal(body.name, 'Entrenamiento de Spotter');
        assert.ok(String(body.description).includes('Press banca'), `la descripcion lleva los ejercicios: ${body.description}`);
        assert.equal(body.elapsed_time, '3600', 'un entreno de una hora son 3600 segundos');
        assert.equal(body.start_date_local, '2026-12-20T11:00:00', 'las 10:00 UTC son las 11:00 en España');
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

        assert.deepEqual(
            enviados.map((r) => form(r).start_date_local),
            [horaLocal('2026-12-21T10:00:00.000Z'), horaLocal('2026-12-22T10:00:00.000Z')],
            'se manda el pendiente y el nuevo, cada uno una vez'
        );

        // El primero pasa a sincronizado
        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${primero.body.session._id}`, ana.token);

        assert.equal(leido.status, 200);
        assert.equal(leido.body.session.stravaSyncStatus, 'synced');
        assert.ok(leido.body.session.stravaActivityId, 'el reintentado deberia tener id de actividad de Strava');
    });

    it('sin conectar Strava se guarda el entreno y no entra en la sincronizacion (not_applicable)', async () => {
        const ana = await createUser('SinConectar');

        const guardado = await saveSession(ana);

        assert.equal(guardado.status, 201, JSON.stringify(guardado.body));
        assert.equal(guardado.body.session.stravaSyncStatus, 'not_applicable');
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
        assert.equal(renovado[0].refreshToken, `refresh-${strava.tokenRequests.length}`, 'el refresh token rotado que devuelve Strava al renovar deberia quedar guardado');
    });

    it('al borrar la cuenta tambien se van sus tokens de Strava', async () => {
        const ana = await createUser('Borrada');

        await conectar(ana);

        const borrado = await call(server.baseUrl, 'DELETE', '/users/me', ana.token, { password: PASSWORD });

        assert.equal(borrado.status, 204, JSON.stringify(borrado.body));

        const tokens = await findRawDocuments(server.mongoUrl, 'stravaconnections', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.equal(tokens.length, 0, 'al borrar la cuenta deberian desaparecer sus tokens de Strava');
    });

    it('si Strava la creo pero la respuesta se perdio, se encuentra y no se duplica', async () => {
        const ana = await createUser('RespuestaPerdida');

        await conectar(ana);

        activityReply = { status: 500, created: true };

        const primero = await saveSession(ana, '2026-12-10T10:00:00.000Z');

        assert.equal(primero.body.session.stravaSyncStatus, 'pending');

        const desde = strava.apiRequests.length;

        await saveSession(ana, '2026-12-11T10:00:00.000Z');

        assert.deepEqual(enviadosDesde(desde), [horaLocal('2026-12-11T10:00:00.000Z')], 'el que ya estaba en Strava no se manda otra vez');

        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${primero.body.session._id}`, ana.token);

        assert.equal(leido.body.session.stravaSyncStatus, 'synced');
        assert.ok(leido.body.session.stravaActivityId, 'se queda con el id de la actividad que ya existia');
        assert.equal(leido.body.session.stravaAttemptAt, undefined, 'el intento es interno y no sale en la API');
    });

    it('sin permiso para leer actividades, un envio sin confirmar no se repite', async () => {
        const ana = await createUser('SinLectura');

        await conectar(ana);

        activityReply = { status: 500, created: true };

        const primero = await saveSession(ana, '2026-12-12T10:00:00.000Z');
        const desde = strava.apiRequests.length;

        readDenied = true;

        try {
            await saveSession(ana, '2026-12-13T10:00:00.000Z');
        } finally {
            readDenied = false;
        }

        assert.deepEqual(enviadosDesde(desde), [horaLocal('2026-12-13T10:00:00.000Z')]);

        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${primero.body.session._id}`, ana.token);

        assert.equal(leido.body.session.stravaSyncStatus, 'pending');
    });

    it('si Strava rechaza el envio (4xx), se repite sin buscar antes', async () => {
        const ana = await createUser('Rechazado');

        await conectar(ana);

        activityReply = { status: 429, body: { message: 'Rate Limit Exceeded' } };

        await saveSession(ana, '2026-12-14T10:00:00.000Z');

        const desde = strava.apiRequests.length;

        await saveSession(ana, '2026-12-15T10:00:00.000Z');

        assert.deepEqual(enviadosDesde(desde), [horaLocal('2026-12-14T10:00:00.000Z'), horaLocal('2026-12-15T10:00:00.000Z')]);
        assert.ok(!strava.apiRequests.slice(desde).some((r) => r.url.pathname === '/athlete/activities'), 'no hace falta buscar: seguro que no se creo');
    });

    it('un envio que se quedo a medias (la API se reinicio) se recupera', async () => {
        const ana = await createUser('AMedias');

        await conectar(ana);

        const sessionId = await insertRawDocument(server.mongoUrl, 'workoutsessions', {
            user: new mongoose.Types.ObjectId(ana.user._id),
            startedAt: new Date('2026-12-16T10:00:00.000Z'),
            finishedAt: new Date('2026-12-16T11:00:00.000Z'),
            exercises: [{ exercise: new mongoose.Types.ObjectId(bench), sets: [{ reps: 8, weight: 40 }] }],
            stravaSyncStatus: 'syncing',
            stravaAttemptAt: new Date(Date.now() - 10 * 60_000)
        });

        await saveSession(ana, '2026-12-17T10:00:00.000Z');

        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, ana.token);

        assert.equal(leido.body.session.stravaSyncStatus, 'synced');
    });
});

// Crea un usuario en un servidor concreto (los tests de la url de OAuth completa usan otro servidor)
const crearUsuarioEn = async (baseUrl: string, name: string): Promise<Json> => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    const registered = await call(baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Las horas de inicio de las actividades que el mock de Strava ha recibido desde la posicion 'desde'
const enviadosDesde = (desde: number): string[] =>
    strava.apiRequests
        .slice(desde)
        .filter((r) => r.method === 'POST' && r.url.pathname === '/activities')
        .map((r) => form(r).start_date_local);

describe('OAuth de Strava: url por defecto y desconexion', () => {
    it('la url por defecto del token es exactamente https://www.strava.com/oauth/token (sin /oauth/token/oauth/token)', () => {
        // Se arranca un proceso aparte sin STRAVA_OAUTH_URL, con fetch simulado que solo anota la url
        const script = `
const llamadas = [];
globalThis.fetch = async (url) => { llamadas.push(String(url)); throw new Error('sin red en el test'); };
const strava = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'services', 'StravaService.ts'))});
strava.connect('64b000000000000000000000', 'codigo-cualquiera').catch(() => undefined).then(() => console.log(JSON.stringify(llamadas)));
`;
        // Las mismas variables obligatorias que los servidores de test; sin STRAVA_OAUTH_URL
        const env: NodeJS.ProcessEnv = {
            ...process.env,
            JWT_SECRET: 'test-access-secret',
            JWT_REFRESH_SECRET: 'test-refresh-secret',
            S3_ENDPOINT: 'http://127.0.0.1:1',
            S3_PUBLIC_URL: 'http://127.0.0.1:1',
            S3_KEY: 'test-key',
            S3_SECRET: 'test-secret',
            STRAVA_CLIENT_ID: 'spotter-test',
            STRAVA_CLIENT_SECRET: 'secreto-test'
        };

        delete env.STRAVA_OAUTH_URL;

        const salida = execFileSync(process.execPath, ['--import', 'tsx', '-e', script], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
        const llamadas = JSON.parse(salida.trim().split('\n').pop() ?? '[]');

        assert.deepEqual(llamadas, ['https://www.strava.com/oauth/token']);
    });

    it('desconectar revoca la autorizacion en /oauth/revoke con el refresh token', async () => {
        const ana = await createUser('Deauthorize');

        await conectar(ana);

        const antes = strava.apiRequests.length;
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));

        const nuevas = strava.apiRequests.slice(antes);

        assert.deepEqual(nuevas.map((r) => `${r.method} ${r.url.pathname}`), ['POST /oauth/revoke']);
        assert.ok(form(nuevas[0]).token.startsWith('refresh-'), 'el refresh token no caduca como el de acceso');
        assert.equal(nuevas[0].headers.authorization, `Basic ${Buffer.from('spotter-test:secreto-test').toString('base64')}`);
    });
});

describe('OAuth de Strava con la url completa del token en STRAVA_OAUTH_URL', () => {
    let completo: TestServer;

    before(async () => {
        completo = await startTestServer({ STRAVA_CLIENT_ID: 'spotter-test', STRAVA_CLIENT_SECRET: 'secreto-test', STRAVA_API_URL: strava.url, STRAVA_OAUTH_URL: `${strava.url}/oauth/token` });
    });

    after(async () => {
        await completo.close();
    });

    it('conectar llama a /oauth/token una sola vez', async () => {
        const ana = await crearUsuarioEn(completo.baseUrl, 'TokenCompleto');
        const antes = strava.tokenRequests.length;

        const reply = await call(completo.baseUrl, 'POST', '/users/me/strava', ana.token, { code: 'codigo-valido' });

        assert.equal(reply.status, 200, `con la url completa tambien deberia conectar: ${JSON.stringify(reply.body)}`);
        assert.equal(strava.tokenRequests.length - antes, 1, 'deberia pedir el token una sola vez');
        assert.equal(strava.tokenRequests[strava.tokenRequests.length - 1].url.pathname, '/oauth/token');
    });

    it('desconectar avisa a /oauth/revoke aunque la url configurada sea la del token', async () => {
        const ana = await crearUsuarioEn(completo.baseUrl, 'DeauthCompleto');

        await call(completo.baseUrl, 'POST', '/users/me/strava', ana.token, { code: 'codigo-valido' });

        const antes = strava.apiRequests.length;
        const reply = await call(completo.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));

        const rutas = strava.apiRequests.slice(antes).map((r) => r.url.pathname);

        assert.deepEqual(rutas, ['/oauth/revoke']);
    });
});

describe('sincronizacion con Strava: estado al conectar y desconectar, y carreras', () => {
    it('un entreno guardado sin conectar no se manda al conectar despues', async () => {
        const ana = await createUser('NoRetroactivo');

        const sinConectar = await saveSession(ana, '2026-12-28T10:00:00.000Z');

        assert.equal(sinConectar.status, 201, JSON.stringify(sinConectar.body));
        assert.equal(sinConectar.body.session.stravaSyncStatus, 'not_applicable');

        await conectar(ana);

        // Al conectar no sale nada, y el siguiente entreno solo manda el suyo
        strava.apiRequests.length = 0;

        const nuevo = await saveSession(ana, '2026-12-29T10:00:00.000Z');

        assert.equal(nuevo.status, 201, JSON.stringify(nuevo.body));

        const ids = enviadosDesde(0);

        assert.ok(!ids.includes(horaLocal('2026-12-28T10:00:00.000Z')), `el entreno guardado sin conectar no debe mandarse: ${JSON.stringify(ids)}`);
        assert.deepEqual(ids, [horaLocal('2026-12-29T10:00:00.000Z')]);

        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${sinConectar.body.session._id}`, ana.token);

        assert.equal(leido.body.session.stravaSyncStatus, 'not_applicable');
    });

    it('un entreno pendiente que se queda sin conectar no se manda al reconectar', async () => {
        const ana = await createUser('PendienteDesconectado');

        await conectar(ana);

        activityReply = { status: 500, body: { message: 'fallo' } };

        const pendiente = await saveSession(ana, '2026-12-28T10:00:00.000Z');

        assert.equal(pendiente.body.session.stravaSyncStatus, 'pending');

        await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        const trasDesconectar = await call(server.baseUrl, 'GET', `/users/me/sessions/${pendiente.body.session._id}`, ana.token);

        assert.equal(trasDesconectar.body.session.stravaSyncStatus, 'not_applicable', 'al desconectar, lo pendiente deja de estar pendiente');

        await conectar(ana);

        strava.apiRequests.length = 0;

        const nuevo = await saveSession(ana, '2026-12-29T10:00:00.000Z');

        assert.equal(nuevo.status, 201, JSON.stringify(nuevo.body));

        const ids = enviadosDesde(0);

        assert.ok(!ids.includes(horaLocal('2026-12-28T10:00:00.000Z')), `el pendiente de una conexion anterior no debe mandarse: ${JSON.stringify(ids)}`);
        assert.ok(ids.includes(horaLocal('2026-12-29T10:00:00.000Z')), 'el entreno nuevo si deberia mandarse');
    });

    it('un envio a medias no se manda si se desconecta y se vuelve a conectar', async () => {
        const ana = await createUser('AMediasDesconectado');

        await conectar(ana);

        const sessionId = await insertRawDocument(server.mongoUrl, 'workoutsessions', {
            user: new mongoose.Types.ObjectId(ana.user._id),
            startedAt: new Date('2026-12-18T10:00:00.000Z'),
            finishedAt: new Date('2026-12-18T11:00:00.000Z'),
            exercises: [{ exercise: new mongoose.Types.ObjectId(bench), sets: [{ reps: 8, weight: 40 }] }],
            stravaSyncStatus: 'syncing',
            stravaAttemptAt: new Date(Date.now() - 10 * 60_000)
        });

        await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);
        await conectar(ana);

        const desde = strava.apiRequests.length;

        await saveSession(ana, '2026-12-19T10:00:00.000Z');

        assert.deepEqual(enviadosDesde(desde), [horaLocal('2026-12-19T10:00:00.000Z')]);

        const leido = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, ana.token);

        assert.equal(leido.body.session.stravaSyncStatus, 'not_applicable');
    });

    it('si se desconecta mientras se envia y el envio falla, no vuelve a quedar pendiente', async () => {
        const ana = await createUser('DesconectaEnviando');

        await conectar(ana);

        activityDelayMs = 1_500;
        activityReply = { status: 500 };

        const desde = strava.apiRequests.length;
        const guardando = saveSession(ana, '2026-12-18T12:00:00.000Z');

        try {
            // Se desconecta y se reconecta cuando el envio ya ha salido hacia Strava
            while (enviadosDesde(desde).length === 0) {
                await new Promise((resolve) => setTimeout(resolve, 20));
            }

            await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);
            await conectar(ana);
        } finally {
            activityDelayMs = 0;
        }

        const guardado = await guardando;

        assert.equal(guardado.body.session.stravaSyncStatus, 'not_applicable');
    });

    it('dos entrenamientos guardados a la vez mandan el pendiente como mucho una vez', async () => {
        const ana = await createUser('Carrera');

        await conectar(ana);

        activityReply = { status: 500, body: { message: 'fallo' } };

        const pendiente = await saveSession(ana, '2026-12-25T10:00:00.000Z');

        assert.equal(pendiente.body.session.stravaSyncStatus, 'pending');

        strava.apiRequests.length = 0;

        // Cada envio tarda un poco: las dos peticiones se solapan y las dos ven el pendiente
        activityDelayMs = 300;

        let dos: [{ status: number; body: any }, { status: number; body: any }];

        try {
            dos = await Promise.all([saveSession(ana, '2026-12-26T10:00:00.000Z'), saveSession(ana, '2026-12-27T10:00:00.000Z')]);
        } finally {
            activityDelayMs = 0;
        }

        assert.equal(dos[0].status, 201, JSON.stringify(dos[0].body));
        assert.equal(dos[1].status, 201, JSON.stringify(dos[1].body));

        const ids = enviadosDesde(0);
        const veces = ids.filter((id) => id === horaLocal('2026-12-25T10:00:00.000Z')).length;

        assert.equal(veces, 1, `el entreno pendiente se debe mandar una sola vez, y se mando ${veces}: ${JSON.stringify(ids)}`);
        assert.equal(new Set(ids).size, ids.length, `ningun entreno se debe mandar dos veces: ${JSON.stringify(ids)}`);
    });
});