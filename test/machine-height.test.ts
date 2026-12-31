import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la altura de la maquina en un entrenamiento (issue #226): Ali deja las maquinas a una altura
// y quiere anotar a cual la dejo para encontrarla igual la proxima vez. Lo que se mira es lo que vera
// la app: la altura que se envia al guardar el entrenamiento vuelve al consultarlo.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const stamp = Date.now();
const COLLECTION = 'workoutsessions';

let server: TestServer;
let marta: string;
let prensa: string;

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

// Un entrenamiento mínimo con los ejercicios que se le pasen
const session = (exercises: Json[]) =>
    call('POST', '/users/me/sessions', marta, {
        startedAt: '2026-12-01T18:00:00.000Z',
        finishedAt: '2026-12-01T19:00:00.000Z',
        exercises
    });

const sets = [{ reps: 10, weight: 40 }];

before(async () => {
    server = await startTestServer();

    for (const name of ['marta', 'jefe']) {
        await call('POST', '/auth/register', undefined, { name, email: `${name}.${stamp}@example.com`, password: PASSWORD });
    }
    await setUserRole(server.mongoUrl, `jefe.${stamp}@example.com`, 'ADMIN');

    marta = await login(`marta.${stamp}@example.com`);
    const admin = await login(`jefe.${stamp}@example.com`);

    prensa = (await call('POST', '/exercises', admin, { name: 'Prensa de piernas', category: 'LEGS' })).body.exercise._id as string;
});

after(async () => {
    await server.close();
});

describe('altura de la maquina en un entrenamiento', () => {
    it('guarda la altura que se apunta con el ejercicio y la devuelve al consultar el entrenamiento', async () => {
        const created = await session([{ exercise: prensa, height: 7, sets }]);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.session.exercises[0].height, 7, 'la respuesta no trae la altura guardada');

        const read = await call('GET', `/users/me/sessions/${created.body.session._id}`, marta);

        assert.equal(read.status, 200, JSON.stringify(read.body));
        assert.equal(read.body.session.exercises[0].height, 7, 'la altura se pierde al volver a consultar el entrenamiento');
    });

    it('la altura sale también en el listado de entrenamientos', async () => {
        const listed = await call('GET', '/users/me/sessions', marta);

        assert.equal(listed.status, 200, JSON.stringify(listed.body));

        const withHeight = listed.body.sessions.filter((s: Json) => s.exercises.some((e: Json) => e.height === 7));

        assert.equal(withHeight.length, 1, 'la altura no sale en la lista');
    });

    it('cada ejercicio del entrenamiento lleva su propia altura', async () => {
        const created = await session([{ exercise: prensa, height: 3, sets }, { exercise: prensa, height: 5, sets }]);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.deepEqual(created.body.session.exercises.map((e: Json) => e.height), [3, 5]);
    });

    it('el cero es una altura valida (la maquina se dejo abajo del todo)', async () => {
        const created = await session([{ exercise: prensa, height: 0, sets }]);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.session.exercises[0].height, 0);
    });

    it('se admite media altura (una maquina con pasos de medio punto)', async () => {
        const created = await session([{ exercise: prensa, height: 7.5, sets }]);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.session.exercises[0].height, 7.5);
    });

    it('un entrenamiento sin altura se sigue guardando igual, sin el campo', async () => {
        const created = await session([{ exercise: prensa, sets }]);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.session.exercises[0].height, undefined, 'sin altura no debe inventarse una');
    });

    it('una altura imposible responde 422 con un mensaje y no guarda el entrenamiento', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION);

        for (const height of [-1, 501, 'alto', null, true]) {
            const reply = await session([{ exercise: prensa, height, sets }]);

            assert.equal(reply.status, 422, `la altura ${JSON.stringify(height)} debería responder 422: ${JSON.stringify(reply.body)}`);
            assert.equal(typeof reply.body?.message, 'string', 'responde 422 sin decir por qué');
        }

        const after = await countRawDocuments(server.mongoUrl, COLLECTION);

        assert.equal(after, before, 'un entrenamiento rechazado no debe guardarse');
    });

    it('sin sesión responde 401', async () => {
        const reply = await call('POST', '/users/me/sessions', undefined, { startedAt: '2026-12-01T18:00:00.000Z', finishedAt: '2026-12-01T19:00:00.000Z', exercises: [{ exercise: prensa, height: 7, sets }] });

        assert.equal(reply.status, 401);
    });
});
