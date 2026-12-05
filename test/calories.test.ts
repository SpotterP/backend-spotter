import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las calorias de un entrenamiento por HTTP: el peso en el perfil y caloriesBurned en los entrenos.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let marta: string;
let otra: string;
let sentadilla: string;
let sinMet: string;

const registrar = async (name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });
    const login = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' });

    return login.body!.token as string;
};

// Un entreno de una hora, con las series que se pidan
const entreno = (series: { exercise: string; n: number }[]) => ({
    startedAt: '2026-11-17T18:00:00.000Z',
    finishedAt: '2026-11-17T19:00:00.000Z',
    exercises: series.map(({ exercise, n }) => ({ exercise, sets: Array.from({ length: n }, () => ({ reps: 10, weight: 60 })) }))
});

before(async () => {
    server = await startTestServer();
    marta = await registrar('Marta', 'marta@example.com');
    otra = await registrar('Otra', 'otra@example.com');

    // Un ADMIN crea dos ejercicios: uno con MET 6 y otro sin MET
    await registrar('Admin', 'admin@example.com');
    await setUserRole(server.mongoUrl, 'admin@example.com', 'ADMIN');
    const admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: 'admin@example.com', password: 'seminari7-test' })).body!.token;

    sentadilla = (await call(server.baseUrl, 'POST', '/exercises', admin, { name: 'Sentadilla', category: 'LEGS', met: 6 })).body!.exercise._id;
    sinMet = (await call(server.baseUrl, 'POST', '/exercises', admin, { name: 'Plancha', category: 'CORE' })).body!.exercise._id;
});

after(async () => {
    await server?.close();
});

describe('peso en el perfil', () => {
    it('sin peso, el perfil no lo trae', async () => {
        const me = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(me.body?.user.weightKg, undefined);
    });

    it('PUT /users/me con weightKg lo guarda', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightKg: 62 });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.weightKg, 62);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta)).body?.user.weightKg, 62);
    });

    it('un peso incorrecto responde 422 y no cambia', async () => {
        for (const weightKg of [-5, 0, 1000, 'mucho']) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { weightKg });

            assert.equal(reply.status, 422, `weightKg ${weightKg}`);
        }
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta)).body?.user.weightKg, 62);
    });
});

describe('calorias de un entreno', () => {
    let sessionId: string;

    it('con peso, GET /users/me/sessions/:id trae caloriesBurned', async () => {
        sessionId = (await call(server.baseUrl, 'POST', '/users/me/sessions', marta, entreno([{ exercise: sentadilla, n: 4 }]))).body!.session._id;
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta);

        assert.equal(reply.status, 200);
        // MET 6 x 62 kg x 1 hora
        assert.equal(reply.body?.session.caloriesBurned, 372);
    });

    it('la lista de entrenos tambien trae las calorias', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/sessions', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.sessions[0].caloriesBurned, 372);
        assert.ok(reply.body?.pagination);
    });

    it('un ejercicio sin MET usa el valor medio (5)', async () => {
        const id = (await call(server.baseUrl, 'POST', '/users/me/sessions', marta, entreno([{ exercise: sinMet, n: 3 }]))).body!.session._id;
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, marta);

        // 5 x 62 x 1
        assert.equal(reply.body?.session.caloriesBurned, 310);
    });

    it('con varios ejercicios, el MET medio pesa por series', async () => {
        const id = (await call(server.baseUrl, 'POST', '/users/me/sessions', marta, entreno([{ exercise: sentadilla, n: 3 }, { exercise: sinMet, n: 1 }]))).body!.session._id;
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, marta);

        // MET medio (6x3 + 5x1) / 4 = 5,75 -> 5,75 x 62 x 1 = 356,5
        assert.equal(reply.body?.session.caloriesBurned, 357);
    });

    it('sin peso, caloriesBurned es null', async () => {
        const id = (await call(server.baseUrl, 'POST', '/users/me/sessions', otra, entreno([{ exercise: sentadilla, n: 4 }]))).body!.session._id;
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, otra);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.session.caloriesBurned, null);
    });

    it('el entreno de otro usuario responde 404', async () => {
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, otra);

        assert.equal(reply.status, 404);
    });

    it('sin sesion responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`);

        assert.equal(reply.status, 401);
    });
});

describe('calorias de cada ejercicio', () => {
    const leer = async (token: string, series: { exercise: string; n: number }[]) => {
        const id = (await call(server.baseUrl, 'POST', '/users/me/sessions', token, entreno(series))).body!.session._id;

        return (await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, token)).body!.session;
    };

    it('cada ejercicio trae sus calorias y la suma es el total del entreno', async () => {
        const session = await leer(marta, [{ exercise: sentadilla, n: 3 }, { exercise: sinMet, n: 1 }]);

        // Sentadilla: 6 x 62 x 0,75 h = 279. Sin MET: 5 x 62 x 0,25 h = 77,5 -> 78
        assert.equal(session.exercises[0].caloriesBurned, 279);
        assert.equal(session.exercises[1].caloriesBurned, 78);
        assert.equal(session.caloriesBurned, 357);
        assert.equal(session.exercises.reduce((sum: number, e: Json) => sum + e.caloriesBurned, 0), session.caloriesBurned);
    });

    it('mas series, mas calorias', async () => {
        // La sentadilla tiene 4 series y el otro ejercicio 1: se lleva mas tiempo y mas calorias
        const session = await leer(marta, [{ exercise: sentadilla, n: 4 }, { exercise: sinMet, n: 1 }]);

        assert.ok(session.exercises[0].caloriesBurned > session.exercises[1].caloriesBurned);
    });

    it('sin peso, las de cada ejercicio son null', async () => {
        const session = await leer(otra, [{ exercise: sentadilla, n: 3 }, { exercise: sinMet, n: 1 }]);

        assert.equal(session.caloriesBurned, null);
        assert.deepEqual(session.exercises.map((e: Json) => e.caloriesBurned), [null, null]);
    });

    it('la lista de entrenos tambien trae las de cada ejercicio', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/sessions', marta);

        for (const session of reply.body!.sessions) {
            for (const item of session.exercises) {
                assert.equal(typeof item.caloriesBurned, 'number');
            }
        }
    });
});

describe('objetivo diario de calorias en el perfil', () => {
    it('sin objetivo, el perfil no lo trae', async () => {
        const me = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(me.body?.user.calorieGoal, undefined);
    });

    it('PUT /users/me con calorieGoal lo guarda y lo cambia', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { calorieGoal: 2500 });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.calorieGoal, 2500);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta)).body?.user.calorieGoal, 2500);

        await call(server.baseUrl, 'PUT', '/users/me', marta, { calorieGoal: 2300 });
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta)).body?.user.calorieGoal, 2300);
    });

    it('un objetivo incorrecto responde 422 y no cambia', async () => {
        for (const calorieGoal of [0, 100, 20000, 2500.5, 'mucho']) {
            const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { calorieGoal });

            assert.equal(reply.status, 422, `calorieGoal ${calorieGoal}`);
        }

        assert.equal((await call(server.baseUrl, 'GET', '/users/me', marta)).body?.user.calorieGoal, 2300);
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'PUT', '/users/me', undefined, { calorieGoal: 2500 })).status, 401);
    });

    it('el objetivo es de cada usuario', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/users/me', otra)).body?.user.calorieGoal, undefined);
    });
});
