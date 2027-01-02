import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { countRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la importación de datos (POST /users/me/import), por HTTP contra la API de verdad.
// Lo que se comprueba: que las rutinas del archivo queden en la cuenta del que importa, que un nombre
// repetido se renombre sin tocar la rutina que ya tenía, que lo que el archivo diga de otro dueño se ignore
// y que un archivo que no vale responda 422 sin importar nada.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
    text: string;
}

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: unknown): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    let parsed: any = null;

    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = null;
    }

    return { status: response.status, body: parsed, text };
};

const PASSWORD = 'seminari7-test';
const ROUTE = '/users/me/import';

let server: TestServer;
let admin: Json;
let exerciseId: string;

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// El archivo que bajó de /users/me/export: la rutina Pierna con un ejercicio del catálogo
const exportFile = (extra: Json = {}) => ({
    profile: { _id: '6ab2d1ad9ada2730451295a7', name: 'Otro', email: 'otro@example.com', role: 'ADMIN' },
    routines: [
        {
            _id: '6ab2d1ad9ada2730451295a8',
            owner: '6ab2d1ad9ada2730451295a7',
            name: 'Pierna',
            description: 'Día de pierna',
            days: ['MONDAY'],
            exercises: [{ exercise: exerciseId, sets: 4, reps: 10 }],
            isDeleted: false
        }
    ],
    sessions: [],
    bodyWeights: [],
    ...extra
});

before(async () => {
    server = await startTestServer();

    // El catálogo de un entorno de test empieza vacío: un ADMIN crea el ejercicio que usan las rutinas
    admin = await createUser('Admin');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    const exercise = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS', met: 5 });

    assert.equal(exercise.status, 201, `no se pudo crear el ejercicio: ${JSON.stringify(exercise.body)}`);

    exerciseId = exercise.body.exercise._id;
});

after(async () => {
    await server.close();
});

// Un entrenamiento y un peso como salen del export: el ejercicio va con su nombre y el peso con su día
const sessionAndWeight = () => ({
    sessions: [
        {
            _id: '6ab2d1ad9ada2730451295b1',
            user: '6ab2d1ad9ada2730451295a7',
            workout: '6ab2d1ad9ada2730451295a8',
            startedAt: '2026-11-20T18:00:00.000Z',
            finishedAt: '2026-11-20T19:00:00.000Z',
            note: 'Buen día',
            rating: 4,
            exercises: [{ exercise: { _id: exerciseId, name: 'Sentadilla' }, sets: [{ reps: 10, weight: 60, rpe: 8, note: 'Me costó estabilizarme' }] }]
        }
    ],
    bodyWeights: [{ _id: '6ab2d1ad9ada2730451295b2', owner: '6ab2d1ad9ada2730451295a7', weightKg: 79.5, date: '2026-11-20', isDeleted: false }]
});

