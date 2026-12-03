import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests del peso corporal del propio usuario (/users/me/body-weights), por HTTP contra la API de verdad.
// Lo que se comprueba: que el peso se guarde con la fecha que se manda o con la de hoy, que un peso
// imposible responda 422 y no guarde nada, y que el dueño salga siempre del token y nunca del cuerpo.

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
const ROUTE = '/users/me/body-weights';
const COLLECTION = 'bodyweights';

let server: TestServer;
let ana: Json; // USER, la dueña del peso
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

// El dia de hoy en el mismo formato que usa la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
});

after(async () => {
    await server.close();
});

describe('POST /users/me/body-weights', () => {
    it('guarda el peso con la fecha de hoy si no se manda', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 78.5 });

        assert.equal(reply.status, 201, `no se guardó el peso: ${JSON.stringify(reply.body)}`);

        const weight = reply.body.bodyWeight;

        assert.equal(weight.weightKg, 78.5);
        assert.equal(String(weight.date).slice(0, 10), today());
        assert.equal(weight.owner, ana.user._id);
    });

    it('guarda la fecha que se manda', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 77, date: '2026-11-30' });

        assert.equal(reply.status, 201, `no se guardó el peso con fecha: ${JSON.stringify(reply.body)}`);
        assert.equal(String(reply.body.bodyWeight.date).slice(0, 10), '2026-11-30');
    });

    it('un peso imposible no se guarda', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION);

        for (const weightKg of [0, -5, 501]) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg });

            assert.equal(reply.status, 422, `el peso ${weightKg} debería responder 422: ${JSON.stringify(reply.body)}`);
        }

        const after = await countRawDocuments(server.mongoUrl, COLLECTION);

        assert.equal(after, before, 'un peso rechazado no debe guardarse en la base');
    });

    it('el dueño sale del token y no del cuerpo', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION);

        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 76, owner: carla.user._id });

        assert.equal(reply.status, 422, `el cuerpo no puede elegir el dueño: ${JSON.stringify(reply.body)}`);
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), before, 'no debe guardarse nada');
    });
});
