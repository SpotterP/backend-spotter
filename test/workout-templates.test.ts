import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las plantillas de rutina por HTTP: listarlas, copiarlas a las rutinas propias y los errores.
// Las plantillas no tienen ruta para crearlas (las carga el seed), asi que aqui se insertan por detras.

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
let admin: Json;
let sentadilla: string;
let pressBanca: string;
let remo: string;
let fullBody: string;
let empuje: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

const template = (name: string, description: string, items: [string, number, number][], extra: Json = {}) =>
    insertRawDocument(server.mongoUrl, 'workouttemplates', {
        name,
        description,
        exercises: items.map(([exercise, sets, reps]) => ({ exercise: new mongoose.Types.ObjectId(exercise), sets, reps })),
        isDeleted: false,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...extra
    });

const myWorkouts = async (user: Json) => (await call(server.baseUrl, 'GET', '/users/me/workouts', user.token)).body.workouts as Json[];

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const crear = async (name: string, category: string) => {
        const reply = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name, category });
        assert.equal(reply.status, 201);
        return reply.body.exercise._id as string;
    };

    sentadilla = await crear('Sentadilla', 'LEGS');
    pressBanca = await crear('Press banca', 'CHEST');
    remo = await crear('Remo', 'BACK');

    // Dos plantillas activas, a proposito en orden alfabetico inverso, y una borrada
    empuje = await template('Empuje', 'Pecho y hombro', [[pressBanca, 4, 10]]);
    fullBody = await template('Full body', 'Todo el cuerpo', [[sentadilla, 3, 10], [pressBanca, 3, 8], [remo, 3, 12]]);
    await template('Borrada', 'No debe salir', [[remo, 3, 10]], { isDeleted: true, deletedAt: new Date() });
});

after(async () => {
    await server.close();
});

describe('GET /workout-templates', () => {
    it('lista las plantillas activas por nombre, con sus ejercicios completos y en orden', async () => {
        const reply = await call(server.baseUrl, 'GET', '/workout-templates', ana.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.templates.map((t: Json) => t.name), ['Empuje', 'Full body']);

        const full = reply.body.templates[1];
        assert.equal(full.description, 'Todo el cuerpo');
        assert.deepEqual(full.exercises.map((e: Json) => [e.exercise.name, e.exercise.category, e.sets, e.reps]), [
            ['Sentadilla', 'LEGS', 3, 10],
            ['Press banca', 'CHEST', 3, 8],
            ['Remo', 'BACK', 3, 12]
        ]);
    });

    it('un ADMIN tambien las puede ver', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/workout-templates', admin.token)).status, 200);
    });

    it('sin token responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/workout-templates')).status, 401);
    });
});

