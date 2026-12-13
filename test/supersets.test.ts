import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las superseries (supersetGroup) en las rutinas y en los entrenamientos.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const stamp = Date.now();

let server: TestServer;
let marta: string;
let press: string;
let remo: string;
let extras: string[] = [];

const call = async (method: string, route: string, token?: string, body?: Json) => {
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

const login = async (email: string) => (await call('POST', '/auth/login', undefined, { email, password: PASSWORD })).body.token as string;

const item = (exercise: string, supersetGroup?: number) => ({ exercise, sets: 4, reps: 10, ...(supersetGroup === undefined ? {} : { supersetGroup }) });

before(async () => {
    server = await startTestServer();

    for (const name of ['marta', 'jefe']) {
        await call('POST', '/auth/register', undefined, { name, email: `${name}.${stamp}@example.com`, password: PASSWORD });
    }
    await setUserRole(server.mongoUrl, `jefe.${stamp}@example.com`, 'ADMIN');

    marta = await login(`marta.${stamp}@example.com`);
    const admin = await login(`jefe.${stamp}@example.com`);

    const create = async (name: string) => (await call('POST', '/exercises', admin, { name, category: 'CHEST' })).body.exercise._id as string;

    press = await create('Press banca');
    remo = await create('Remo con barra');
    extras = [await create('Fondos'), await create('Aperturas'), await create('Flexiones')];
});

after(async () => {
    await server.close();
});

describe('superseries en las rutinas', () => {
    it('dos ejercicios con el mismo numero se guardan agrupados', async () => {
        const reply = await call('POST', '/users/me/workouts', marta, { name: 'Torso', exercises: [item(press, 1), item(remo, 1)] });

        assert.equal(reply.status, 201);

        const saved = await call('GET', `/users/me/workouts/${reply.body.workout._id}`, marta);
        assert.deepEqual(saved.body.workout.exercises.map((e: Json) => e.supersetGroup), [1, 1]);
    });

    it('con un solo ejercicio en el grupo responde 422', async () => {
        const reply = await call('POST', '/users/me/workouts', marta, { name: 'Sola', exercises: [item(press, 1), item(remo)] });

        assert.equal(reply.status, 422);
    });

    it('con cinco ejercicios en el grupo responde 422', async () => {
        const exercises = [press, remo, ...extras].map((id) => item(id, 1));

        assert.equal((await call('POST', '/users/me/workouts', marta, { name: 'Cinco', exercises })).status, 422);
    });

    it('sin supersetGroup ningun ejercicio sale agrupado', async () => {
        const reply = await call('POST', '/users/me/workouts', marta, { name: 'Normal', exercises: [item(press), item(remo)] });

        assert.equal(reply.status, 201);
        assert.ok(reply.body.workout.exercises.every((e: Json) => e.supersetGroup === undefined));
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await call('POST', '/users/me/workouts', undefined, { name: 'Torso' })).status, 401);
    });
});

describe('superseries en los entrenamientos', () => {
    const session = (exercises: Json[]) => call('POST', '/users/me/sessions', marta, { startedAt: '2026-11-02T18:00:00.000Z', finishedAt: '2026-11-02T19:00:00.000Z', exercises });
    const sets = [{ reps: 10, weight: 40 }];

    it('el entrenamiento guardado conserva la superserie', async () => {
        const reply = await session([{ exercise: press, sets, supersetGroup: 1 }, { exercise: remo, sets, supersetGroup: 1 }]);

        assert.equal(reply.status, 201);

        const saved = await call('GET', `/users/me/sessions/${reply.body.session._id}`, marta);
        assert.deepEqual(saved.body.session.exercises.map((e: Json) => e.supersetGroup), [1, 1]);
    });

    it('si solo se hizo uno de la pareja, se guarda igual', async () => {
        assert.equal((await session([{ exercise: press, sets, supersetGroup: 1 }])).status, 201);
    });
});
