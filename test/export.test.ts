import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del export de datos del propio usuario (/users/me/export), por HTTP contra la API de verdad.
// Lo que se comprueba: que el archivo traiga perfil, rutinas, entrenamientos y pesos con su nombre de
// archivo, que solo traiga lo del que pide y nunca la contraseña ni los tokens, y que un formato que no
// existe responda 422.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
    text: string;
    disposition: string | null;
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

    let parsed: any = null;

    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = null;
    }

    return { status: response.status, body: parsed, text, disposition: response.headers.get('content-disposition') };
};

const PASSWORD = 'seminari7-test';
const ROUTE = '/users/me/export';

let server: TestServer;
let ana: Json; // USER, el que exporta
let carla: Json; // USER, la otra, para comprobar que no se mezclan

// Las fotos de progreso: dos de Ana (una vieja y una nueva) y una de Carla
const PHOTO_OLD = '6ab3f2fe9c500204a7d5f001';
const PHOTO_NEW = '6ab3f2fe9c500204a7d5f002';
const PHOTO_CARLA = '6ab3f2fe9c500204a7d5f003';

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Apunta un entrenamiento terminado por la puerta de atrás: crear uno por HTTP necesita un ejercicio
// del catálogo, y el catálogo de un entorno de test está vacío
const insertSession = async (session: Json, exerciseName: string) => {
    await insertRawDocument(server.mongoUrl, 'workoutsessions', {
        user: new mongoose.Types.ObjectId(session.user._id),
        startedAt: new Date('2026-11-20T18:00:00.000Z'),
        finishedAt: new Date('2026-11-20T19:00:00.000Z'),
        exercises: [
            {
                exercise: new mongoose.Types.ObjectId(),
                sets: [{ reps: 10, weight: 60, _id: new mongoose.Types.ObjectId(), exerciseName }]
            }
        ]
    });
};

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');

    // Ana tiene una rutina, un peso y un entrenamiento; Carla, lo suyo
    assert.equal((await call(server.baseUrl, 'POST', '/users/me/workouts', ana.token, { name: 'Pierna' })).status, 201);
    assert.equal((await call(server.baseUrl, 'POST', '/users/me/body-weights', ana.token, { weightKg: 78.5 })).status, 201);
    await insertSession(ana, 'Sentadilla');

    // Ana tiene dos fotos de progreso y Carla una, por la puerta de atrás: el archivo de la foto no hace falta
    await insertRawDocument(server.mongoUrl, 'progressphotos', {
        _id: new mongoose.Types.ObjectId(PHOTO_OLD),
        owner: new mongoose.Types.ObjectId(ana.user._id),
        key: `progress-${ana.user._id}-${PHOTO_OLD}.jpg`,
        contentType: 'image/jpeg',
        date: '2026-11-01',
        createdAt: new Date('2026-11-01T10:00:00.000Z'),
        updatedAt: new Date('2026-11-01T10:00:00.000Z')
    });
    await insertRawDocument(server.mongoUrl, 'progressphotos', {
        _id: new mongoose.Types.ObjectId(PHOTO_NEW),
        owner: new mongoose.Types.ObjectId(ana.user._id),
        key: `progress-${ana.user._id}-${PHOTO_NEW}.png`,
        contentType: 'image/png',
        date: '2026-11-15',
        createdAt: new Date('2026-11-15T10:00:00.000Z'),
        updatedAt: new Date('2026-11-15T10:00:00.000Z')
    });
    await insertRawDocument(server.mongoUrl, 'progressphotos', {
        _id: new mongoose.Types.ObjectId(PHOTO_CARLA),
        owner: new mongoose.Types.ObjectId(carla.user._id),
        key: `progress-${carla.user._id}-${PHOTO_CARLA}.jpg`,
        contentType: 'image/jpeg',
        date: '2026-11-10',
        createdAt: new Date('2026-11-10T10:00:00.000Z'),
        updatedAt: new Date('2026-11-10T10:00:00.000Z')
    });

    // Ana apunta un suplemento: tiene que salir en su archivo
    assert.equal((await call(server.baseUrl, 'POST', '/users/me/supplements', ana.token, { name: 'Creatina', dose: '5 g', reminderTime: '08:30' })).status, 201);

    assert.equal((await call(server.baseUrl, 'POST', '/users/me/workouts', carla.token, { name: 'Brazo de Carla' })).status, 201);
    assert.equal((await call(server.baseUrl, 'POST', '/users/me/body-weights', carla.token, { weightKg: 62 })).status, 201);
});

after(async () => {
    await server.close();
});

