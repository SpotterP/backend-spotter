import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de compartir un entrenamiento con un enlace (POST y DELETE /users/me/sessions/:sessionId/share) por HTTP.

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
let marta: Json;
let dora: Json;
let sentadilla: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });
    assert.equal(logged.status, 200);

    return logged.body as Json;
};

const save = async (user: Json): Promise<string> => {
    const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, {
        startedAt: '2026-11-17T18:00:00.000Z',
        finishedAt: '2026-11-17T19:00:00.000Z',
        exercises: [{ exercise: sentadilla, sets: [{ reps: 10, weight: 60 }] }]
    });
    assert.equal(reply.status, 201);

    return reply.body.session._id;
};

const share = (user: Json | undefined, sessionId: string, method = 'POST') => call(server.baseUrl, method, `/users/me/sessions/${sessionId}/share`, user?.token);

before(async () => {
    server = await startTestServer();

    marta = await createUser('Marta');
    dora = await createUser('Dora');
    let admin = await createUser('Jefe');
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');

    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD })).body as Json;

    const ejercicio = await call(server.baseUrl, 'POST', '/exercises', admin.token, { name: 'Sentadilla', category: 'LEGS' });
    assert.equal(ejercicio.status, 201);
    sentadilla = ejercicio.body.exercise._id;
});

after(async () => {
    await server.close();
});

describe('compartir un entrenamiento con un enlace', () => {
    it('crea el enlace: 201 con un código largo y aleatorio', async () => {
        const first = await share(marta, await save(marta));
        const second = await share(marta, await save(marta));

        assert.equal(first.status, 201);
        assert.match(first.body.token, /^[A-Za-z0-9_-]{43}$/);
        assert.equal(first.body.url, `/shared/sessions/${first.body.token}`);
        assert.notEqual(first.body.token, second.body.token);
    });

    it('compartir dos veces el mismo entrenamiento devuelve el mismo enlace', async () => {
        const sessionId = await save(marta);
        const first = await share(marta, sessionId);
        const again = await share(marta, sessionId);

        assert.equal(again.status, 201);
        assert.equal(again.body.token, first.body.token);
    });

    it('el código no se cuela en la lectura normal del entrenamiento', async () => {
        const sessionId = await save(marta);
        await share(marta, sessionId);

        const read = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);

        assert.equal(read.status, 200);
        assert.equal(read.body.session.shareToken, undefined);
    });

    it('el entrenamiento dice si está compartido, en el detalle y en el listado, sin enseñar el código', async () => {
        const sessionId = await save(marta);
        const read = async () => (await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token)).body.session;
        const listed = async () => {
            const list = (await call(server.baseUrl, 'GET', '/users/me/sessions?limit=100', marta.token)).body.sessions as Json[];

            return list.find((item) => item._id === sessionId)!;
        };

        assert.equal((await read()).shared, false);
        assert.equal((await listed()).shared, false);

        const { token } = (await share(marta, sessionId)).body;

        for (const session of [await read(), await listed()]) {
            assert.equal(session.shared, true);
            assert.equal(session.shareToken, undefined);
            assert.equal(JSON.stringify(session).includes(token), false);
        }

        assert.equal((await share(marta, sessionId, 'DELETE')).status, 204);
        assert.equal((await read()).shared, false);
        assert.equal((await listed()).shared, false);
    });

    it('el código no sale en la exportación de datos', async () => {
        const { token } = (await share(marta, await save(marta))).body;

        const exported = await call(server.baseUrl, 'GET', '/users/me/export', marta.token);

        assert.equal(exported.status, 200);
        assert.equal(JSON.stringify(exported.body).includes(token), false);
    });

    it('dejar de compartir responde 204 y un nuevo enlace es otro código', async () => {
        const sessionId = await save(marta);
        const first = await share(marta, sessionId);

        assert.equal((await share(marta, sessionId, 'DELETE')).status, 204);

        const again = await share(marta, sessionId);
        assert.equal(again.status, 201);
        assert.notEqual(again.body.token, first.body.token);
    });

    it('dejar de compartir lo que no está compartido también responde 204', async () => {
        assert.equal((await share(marta, await save(marta), 'DELETE')).status, 204);
    });

    it('el entrenamiento de otra persona o inexistente responde 404 y no se comparte', async () => {
        const deDora = await save(dora);

        assert.equal((await share(marta, deDora)).status, 404);
        assert.equal((await share(marta, deDora, 'DELETE')).status, 404);
        assert.equal((await share(marta, '0'.repeat(24))).status, 404);

        // Dora sigue pudiendo compartir el suyo: el intento de Marta no dejó nada
        assert.equal((await share(dora, deDora)).status, 201);
    });

    it('un id mal formado responde 400', async () => {
        assert.equal((await share(marta, 'abc')).status, 400);
    });

    it('sin sesión responde 401', async () => {
        const sessionId = await save(marta);

        assert.equal((await share(undefined, sessionId)).status, 401);
        assert.equal((await share(undefined, sessionId, 'DELETE')).status, 401);
    });
});

