import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del resumen del progreso (GET /users/me/progress/summary) por HTTP.
// Se comprueba la racha, los records por ejercicio, el volumen por semana, que solo cuenten los
// entrenamientos del propio usuario y los errores de la ruta.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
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
let nueva: Json;
let admin: Json;
let sentadilla: string;
let remo: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento de un usuario en la fecha exacta que se le da
const train = async (user: Json, startedAt: string, exercises: Json[], durationMinutes = 60) => {
    const finishedAt = new Date(new Date(startedAt).getTime() + durationMinutes * 60000).toISOString();
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, { startedAt, finishedAt, exercises });

    assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
};

const summary = (user: Json | undefined) => call(server.baseUrl, 'GET', '/users/me/progress/summary', user?.token);

// Hace N dias a la misma hora que ahora, asi cada entrenamiento cae en un dia UTC distinto
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
    nueva = await createUser('Nueva');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const crear = async (name: string, category: string) => {
        const reply = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name, category });
        assert.equal(reply.status, 201, `no se pudo crear ${name}: ${JSON.stringify(reply.body)}`);
        return reply.body.exercise._id as string;
    };

    sentadilla = await crear('Sentadilla', 'LEGS');
    remo = await crear('Remo', 'BACK');
});

after(async () => {
    await server.close();
});

describe('resumen del progreso', () => {
    it('un usuario sin entrenamientos responde 200 con racha 0 y las listas vacias', async () => {
        const reply = await summary(nueva);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.summary, { streak: 0, weeklyStreak: 0, weekSessions: 0, weeklyGoal: 3, records: [], weeks: [] });
    });

    it('sin sesion responde 401 y un ADMIN responde 403', async () => {
        assert.equal((await summary(undefined)).status, 401);
        assert.equal((await summary(admin)).status, 403);
    });

    describe('con entrenamientos', () => {
        before(async () => {
            // Hoy, ayer y anteayer: tres dias seguidos. Sentadilla 80 kg y despues 85 kg
            await train(ana, daysAgo(2), [{ exercise: sentadilla, sets: [{ reps: 10, weight: 80 }] }]);
            await train(ana, daysAgo(1), [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);
            await train(ana, daysAgo(0), [{ exercise: sentadilla, sets: [{ reps: 5, weight: 85 }, { reps: 20, weight: 30, type: 'WARMUP' }] }], 90);
            // Una semana de hace dos meses: 4 series de 10 con 60 kg
            await train(ana, '2026-10-06T18:00:00+02:00', [{ exercise: sentadilla, sets: Array.from({ length: 4 }, () => ({ reps: 10, weight: 60 })) }]);
            // Otro usuario entrena fuerte: no tiene que contar en el resumen de Ana
            await train(carla, daysAgo(0), [{ exercise: sentadilla, sets: [{ reps: 10, weight: 200 }] }]);
        });

        it('cuenta los dias seguidos hasta hoy', async () => {
            assert.equal((await summary(ana)).body.summary.streak, 3);
        });

        it('el record de un ejercicio es su mejor peso con la fecha en que lo levanto', async () => {
            const { records } = (await summary(ana)).body.summary;
            const record = records.find((r: Json) => r.exercise._id === sentadilla);

            assert.equal(records.length, 2);
            assert.equal(record.exercise.name, 'Sentadilla');
            assert.equal(record.weight, 85);
            assert.ok(Math.abs(new Date(record.date).getTime() - Date.now()) < 3600000, 'la fecha tiene que ser la de hoy');
            // Del peso mas alto al mas bajo
            assert.deepEqual(records.map((r: Json) => r.weight), [85, 30]);
        });

        it('el volumen de una semana es repeticiones x peso de todas sus series', async () => {
            const { weeks } = (await summary(ana)).body.summary;

            // La semana del lunes 5 de octubre de 2026: 4 series de 10 x 60 kg
            assert.deepEqual(weeks[0], { weekStart: '2026-10-05', volume: 2400, durationMinutes: 60, repetitions: 40 });
            // Las semanas van de la mas antigua a la mas reciente y siempre empiezan en lunes
            assert.deepEqual(weeks.map((w: Json) => w.weekStart), [...weeks.map((w: Json) => w.weekStart)].sort());
            assert.ok(weeks.every((w: Json) => new Date(`${w.weekStart}T00:00:00Z`).getUTCDay() === 1));
            // Las tres sesiones de esta semana (o de la anterior) suman 800 + 300 + 425
            assert.equal(weeks.slice(1).reduce((sum: number, w: Json) => sum + w.volume, 0), 1525);
        });

        it('suma minutos y repeticiones efectivas e incluye semanas vacias', async () => {
            const { weeks } = (await summary(ana)).body.summary;
            const currentMonday = new Date();
            currentMonday.setUTCHours(0, 0, 0, 0);
            currentMonday.setUTCDate(currentMonday.getUTCDate() - ((currentMonday.getUTCDay() + 6) % 7));
            const thisWeek = weeks.find((week: Json) => week.weekStart === currentMonday.toISOString().slice(0, 10));

            // Los entrenamientos de hoy, ayer y anteayer: minutos y repeticiones (el calentamiento no cuenta).
            // Segun el dia de la semana, ayer y anteayer pueden caer en la semana anterior (lunes o martes),
            // asi que solo se suman los que empiezan desde el lunes de esta semana.
            const entrenos = [
                { dias: 2, minutos: 60, repeticiones: 10 },
                { dias: 1, minutos: 60, repeticiones: 10 },
                { dias: 0, minutos: 90, repeticiones: 5 }
            ].filter((entreno) => new Date(daysAgo(entreno.dias)) >= currentMonday);

            assert.equal(thisWeek.durationMinutes, entrenos.reduce((sum, entreno) => sum + entreno.minutos, 0));
            assert.equal(thisWeek.repetitions, entrenos.reduce((sum, entreno) => sum + entreno.repeticiones, 0));
            assert.ok(weeks.slice(1, -1).some((week: Json) => week.durationMinutes === 0 && week.repetitions === 0));
        });

        it('solo cuentan los entrenamientos del propio usuario', async () => {
            const delOtro = (await summary(carla)).body.summary;

            assert.equal(delOtro.streak, 1);
            assert.equal(delOtro.records.length, 1);
            assert.equal(delOtro.records[0].weight, 200);
            assert.equal(delOtro.weeks.reduce((sum: number, w: Json) => sum + w.volume, 0), 2000);
        });

        it('si hoy todavia no ha entrenado pero entreno ayer, la racha sigue viva', async () => {
            await train(nueva, daysAgo(2), [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);
            await train(nueva, daysAgo(1), [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);

            assert.equal((await summary(nueva)).body.summary.streak, 2);
        });

        it('un dia sin entrenar corta la racha', async () => {
            await train(carla, daysAgo(3), [{ exercise: remo, sets: [{ reps: 10, weight: 30 }] }]);

            // Carla entreno hoy y hace 3 dias, pero no ayer ni anteayer
            assert.equal((await summary(carla)).body.summary.streak, 1);
        });
    });
});
