import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las señales de readiness del propio usuario (/users/me/readiness/signals), por HTTP contra la API de verdad:
// guardar sueño, HRV y animo del dia, actualizar el mismo dia sin duplicar, ver solo las suyas y rechazar lo imposible.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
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

const PASSWORD = 'seminari7-test';
const ROUTE = '/users/me/readiness/signals';
const COLLECTION = 'readinesssignals';
const stamp = Date.now();

let server: TestServer;
let marta: Json;
let carla: Json;
let admin: Json;

const login = async (email: string) => {
    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    return login(email);
};

const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
    server = await startTestServer();

    marta = await createUser('Marta');
    carla = await createUser('Carla');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = await login(admin.user.email);
});

after(async () => {
    await server.close();
});

describe('POST /users/me/readiness/signals', () => {
    it('guarda las señales del día: 201 y quedan en mi cuenta con la fecha', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, { sleepHours: 7, hrvMs: 62, mood: 4, date: '2026-12-27', source: 'HEALTH_CONNECT' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.signal.owner, marta.user._id);
        assert.equal(reply.body.signal.date, '2026-12-27');
        assert.equal(reply.body.signal.sleepHours, 7);
        assert.equal(reply.body.signal.hrvMs, 62);
        assert.equal(reply.body.signal.mood, 4);
        assert.equal(reply.body.signal.source, 'HEALTH_CONNECT');
    });

    it('sin fecha es hoy, y sin fuente es MANUAL', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, { mood: 3 });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.signal.date, today());
        assert.equal(reply.body.signal.source, 'MANUAL');
    });

    it('volver a enviar el mismo día actualiza el dato y no crea otro registro', async () => {
        const first = await call(server.baseUrl, 'POST', ROUTE, carla.token, { sleepHours: 6, hrvMs: 50, mood: 3, date: '2026-12-20' });
        const antes = await countRawDocuments(server.mongoUrl, COLLECTION);
        const second = await call(server.baseUrl, 'POST', ROUTE, carla.token, { hrvMs: 70, date: '2026-12-20' });

        assert.equal(first.status, 201);
        assert.equal(second.status, 200, JSON.stringify(second.body));
        assert.equal(second.body.signal.hrvMs, 70);
        // Lo que no se envía se queda como estaba
        assert.equal(second.body.signal.sleepHours, 6);
        assert.equal(second.body.signal._id, first.body.signal._id);
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), antes);
    });

    it('dos envíos a la vez del mismo día dejan un solo registro', async () => {
        const antes = await countRawDocuments(server.mongoUrl, COLLECTION);
        const replies = await Promise.all([
            call(server.baseUrl, 'POST', ROUTE, carla.token, { mood: 2, date: '2026-12-10' }),
            call(server.baseUrl, 'POST', ROUTE, carla.token, { mood: 5, date: '2026-12-10' })
        ]);

        assert.ok(replies.every((r) => r.status === 200 || r.status === 201), JSON.stringify(replies.map((r) => r.body)));
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), antes + 1);
    });

    it('un dato fuera de rango responde 422 y no guarda nada', async () => {
        const antes = await countRawDocuments(server.mongoUrl, COLLECTION);
        const malos: Json[] = [{ mood: 6 }, { mood: 0 }, { mood: 3.5 }, { sleepHours: -1 }, { sleepHours: 25 }, { hrvMs: -3 }, { mood: 3, date: '2026-13-40' }, { mood: 3, source: 'OTRA' }];

        for (const body of malos) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, body);

            assert.equal(reply.status, 422, `${JSON.stringify(body)} debería dar 422: ${JSON.stringify(reply.body)}`);
        }

        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), antes);
    });

    it('sin ningún dato, o con el dueño en el cuerpo, responde 422', async () => {
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, marta.token, {})).status, 422);
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, marta.token, { mood: 3, owner: carla.user._id })).status, 422);
    });

    it('sin sesión responde 401 y un ADMIN responde 403', async () => {
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, undefined, { mood: 3 })).status, 401);
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, admin.token, { mood: 3 })).status, 403);
    });
});

describe('GET /users/me/readiness/signals', () => {
    it('devuelve mis señales recientes con fechas y fuentes, de la más reciente a la más antigua, y no las de otra cuenta', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, marta.token);

        assert.equal(reply.status, 200);

        const signals = reply.body.signals as Json[];

        assert.deepEqual(signals.map((s) => s.date), [today(), '2026-12-27'].sort().reverse());
        assert.ok(signals.every((s) => s.owner === marta.user._id && ['HEALTH_CONNECT', 'APPLE_HEALTH', 'MANUAL'].includes(s.source)));
    });

    it('sin señales, la lista va vacía (200)', async () => {
        const nueva = await createUser('Nueva');
        const reply = await call(server.baseUrl, 'GET', ROUTE, nueva.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body, { signals: [] });
    });

    it('sin sesión responde 401 y un ADMIN responde 403', async () => {
        assert.equal((await call(server.baseUrl, 'GET', ROUTE)).status, 401);
        assert.equal((await call(server.baseUrl, 'GET', ROUTE, admin.token)).status, 403);
    });

    it('el export de mis datos incluye mis señales', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/export', marta.token);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.readinessSignals.length, 2);
    });
});