describe('POST /users/me/import (entrenamientos y pesos)', () => {
    it('importa el entrenamiento y el peso junto a la rutina y los cuenta', async () => {
        const marta = await createUser('MartaFull');

        const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, exportFile(sessionAndWeight()));

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);
        assert.deepEqual(reply.body, { routines: 1, sessions: 1, bodyWeights: 1, bodyMeasurements: 0 });

        const weights = await call(server.baseUrl, 'GET', '/users/me/body-weights', marta.token);

        assert.ok(weights.text.includes('79.5'), `pesos: ${weights.text}`);

        const history = await call(server.baseUrl, 'GET', '/users/me/sessions', marta.token);

        assert.equal(history.status, 200, `historial: ${history.text}`);
        assert.ok(history.text.includes('Buen día'), `entrenamientos: ${history.text}`);
        assert.equal(history.body.sessions[0].exercises[0].sets[0].rpe, 8);
        assert.equal(history.body.sessions[0].exercises[0].sets[0].note, 'Me costó estabilizarme');
    });

    it('el entrenamiento importado se queda con la altura de la maquina', async () => {
        const ali = await createUser('AliAltura');

        const file = exportFile();

        file.sessions = [
            {
                _id: '6ab2d1ad9ada2730451295c1',
                user: '6ab2d1ad9ada2730451295a7',
                startedAt: '2026-11-22T18:00:00.000Z',
                finishedAt: '2026-11-22T19:00:00.000Z',
                exercises: [{ exercise: { _id: exerciseId, name: 'Sentadilla' }, height: 7, sets: [{ reps: 10, weight: 60 }] }]
            }
        ];

        const reply = await call(server.baseUrl, 'POST', ROUTE, ali.token, file);

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);

        const history = await call(server.baseUrl, 'GET', '/users/me/sessions', ali.token);

        assert.equal(history.status, 200, `historial: ${history.text}`);
        assert.equal(history.body.sessions[0].exercises[0].height, 7, 'la altura de la maquina se pierde al importar');
    });

    it('importar el mismo archivo otra vez no repite entrenamientos ni pesos', async () => {
        const pepe = await createUser('PepeDup');

        await call(server.baseUrl, 'POST', ROUTE, pepe.token, exportFile(sessionAndWeight()));

        const again = await call(server.baseUrl, 'POST', ROUTE, pepe.token, exportFile(sessionAndWeight()));

        assert.equal(again.status, 200, `la segunda importación falló: ${again.text}`);
        assert.equal(again.body.sessions, 0);
        assert.equal(again.body.bodyWeights, 0);

        const weights = await call(server.baseUrl, 'GET', '/users/me/body-weights', pepe.token);
        const history = await call(server.baseUrl, 'GET', '/users/me/sessions', pepe.token);

        assert.equal((weights.text.match(/79\.5/g) ?? []).length, 1, `pesos repetidos: ${weights.text}`);
        assert.equal((history.text.match(/Buen día/g) ?? []).length, 1, `entrenamientos repetidos: ${history.text}`);
    });

    it('un ejercicio inexistente en un entrenamiento da 422 y no importa nada, ni las rutinas', async () => {
        const ines = await createUser('InesBad');

        const extra = sessionAndWeight();

        extra.sessions[0].exercises[0].exercise._id = '6ab2d1ad9ada2730451295ff';

        const reply = await call(server.baseUrl, 'POST', ROUTE, ines.token, exportFile(extra));

        assert.equal(reply.status, 422, `debería dar 422: ${reply.text}`);

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', ines.token);
        const weights = await call(server.baseUrl, 'GET', '/users/me/body-weights', ines.token);

        assert.equal((mine.body.workouts ?? mine.body).length, 0, `se importó una rutina: ${mine.text}`);
        assert.ok(!weights.text.includes('79.5'), `se importó un peso: ${weights.text}`);
    });
});