describe('POST /workout-templates/:templateId/copy', () => {
    it('crea una rutina nueva que es suya, con los mismos ejercicios, series y repeticiones, y sin dias', async () => {
        const reply = await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`, ana.token);

        assert.equal(reply.status, 201);

        const workout = reply.body.workout;
        assert.equal(workout.name, 'Full body');
        assert.equal(workout.description, 'Todo el cuerpo');
        assert.deepEqual(workout.days, []);
        assert.deepEqual(workout.exercises.map((e: Json) => [e.exercise._id, e.sets, e.reps]), [
            [sentadilla, 3, 10],
            [pressBanca, 3, 8],
            [remo, 3, 12]
        ]);

        // Es suya: sale en sus rutinas y no en las de otra persona
        assert.ok((await myWorkouts(ana)).some((w) => w._id === workout._id));
        assert.equal((await myWorkouts(carla)).length, 0);
    });

    it('si ya tiene una rutina con ese nombre, la copia se llama "Full body (2)", luego "(3)", sin error', async () => {
        const second = await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`, ana.token);
        const third = await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`, ana.token);

        assert.equal(second.status, 201);
        assert.equal(second.body.workout.name, 'Full body (2)');
        assert.equal(third.status, 201);
        assert.equal(third.body.workout.name, 'Full body (3)');
    });

    it('el nombre de otra persona no cuenta: Carla la copia con el nombre normal', async () => {
        const reply = await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`, carla.token);

        assert.equal(reply.body.workout.name, 'Full body');
    });

    it('una rutina suya con ese nombre, creada a mano, tambien cuenta', async () => {
        const diego = await createUser('Diego');
        await call(server.baseUrl, 'POST', '/users/me/workouts', diego.token, { name: 'Empuje' });

        const reply = await call(server.baseUrl, 'POST', `/workout-templates/${empuje}/copy`, diego.token);

        assert.equal(reply.body.workout.name, 'Empuje (2)');
    });

    it('si borra la rutina, el nombre queda libre y la siguiente copia vuelve a llamarse como la plantilla', async () => {
        const eva = await createUser('Eva');
        const first = await call(server.baseUrl, 'POST', `/workout-templates/${empuje}/copy`, eva.token);
        assert.equal((await call(server.baseUrl, 'DELETE', `/users/me/workouts/${first.body.workout._id}`, eva.token)).status, 204);

        const again = await call(server.baseUrl, 'POST', `/workout-templates/${empuje}/copy`, eva.token);

        assert.equal(again.body.workout.name, 'Empuje');
    });

    it('la copia es independiente: editarla no toca la plantilla', async () => {
        const copy = (await call(server.baseUrl, 'POST', `/workout-templates/${empuje}/copy`, carla.token)).body.workout;

        const edited = await call(server.baseUrl, 'PUT', `/users/me/workouts/${copy._id}`, carla.token, {
            name: 'Mi empuje',
            description: 'Cambiada',
            exercises: [{ exercise: remo, sets: 1, reps: 1 }]
        });
        assert.equal(edited.status, 200);

        const list = (await call(server.baseUrl, 'GET', '/workout-templates', ana.token)).body.templates as Json[];
        const original = list.find((t) => t.name === 'Empuje')!;

        assert.equal(original.description, 'Pecho y hombro');
        assert.deepEqual(original.exercises.map((e: Json) => [e.exercise.name, e.sets, e.reps]), [['Press banca', 4, 10]]);
    });

    it('un ejercicio que ya no esta en el catalogo se salta, en la lista y en la copia', async () => {
        const quitado = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Ejercicio quitado', category: 'CORE' });
        const exerciseId = quitado.body.exercise._id as string;
        const plantilla = await template('Con un ejercicio quitado', 'Prueba', [[sentadilla, 3, 10], [exerciseId, 3, 10]]);
        assert.equal((await call(server.baseUrl, 'DELETE', `/exercises/${exerciseId}`, admin.token)).status, 204);

        const list = (await call(server.baseUrl, 'GET', '/workout-templates', ana.token)).body.templates as Json[];
        assert.equal(list.find((t) => t.name === 'Con un ejercicio quitado')!.exercises.length, 1);

        const reply = await call(server.baseUrl, 'POST', `/workout-templates/${plantilla}/copy`, ana.token);
        assert.equal(reply.status, 201);
        assert.deepEqual(reply.body.workout.exercises.map((e: Json) => e.exercise.name), ['Sentadilla']);
    });

    it('una plantilla que no existe responde 404', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/workout-templates/6ab2d1ad9ada2730451295a7/copy', ana.token)).status, 404);
    });

    it('una plantilla borrada responde 404', async () => {
        const borrada = (await call(server.baseUrl, 'GET', '/workout-templates', ana.token)).body.templates.find((t: Json) => t.name === 'Borrada');

        assert.equal(borrada, undefined);
        const id = await template('Otra borrada', 'No debe copiarse', [[remo, 3, 10]], { isDeleted: true, deletedAt: new Date() });
        assert.equal((await call(server.baseUrl, 'POST', `/workout-templates/${id}/copy`, ana.token)).status, 404);
    });

    it('un id mal formado responde 400', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/workout-templates/no-es-un-id/copy', ana.token)).status, 400);
    });

    it('sin token responde 401 y un ADMIN 403: copiar es cosa de un USER, porque la rutina nueva es suya', async () => {
        assert.equal((await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`)).status, 401);
        assert.equal((await call(server.baseUrl, 'POST', `/workout-templates/${fullBody}/copy`, admin.token)).status, 403);
    });
});
