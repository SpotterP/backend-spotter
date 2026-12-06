import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los logros por pesos clave: newAchievements al guardar un entrenamiento (POST /users/me/sessions)
// y la lista de logros (GET /users/me/achievements), por HTTP.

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
let dora: Json;
let maria: Json;
let luis: Json;
let nuevo: Json;
let sentadilla: string;
let press: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento con series de press banca a los pesos que se digan y devuelve la respuesta
const saveBench = (person: Json, startedAt: string, weights: number[], exercise = press) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', person.token, {
        startedAt,
        finishedAt: new Date(new Date(startedAt).getTime() + 3600000).toISOString(),
        exercises: [{ exercise, sets: weights.map((weight) => ({ reps: 5, weight })) }]
    });

const achievements = (token?: string) => call(server.baseUrl, 'GET', '/users/me/achievements', token);

const kg = (reply: Reply) => reply.body.newAchievements.map((item: Json) => item.weight);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    dora = await createUser('Dora');
    maria = await createUser('Maria');
    luis = await createUser('Luis');
    nuevo = await createUser('Nuevo');
    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const ejercicio = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' });
    assert.equal(ejercicio.status, 201);
    sentadilla = ejercicio.body.exercise._id;

    const banca = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Press banca', category: 'CHEST' });
    assert.equal(banca.status, 201);
    press = banca.body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('logros por pesos clave', () => {
    it('alcanzo un hito: newAchievements trae el logro con su ejercicio', async () => {
        // Con 45 kg solo llega al hito de 25 kg
        assert.deepEqual(kg(await saveBench(ana, '2026-01-01T10:00:00.000Z', [45])), [25]);

        const reply = await saveBench(ana, '2026-01-02T10:00:00.000Z', [50]);
        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.newAchievements, [{ exercise: { _id: press, name: 'Press banca' }, weight: 50 }]);
    });

    it('salto varios hitos a la vez: salen todos', async () => {
        // Dora ya tiene el de 25 kg, y con 105 kg suma los de 50, 75 y 100
        await saveBench(dora, '2026-01-01T10:00:00.000Z', [45]);

        const reply = await saveBench(dora, '2026-01-02T10:00:00.000Z', [105]);
        assert.deepEqual(kg(reply), [50, 75, 100]);
    });

    it('sin hito nuevo: la lista viene vacia', async () => {
        const reply = await saveBench(ana, '2026-01-03T10:00:00.000Z', [55]);
        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.newAchievements, []);
    });

    it('un hito ya conseguido no vuelve a salir', async () => {
        assert.deepEqual(kg(await saveBench(ana, '2026-01-04T10:00:00.000Z', [50, 50])), []);
    });

    it('varias series en el mismo entrenamiento: cada hito sale una sola vez', async () => {
        const reply = await saveBench(maria, '2026-01-01T10:00:00.000Z', [30, 60, 60, 28]);
        assert.deepEqual(kg(reply), [25, 50]);
    });

    it('los logros de otra persona no cuentan', async () => {
        // Dora ya tiene 100 kg, pero Maria no
        const reply = await saveBench(maria, '2026-01-02T10:00:00.000Z', [75]);
        assert.deepEqual(kg(reply), [75]);
    });

    it('un entrenamiento sin series no da logros', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', ana.token, {
            startedAt: '2026-01-05T10:00:00.000Z',
            finishedAt: '2026-01-05T11:00:00.000Z',
            exercises: [{ exercise: sentadilla, sets: [] }]
        });
        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.newAchievements, []);
    });

    it('ver mis logros: hitos con fecha, mejor peso y siguiente pendiente', async () => {
        await saveBench(luis, '2026-02-01T10:00:00.000Z', [50]);
        await saveBench(luis, '2026-02-10T10:00:00.000Z', [60, 100]);

        const reply = await achievements(luis.token);
        assert.equal(reply.status, 200);
        assert.equal(reply.body.achievements.length, 1);

        const bench = reply.body.achievements[0];
        assert.deepEqual(bench.exercise, { _id: press, name: 'Press banca' });
        assert.equal(bench.bestWeight, 100);
        assert.deepEqual(bench.unlocked.map((item: Json) => [item.weight, item.date.slice(0, 10)]), [
            [25, '2026-02-01'],
            [50, '2026-02-01'],
            [75, '2026-02-10'],
            [100, '2026-02-10']
        ]);
        assert.equal(bench.next, 125);
    });

    it('con todos los hitos, next es null; sin hitos, unlocked viene vacio', async () => {
        await saveBench(ana, '2026-03-01T10:00:00.000Z', [200]);
        await saveBench(ana, '2026-03-02T10:00:00.000Z', [10], sentadilla);

        const list = (await achievements(ana.token)).body.achievements;
        const bench = list.find((item: Json) => item.exercise._id === press);
        const squat = list.find((item: Json) => item.exercise._id === sentadilla);

        assert.equal(bench.next, null);
        assert.equal(bench.unlocked.length, 7);
        assert.deepEqual(squat.unlocked, []);
        assert.equal(squat.next, 25);
    });

    it('no he entrenado nunca: lista vacia', async () => {
        const reply = await achievements(nuevo.token);
        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.achievements, []);
    });

    it('sin sesion da 401', async () => {
        assert.equal((await achievements()).status, 401);
    });
});
