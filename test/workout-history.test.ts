import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del historial de una rutina (GET /users/me/workouts/:workoutId/history) por HTTP.
// Se comprueba el orden (del mas nuevo al mas antiguo), la lista vacia y los errores de la ruta.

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
let carla: Json;
let sentadilla: string;
let rutinaPierna: string;
let rutinaVacia: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento. "dia" es el dia de noviembre de 2026
const train = async (user: Json, dia: number, workout: string | undefined, weight: number) => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        ...(workout ? { workout } : {}),
        startedAt: `2026-11-${String(dia).padStart(2, '0')}T18:00:00.000Z`,
        finishedAt: `2026-11-${String(dia).padStart(2, '0')}T19:00:00.000Z`,
        exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight }] }]
    });

    assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
};

const history = (user: Json, workoutId: string) => call(server.baseUrl, 'GET', `/users/me/workouts/${workoutId}/history`, user.token);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const ejercicio = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' });
    assert.equal(ejercicio.status, 201);
    sentadilla = ejercicio.body.exercise._id;

    const pierna = await call(server.baseUrl, 'POST', '/users/me/workouts', ana.token, { name: 'Pierna' });
    assert.equal(pierna.status, 201);
    rutinaPierna = pierna.body.workout._id;

    const vacia = await call(server.baseUrl, 'POST', '/users/me/workouts', ana.token, { name: 'Espalda' });
    assert.equal(vacia.status, 201);
    rutinaVacia = vacia.body.workout._id;
});

after(async () => {
    await server.close();
});

describe('historial de una rutina', () => {
    it('una rutina que nunca ha hecho responde 200 con la lista vacia', async () => {
        const reply = await history(ana, rutinaVacia);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.sessions, []);
    });

    it('devuelve los entrenamientos de esa rutina del mas nuevo al mas antiguo, con fecha y series', async () => {
        // Se guardan fuera de orden a proposito, y uno sin rutina que no tiene que salir
        await train(ana, 10, rutinaPierna, 60);
        await train(ana, 20, rutinaPierna, 80);
        await train(ana, 15, rutinaPierna, 70);
        await train(ana, 18, undefined, 100);

        const reply = await history(ana, rutinaPierna);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.sessions.length, 3);
        assert.deepEqual(reply.body.sessions.map((s: Json) => s.exercises[0].sets[0].weight), [80, 70, 60]);
        assert.ok(reply.body.sessions[0].startedAt.startsWith('2026-11-20'));
        assert.equal(reply.body.sessions[0].exercises[0].sets[0].reps, 10);
        assert.equal(reply.body.sessions[0].exercises[0].exercise.name, 'Sentadilla');
    });

    it('la rutina de otro usuario responde 404', async () => {
        const reply = await history(carla, rutinaPierna);

        assert.equal(reply.status, 404);
    });

    it('una rutina que no existe responde 404 y un id mal escrito 400', async () => {
        assert.equal((await history(ana, '6ab2d1ad9ada2730451295a7')).status, 404);
        assert.equal((await history(ana, 'no-es-un-id')).status, 400);
    });

    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', `/users/me/workouts/${rutinaPierna}/history`);

        assert.equal(reply.status, 401);
    });
});
