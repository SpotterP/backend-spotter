import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests del objetivo de peso corporal por HTTP: se guarda, se quita y se valida.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let marta: string;

before(async () => {
    server = await startTestServer();
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name: 'Marta', email: 'marta@example.com', password: 'seminari7-test' });
    marta = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: 'marta@example.com', password: 'seminari7-test' })).body!.token;
});

after(async () => {
    await server?.close();
});

describe('objetivo de peso', () => {
    it('sin objetivo, el perfil no lo trae', async () => {
        const me = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(me.body?.user.weightGoalKg, undefined);
    });

    it('PUT /users/me con weightGoalKg lo guarda y GET lo devuelve', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg: 64 });
        const me = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.weightGoalKg, 64);
        assert.equal(me.body?.user.weightGoalKg, 64);
    });

    it('acepta decimales', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg: 64.5 });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.weightGoalKg, 64.5);
    });

    it('con weightGoalKg null se quita y ya no sale', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg: null });
        const me = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(reply.status, 200);
        assert.equal('weightGoalKg' in reply.body!.user, false);
        assert.equal('weightGoalKg' in me.body!.user, false);
    });

    it('guardar otro dato no borra el objetivo', async () => {
        await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg: 64 });
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightKg: 68 });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.weightGoalKg, 64);
    });

    it('un objetivo fuera de rango da 422', async () => {
        for (const weightGoalKg of [10, 19.9, 401, 0, -5]) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg });

            assert.equal(reply.status, 422, String(weightGoalKg));
        }
    });

    it('un objetivo que no es un número da 422', async () => {
        for (const weightGoalKg of ['mucho', true, [64]]) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightGoalKg });

            assert.equal(reply.status, 422, String(weightGoalKg));
        }
    });

    it('sin sesión da 401', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', undefined, { weightGoalKg: 64 });

        assert.equal(reply.status, 401);
    });
});
