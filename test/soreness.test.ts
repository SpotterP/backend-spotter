import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las molestias musculares de un entrenamiento (POST y GET /users/me/sessions) por HTTP.
// Son opcionales: se comprueba que se guardan, que se pueden omitir y que los datos no validos dan 422.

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
let otra: Json;
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento con los campos extra que se le pasen (molestias...)
const save = (extra: Json, token = ana.token) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', token, {
        startedAt: '2026-11-17T18:00:00.000Z',
        finishedAt: '2026-11-17T19:00:00.000Z',
        exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight: 60 }] }],
        ...extra
    });

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    otra = await createUser('Otra');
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

describe('POST /users/me/sessions con molestias', () => {
    it('guarda el pecho en nivel 4 y los demas grupos quedan sin molestia', async () => {
        const reply = await save({ soreness: [{ category: 'CHEST', level: 4 }] });

        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.session.soreness, [{ category: 'CHEST', level: 4 }]);
    });

    it('guarda varios grupos', async () => {
        const reply = await save({
            soreness: [
                { category: 'CHEST', level: 4 },
                { category: 'SHOULDERS', level: 2 },
                { category: 'CARDIO', level: 1 }
            ]
        });

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.soreness.length, 3);
    });

    it('las molestias son opcionales: sin ellas se guarda como antes y queda vacio', async () => {
        const reply = await save({});

        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.session.soreness, []);
    });

    it('un grupo con nivel 0 no se guarda', async () => {
        const reply = await save({
            soreness: [
                { category: 'CHEST', level: 3 },
                { category: 'BACK', level: 0 }
            ]
        });

        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.session.soreness, [{ category: 'CHEST', level: 3 }]);
    });

    it('un nivel que no existe responde 422', async () => {
        for (const level of [6, -1, 2.5, 'mucho']) {
            const reply = await save({ soreness: [{ category: 'CHEST', level }] });

            assert.equal(reply.status, 422, `level ${level}`);
        }
    });

    it('un musculo que no esta en la lista responde 422', async () => {
        for (const category of ['BICEPS', 'chest', '']) {
            const reply = await save({ soreness: [{ category, level: 3 }] });

            assert.equal(reply.status, 422, `category ${category}`);
        }
    });

    it('el mismo grupo dos veces responde 422', async () => {
        const reply = await save({
            soreness: [
                { category: 'CHEST', level: 3 },
                { category: 'CHEST', level: 5 }
            ]
        });

        assert.equal(reply.status, 422);
    });

    it('sin nivel o sin grupo responde 422', async () => {
        assert.equal((await save({ soreness: [{ category: 'CHEST' }] })).status, 422);
        assert.equal((await save({ soreness: [{ level: 3 }] })).status, 422);
        assert.equal((await save({ soreness: 'pecho' })).status, 422);
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await save({ soreness: [{ category: 'CHEST', level: 4 }] }, '')).status, 401);
    });

    it('un entrenamiento rechazado no se guarda', async () => {
        const antes = (await call(server.baseUrl, 'GET', '/users/me/sessions', otra.token)).body.pagination.total;

        await save({ soreness: [{ category: 'CHEST', level: 9 }] }, otra.token);

        assert.equal((await call(server.baseUrl, 'GET', '/users/me/sessions', otra.token)).body.pagination.total, antes);
    });
});

describe('leer las molestias', () => {
    it('el detalle y el listado traen las molestias guardadas', async () => {
        const saved = await save({ soreness: [{ category: 'CHEST', level: 4 }] });
        const id = saved.body.session._id;

        const detail = await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, ana.token);
        assert.equal(detail.status, 200);
        assert.deepEqual(detail.body.session.soreness, [{ category: 'CHEST', level: 4 }]);

        const list = await call(server.baseUrl, 'GET', '/users/me/sessions?limit=100', ana.token);
        assert.deepEqual(list.body.sessions.find((s: Json) => s._id === id).soreness, [{ category: 'CHEST', level: 4 }]);
    });

    it('un entrenamiento sin molestias (como los antiguos) se lee sin errores y vacio', async () => {
        const saved = await save({});

        const detail = await call(server.baseUrl, 'GET', `/users/me/sessions/${saved.body.session._id}`, ana.token);

        assert.equal(detail.status, 200);
        assert.deepEqual(detail.body.session.soreness, []);
    });
});
