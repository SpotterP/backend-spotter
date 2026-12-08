import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la racha semanal y del objetivo de entrenos (weeklyGoal), por HTTP contra la API de verdad.
// La semana va de lunes a domingo en UTC. Los entrenamientos se guardan en semanas de verdad
// (contando desde la de hoy), porque el servidor cuenta la racha hasta hoy.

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
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// El lunes de la semana de hoy, a las 12:00 UTC
const thisMonday = () => {
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));

    return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000);
};

// Guarda "times" entrenamientos de un usuario en la semana de hace "weeksAgo" semanas (0 es esta)
const train = async (user: Json, weeksAgo: number, times: number) => {
    for (let i = 0; i < times; i++) {
        const start = new Date(thisMonday().getTime() - weeksAgo * 7 * 86400000 + i * 3600000);
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
            startedAt: start.toISOString(),
            finishedAt: new Date(start.getTime() + 1800000).toISOString(),
            exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight: 60 }] }]
        });

        assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
    }
};

const summary = async (user: Json | undefined) => call(server.baseUrl, 'GET', '/users/me/progress/summary', user?.token);

before(async () => {
    server = await startTestServer();

    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    sentadilla = (await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' })).body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('racha semanal', () => {
    it('cuenta las semanas seguidas en las que cumple el objetivo', async () => {
        const marta = await createUser('Marta');

        await train(marta, 1, 3);
        await train(marta, 2, 4);
        await train(marta, 3, 3);

        const reply = await summary(marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.summary.weeklyStreak, 3);
    });

    it('una semana sin cumplir rompe la racha', async () => {
        const ana = await createUser('Ana');

        await train(ana, 3, 3);
        await train(ana, 2, 3);
        // La semana pasada solo entreno 1 vez con objetivo 3
        await train(ana, 1, 1);

        assert.equal((await summary(ana)).body.summary.weeklyStreak, 0);
    });

    it('la semana en curso aun no la rompe', async () => {
        const carla = await createUser('Carla');

        await train(carla, 2, 3);
        await train(carla, 1, 3);
        // Esta semana lleva 1 entrenamiento de 3
        await train(carla, 0, 1);

        const { summary: result } = (await summary(carla)).body;

        assert.equal(result.weeklyStreak, 2);
        assert.equal(result.weekSessions, 1);
        assert.equal(result.weeklyGoal, 3);
    });

    it('la semana en curso suma a la racha si ya ha cumplido', async () => {
        const dora = await createUser('Dora');

        await train(dora, 1, 3);
        await train(dora, 0, 3);

        assert.equal((await summary(dora)).body.summary.weeklyStreak, 2);
    });

    it('si falta una semana en medio, la racha vuelve a empezar', async () => {
        const eva = await createUser('Eva');

        await train(eva, 1, 3);
        // Hace dos semanas no entreno nada
        await train(eva, 3, 3);

        assert.equal((await summary(eva)).body.summary.weeklyStreak, 1);
    });

    it('sin entrenamientos la racha es 0 y el objetivo es 3', async () => {
        const fina = await createUser('Fina');

        const { summary: result } = (await summary(fina)).body;

        assert.equal(result.weeklyStreak, 0);
        assert.equal(result.weekSessions, 0);
        assert.equal(result.weeklyGoal, 3);
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await summary(undefined)).status, 401);
    });
});

describe('objetivo semanal (weeklyGoal)', () => {
    it('el perfil trae el objetivo por defecto, 3', async () => {
        const gema = await createUser('Gema');

        const me = await call(server.baseUrl, 'GET', '/users/me', gema.token);

        assert.equal(me.status, 200);
        assert.equal(me.body.user.weeklyGoal, 3);
    });

    it('PUT /users/me con weeklyGoal 4 lo cambia, y la racha lo usa', async () => {
        const hana = await createUser('Hana');

        // Dos semanas con 3 entrenos: con objetivo 3 serian 2, con objetivo 4 ya no cumple ninguna
        await train(hana, 1, 3);
        await train(hana, 2, 3);
        assert.equal((await summary(hana)).body.summary.weeklyStreak, 2);

        const changed = await call(server.baseUrl, 'PUT', '/users/me', hana.token, { weeklyGoal: 4 });

        assert.equal(changed.status, 200);
        assert.equal(changed.body.user.weeklyGoal, 4);

        const { summary: result } = (await summary(hana)).body;

        assert.equal(result.weeklyGoal, 4);
        assert.equal(result.weeklyStreak, 0);
    });

    it('un objetivo incorrecto responde 422', async () => {
        const iris = await createUser('Iris');

        for (const weeklyGoal of [0, 8, 2.5, 'mucho']) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', iris.token, { weeklyGoal });

            assert.equal(reply.status, 422, `weeklyGoal ${weeklyGoal} tenia que dar 422`);
        }
    });

    it('el objetivo sale en la exportacion y se recupera al importar', async () => {
        const julia = await createUser('Julia');
        const kati = await createUser('Kati');

        await call(server.baseUrl, 'PUT', '/users/me', julia.token, { weeklyGoal: 5 });

        const exported = await call(server.baseUrl, 'GET', '/users/me/export', julia.token);

        assert.equal(exported.status, 200);
        assert.equal(exported.body.profile.weeklyGoal, 5);

        // Kati importa el archivo de Julia: su objetivo pasa a ser 5
        const imported = await call(server.baseUrl, 'POST', '/users/me/import', kati.token, { ...exported.body, routines: [] });

        assert.equal(imported.status, 200);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', kati.token)).body.user.weeklyGoal, 5);
    });

    it('un archivo con un objetivo incorrecto no se importa (422)', async () => {
        const lola = await createUser('Lola');

        const reply = await call(server.baseUrl, 'POST', '/users/me/import', lola.token, { profile: { weeklyGoal: 0 }, routines: [] });

        assert.equal(reply.status, 422);
    });
});
