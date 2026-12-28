import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { startTestServer, TestServer } from './helper/server';

// Tests de ver y copiar las rutinas de una amiga, por HTTP contra la API de verdad

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';

let server: TestServer;
let marta: Json;
let laura: Json;
let ana: Json;
let squat: string;
let lunge: string;
let leg: Json;

const call = async (method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data: any = (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : null;

    return { status: response.status, body: data };
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.copia@example.com`;

    const registered = await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD });
    const { body } = await call('POST', '/auth/login', undefined, { email, password: PASSWORD });

    return { ...body, id: registered.body.user._id, email } as Json;
};

const befriend = async (from: Json, to: Json) => {
    await call('POST', '/users/me/friends', from.token, { email: to.email });

    const { body } = await call('GET', '/users/me/friends', to.token);

    assert.equal((await call('POST', `/users/me/friends/${body.requests[0]._id}/accept`, to.token)).status, 200);
};

const createExercise = async (token: string, name: string) => {
    const reply = await call('POST', '/users/me/exercises', token, { name, category: 'LEGS' });

    assert.equal(reply.status, 201, JSON.stringify(reply.body));

    return reply.body.exercise._id as string;
};

const createWorkout = async (token: string, data: Json) => {
    const reply = await call('POST', '/users/me/workouts', token, data);

    assert.equal(reply.status, 201, JSON.stringify(reply.body));

    return reply.body.workout as Json;
};

const workoutsOf = (friend: Json) => `/users/me/friends/${friend.id}/workouts`;
const copyOf = (friend: Json, workoutId: string) => `${workoutsOf(friend)}/${workoutId}/copy`;

// Lo que importa de los ejercicios de una rutina, para comparar original y copia
const summary = (workout: Json) =>
    workout.exercises.map((item: Json) => ({ name: item.exercise.name, sets: item.sets, reps: item.reps, supersetGroup: item.supersetGroup }));

const EXPECTED = [
    { name: 'Sentadilla de Laura', sets: 4, reps: 10, supersetGroup: 1 },
    { name: 'Zancada de Laura', sets: 3, reps: 12, supersetGroup: 1 }
];

before(async () => {
    server = await startTestServer();
    marta = await createUser('Marta');
    laura = await createUser('Laura');
    ana = await createUser('Ana');
    await befriend(marta, laura);

    // Ejercicios propios de Laura: son privados, asi que la copia tiene que seguir sirviendo a Marta
    squat = await createExercise(laura.token, 'Sentadilla de Laura');
    lunge = await createExercise(laura.token, 'Zancada de Laura');
    leg = await createWorkout(laura.token, {
        name: 'Pierna',
        description: 'Dia de pierna',
        days: ['MONDAY'],
        exercises: [
            { exercise: squat, sets: 4, reps: 10, supersetGroup: 1 },
            { exercise: lunge, sets: 3, reps: 12, supersetGroup: 1 }
        ]
    });
});

after(async () => {
    await server?.close();
});

describe('Rutinas de una amiga', () => {
    it('veo su rutina Pierna con sus ejercicios', async () => {
        const reply = await call('GET', workoutsOf(laura), marta.token);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.friend.name, 'Laura');
        assert.equal(reply.body.workouts.length, 1);
        assert.equal(reply.body.workouts[0].name, 'Pierna');
        assert.equal(reply.body.workouts[0].owner, undefined);
        assert.deepEqual(summary(reply.body.workouts[0]), EXPECTED);
    });

    it('al copiarla tengo una rutina mía con los mismos ejercicios y sin días; si repito, se llama "Pierna (2)"', async () => {
        const first = await call('POST', copyOf(laura, leg._id), marta.token);

        assert.equal(first.status, 201, JSON.stringify(first.body));
        assert.notEqual(first.body.workout._id, leg._id);
        assert.equal(first.body.workout.owner, marta.id);
        assert.equal(first.body.workout.name, 'Pierna');
        assert.equal(first.body.workout.description, 'Dia de pierna');
        assert.deepEqual(first.body.workout.days, []);
        assert.deepEqual(summary(first.body.workout), EXPECTED);

        const second = await call('POST', copyOf(laura, leg._id), marta.token);

        assert.equal(second.status, 201, JSON.stringify(second.body));
        assert.equal(second.body.workout.name, 'Pierna (2)');
    });

    it('la copia es mía: puedo editarla con sus ejercicios aunque los creara mi amiga', async () => {
        const { body } = await call('GET', '/users/me/workouts', marta.token);
        const copy = body.workouts.find((workout: Json) => workout.name === 'Pierna');
        const exercises = copy.exercises.map((item: Json) => ({ exercise: item.exercise._id, sets: 5, reps: 5 }));

        const reply = await call('PUT', `/users/me/workouts/${copy._id}`, marta.token, { name: 'Mi pierna', exercises });

        assert.equal(reply.status, 200, JSON.stringify(reply.body));

        // Y copiar dos veces no duplica mis ejercicios
        const mine = await call('GET', '/users/me/exercises', marta.token);

        assert.equal(mine.body.exercises.length, 2);
    });

    it('cambiar o borrar la original no modifica la copia', async () => {
        const copy = (await call('POST', copyOf(laura, leg._id), marta.token)).body.workout;

        const changed = await call('PUT', `/users/me/workouts/${leg._id}`, laura.token, { name: 'Otra', exercises: [] });
        assert.equal(changed.status, 200, JSON.stringify(changed.body));
        assert.equal((await call('DELETE', `/users/me/workouts/${leg._id}`, laura.token)).status, 204);

        const reply = await call('GET', `/users/me/workouts/${copy._id}`, marta.token);

        assert.equal(reply.body.workout.name, copy.name);
        assert.deepEqual(summary(reply.body.workout), EXPECTED);

        // La borrada ya no sale ni se puede copiar
        assert.deepEqual((await call('GET', workoutsOf(laura), marta.token)).body.workouts, []);
        assert.equal((await call('POST', copyOf(laura, leg._id), marta.token)).status, 404);
    });

    it('de alguien que no es mi amiga no veo ni copio nada (404)', async () => {
        const workout = await createWorkout(ana.token, { name: 'Espalda' });

        assert.equal((await call('GET', workoutsOf(ana), marta.token)).status, 404);
        assert.equal((await call('POST', copyOf(ana, workout._id), marta.token)).status, 404);
    });

    it('no copio a través de una amiga una rutina que no es suya o no existe (404)', async () => {
        const workout = await createWorkout(ana.token, { name: 'Pecho' });

        assert.equal((await call('POST', copyOf(laura, workout._id), marta.token)).status, 404);
        assert.equal((await call('POST', copyOf(laura, new mongoose.Types.ObjectId().toString()), marta.token)).status, 404);
    });

    it('sin iniciar sesión, 401', async () => {
        assert.equal((await call('GET', workoutsOf(laura))).status, 401);
        assert.equal((await call('POST', copyOf(laura, leg._id))).status, 401);
    });
});