describe('GET /users/me/export', () => {
    it('devuelve un archivo JSON con el perfil, las rutinas, los entrenamientos y los pesos', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, `el export falló: ${reply.text}`);

        assert.ok(reply.disposition?.includes('spotter-datos.json'), `la cabecera no nombra el archivo: ${reply.disposition}`);

        const data = reply.body;

        assert.equal(data.profile.email, ana.user.email, 'el perfil no es el del que pide');
        assert.equal(data.routines.length, 1, `rutinas: ${JSON.stringify(data.routines)}`);
        assert.equal(data.routines[0].name, 'Pierna');
        assert.equal(data.sessions.length, 1, `entrenamientos: ${JSON.stringify(data.sessions)}`);
        assert.equal(data.bodyWeights.length, 1, `pesos: ${JSON.stringify(data.bodyWeights)}`);
        assert.equal(data.bodyWeights[0].weightKg, 78.5);
        assert.equal(data.supplements.length, 1, `suplementos: ${JSON.stringify(data.supplements)}`);
        assert.equal(data.supplements[0].name, 'Creatina');
        assert.equal(data.supplements[0].reminderTime, '08:30');
    });

    it('solo trae los datos del que pide', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, `el export falló: ${reply.text}`);

        const texto = JSON.stringify(reply.body);

        assert.ok(!texto.includes('Brazo de Carla'), 'el export de Ana trae una rutina de Carla');
        assert.ok(!texto.includes(carla.user._id), 'el export de Ana trae datos de Carla');
    });

    it('no incluye la contraseña ni los tokens', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, `el export falló: ${reply.text}`);
        assert.ok(!reply.text.includes(PASSWORD), 'el export lleva la contraseña');
        assert.ok(!reply.text.includes('password'), 'el export lleva el campo password');
        assert.ok(!reply.text.includes('tokenVersion'), 'el export lleva la versión de los tokens');
    });

    it('trae mis fotos de progreso, de la más reciente a la más antigua, solo con sus datos y sin el archivo', async () => {
        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, `el export falló: ${reply.text}`);
        assert.deepEqual(reply.body.progressPhotos, [
            { _id: PHOTO_NEW, date: '2026-11-15', contentType: 'image/png', createdAt: '2026-11-15T10:00:00.000Z' },
            { _id: PHOTO_OLD, date: '2026-11-01', contentType: 'image/jpeg', createdAt: '2026-11-01T10:00:00.000Z' }
        ]);

        // Ni la clave del archivo, ni una dirección, ni el bucket, ni la foto de Carla
        assert.ok(!reply.text.includes('progress-'), 'el export lleva la clave del archivo');
        assert.ok(!reply.text.includes('"key"'), 'el export lleva el campo key');
        assert.ok(!reply.text.includes('http'), 'el export lleva una dirección');
        assert.ok(!reply.text.toLowerCase().includes('bucket'), 'el export nombra el bucket');
        assert.ok(!reply.text.includes(PHOTO_CARLA), 'el export de Ana trae la foto de Carla');
    });

    it('un formato que no existe responde 422', async () => {
        const reply = await call(server.baseUrl, 'GET', `${ROUTE}?format=xml`, ana.token);

        assert.equal(reply.status, 422, `format=xml debería dar 422: ${reply.text}`);
    });
});

describe('GET /users/me/export?format=csv', () => {
    it('devuelve una fila por serie con la fecha, el ejercicio, las repeticiones y el peso', async () => {
        // El catálogo de ejercicios empieza vacío: un ADMIN crea el que usará el entrenamiento
        const beto = await createUser('Beto');

        await setUserRole(server.mongoUrl, beto.user.email, 'ADMIN');

        const exercise = await call(server.baseUrl, 'POST', '/exercises', beto.token, { name: 'Sentadilla, búlgara', category: 'LEGS', met: 5 });

        assert.equal(exercise.status, 201, `no se pudo crear el ejercicio: ${JSON.stringify(exercise.body)}`);

        // Un entrenamiento de dos series, por la puerta de atrás, apuntando al ejercicio de verdad
        await insertRawDocument(server.mongoUrl, 'workoutsessions', {
            user: new mongoose.Types.ObjectId(ana.user._id),
            startedAt: new Date('2026-11-21T18:00:00.000Z'),
            finishedAt: new Date('2026-11-21T19:00:00.000Z'),
            exercises: [
                {
                    exercise: new mongoose.Types.ObjectId(exercise.body.exercise._id),
                    sets: [
                        { reps: 10, weight: 60 },
                        { reps: 8, weight: 70 }
                    ]
                }
            ]
        });

        const reply = await call(server.baseUrl, 'GET', `${ROUTE}?format=csv`, ana.token);

        assert.equal(reply.status, 200, `el CSV falló: ${reply.text}`);
        assert.ok(reply.disposition?.includes('spotter-datos.csv'), `la cabecera no nombra el archivo: ${reply.disposition}`);

        const lines = reply.text.trim().split('\n');

        assert.equal(lines[0], 'fecha,ejercicio,repeticiones,peso', `la cabecera del CSV no es la esperada: ${lines[0]}`);

        // Una fila por serie: la del primer entrenamiento (1 serie) y las dos de este
        assert.equal(lines.length, 4, `filas: ${JSON.stringify(lines)}`);

        // El nombre con coma va entre comillas, o rompería las columnas
        assert.ok(
            lines.some((line) => line.includes('"Sentadilla, búlgara"') && line.endsWith(',60')),
            `falta la serie de 60 kg con su ejercicio: ${JSON.stringify(lines)}`
        );
        assert.ok(lines.some((line) => line.startsWith('2026-11-21,')), `falta la fecha del entrenamiento: ${JSON.stringify(lines)}`);
    });

    it('el CSV tampoco trae los datos de otra persona', async () => {
        const reply = await call(server.baseUrl, 'GET', `${ROUTE}?format=csv`, ana.token);

        assert.equal(reply.status, 200, `el CSV falló: ${reply.text}`);
        assert.ok(!reply.text.includes('Brazo de Carla'), 'el CSV de Ana trae una rutina de Carla');
        assert.ok(!reply.text.includes(carla.user._id), 'el CSV de Ana trae datos de Carla');
    });
});
