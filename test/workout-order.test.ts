import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del orden de los ejercicios de una rutina (#225):
// devolver los ejercicios en el orden guardado, guardar un orden nuevo (con PUT o PATCH /order)
// y conservar siempre el último orden guardado sin perder series, repeticiones ni días.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let marta: string;
let otra: string;
let admin: string;
let sentadilla: string;
let press: string;
let curl: string;

const registrar = async (name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });
    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body!.token as string;
};

const exerciseNames = (workout: Json) => (workout.exercises as Json[]).map((item) => item.exercise.name);

before(async () => {
    server = await startTestServer();
    marta = await registrar('Marta', 'marta@example.com');
    otra = await registrar('Otra', 'otra@example.com');
    await registrar('Admin', 'admin@example.com');
    await setUserRole(server.mongoUrl, 'admin@example.com', 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: 'admin@example.com', password: 'seminari7-test' })).body!.token as string;

    sentadilla = await insertRawDocument(server.mongoUrl, 'exercises', { name: 'Sentadilla', category: 'LEGS', isDeleted: false });
    press = await insertRawDocument(server.mongoUrl, 'exercises', { name: 'Press de banca', category: 'CHEST', isDeleted: false });
    curl = await insertRawDocument(server.mongoUrl, 'exercises', { name: 'Curl', category: 'ARMS', isDeleted: false });
});

after(async () => {
    await server?.close();
});

describe('orden de los ejercicios de una rutina', () => {
    let workoutId: string;

    it('devuelve los ejercicios en el orden en que están guardados', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/workouts', marta, {
            name: 'Full body',
            days: ['MONDAY', 'THURSDAY'],
            exercises: [
                { exercise: sentadilla, sets: 4, reps: 10 },
                { exercise: press, sets: 3, reps: 8 },
                { exercise: curl, sets: 3, reps: 12 }
            ]
        });

        assert.equal(created.status, 201, JSON.stringify(created.body));
        workoutId = created.body!.workout._id as string;

        const fetched = await call(server.baseUrl, 'GET', `/users/me/workouts/${workoutId}`, marta);

        assert.equal(fetched.status, 200);
        assert.deepEqual(exerciseNames(fetched.body!.workout), ['Sentadilla', 'Press de banca', 'Curl']);
    });

    it('guarda un orden nuevo con PATCH /order conservando series, repeticiones y días', async () => {
        const reordered = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta, {
            exerciseIds: [curl, sentadilla, press]
        });

        assert.equal(reordered.status, 200, JSON.stringify(reordered.body));
        assert.deepEqual(exerciseNames(reordered.body!.workout), ['Curl', 'Sentadilla', 'Press de banca']);
        assert.deepEqual(reordered.body!.workout.days, ['MONDAY', 'THURSDAY']);
        assert.equal(reordered.body!.workout.exercises[0].sets, 3);
        assert.equal(reordered.body!.workout.exercises[0].reps, 12);
        assert.equal(reordered.body!.workout.exercises[1].sets, 4);
        assert.equal(reordered.body!.workout.exercises[1].reps, 10);
    });

    it('tras reordenar dos veces, al volver a pedir la rutina devuelve el último orden guardado', async () => {
        const second = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta, {
            exerciseIds: [press, curl, sentadilla]
        });

        assert.equal(second.status, 200);

        const fetched = await call(server.baseUrl, 'GET', `/users/me/workouts/${workoutId}`, marta);

        assert.equal(fetched.status, 200);
        assert.deepEqual(exerciseNames(fetched.body!.workout), ['Press de banca', 'Curl', 'Sentadilla']);

        const list = await call(server.baseUrl, 'GET', '/users/me/workouts', marta);
        const fromList = (list.body!.workouts as Json[]).find((w) => w._id === workoutId);

        assert.deepEqual(exerciseNames(fromList), ['Press de banca', 'Curl', 'Sentadilla']);
    });

    it('también conserva el orden al guardar con PUT /users/me/workouts/:workoutId', async () => {
        const updated = await call(server.baseUrl, 'PUT', `/users/me/workouts/${workoutId}`, marta, {
            name: 'Full body',
            days: ['MONDAY', 'THURSDAY'],
            exercises: [
                { exercise: sentadilla, sets: 4, reps: 10 },
                { exercise: curl, sets: 3, reps: 12 },
                { exercise: press, sets: 3, reps: 8 }
            ]
        });

        assert.equal(updated.status, 200);

        const fetched = await call(server.baseUrl, 'GET', `/users/me/workouts/${workoutId}`, marta);

        assert.deepEqual(exerciseNames(fetched.body!.workout), ['Sentadilla', 'Curl', 'Press de banca']);
    });

    it('una lista que no coincide con los ejercicios de la rutina o sin body responde 422', async () => {
        const missingOne = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta, {
            exerciseIds: [sentadilla, press]
        });
        const foreign = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta, {
            exerciseIds: [sentadilla, press, '6ab2d1ad9ada2730451295a7']
        });
        const duplicate = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta, {
            exerciseIds: [sentadilla, sentadilla, press]
        });
        const noBody = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, marta);

        assert.equal(missingOne.status, 422);
        assert.equal(foreign.status, 422);
        assert.equal(duplicate.status, 422);
        assert.equal(noBody.status, 422);
    });

    it('la rutina de otra persona o inexistente responde 404, id mal formado 400, sin sesión 401 y ADMIN 403', async () => {
        const byOther = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, otra, {
            exerciseIds: [curl, press, sentadilla]
        });
        const notFound = await call(server.baseUrl, 'PATCH', '/users/me/workouts/6ab2d1ad9ada2730451295ff/order', marta, {
            exerciseIds: [curl, press, sentadilla]
        });
        const badId = await call(server.baseUrl, 'PATCH', '/users/me/workouts/no-es-id/order', marta, {
            exerciseIds: [curl, press, sentadilla]
        });
        const noAuth = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, undefined, {
            exerciseIds: [curl, press, sentadilla]
        });
        const asAdmin = await call(server.baseUrl, 'PATCH', `/users/me/workouts/${workoutId}/order`, admin, {
            exerciseIds: [curl, press, sentadilla]
        });

        assert.equal(byOther.status, 404);
        assert.equal(notFound.status, 404);
        assert.equal(badId.status, 400);
        assert.equal(noAuth.status, 401);
        assert.equal(asAdmin.status, 403);
    });
});
