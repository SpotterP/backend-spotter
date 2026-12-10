import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startTestServer, TestServer } from './helper/server';

type Json = Record<string, any>;
const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'seminari7-test';
const stamp = Date.now();
let server: TestServer;
let ana: Json;
let carla: Json;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;
    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);
    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
};

before(async () => {
    server = await startTestServer();
    ana = await createUser('Ana');
    carla = await createUser('Carla');
});

after(async () => server.close());

describe('ejercicios propios', () => {
    it('solo deja consultar y guardar con sesión y valida los datos', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/exercises')).status, 401);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/exercises', ana.token, { name: '', category: 'INVALID' })).status, 422);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/exercises', ana.token, {})).status, 422);
    });

    it('guarda y lista los ejercicios solo para su dueña', async () => {
        const saved = await call(server.baseUrl, 'POST', '/users/me/exercises', ana.token, {
            name: 'Extensión de tríceps en polea', category: 'ARMS', muscle: 'tríceps', equipment: 'polea'
        });
        assert.equal(saved.status, 201);
        assert.equal(saved.body.exercise.owner, ana.user._id);
        const own = await call(server.baseUrl, 'GET', '/users/me/exercises', ana.token);
        const others = await call(server.baseUrl, 'GET', '/users/me/exercises', carla.token);
        assert.deepEqual(own.body.exercises.map((item: Json) => item._id), [saved.body.exercise._id]);
        assert.deepEqual(others.body.exercises, []);
        assert.equal((await call(server.baseUrl, 'GET', `/exercises/${saved.body.exercise._id}`, carla.token)).status, 404);
        const catalog = await call(server.baseUrl, 'GET', '/exercises', carla.token);
        assert.equal(catalog.body.exercises.some((item: Json) => item._id === saved.body.exercise._id), false);
    });

    it('permite usar el ejercicio propio en la rutina y oculta los de otra cuenta', async () => {
        const own = (await call(server.baseUrl, 'GET', '/users/me/exercises', ana.token)).body.exercises[0];
        const workout = await call(server.baseUrl, 'POST', '/users/me/workouts', ana.token, {
            name: 'Pierna', exercises: [{ exercise: own._id, sets: 3, reps: 12 }]
        });
        assert.equal(workout.status, 201);
        assert.equal(workout.body.workout.exercises[0].exercise.name, own.name);
        const foreign = await call(server.baseUrl, 'POST', '/users/me/workouts', carla.token, {
            name: 'Rutina ajena', exercises: [{ exercise: own._id, sets: 3, reps: 12 }]
        });
        assert.equal(foreign.status, 404);
    });
});
