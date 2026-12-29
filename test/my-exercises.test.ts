import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { setUserRole, startTestServer, TestServer } from './helper/server';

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

const createUser = async (name: string, baseUrl = server.baseUrl) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;
    assert.equal((await call(baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);
    return (await call(baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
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

describe('nombres repetidos', () => {
    const squat = { name: 'Sentadilla de Ana', category: 'LEGS' };

    it('dos personas pueden usar el mismo nombre', async () => {
        const first = await call(server.baseUrl, 'POST', '/users/me/exercises', ana.token, squat);
        const second = await call(server.baseUrl, 'POST', '/users/me/exercises', carla.token, squat);
        assert.equal(first.status, 201);
        assert.equal(second.status, 201);
        assert.equal(second.body.exercise.owner, carla.user._id);

        // El de Ana sigue igual
        const own = await call(server.baseUrl, 'GET', '/users/me/exercises', ana.token);
        assert.ok(own.body.exercises.some((item: Json) => item._id === first.body.exercise._id && item.name === squat.name));
    });

    it('en la misma cuenta no se puede repetir', async () => {
        const repeated = await call(server.baseUrl, 'POST', '/users/me/exercises', carla.token, squat);
        assert.equal(repeated.status, 409);
        assert.equal(repeated.body.message, 'name ya existe');
        const own = await call(server.baseUrl, 'GET', '/users/me/exercises', carla.token);
        assert.equal(own.body.exercises.filter((item: Json) => item.name === squat.name).length, 1);
    });

    it('en el catálogo tampoco, pero un ejercicio propio puede llamarse como uno del catálogo', async () => {
        const admin = await createUser('Admin');
        await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
        const { token } = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body;
        const bench = { name: 'Press de banca', category: 'CHEST' };
        assert.equal((await call(server.baseUrl, 'POST', '/exercises', token, bench)).status, 201);
        assert.equal((await call(server.baseUrl, 'POST', '/exercises', token, bench)).status, 409);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/exercises', ana.token, bench)).status, 201);
    });

    it('al arrancar quita el índice antiguo de una base que ya existía', async () => {
        // La direccion puede llevar opciones detras (?authSource=...): se cambia solo el nombre de la base
        const oldUrl = new URL(server.mongoUrl);
        oldUrl.pathname += '_antigua';
        const mongoUrl = oldUrl.toString();
        const connection = await mongoose.createConnection(mongoUrl).asPromise();
        let oldServer: TestServer | undefined;
        try {
            const exercises = connection.collection('exercises');
            await exercises.createIndex({ name: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

            oldServer = await startTestServer({ MONGO_URL: mongoUrl });
            const names = (await exercises.indexes()).map((index) => index.name);
            assert.equal(names.includes('name_1'), false);
            assert.ok(names.includes('name_1_owner_1'));

            const marta = await createUser('Marta', oldServer.baseUrl);
            const laura = await createUser('Laura', oldServer.baseUrl);
            assert.equal((await call(oldServer.baseUrl, 'POST', '/users/me/exercises', marta.token, squat)).status, 201);
            assert.equal((await call(oldServer.baseUrl, 'POST', '/users/me/exercises', laura.token, squat)).status, 201);
        } finally {
            await oldServer?.close();
            await connection.dropDatabase();
            await connection.close();
        }
    });
});
