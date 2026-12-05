import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la comparacion con una amiga por musculo (GET /users/me/friends/:friendId/compare?days=) por HTTP.
// Se comprueba el volumen de cada persona, el 0 de un musculo sin entrenar, que solo se pueda con amigas,
// los dias no validos, que solo salgan totales y la falta de sesion.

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
const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;

let server: TestServer;
let marta: Json;
let ana: Json;
let luis: Json;
let admin: Json;
let pressBanca: string;
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return { ...(logged.body as Json), email };
};

// Guarda un entrenamiento de un usuario, hace "daysAgo" dias
const train = async (user: Json, daysAgo: number, exercises: Json[]) => {
    const startedAt = new Date(Date.now() - daysAgo * DAY).toISOString();
    const finishedAt = new Date(Date.now() - daysAgo * DAY + 3600000).toISOString();
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, { startedAt, finishedAt, exercises });

    assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
};

// Las dos personas pasan a ser amigas: una envia la solicitud y la otra la acepta
const makeFriends = async (from: Json, to: Json) => {
    const sent = await call(server.baseUrl, 'POST', '/users/me/friends', from.token, { email: to.email });
    assert.equal(sent.status, 201);

    const accepted = await call(server.baseUrl, 'POST', `/users/me/friends/${sent.body.friendship._id}/accept`, to.token);
    assert.equal(accepted.status, 200);
};

const compare = (user: Json | undefined, friendId: string, query = '') =>
    call(server.baseUrl, 'GET', `/users/me/friends/${friendId}/compare${query}`, user?.token);

const volumeOf = (reply: { body: Json }, category: string) => reply.body.comparison.muscles.find((m: Json) => m.category === category);

before(async () => {
    server = await startTestServer();

    marta = await createUser('Marta');
    ana = await createUser('Ana');
    luis = await createUser('Luis');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.email, 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.email, password: PASSWORD })).body as Json;

    const crear = async (name: string, category: string) => {
        const reply = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name, category });
        assert.equal(reply.status, 201, `no se pudo crear ${name}: ${JSON.stringify(reply.body)}`);
        return reply.body.exercise._id as string;
    };

    pressBanca = await crear('Press banca', 'CHEST');
    sentadilla = await crear('Sentadilla', 'LEGS');

    // Marta: pecho 10x50 = 500 hace 2 dias y pierna 10x100 = 1000 hace 40 dias (fuera de los 30 dias)
    await train(marta, 2, [{ exercise: pressBanca, sets: [{ reps: 10, weight: 50 }] }]);
    await train(marta, 40, [{ exercise: sentadilla, sets: [{ reps: 10, weight: 100 }] }]);
    // Ana: pecho 8x60 + 8x60 = 960 en dos entrenamientos distintos, y nada mas
    await train(ana, 5, [{ exercise: pressBanca, sets: [{ reps: 8, weight: 60 }] }]);
    await train(ana, 1, [{ exercise: pressBanca, sets: [{ reps: 8, weight: 60 }] }]);
    // Luis entrena mucho pierna, pero no es amigo de Marta
    await train(luis, 3, [{ exercise: sentadilla, sets: [{ reps: 10, weight: 200 }] }]);

    await makeFriends(marta, ana);
});

after(async () => {
    await server.close();
});

describe('comparar con una amiga por musculo', () => {
    it('trae todos los musculos con el volumen de Marta y el de Ana', async () => {
        const reply = await compare(marta, ana.user._id);

        assert.equal(reply.status, 200);
        assert.deepEqual(
            reply.body.comparison.muscles.map((m: Json) => m.category),
            ['CHEST', 'BACK', 'LEGS', 'SHOULDERS', 'ARMS', 'CORE', 'CARDIO']
        );
        assert.deepEqual(volumeOf(reply, 'CHEST'), { category: 'CHEST', me: 500, friend: 960 });
        assert.equal(reply.body.comparison.friend.name, 'Ana');
        // Por defecto son 30 dias: la sentadilla de hace 40 no cuenta
        assert.equal(reply.body.comparison.days, 30);
        assert.equal(volumeOf(reply, 'LEGS').me, 0);
    });

    it('la comparacion tambien funciona desde el lado de la amiga que acepto', async () => {
        const reply = await compare(ana, marta.user._id);

        assert.equal(reply.status, 200);
        assert.deepEqual(volumeOf(reply, 'CHEST'), { category: 'CHEST', me: 960, friend: 500 });
    });

    it('con mas dias entra lo mas antiguo', async () => {
        const reply = await compare(marta, ana.user._id, '?days=60');

        assert.equal(reply.status, 200);
        assert.equal(reply.body.comparison.days, 60);
        assert.equal(volumeOf(reply, 'LEGS').me, 1000);
    });

    it('un musculo sin entrenar trae 0, sin errores', async () => {
        const reply = await compare(marta, ana.user._id);

        assert.equal(reply.status, 200);
        assert.deepEqual(volumeOf(reply, 'CORE'), { category: 'CORE', me: 0, friend: 0 });
    });

    it('si no son amigas, 404 igual que si el usuario no existiera', async () => {
        const notFriend = await compare(marta, luis.user._id);
        const noUser = await compare(marta, '6ab3f2fe9c500204a7d5f8ff');

        assert.equal(notFriend.status, 404);
        assert.equal(noUser.status, 404);
        assert.deepEqual(notFriend.body, noUser.body);
    });

    it('una solicitud todavia pendiente no vale', async () => {
        const carla = await createUser('Carla');
        const sent = await call(server.baseUrl, 'POST', '/users/me/friends', marta.token, { email: carla.email });

        assert.equal(sent.status, 201);
        assert.equal((await compare(marta, carla.user._id)).status, 404);
        assert.equal((await compare(carla, marta.user._id)).status, 404);
    });

    it('con days=0, days=abc o days=400 responde 422', async () => {
        for (const days of ['0', 'abc', '400', '1.5']) {
            const reply = await compare(marta, ana.user._id, `?days=${days}`);

            assert.equal(reply.status, 422, `days=${days} deberia dar 422`);
        }
    });

    it('un id mal formado responde 400', async () => {
        assert.equal((await compare(marta, 'no-es-un-id')).status, 400);
    });

    it('solo se ven totales por musculo, no los entrenamientos de Ana', async () => {
        const reply = await compare(marta, ana.user._id);
        const text = JSON.stringify(reply.body);

        assert.deepEqual(Object.keys(reply.body.comparison).sort(), ['days', 'friend', 'muscles']);
        assert.deepEqual(Object.keys(reply.body.comparison.friend).sort(), ['_id', 'name']);
        assert.ok(!text.includes('Press banca'));
        assert.ok(!text.includes(ana.email));
        assert.ok(!text.includes('weightKg'));
    });

    it('sin sesion responde 401 y un ADMIN 403', async () => {
        assert.equal((await compare(undefined, ana.user._id)).status, 401);
        assert.equal((await compare(admin, ana.user._id)).status, 403);
    });
});
