import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, startTestServer, TestServer } from './helper/server';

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

    it('un formato que no existe responde 422', async () => {
        const reply = await call(server.baseUrl, 'GET', `${ROUTE}?format=xml`, ana.token);

        assert.equal(reply.status, 422, `format=xml debería dar 422: ${reply.text}`);
    });
});
