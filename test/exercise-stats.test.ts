import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de las estadisticas por ejercicio (GET /users/me/progress/exercises/:exerciseId) por HTTP.
// Se comprueban los records (peso maximo, mejor serie, volumen), la lista de puntos por entrenamiento,
// que solo cuenten los entrenamientos del propio usuario y los errores de la ruta.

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
let pressBanca: string;
let sentadilla: string;
let remo: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Guarda un entrenamiento de un usuario. "dia" es el dia de noviembre de 2026
const train = async (user: Json, dia: number, exercises: Json[]) => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt: `2026-11-${String(dia).padStart(2, '0')}T18:00:00.000Z`,
        finishedAt: `2026-11-${String(dia).padStart(2, '0')}T19:00:00.000Z`,
        exercises
    });

    assert.equal(reply.status, 201, `no se pudo guardar el entrenamiento: ${JSON.stringify(reply.body)}`);
};

const stats = (user: Json, exerciseId: string) => call(server.baseUrl, 'GET', `/users/me/progress/exercises/${exerciseId}`, user.token);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
    admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    // El catalogo lo crea un ADMIN. Hay que volver a entrar para que el token lleve el rol nuevo
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const crear = async (name: string, category: string) => {
        const reply = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name, category });
        assert.equal(reply.status, 201, `no se pudo crear ${name}: ${JSON.stringify(reply.body)}`);
        return reply.body.exercise._id as string;
    };

    pressBanca = await crear('Press banca', 'CHEST');
    sentadilla = await crear('Sentadilla', 'LEGS');
    remo = await crear('Remo', 'BACK');
});

after(async () => {
    await server.close();
});

describe('estadisticas de un ejercicio', () => {
    it('sin haberlo hecho nunca responde 200 con todo a 0 y sin puntos', async () => {
        const reply = await stats(ana, pressBanca);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.stats, {
            exercise: { _id: pressBanca, name: 'Press banca', category: 'CHEST' },
            maxWeight: 0,
            bestSet: null,
            estimatedOneRepMax: 0,
            totalVolume: 0,
            totalSets: 0,
            sessions: 0,
            points: []
        });
    });

    it('con varios entrenamientos da el peso maximo, la mejor serie, el volumen y un punto por entrenamiento, del mas antiguo al mas nuevo', async () => {
        // Se guardan fuera de orden a proposito: la lista tiene que salir ordenada por fecha
        await train(ana, 20, [{ exercise: pressBanca, sets: [{ reps: 5, weight: 80 }, { reps: 5, weight: 77.5 }] }]);
        await train(ana, 10, [{ exercise: pressBanca, sets: [{ reps: 10, weight: 60 }, { reps: 8, weight: 60 }, { reps: 6, weight: 65 }] }]);
        await train(ana, 15, [{ exercise: pressBanca, sets: [{ reps: 8, weight: 70 }] }]);

        const reply = await stats(ana, pressBanca);
        const { stats: s } = reply.body;

        assert.equal(reply.status, 200);
        assert.equal(s.maxWeight, 80);
        assert.equal(s.bestSet.weight, 80);
        assert.equal(s.bestSet.reps, 5);
        assert.equal(s.bestSet.date, '2026-11-20T18:00:00.000Z');
        // 10x60 + 8x60 + 6x65 + 8x70 + 5x80 + 5x77.5 = 600 + 480 + 390 + 560 + 400 + 387.5
        assert.equal(s.totalVolume, 2817.5);
        assert.equal(s.totalSets, 6);
        assert.equal(s.sessions, 3);
        assert.deepEqual(
            s.points.map((p: Json) => p.date),
            ['2026-11-10T18:00:00.000Z', '2026-11-15T18:00:00.000Z', '2026-11-20T18:00:00.000Z']
        );
        assert.deepEqual(s.points[0], { date: '2026-11-10T18:00:00.000Z', sets: 3, maxWeight: 65, volume: 1470, estimatedOneRepMax: 80 });
        assert.deepEqual(s.points[1], { date: '2026-11-15T18:00:00.000Z', sets: 1, maxWeight: 70, volume: 560, estimatedOneRepMax: 88.7 });
        assert.deepEqual(s.points[2], { date: '2026-11-20T18:00:00.000Z', sets: 2, maxWeight: 80, volume: 787.5, estimatedOneRepMax: 93.3 });
    });

    it('solo cuentan los entrenamientos del propio usuario', async () => {
        await train(carla, 12, [{ exercise: pressBanca, sets: [{ reps: 1, weight: 200 }] }]);

        const delOtro = await stats(carla, pressBanca);
        const mia = await stats(ana, pressBanca);

        assert.equal(delOtro.body.stats.maxWeight, 200);
        assert.equal(delOtro.body.stats.sessions, 1);
        // Los 200 kg de Carla no aparecen en los de Ana
        assert.equal(mia.body.stats.maxWeight, 80);
        assert.equal(mia.body.stats.sessions, 3);
    });

    it('no mezcla ejercicios: solo cuentan las series del ejercicio pedido', async () => {
        await train(ana, 21, [
            { exercise: sentadilla, sets: [{ reps: 5, weight: 100 }] },
            { exercise: pressBanca, sets: [{ reps: 3, weight: 82.5 }] }
        ]);

        const banca = await stats(ana, pressBanca);
        const sent = await stats(ana, sentadilla);

        assert.equal(banca.body.stats.maxWeight, 82.5);
        assert.equal(banca.body.stats.sessions, 4);
        assert.equal(sent.body.stats.maxWeight, 100);
        assert.equal(sent.body.stats.sessions, 1);
        assert.equal(sent.body.stats.totalVolume, 500);
    });

    it('la mejor serie es la de mas peso; con el mismo peso, la de mas repeticiones; y con todo igual, la mas antigua', async () => {
        await train(carla, 5, [{ exercise: remo, sets: [{ reps: 12, weight: 50 }, { reps: 4, weight: 60 }] }]);
        await train(carla, 6, [{ exercise: remo, sets: [{ reps: 6, weight: 60 }] }]);
        await train(carla, 7, [{ exercise: remo, sets: [{ reps: 6, weight: 60 }] }]);

        const reply = await stats(carla, remo);

        // 60 kg x 6 gana a 60 kg x 4 y a 50 kg x 12 (aunque tenga mas repeticiones), y la del dia 6 es la mas antigua de las dos de 60 x 6
        assert.equal(reply.body.stats.maxWeight, 60);
        assert.equal(reply.body.stats.bestSet.reps, 6);
        assert.equal(reply.body.stats.bestSet.date, '2026-11-06T18:00:00.000Z');
    });

    it('un entrenamiento donde el ejercicio salio sin ninguna serie no cuenta', async () => {
        const marta = await createUser('Marta');

        await train(marta, 3, [{ exercise: pressBanca, sets: [] }]);
        await train(marta, 4, [{ exercise: pressBanca, sets: [{ reps: 10, weight: 40 }] }]);

        const reply = await stats(marta, pressBanca);

        assert.equal(reply.body.stats.sessions, 1);
        assert.equal(reply.body.stats.points.length, 1);
        assert.equal(reply.body.stats.points[0].date, '2026-11-04T18:00:00.000Z');
    });

    it('si el ejercicio sale dos veces en el mismo entrenamiento, se juntan en un solo punto', async () => {
        const nico = await createUser('Nico');

        await train(nico, 8, [
            { exercise: pressBanca, sets: [{ reps: 10, weight: 50 }] },
            { exercise: sentadilla, sets: [{ reps: 5, weight: 90 }] },
            { exercise: pressBanca, sets: [{ reps: 8, weight: 55 }] }
        ]);

        const reply = await stats(nico, pressBanca);

        assert.equal(reply.body.stats.sessions, 1);
        assert.deepEqual(reply.body.stats.points, [{ date: '2026-11-08T18:00:00.000Z', sets: 2, maxWeight: 55, volume: 940, estimatedOneRepMax: 69.7 }]);
    });

    it('los pesos con decimales no dejan ruido en las sumas', async () => {
        const lola = await createUser('Lola');

        await train(lola, 9, [{ exercise: pressBanca, sets: [{ reps: 3, weight: 0.1 }, { reps: 3, weight: 0.2 }] }]);

        const reply = await stats(lola, pressBanca);

        // 3 x 0.1 + 3 x 0.2 en coma flotante da 0.9000000000000001
        assert.equal(reply.body.stats.totalVolume, 0.9);
        assert.equal(reply.body.stats.points[0].volume, 0.9);
    });
});

