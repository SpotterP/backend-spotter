import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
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
let admin: Json;
let bench: string;
let dumbbellPress: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;
    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);
    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
};

const record = (user: Json, exercise: string, sets: Json[]) => call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
    startedAt: '2026-11-20T18:00:00.000Z', finishedAt: '2026-11-20T19:00:00.000Z', exercises: [{ exercise, sets }]
});

before(async () => {
    server = await startTestServer();
    ana = await createUser('Ana');
    carla = await createUser('Carla');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;
    const created = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Press de banca', category: 'CHEST' });
    assert.equal(created.status, 201);
    bench = created.body.exercise._id;
    const dumbbell = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Press con mancuernas', category: 'CHEST' });
    assert.equal(dumbbell.status, 201);
    dumbbellPress = dumbbell.body.exercise._id;
});

after(async () => server.close());

describe('rangos de fuerza relativa', () => {
    it('calcula el índice por peso corporal y pondera los ejercicios por series válidas', async () => {
        await call(server.baseUrl, 'POST', '/users/me/body-weights', ana.token, { weightKg: 80, date: '2026-11-20' });
        assert.equal((await record(ana, bench, Array.from({ length: 5 }, () => ({ reps: 5, weight: 100 })))).status, 201);
        assert.equal((await record(ana, dumbbellPress, [{ reps: 8, weight: 20 }])).status, 201);
        const reply = await call(server.baseUrl, 'GET', '/users/me/progress/muscle-ranks', ana.token);
        assert.equal(reply.status, 200);
        const chest = reply.body.ranks.muscles.find((item: Json) => item.category === 'CHEST');
        assert.equal(chest.status, 'ready');
        assert.equal(chest.relativeStrength, 1.27);
        assert.equal(chest.rank, 'Oro');
        assert.equal(chest.nextRank.name, 'Platino');
        assert.equal(chest.exercises[0].workingSets, 5);
        assert.equal(chest.exercises[1].workingSets, 1);
    });

    it('explica si falta el peso o no hay series efectivas de hasta 12 repeticiones', async () => {
        const noWeight = await call(server.baseUrl, 'GET', '/users/me/progress/muscle-ranks', carla.token);
        assert.equal(noWeight.body.ranks.muscles[0].status, 'missing_body_weight');
        await call(server.baseUrl, 'POST', '/users/me/body-weights', carla.token, { weightKg: 70, date: '2026-11-20' });
        assert.equal((await record(carla, bench, [{ reps: 8, weight: 30, type: 'WARMUP' }, { reps: 15, weight: 30 }])).status, 201);
        const reply = await call(server.baseUrl, 'GET', '/users/me/progress/muscle-ranks', carla.token);
        const chest = reply.body.ranks.muscles.find((item: Json) => item.category === 'CHEST');
        assert.equal(chest.status, 'missing_valid_sets');
        assert.equal(chest.rank, null);
    });

    it('requiere sesión', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/progress/muscle-ranks')).status, 401);
    });
});
