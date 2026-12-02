import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los musculos de un periodo (GET /users/me/progress/muscles?from=&to=) por HTTP.
// Se comprueba la agrupacion por grupo muscular, los limites del periodo, que solo cuenten los
// entrenamientos del propio usuario y los errores de la ruta.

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

let server: TestServer;
let ana: Json;
let carla: Json;
let admin: Json;
let sentadilla: string;
let pressBanca: string;
let aperturas: string;
let remo: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento de un usuario en la fecha exacta que se le da
const train = async (user: Json, startedAt: string, exercises: Json[]) => {
    const finishedAt = new Date(new Date(startedAt).getTime() + 3600000).toISOString();
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, { startedAt, finishedAt, exercises });

    assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
};

const muscles = (user: Json | undefined, from: string, to: string) =>
    call(server.baseUrl, 'GET', `/users/me/progress/muscles?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, user?.token);

// La semana del 23 al 29 de noviembre de 2026 (lunes a domingo) en hora de Madrid (UTC+1)
const FROM = '2026-11-23T00:00:00+01:00';
const TO = '2026-11-30T00:00:00+01:00';

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const crear = async (name: string, category: string) => {
        const reply = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name, category });
        assert.equal(reply.status, 201, `no se pudo crear ${name}: ${JSON.stringify(reply.body)}`);
        return reply.body.exercise._id as string;
    };

    sentadilla = await crear('Sentadilla búlgara', 'LEGS');
    pressBanca = await crear('Press banca', 'CHEST');
    aperturas = await crear('Aperturas', 'CHEST');
    remo = await crear('Remo', 'BACK');

    // Lunes: pierna. Miercoles: pecho con dos ejercicios. Domingo 23:50 (hora de Madrid): pierna otra vez
    await train(ana, '2026-11-23T18:00:00+01:00', [{ exercise: sentadilla, sets: [{ reps: 10, weight: 40 }, { reps: 10, weight: 40 }, { reps: 8, weight: 45 }, { reps: 8, weight: 45 }] }]);
    await train(ana, '2026-11-25T18:00:00+01:00', [
        { exercise: pressBanca, sets: [{ reps: 8, weight: 60 }, { reps: 8, weight: 60 }, { reps: 6, weight: 65 }] },
        { exercise: aperturas, sets: [{ reps: 12, weight: 10 }] }
    ]);
    await train(ana, '2026-11-29T23:50:00+01:00', [{ exercise: sentadilla, sets: [{ reps: 5, weight: 50 }] }]);
    // Fuera de la semana: justo el lunes siguiente a las 00:10 y el domingo anterior
    await train(ana, '2026-11-30T00:10:00+01:00', [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);
    await train(ana, '2026-11-22T23:50:00+01:00', [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);
    // Otro usuario entrena espalda esa semana
    await train(carla, '2026-11-24T18:00:00+01:00', [{ exercise: remo, sets: [{ reps: 10, weight: 100 }] }]);
});

after(async () => {
    await server.close();
});

describe('musculos de un periodo', () => {
    it('agrupa por grupo muscular con series, volumen, ultima vez y ejercicios, de mas a menos series', async () => {
        const reply = await muscles(ana, FROM, TO);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.muscles.totalSessions, 3);
        assert.deepEqual(reply.body.muscles.groups.map((g: Json) => g.category), ['LEGS', 'CHEST']);

        const [legs, chest] = reply.body.muscles.groups;

        // 4 series del lunes + 1 del domingo
        assert.equal(legs.sets, 5);
        // 10x40 + 10x40 + 8x45 + 8x45 + 5x50
        assert.equal(legs.volume, 1770);
        assert.equal(legs.lastDate, '2026-11-29T22:50:00.000Z');
        assert.deepEqual(legs.exercises, [{ _id: sentadilla, name: 'Sentadilla búlgara', sets: 5 }]);

        // Dos ejercicios de pecho salen en un solo grupo con las series sumadas
        assert.equal(chest.sets, 4);
        assert.deepEqual(chest.exercises.map((e: Json) => e.name), ['Press banca', 'Aperturas']);
    });

    it('el entrenamiento del domingo a las 23:50 cuenta en su semana y el del lunes a las 00:10 no', async () => {
        const reply = await muscles(ana, FROM, TO);

        assert.equal(reply.body.muscles.groups.find((g: Json) => g.category === 'LEGS').lastDate, '2026-11-29T22:50:00.000Z');
        assert.equal(reply.body.muscles.groups.find((g: Json) => g.category === 'BACK'), undefined);
    });

    it('un periodo sin entrenamientos responde 200 con los grupos vacios', async () => {
        const reply = await muscles(ana, '2026-10-01T00:00:00+02:00', '2026-11-01T00:00:00+01:00');

        assert.equal(reply.status, 200);
        assert.equal(reply.body.muscles.totalSessions, 0);
        assert.deepEqual(reply.body.muscles.groups, []);
    });

    it('solo cuentan los entrenamientos del propio usuario', async () => {
        const delOtro = await muscles(carla, FROM, TO);
        const mia = await muscles(ana, FROM, TO);

        assert.deepEqual(delOtro.body.muscles.groups.map((g: Json) => g.category), ['BACK']);
        assert.equal(mia.body.muscles.groups.find((g: Json) => g.category === 'BACK'), undefined);
    });

    it('un periodo mal puesto responde 422', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/progress/muscles', ana.token)).status, 422);
        assert.equal((await call(server.baseUrl, 'GET', `/users/me/progress/muscles?from=${encodeURIComponent(FROM)}`, ana.token)).status, 422);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/progress/muscles?from=hola&to=adios', ana.token)).status, 422);
        assert.equal((await muscles(ana, TO, FROM)).status, 422);
    });

    it('sin sesion responde 401 y un ADMIN 403', async () => {
        assert.equal((await muscles(undefined, FROM, TO)).status, 401);
        assert.equal((await muscles(admin, FROM, TO)).status, 403);
    });
});
