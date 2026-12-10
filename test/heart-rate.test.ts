import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests de las pulsaciones del propio usuario (/users/me/heart-rate)

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
}

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json): Promise<Reply> => {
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
const ROUTE = '/users/me/heart-rate';
const COLLECTION = 'heartrates';

let server: TestServer;
let ana: Json; // USER, la dueña de las mediciones
let carla: Json; // USER, la otra

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
});

after(async () => {
    await server.close();
});

describe('pulsaciones', () => {
    it('sin sesion responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'GET', ROUTE)).status, 401);
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, undefined, { bpm: 62 })).status, 401);
    });

    it('sin mediciones la lista va vacia', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, carla.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.heartRates, []);
    });

    it('un valor imposible o sin body responde 422 y no guarda nada', async () => {
        for (const body of [{ bpm: 10 }, { bpm: 400 }, { bpm: 62.5 }, {}, undefined]) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, body);

            assert.equal(reply.status, 422, `${JSON.stringify(body)}: ${JSON.stringify(reply.body)}`);
        }
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), 0);
    });

    it('guarda las mediciones y las devuelve de la mas reciente a la mas antigua', async () => {
        const first = await call(server.baseUrl, 'POST', ROUTE, ana.token, { bpm: 30, date: '2026-12-01' });
        const second = await call(server.baseUrl, 'POST', ROUTE, ana.token, { bpm: 220 });

        assert.equal(first.status, 201, JSON.stringify(first.body));
        assert.equal(second.body.heartRate.owner, ana.user._id);

        const list = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.deepEqual(list.body.heartRates.map((h: Json) => h.bpm), [220, 30]);
        assert.deepEqual((await call(server.baseUrl, 'GET', ROUTE, carla.token)).body.heartRates, []);
    });

    it('no se puede borrar la de otra persona, pero si la propia', async () => {
        const id = (await call(server.baseUrl, 'GET', ROUTE, ana.token)).body.heartRates[0]._id;

        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, carla.token)).status, 404);
        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, ana.token)).status, 204);
        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, ana.token)).status, 404);
    });

    it('salen en la descarga de datos', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/export', ana.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.heartRates.map((h: Json) => h.bpm), [30]);
    });
});
