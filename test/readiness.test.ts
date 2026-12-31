import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la readiness de hoy (GET /users/me/readiness/today), por HTTP contra la API de verdad.
// Todos usan ?date=2026-12-28 para que el resultado no dependa del dia en que se corran.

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
const HOY = '2026-12-28';
const ROUTE = `/users/me/readiness/today?date=${HOY}`;
const stamp = Date.now();

let server: TestServer;
let admin: Json;
let sentadilla: string;

const login = async (email: string) => {
    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    return login(email);
};

// Guarda las señales de un dia
const signals = async (user: Json, date: string, body: Json) => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/readiness/signals', user.token, { date, ...body });

    assert.ok(reply.status === 200 || reply.status === 201, JSON.stringify(reply.body));
};

// Guarda un entrenamiento de una serie con ese RPE, el dia 27
const train = async (user: Json, rpe: number, startedAt = '2026-12-27T18:00:00.000Z') => {
    const finishedAt = new Date(new Date(startedAt).getTime() + 3600000).toISOString();
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt,
        finishedAt,
        exercises: [{ exercise: sentadilla, sets: [{ reps: 8, weight: 80, rpe }, { reps: 8, weight: 80, rpe }] }]
    });

    assert.equal(reply.status, 201, JSON.stringify(reply.body));
};

const readiness = async (user: Json) => (await call(server.baseUrl, 'GET', ROUTE, user.token)).body.readiness as Json;

before(async () => {
    server = await startTestServer();

    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = await login(admin.user.email);

    const created = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' });

    assert.equal(created.status, 201, JSON.stringify(created.body));
    sentadilla = created.body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('GET /users/me/readiness/today', () => {
    it('señales favorables: verde, subir moderadamente y los motivos', async () => {
        const ana = await createUser('Ana');

        for (const day of ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']) await signals(ana, day, { hrvMs: 60 });
        await signals(ana, HOY, { sleepHours: 8, hrvMs: 62, mood: 4 });
        await train(ana, 6);

        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));

        const r = reply.body.readiness;

        assert.equal(r.level, 'GREEN');
        assert.equal(r.enoughData, true);
        assert.equal(r.recommendation, 'INCREASE_MODERATE');
        assert.deepEqual(r.signals.map((s: Json) => s.key).sort(), ['hrv', 'load', 'mood', 'sleep']);
        assert.ok(r.signals.every((s: Json) => s.effect === 'FAVOR' && s.reason.length > 0));
        assert.ok(r.summary.length > 0);
    });

    it('cansancio acumulado: rojo, reducir y explica qué señales lo aconsejan', async () => {
        const bea = await createUser('Bea');

        await signals(bea, HOY, { sleepHours: 4.5, mood: 2 });
        await train(bea, 9);

        const r = await readiness(bea);

        assert.equal(r.level, 'RED');
        assert.equal(r.recommendation, 'REDUCE');
        assert.deepEqual(r.signals.filter((s: Json) => s.effect === 'CONTRA').map((s: Json) => s.key).sort(), ['load', 'mood', 'sleep']);
        assert.match(r.signals.find((s: Json) => s.key === 'sleep').reason, /4\.5 h/);
    });

    it('cansancio con poca carga: amarillo, no rojo', async () => {
        const cora = await createUser('Cora');

        await signals(cora, HOY, { sleepHours: 5, mood: 3 });

        const r = await readiness(cora);

        assert.equal(r.level, 'YELLOW');
        assert.equal(r.recommendation, 'MAINTAIN');
    });

    it('señales contradictorias: valoración prudente (amarillo) con motivos a favor y en contra', async () => {
        const dani = await createUser('Dani');

        for (const day of ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']) await signals(dani, day, { hrvMs: 60 });
        await signals(dani, HOY, { sleepHours: 8, hrvMs: 40 });
        await train(dani, 9);

        const r = await readiness(dani);

        assert.equal(r.level, 'YELLOW');
        assert.ok(r.signals.some((s: Json) => s.effect === 'FAVOR'));
        assert.ok(r.signals.some((s: Json) => s.effect === 'CONTRA'));
        assert.match(r.summary, /contradictorias/);
    });

    it('faltan señales: lo dice, no hay nivel ni verde', async () => {
        const eva = await createUser('Eva');

        await signals(eva, HOY, { sleepHours: 8 });

        const r = await readiness(eva);

        assert.equal(r.enoughData, false);
        assert.equal(r.level, null);
        assert.equal(r.recommendation, null);
        assert.ok(r.missing.includes('mood'));
        assert.match(r.summary, /Faltan datos/);
    });

    it('sin ningún dato también dice que faltan, y no usa las señales de otra cuenta', async () => {
        const fran = await createUser('Fran');
        const r = await readiness(fran);

        assert.equal(r.enoughData, false);
        assert.equal(r.level, null);
        assert.deepEqual(r.signals, []);
    });

    it('un HRV sin días anteriores no tiene con qué compararse y no cuenta', async () => {
        const gus = await createUser('Gus');

        await signals(gus, HOY, { hrvMs: 70, mood: 4 });

        const r = await readiness(gus);

        assert.equal(r.enoughData, false);
        assert.ok(r.missing.includes('hrv_baseline'));
    });

    it('usa las comidas de ayer y la bajada de peso cuando existen', async () => {
        const hugo = await createUser('Hugo');

        await signals(hugo, HOY, { sleepHours: 8, mood: 4 });
        assert.equal((await call(server.baseUrl, 'PUT', '/users/me', hugo.token, { calorieGoal: 2500 })).status, 200);
        await insertRawDocument(server.mongoUrl, 'meals', { user: new mongoose.Types.ObjectId(hugo.user._id), date: '2026-12-27', grams: 100, calories: 800, foodName: 'Arroz', mealTime: 'comida' });
        await call(server.baseUrl, 'POST', '/users/me/body-weights', hugo.token, { weightKg: 80, date: '2026-12-16' });
        await call(server.baseUrl, 'POST', '/users/me/body-weights', hugo.token, { weightKg: 77, date: '2026-12-27' });

        const r = await readiness(hugo);

        assert.deepEqual(r.signals.filter((s: Json) => s.effect === 'CONTRA').map((s: Json) => s.key).sort(), ['meals', 'weight']);
        assert.equal(r.level, 'YELLOW');
    });

    it('sin sesión 401, ADMIN 403 y una fecha mala 422', async () => {
        const ines = await createUser('Ines');

        assert.equal((await call(server.baseUrl, 'GET', ROUTE)).status, 401);
        assert.equal((await call(server.baseUrl, 'GET', ROUTE, admin.token)).status, 403);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/readiness/today?date=2026-13-45', ines.token)).status, 422);
    });

    it('sin fecha usa hoy y responde 200', async () => {
        const jose = await createUser('Jose');
        const reply = await call(server.baseUrl, 'GET', '/users/me/readiness/today', jose.token);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.readiness.date, new Date().toISOString().slice(0, 10));
    });
});
