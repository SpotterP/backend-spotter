import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
}

const call = async (method: string, route: string, token?: string, body?: Json): Promise<Reply> => {
    const response = await fetch(`${server.baseUrl}${route}`, {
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
const stamp = Date.now();

let server: TestServer;
let user: Json;
let press: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    return call('POST', '/auth/login', undefined, { email, password: PASSWORD });
};

const sessionBody = (sets: Json[]) => ({
    startedAt: '2026-12-01T18:00:00.000Z',
    finishedAt: '2026-12-01T19:00:00.000Z',
    exercises: [{ exercise: press, sets }]
});

before(async () => {
    server = await startTestServer();
    const adminLogin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, adminLogin.body.user.email, 'ADMIN');
    const admin = await call('POST', '/auth/login', undefined, { email: adminLogin.body.user.email, password: PASSWORD });
    user = (await createUser('Marta')).body;
    press = (await call('POST', '/exercises', admin.body.token, { name: 'Press banca', category: 'CHEST' })).body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('RPE opcional por serie', () => {
    it('guarda y devuelve el RPE y la nota de una serie', async () => {
        const reply = await call('POST', '/users/me/sessions', user.token, sessionBody([
            { reps: 8, weight: 60, rpe: 8, note: 'Me costó estabilizarme' }
        ]));

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.exercises[0].sets[0].rpe, 8);
        assert.equal(reply.body.session.exercises[0].sets[0].note, 'Me costó estabilizarme');

        const read = await call('GET', `/users/me/sessions/${reply.body.session._id}`, user.token);

        assert.equal(read.status, 200);
        assert.equal(read.body.session.exercises[0].sets[0].rpe, 8);
        assert.equal(read.body.session.exercises[0].sets[0].note, 'Me costó estabilizarme');
    });

    it('permite guardar una serie sin RPE', async () => {
        const reply = await call('POST', '/users/me/sessions', user.token, sessionBody([{ reps: 10, weight: 50 }]));

        assert.equal(reply.status, 201);
        assert.equal('rpe' in reply.body.session.exercises[0].sets[0], false);
    });

    it('rechaza valores de RPE fuera de escala o no enteros', async () => {
        for (const rpe of [0, 11, 8.5]) {
            const reply = await call('POST', '/users/me/sessions', user.token, sessionBody([{ reps: 8, weight: 60, rpe }]));

            assert.equal(reply.status, 422, `RPE ${rpe} debería responder 422`);
        }
    });

    it('rechaza notas de serie de más de 200 caracteres', async () => {
        const reply = await call('POST', '/users/me/sessions', user.token, sessionBody([
            { reps: 8, weight: 60, note: 'x'.repeat(201) }
        ]));

        assert.equal(reply.status, 422);
    });

    it('requiere sesión para guardar una serie', async () => {
        const reply = await call('POST', '/users/me/sessions', undefined, sessionBody([{ reps: 8, weight: 60, rpe: 8 }]));

        assert.equal(reply.status, 401);
    });
});
