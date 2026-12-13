import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los tipos de serie (NORMAL, WARMUP, FAILURE y DROPSET), por HTTP contra la API de verdad.
// Lo que se comprueba: el tipo se guarda, sin tipo es normal, un tipo raro es 422 y el calentamiento
// no cuenta para el peso maximo, el volumen, los records ni los logros.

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
let press: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento de Press banca del dia indicado con las series dadas
const save = (user: Json, day: string, sets: Json[]) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt: `2026-11-${day}T18:00:00.000Z`,
        finishedAt: `2026-11-${day}T19:00:00.000Z`,
        exercises: [{ exercise: press, sets }]
    });

before(async () => {
    server = await startTestServer();

    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    press = (await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Press banca', category: 'CHEST' })).body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('tipos de serie', () => {
    it('una serie de calentamiento se guarda con type WARMUP (201)', async () => {
        const marta = await createUser('Marta');

        const reply = await save(marta, '01', [
            { reps: 10, weight: 40, type: 'WARMUP' },
            { reps: 8, weight: 85, type: 'FAILURE' }
        ]);

        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.session.exercises[0].sets.map((set: Json) => set.type), ['WARMUP', 'FAILURE']);
    });

    it('sin type la serie es NORMAL', async () => {
        const ana = await createUser('Ana');

        const reply = await save(ana, '01', [{ reps: 10, weight: 60 }]);

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.exercises[0].sets[0].type, 'NORMAL');
    });

    it('un type que no existe responde 422', async () => {
        const carla = await createUser('Carla');

        const reply = await save(carla, '01', [{ reps: 10, weight: 60, type: 'SUPER' }]);

        assert.equal(reply.status, 422);
    });

    it('el tipo se ve al leer el entrenamiento', async () => {
        const dora = await createUser('Dora');

        const saved = await save(dora, '01', [{ reps: 10, weight: 40, type: 'WARMUP' }, { reps: 5, weight: 80 }]);
        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${saved.body.session._id}`, dora.token);

        assert.equal(read.status, 200);
        assert.deepEqual(read.body.session.exercises[0].sets.map((set: Json) => set.type), ['WARMUP', 'NORMAL']);
    });

    it('el calentamiento no cuenta: maxWeight 80 y sin sumar al volumen', async () => {
        const eva = await createUser('Eva');

        await save(eva, '01', [{ reps: 10, weight: 100, type: 'WARMUP' }, { reps: 5, weight: 80 }]);

        const stats = await call(server.baseUrl, 'GET', `/users/me/progress/exercises/${press}`, eva.token);

        assert.equal(stats.status, 200);
        assert.equal(stats.body.stats.maxWeight, 80);
        assert.equal(stats.body.stats.bestSet.weight, 80);
        // Solo la serie normal: 5 x 80
        assert.equal(stats.body.stats.totalVolume, 400);
        assert.equal(stats.body.stats.totalSets, 1);
    });

    it('el calentamiento no es record aunque pese mas', async () => {
        const fina = await createUser('Fina');

        await save(fina, '01', [{ reps: 5, weight: 80 }]);

        const reply = await save(fina, '08', [{ reps: 5, weight: 90, type: 'WARMUP' }]);

        assert.equal(reply.status, 201);
        assert.equal(reply.body.session.exercises[0].sets[0].isRecord, false);
    });

    it('el calentamiento no da logros ni sube el mejor peso', async () => {
        const gema = await createUser('Gema');

        const reply = await save(gema, '01', [{ reps: 10, weight: 100, type: 'WARMUP' }, { reps: 5, weight: 20 }]);
        const achievements = await call(server.baseUrl, 'GET', '/users/me/achievements', gema.token);

        assert.equal(reply.status, 201);
        // 20 kg no llega a ningun hito (el primero es 25); el calentamiento de 100 kg no cuenta
        assert.deepEqual(reply.body.newAchievements, []);
        assert.equal(achievements.body.achievements[0].bestWeight, 20);
    });

    it('el calentamiento no suma al resumen de progreso (record y volumen semanal)', async () => {
        const hana = await createUser('Hana');

        await save(hana, '02', [{ reps: 10, weight: 100, type: 'WARMUP' }, { reps: 5, weight: 80 }]);

        const summary = await call(server.baseUrl, 'GET', '/users/me/progress/summary', hana.token);

        assert.equal(summary.status, 200);
        assert.equal(summary.body.summary.records[0].weight, 80);
        assert.equal(summary.body.summary.weeks[0].volume, 400);
    });

    it('un entrenamiento solo de calentamiento no deja datos de ese ejercicio', async () => {
        const iris = await createUser('Iris');

        await save(iris, '01', [{ reps: 10, weight: 40, type: 'WARMUP' }]);

        const stats = await call(server.baseUrl, 'GET', `/users/me/progress/exercises/${press}`, iris.token);

        assert.equal(stats.body.stats.maxWeight, 0);
        assert.equal(stats.body.stats.sessions, 0);
    });

    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', undefined, { startedAt: '2026-11-01T18:00:00.000Z', finishedAt: '2026-11-01T19:00:00.000Z' });

        assert.equal(reply.status, 401);
    });
});
