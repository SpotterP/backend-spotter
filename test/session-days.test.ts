import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los dias entrenados de un mes (GET /users/me/sessions/days) por HTTP.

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
const stamp = Date.now();

let server: TestServer;
let ana: Json;
let dora: Json;
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento de la persona que se diga, empezado en la fecha que se diga
const save = async (person: Json, startedAt: string) => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', person.token, {
        startedAt,
        finishedAt: new Date(new Date(startedAt).getTime() + 3600000).toISOString(),
        exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight: 60 }] }]
    });
    assert.equal(reply.status, 201);
};

const days = (token: string | undefined, month: string) => call(server.baseUrl, 'GET', `/users/me/sessions/days?month=${month}`, token);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    dora = await createUser('Dora');
    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const ejercicio = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' });
    assert.equal(ejercicio.status, 201);
    sentadilla = ejercicio.body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('dias entrenados de un mes', () => {
    it('un mes con entrenamientos: sale cada dia, ordenado', async () => {
        await save(ana, '2026-12-03T10:00:00.000Z');
        await save(ana, '2026-12-01T10:00:00.000Z');

        const reply = await days(ana.token, '2026-12');
        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.days, ['2026-12-01', '2026-12-03']);
    });

    it('un mes sin entrenamientos: lista vacia', async () => {
        const reply = await days(ana.token, '2026-11');
        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.days, []);
    });

    it('dos entrenamientos el mismo dia: sale una sola vez', async () => {
        await save(ana, '2026-12-05T08:00:00.000Z');
        await save(ana, '2026-12-05T19:00:00.000Z');

        const reply = await days(ana.token, '2026-12');
        assert.equal(reply.body.days.filter((day: string) => day === '2026-12-05').length, 1);
    });

    it('el primer y el ultimo dia del mes cuentan, y los de otros meses no', async () => {
        await save(ana, '2027-01-01T00:00:00.000Z');
        await save(ana, '2027-01-31T23:59:00.000Z');
        await save(ana, '2027-02-01T00:00:00.000Z');

        const reply = await days(ana.token, '2027-01');
        assert.deepEqual(reply.body.days, ['2027-01-01', '2027-01-31']);
    });

    it('solo salen mis entrenamientos', async () => {
        await save(dora, '2026-12-10T10:00:00.000Z');

        assert.ok(!(await days(ana.token, '2026-12')).body.days.includes('2026-12-10'));
        assert.deepEqual((await days(dora.token, '2026-12')).body.days, ['2026-12-10']);
    });

    it('un mes incorrecto o sin mes da 422', async () => {
        for (const month of ['diciembre', '2026-13', '2026-1', '']) {
            assert.equal((await days(ana.token, month)).status, 422, month);
        }
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/sessions/days', ana.token)).status, 422);
    });

    it('sin sesion da 401', async () => {
        assert.equal((await days(undefined, '2026-12')).status, 401);
    });

    it('days no se confunde con un id de entrenamiento', async () => {
        assert.equal((await days(ana.token, '2026-12')).status, 200);
    });
});