describe('abrir el enlace sin cuenta (GET /shared/sessions/:token)', () => {
    const open = (token: string) => call(server.baseUrl, 'GET', `/shared/sessions/${token}`);

    it('responde 200 sin iniciar sesión, con fecha, ejercicios, series y el nombre de Marta pero no su email', async () => {
        const sessionId = await save(marta);
        const { token } = (await share(marta, sessionId)).body;

        const reply = await open(token);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.session.startedAt, '2026-11-17T18:00:00.000Z');
        assert.equal(reply.body.session.finishedAt, '2026-11-17T19:00:00.000Z');
        assert.equal(reply.body.session.user.name, 'Marta');
        assert.equal(reply.body.session.exercises[0].exercise.name, 'Sentadilla');
        assert.deepEqual(reply.body.session.exercises[0].sets, [{ reps: 10, weight: 60 }]);

        // Nada del perfil ni del entrenamiento que no se haya pedido enseñar
        const raw = JSON.stringify(reply.body);
        assert.equal(raw.includes(marta.user.email), false);
        assert.equal(raw.includes('shareToken'), false);
        assert.deepEqual(Object.keys(reply.body.session.user), ['name']);
        assert.equal(reply.body.session.note, undefined);
        assert.equal(reply.body.session.rating, undefined);
        assert.equal(reply.body.session.soreness, undefined);
    });

    it('dejar de compartir hace que el enlace responda 404', async () => {
        const sessionId = await save(marta);
        const { token } = (await share(marta, sessionId)).body;

        assert.equal((await open(token)).status, 200);
        assert.equal((await share(marta, sessionId, 'DELETE')).status, 204);
        assert.equal((await open(token)).status, 404);
    });

    it('un código que no existe responde 404', async () => {
        assert.equal((await open('abc')).status, 404);
        assert.equal((await open('A'.repeat(43))).status, 404);
    });

    it('al borrar la cuenta el enlace responde 404', async () => {
        const lucia = await createUser('Lucia');
        const { token } = (await share(lucia, await save(lucia))).body;

        assert.equal((await open(token)).status, 200);

        const deleted = await call(server.baseUrl, 'DELETE', '/users/me', lucia.token, { password: PASSWORD });
        assert.equal(deleted.status, 204);
        assert.equal((await open(token)).status, 404);
    });

    it('solo es de lectura: POST, PUT y DELETE no existen', async () => {
        const { token } = (await share(marta, await save(marta))).body;

        for (const method of ['POST', 'PUT', 'DELETE']) {
            assert.equal((await call(server.baseUrl, method, `/shared/sessions/${token}`)).status, 404);
        }
    });
});

describe('límite de peticiones de la ruta pública', () => {
    it('al pasarse responde 429 con Retry-After', async () => {
        const limited = await startTestServer({ SHARED_RATE_LIMIT_MAX: '2' });

        try {
            const statuses: number[] = [];
            let retryAfter: string | null = null;

            for (let i = 0; i < 3; i++) {
                const response = await fetch(`${limited.baseUrl}/shared/sessions/abc`);
                statuses.push(response.status);
                retryAfter = response.headers.get('retry-after');
            }

            assert.deepEqual(statuses, [404, 404, 429]);
            assert.ok(Number(retryAfter) > 0);
        } finally {
            await limited.close();
        }
    });
});
