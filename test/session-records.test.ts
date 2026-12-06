import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los records personales (isRecord en cada serie) al guardar y leer un entrenamiento,
// por HTTP contra la API de verdad.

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
let remo: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento del dia indicado con los ejercicios dados: [{ exercise, weights: [80, 85] }]
const save = (user: Json, day: string, exercises: { exercise: string; weights: number[] }[]) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt: `2026-11-${day}T18:00:00.000Z`,
        finishedAt: `2026-11-${day}T19:00:00.000Z`,
        exercises: exercises.map(({ exercise, weights }) => ({ exercise, sets: weights.map((weight) => ({ reps: 5, weight })) }))
    });

// Los isRecord de las series de un ejercicio de la respuesta, por ejemplo [false, true]
const records = (reply: Reply, index = 0) => reply.body.session.exercises[index].sets.map((set: Json) => set.isRecord);

before(async () => {
    server = await startTestServer();

    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    press = (await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Press banca', category: 'CHEST' })).body.exercise._id;
    remo = (await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Remo con barra', category: 'BACK' })).body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('isRecord en las series', () => {
    it('una serie que bate mi mejor marca es record', async () => {
        const marta = await createUser('Marta');

        assert.equal((await save(marta, '01', [{ exercise: press, weights: [80] }])).status, 201);

        const reply = await save(marta, '08', [{ exercise: press, weights: [85] }]);

        assert.equal(reply.status, 201);
        assert.deepEqual(records(reply), [true]);
    });

    it('una serie que no bate la marca no es record', async () => {
        const dora = await createUser('Dora');

        await save(dora, '01', [{ exercise: press, weights: [80] }]);

        const reply = await save(dora, '08', [{ exercise: press, weights: [70] }]);

        assert.equal(reply.status, 201);
        assert.deepEqual(records(reply), [false]);
    });

    it('igualar la marca no es batirla', async () => {
        const nora = await createUser('Nora');

        await save(nora, '01', [{ exercise: press, weights: [80] }]);

        const reply = await save(nora, '08', [{ exercise: press, weights: [80] }]);

        assert.deepEqual(records(reply), [false]);
    });

    it('la primera vez que se hace un ejercicio cuenta como record', async () => {
        const vera = await createUser('Vera');
        const reply = await save(vera, '01', [{ exercise: remo, weights: [40] }]);

        assert.deepEqual(records(reply), [true]);
    });

    it('con varias series del mismo ejercicio, solo la mas pesada lleva el record', async () => {
        const lia = await createUser('Lia');

        await save(lia, '01', [{ exercise: press, weights: [80] }]);

        const reply = await save(lia, '08', [{ exercise: press, weights: [85, 90, 70] }]);

        assert.deepEqual(records(reply), [false, true, false]);
    });

    it('cada ejercicio se compara con el suyo', async () => {
        const eva = await createUser('Eva');

        await save(eva, '01', [{ exercise: press, weights: [100] }]);

        const reply = await save(eva, '08', [{ exercise: press, weights: [90] }, { exercise: remo, weights: [40] }]);

        assert.deepEqual(records(reply, 0), [false]);
        assert.deepEqual(records(reply, 1), [true]);
    });

    it('lo que han levantado otras personas no cuenta', async () => {
        const ana = await createUser('Ana');
        const luis = await createUser('Luis');

        await save(luis, '01', [{ exercise: press, weights: [200] }]);

        const reply = await save(ana, '08', [{ exercise: press, weights: [60] }]);

        assert.deepEqual(records(reply), [true]);
    });

    it('un entrenamiento antiguo conserva su record al leerlo, aunque despues se supere', async () => {
        const ines = await createUser('Ines');

        const antiguo = await save(ines, '01', [{ exercise: press, weights: [85] }]);
        await save(ines, '08', [{ exercise: press, weights: [100] }]);

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${antiguo.body.session._id}`, ines.token);

        assert.equal(read.status, 200);
        assert.deepEqual(records(read), [true]);

        const list = await call(server.baseUrl, 'GET', '/users/me/sessions', ines.token);

        // El mas reciente primero: el de 100 kg es record y el de 85 kg tambien lo era en su dia
        assert.deepEqual(list.body.sessions.map((s: Json) => s.exercises[0].sets[0].isRecord), [true, true]);
    });

    it('se compara con lo anterior a la fecha del entrenamiento, no con el orden en que se guarda', async () => {
        const rosa = await createUser('Rosa');

        await save(rosa, '08', [{ exercise: press, weights: [100] }]);

        // Se guarda despues, pero es de una fecha anterior: se compara con lo que habia antes de ese dia
        const reply = await save(rosa, '01', [{ exercise: press, weights: [90] }]);

        assert.deepEqual(records(reply), [true]);
    });

    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', undefined, {});

        assert.equal(reply.status, 401);
    });
});

// Guarda un entrenamiento de un solo ejercicio con series dadas como [repeticiones, peso]
const saveSets = (user: Json, day: string, exercise: string, sets: [number, number][]) =>
    call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt: `2026-11-${day}T18:00:00.000Z`,
        finishedAt: `2026-11-${day}T19:00:00.000Z`,
        exercises: [{ exercise, sets: sets.map(([reps, weight]) => ({ reps, weight })) }]
    });

describe('isRecord tambien por repeticiones', () => {
    // Su mejor marca de partida: 5 repeticiones a 80 kg
    const withBase = async (name: string) => {
        const user = await createUser(name);

        assert.equal((await saveSets(user, '01', press, [[5, 80]])).status, 201);

        return user;
    };

    it('mas repeticiones con el mismo peso es record', async () => {
        const user = await withBase('Mar');

        assert.deepEqual(records(await saveSets(user, '08', press, [[6, 80]])), [true]);
    });

    it('mas repeticiones con menos peso del que ya habia hecho es record', async () => {
        const user = await withBase('Pau');

        assert.deepEqual(records(await saveSets(user, '08', press, [[10, 70]])), [true]);
    });

    it('menos repeticiones y menos peso no es record', async () => {
        const user = await withBase('Pol');

        assert.deepEqual(records(await saveSets(user, '08', press, [[4, 70]])), [false]);
    });

    it('mas peso con menos repeticiones es record', async () => {
        const user = await withBase('Jan');

        assert.deepEqual(records(await saveSets(user, '08', press, [[3, 90]])), [true]);
    });

    it('igualar peso y repeticiones no es record', async () => {
        const user = await withBase('Noa');

        assert.deepEqual(records(await saveSets(user, '08', press, [[5, 80]])), [false]);
    });

    it('en un entrenamiento, una serie que otra supera en peso y repeticiones no es record', async () => {
        const user = await withBase('Mia');

        assert.deepEqual(records(await saveSets(user, '08', press, [[5, 80], [6, 80]])), [false, true]);
    });

    it('si una serie tiene mas peso y otra mas repeticiones, las dos son record', async () => {
        const user = await withBase('Leo');

        assert.deepEqual(records(await saveSets(user, '08', press, [[3, 90], [8, 70]])), [true, true]);
    });

    it('dos series iguales: solo la primera es record', async () => {
        const user = await withBase('Lola');

        assert.deepEqual(records(await saveSets(user, '08', press, [[6, 80], [6, 80]])), [true, false]);
    });

    it('un ejercicio sin peso (con el propio cuerpo) cuenta por repeticiones', async () => {
        const user = await createUser('Ona');

        assert.deepEqual(records(await saveSets(user, '01', remo, [[8, 0]])), [true]);
        assert.deepEqual(records(await saveSets(user, '08', remo, [[10, 0]])), [true]);
        assert.deepEqual(records(await saveSets(user, '15', remo, [[9, 0]])), [false]);
    });
});
