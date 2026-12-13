import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la nota y la valoracion de un entrenamiento (POST /users/me/sessions) por HTTP.
// Las dos son opcionales: se comprueba que se guardan, que se pueden omitir y que los datos no validos dan 422.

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
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento con los campos extra que se le pasen (nota, valoracion...)
const save = (extra: Json) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', ana.token, {
        startedAt: '2026-11-17T18:00:00.000Z',
        finishedAt: '2026-11-17T19:00:00.000Z',
        exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight: 60 }] }],
        ...extra
    });

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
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

describe('nota y valoracion de un entrenamiento', () => {
    it('guarda la nota y la valoracion y las devuelve al leerlo', async () => {
        const reply = await save({ note: '  Me dolió el hombro  ', rating: 4 });

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.note, 'Me dolió el hombro');
        assert.equal(reply.body.session.rating, 4);

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${reply.body.session._id}`, ana.token);

        assert.equal(read.status, 200);
        assert.equal(read.body.session.note, 'Me dolió el hombro');
        assert.equal(read.body.session.rating, 4);
    });

    it('son opcionales: sin ellas responde 201 y el entrenamiento no las tiene', async () => {
        const reply = await save({});

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.note, undefined);
        assert.equal(reply.body.session.rating, undefined);
    });

    it('se puede guardar solo la nota o solo la valoracion', async () => {
        const soloNota = await save({ note: 'Buen día' });
        const soloValoracion = await save({ rating: 5 });

        assert.equal(soloNota.status, 201);
        assert.equal(soloNota.body.session.rating, undefined);
        assert.equal(soloValoracion.status, 201);
        assert.equal(soloValoracion.body.session.note, undefined);
    });

    it('la nota de 500 caracteres vale y la de 501 responde 422', async () => {
        assert.equal((await save({ note: 'a'.repeat(500) })).status, 201);
        assert.equal((await save({ note: 'a'.repeat(501) })).status, 422);
    });

    it('una valoracion fuera de 1 a 5 o con decimales responde 422', async () => {
        for (const rating of [0, 6, 9, 3.5, 'cinco']) {
            assert.equal((await save({ rating })).status, 422, `la valoración ${rating} tendría que dar 422`);
        }
    });

    it('un entrenamiento no valido no se guarda', async () => {
        const total = async () => (await call(server.baseUrl, 'GET', '/users/me/sessions', ana.token)).body.pagination.total;
        const before = await total();

        assert.equal((await save({ rating: 9 })).status, 422);
        assert.equal(await total(), before);
    });
});