describe('1RM estimado', () => {
    it('con 5 repeticiones a 80 kg es 93.3', async () => {
        const rosa = await createUser('Rosa');
        await train(rosa, 3, [{ exercise: pressBanca, sets: [{ reps: 5, weight: 80 }] }]);

        assert.equal((await stats(rosa, pressBanca)).body.stats.estimatedOneRepMax, 93.3);
    });

    it('con una repeticion es el propio peso', async () => {
        const sara = await createUser('Sara');
        await train(sara, 3, [{ exercise: pressBanca, sets: [{ reps: 1, weight: 100 }] }]);

        assert.equal((await stats(sara, pressBanca)).body.stats.estimatedOneRepMax, 100);
    });

    it('no cuentan el calentamiento ni las series de mas de 12 repeticiones', async () => {
        const vera = await createUser('Vera');
        await train(vera, 3, [{ exercise: pressBanca, sets: [{ reps: 5, weight: 150, type: 'WARMUP' }, { reps: 20, weight: 70 }, { reps: 3, weight: 60 }] }]);
        await train(vera, 4, [{ exercise: pressBanca, sets: [{ reps: 15, weight: 40 }] }]);

        const { stats: s } = (await stats(vera, pressBanca)).body;

        assert.equal(s.estimatedOneRepMax, 66);
        assert.deepEqual(s.points.map((p: Json) => p.estimatedOneRepMax), [66, 0]);
    });
});

describe('errores de la ruta', () => {
    it('un ejercicio que no existe en el catalogo responde 404', async () => {
        assert.equal((await stats(ana, '6ab2d1ad9ada2730451295a7')).status, 404);
    });

    it('un ejercicio borrado del catalogo responde 404', async () => {
        const id = (await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Ejercicio temporal', category: 'CORE' })).body.exercise._id;
        assert.equal((await call(server.baseUrl, 'DELETE', `/exercises/${id}`, admin.token)).status, 204);

        assert.equal((await stats(ana, id)).status, 404);
    });

    it('un id mal formado responde 400', async () => {
        assert.equal((await stats(ana, 'no-es-un-id')).status, 400);
    });

    it('sin token responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'GET', `/users/me/progress/exercises/${pressBanca}`)).status, 401);
    });

    it('un ADMIN responde 403: es una ruta de la app, solo para USER', async () => {
        assert.equal((await stats(admin, pressBanca)).status, 403);
    });
});
