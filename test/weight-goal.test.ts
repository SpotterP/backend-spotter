import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { startTestServer, TestServer } from './helper/server';

// Tests del peso objetivo del propio usuario (weightGoalKg en /users/me), por HTTP contra la API de verdad.
// Lo que se comprueba: que se guarde y se cambie, que no salga si no se ha puesto, que un valor imposible
// responda 422 sin cambiar nada, que haga falta sesión y que se borre al borrar la cuenta.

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

let server: TestServer;

// Crea el usuario por HTTP y devuelve su sesión (token, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return { ...(logged.body as Json), email };
};

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('weightGoalKg en /users/me', () => {
    it('sin objetivo, el perfil no trae weightGoalKg', async () => {
        const marta = await createUser('Marta');
        const me = await call(server.baseUrl, 'GET', '/users/me', marta.token);

        assert.equal(me.status, 200);
        assert.equal(me.body.user.weightGoalKg, undefined);
    });

    it('PUT /users/me lo guarda, GET lo devuelve y se puede cambiar', async () => {
        const marta = await createUser('Marta');

        const saved = await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightGoalKg: 75 });

        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        assert.equal(saved.body.user.weightGoalKg, 75);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta.token)).body.user.weightGoalKg, 75);

        await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightGoalKg: 72.5 });

        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta.token)).body.user.weightGoalKg, 72.5);
    });

    it('un peso objetivo imposible responde 422 y no cambia el que había', async () => {
        const marta = await createUser('Marta');

        await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightGoalKg: 75 });

        for (const weightGoalKg of [5, 500, 'mucho']) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightGoalKg });

            assert.equal(reply.status, 422, `${weightGoalKg} debería responder 422: ${JSON.stringify(reply.body)}`);
        }

        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta.token)).body.user.weightGoalKg, 75);
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', undefined, { weightGoalKg: 75 });

        assert.equal(reply.status, 401);
    });

    it('al borrar la cuenta el objetivo se borra de la base', async () => {
        const marta = await createUser('Marta');

        await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightGoalKg: 75 });

        const deleted = await call(server.baseUrl, 'DELETE', '/users/me', marta.token, { password: PASSWORD });

        assert.equal(deleted.status, 204);

        // Se mira la base de verdad: el usuario borrado queda marcado, pero sin el objetivo
        const connection = await mongoose.createConnection(server.mongoUrl).asPromise();

        try {
            const raw = await connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId(marta.user._id) });

            assert.ok(raw, 'el usuario borrado debería seguir en la base, marcado como borrado');
            assert.equal(raw.weightGoalKg, undefined);
        } finally {
            await connection.close();
        }
    });
});
