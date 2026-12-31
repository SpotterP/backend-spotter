import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from '../helper/server';
import { checkContract, loadDocs } from './helper';

// Tests de contrato: se llama a la API de verdad y se comprueba que cada respuesta
// tiene la forma que dice Swagger.

const EMAIL = 'marta@example.com';
const PASSWORD = 'seminari7-test';

let server: TestServer;
let docs: any;
let token = '';
let exerciseId = '';

// Llama a la API, comprueba el codigo y el contrato, y devuelve la respuesta
const request = async (method: string, path: string, status: number, body?: object) => {
    const response = await fetch(server.baseUrl + path, {
        method: method.toUpperCase(),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
    });
    const data: any = await response.json();

    assert.equal(response.status, status);
    checkContract(docs, method, path, status, data);

    return data;
};

const login = async () => {
    const data = await request('post', '/auth/login', 200, { email: EMAIL, password: PASSWORD });
    token = data.token;
};

before(async () => {
    server = await startTestServer();
    docs = await loadDocs(server.baseUrl);

    await request('post', '/auth/register', 201, { name: 'Marta', email: EMAIL, password: PASSWORD });

    // Solo un ADMIN puede crear ejercicios: Marta lo es un momento y despues vuelve a ser USER
    await setUserRole(server.mongoUrl, EMAIL, 'ADMIN');
    await login();
    const data = await request('post', '/exercises', 201, { name: 'Sentadilla', category: 'LEGS' });
    exerciseId = data.exercise._id;

    await setUserRole(server.mongoUrl, EMAIL, 'USER');
    await login();

    await request('post', '/users/me/workouts', 201, {
        name: 'Pierna',
        days: ['MONDAY'],
        exercises: [{ exercise: exerciseId, sets: 4, reps: 10 }]
    });
    await request('post', '/users/me/sessions', 201, {
        startedAt: '2026-11-17T18:00:00.000Z',
        finishedAt: '2026-11-17T19:00:00.000Z',
        exercises: [{ exercise: exerciseId, sets: [{ reps: 10, weight: 60 }] }]
    });
});

after(async () => {
    await server.close();
});

describe('contrato: respuestas correctas', () => {
    it('ejercicios', async () => {
        const data = await request('get', '/exercises', 200);
        assert.equal(data.exercises.length, 1);
    });

    it('mis rutinas', async () => {
        const data = await request('get', '/users/me/workouts', 200);
        assert.equal(data.workouts.length, 1);
    });

    it('mis entrenamientos', async () => {
        const data = await request('get', '/users/me/sessions', 200);
        assert.equal(data.sessions.length, 1);
    });

    it('mi progreso', async () => {
        await request('get', '/users/me/progress', 200);
    });

    it('el resumen de mi progreso', async () => {
        await request('get', '/users/me/progress/summary', 200);
    });
});

describe('contrato: errores', () => {
    it('contraseña incorrecta', async () => {
        await request('post', '/auth/login', 401, { email: EMAIL, password: 'no-es-esta' });
    });

    it('email repetido', async () => {
        await request('post', '/auth/register', 409, { name: 'Marta', email: EMAIL, password: PASSWORD });
    });

    it('rutina sin nombre', async () => {
        await request('post', '/users/me/workouts', 422, { exercises: [] });
    });

    it('un USER no puede crear ejercicios', async () => {
        await request('post', '/exercises', 403, { name: 'Remo', category: 'BACK' });
    });

    it('sin iniciar sesion', async () => {
        const saved = token;
        token = '';
        await request('get', '/users/me/sessions', 401);
        token = saved;
    });
});