describe('POST /users/me/import (rutinas)', () => {
    it('guarda la rutina del archivo en la cuenta y cuenta cuántas importó', async () => {
        const marta = await createUser('Marta');

        const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, exportFile());

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);
        assert.equal(reply.body.routines, 1, `contadores: ${reply.text}`);
        assert.equal(reply.body.sessions, 0);
        assert.equal(reply.body.bodyWeights, 0);

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', marta.token);

        assert.equal(mine.status, 200, `no se pudieron leer sus rutinas: ${mine.text}`);

        const routines = mine.body.workouts ?? mine.body;

        assert.equal(routines.length, 1, `rutinas: ${mine.text}`);
        assert.equal(routines[0].name, 'Pierna');
        assert.equal(routines[0].exercises.length, 1);
    });

    it('una rutina con un nombre que ya tiene se llama "Pierna (2)" y la suya no cambia', async () => {
        const pablo = await createUser('Pablo');

        const own = await call(server.baseUrl, 'POST', '/users/me/workouts', pablo.token, { name: 'Pierna', description: 'La mía' });

        assert.equal(own.status, 201, `no se pudo crear su rutina: ${own.text}`);

        const reply = await call(server.baseUrl, 'POST', ROUTE, pablo.token, exportFile());

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);
        assert.equal(reply.body.routines, 1);

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', pablo.token);
        const routines: Json[] = mine.body.workouts ?? mine.body;
        const names = routines.map((routine) => routine.name).sort();

        assert.deepEqual(names, ['Pierna', 'Pierna (2)']);
        assert.equal(routines.find((routine) => routine.name === 'Pierna')?.description, 'La mía', 'la rutina suya cambió');
    });

    it('todo se guarda a su nombre: el perfil, el id y el dueño del archivo se ignoran', async () => {
        const lucia = await createUser('Lucia');

        const reply = await call(server.baseUrl, 'POST', ROUTE, lucia.token, exportFile());

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);

        const me = await call(server.baseUrl, 'GET', '/users/me', lucia.token);

        assert.equal(me.body.user.name, 'Lucia');
        assert.equal(me.body.user.email, lucia.user.email);
        assert.equal(me.body.user.role, 'USER');

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', lucia.token);
        const routines: Json[] = mine.body.workouts ?? mine.body;

        assert.equal(routines.length, 1);
        assert.notEqual(routines[0]._id, '6ab2d1ad9ada2730451295a8', 'conservó el id del archivo');
        assert.ok(!mine.text.includes('6ab2d1ad9ada2730451295a7'), 'quedó el dueño del archivo');
    });

    it('un archivo que no es de Spotter responde 422 y no importa nada', async () => {
        const nuria = await createUser('Nuria');

        const reply = await call(server.baseUrl, 'POST', ROUTE, nuria.token, { hola: 'mundo' });

        assert.equal(reply.status, 422, `debería dar 422: ${reply.text}`);
        assert.ok(reply.body?.message, 'el 422 no dice el motivo');
    });

    it('un ejercicio que no existe responde 422 y no importa ninguna rutina', async () => {
        const raul = await createUser('Raul');

        const file = exportFile();

        file.routines.push({ ...file.routines[0], name: 'Brazo', exercises: [{ exercise: '6ab2d1ad9ada2730451295ff', sets: 3, reps: 8 }] });

        const reply = await call(server.baseUrl, 'POST', ROUTE, raul.token, file);

        assert.equal(reply.status, 422, `debería dar 422: ${reply.text}`);
        assert.ok(reply.body?.message, 'el 422 no dice el motivo');

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', raul.token);
        const routines: Json[] = mine.body.workouts ?? mine.body;

        assert.equal(routines.length, 0, `se importó algo: ${mine.text}`);
    });

    it('un nombre con espacios que choca con el suyo se renombra y no deja nada a medias', async () => {
        const espacio = await createUser('Espacio');

        await call(server.baseUrl, 'POST', '/users/me/workouts', espacio.token, { name: 'Pierna' });

        const reply = await call(server.baseUrl, 'POST', ROUTE, espacio.token, { routines: [{ name: 'Brazo' }, { name: 'Pierna ' }] });

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', espacio.token);
        const names = (mine.body.workouts ?? mine.body).map((routine: Json) => routine.name).sort();

        assert.deepEqual(names, ['Brazo', 'Pierna', 'Pierna (2)']);
    });

    it('dos rutinas con el mismo nombre en el archivo salen numeradas', async () => {
        const doble = await createUser('Doble');

        const reply = await call(server.baseUrl, 'POST', ROUTE, doble.token, { routines: [{ name: 'Pierna' }, { name: 'Pierna' }] });

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);

        const mine = await call(server.baseUrl, 'GET', '/users/me/workouts', doble.token);
        const names = (mine.body.workouts ?? mine.body).map((routine: Json) => routine.name).sort();

        assert.deepEqual(names, ['Pierna', 'Pierna (2)']);
    });

    it('el archivo real de GET /users/me/export se importa en otra cuenta', async () => {
        const ana = await createUser('AnaExp');
        const marta = await createUser('MartaExp');

        await call(server.baseUrl, 'POST', '/users/me/workouts', ana.token, { name: 'Pierna', exercises: [{ exercise: exerciseId, sets: 4, reps: 10 }] });

        const exported = await call(server.baseUrl, 'GET', '/users/me/export', ana.token);
        const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, exported.body);

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);
        assert.deepEqual(reply.body, { routines: 1, sessions: 0, bodyWeights: 0, bodyMeasurements: 0 });

        const me = await call(server.baseUrl, 'GET', '/users/me', marta.token);

        assert.equal(me.body.user.name, 'MartaExp');
    });

    it('un archivo con fotos de progreso se importa igual y las fotos no se importan', async () => {
        const sara = await createUser('SaraFotos');
        const progressPhotos = [{ _id: '6ab3f2fe9c500204a7d5f0a1', date: '2026-11-15', contentType: 'image/png', createdAt: '2026-11-15T10:00:00.000Z' }];

        const reply = await call(server.baseUrl, 'POST', ROUTE, sara.token, exportFile({ progressPhotos }));

        assert.equal(reply.status, 200, `la importación falló: ${reply.text}`);
        assert.deepEqual(reply.body, { routines: 1, sessions: 0, bodyWeights: 0, bodyMeasurements: 0 });
        assert.equal(await countRawDocuments(server.mongoUrl, 'progressphotos', { owner: new mongoose.Types.ObjectId(sara.user._id) }), 0, 'se importó una foto de progreso');
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, undefined, exportFile());

        assert.equal(reply.status, 401, `debería dar 401: ${reply.text}`);
    });
});
