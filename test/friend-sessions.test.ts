import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de los entrenamientos de una amiga, por HTTP contra la API de verdad

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';

// El PNG mas pequeño que la API sabe leer
const chunk = (type: string) => Buffer.concat([Buffer.alloc(4), Buffer.from(type, 'latin1'), Buffer.alloc(4)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR'), chunk('IEND')]);

let server: TestServer;
let double: S3Double;
let marta: Json;
let dora: Json;
let lucia: Json;

const call = async (method: string, route: string, token?: string, body?: Json | FormData) => {
    const json = body && !(body instanceof FormData);
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: {
            ...(json ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: json ? JSON.stringify(body) : (body as FormData) } : {})
    });
    const type = response.headers.get('content-type') ?? '';
    const data: any = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());

    return { status: response.status, body: data, cache: response.headers.get('cache-control') };
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.amigas@example.com`;

    const registered = await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD });
    const { body } = await call('POST', '/auth/login', undefined, { email, password: PASSWORD });

    return { ...body, id: registered.body.user._id, email } as Json;
};

const createSession = async (token: string, day: string, extra: Json = {}) => {
    const reply = await call('POST', '/users/me/sessions', token, { startedAt: `${day}T10:00:00.000Z`, finishedAt: `${day}T11:00:00.000Z`, exercises: [], ...extra });

    assert.equal(reply.status, 201, JSON.stringify(reply.body));

    return reply.body.session._id as string;
};

const addPhoto = async (token: string, sessionId: string, visibility: string) => {
    const data = new FormData();

    data.append('file', new Blob([new Uint8Array(PNG)], { type: 'image/png' }), 'foto.png');
    data.append('visibility', visibility);

    const reply = await call('POST', `/users/me/sessions/${sessionId}/photos`, token, data);

    assert.equal(reply.status, 201, JSON.stringify(reply.body));

    return reply.body.photo._id as string;
};

const befriend = async (from: Json, to: Json) => {
    await call('POST', '/users/me/friends', from.token, { email: to.email });

    const { body } = await call('GET', '/users/me/friends', to.token);

    assert.equal((await call('POST', `/users/me/friends/${body.requests[0]._id}/accept`, to.token)).status, 200);
};

const sessionsOf = (friend: Json) => `/users/me/friends/${friend.id}/sessions`;

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    marta = await createUser('Marta');
    dora = await createUser('Dora');
    lucia = await createUser('Lucia');
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('Entrenamientos de una amiga', () => {
    let pierna: string;
    let shared: string;
    let hidden: string;

    it('sin ser amigas, o con la solicitud pendiente, responde 404', async () => {
        assert.equal((await call('GET', sessionsOf(dora), marta.token)).status, 404);

        await call('POST', '/users/me/friends', marta.token, { email: dora.email });

        assert.equal((await call('GET', sessionsOf(dora), marta.token)).status, 404);

        const { body } = await call('GET', '/users/me/friends', dora.token);

        await call('POST', `/users/me/friends/${body.requests[0]._id}/accept`, dora.token);
    });

    it('una amiga sin entrenamientos da la lista vacía', async () => {
        const reply = await call('GET', sessionsOf(dora), marta.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.sessions, []);
        assert.equal(reply.body.friend.name, 'Dora');
    });

    it('salen todos, el más reciente primero, con la rutina y sin lo personal', async () => {
        const workout = await call('POST', '/users/me/workouts', dora.token, { name: 'Pierna', exercises: [] });

        assert.equal(workout.status, 201, JSON.stringify(workout.body));

        const old = await createSession(dora.token, '2026-12-01');

        pierna = await createSession(dora.token, '2026-12-05', {
            workout: workout.body.workout._id,
            note: 'me duele la rodilla',
            rating: 2,
            soreness: [{ category: 'LEGS', level: 4 }]
        });

        const middle = await createSession(dora.token, '2026-12-03');

        shared = await addPhoto(dora.token, pierna, 'FRIENDS');
        hidden = await addPhoto(dora.token, pierna, 'ONLY_ME');

        const list = await call('GET', sessionsOf(dora), marta.token);

        assert.equal(list.status, 200);
        assert.deepEqual(list.body.sessions.map((session: Json) => session._id), [pierna, middle, old]);

        const one = await call('GET', `${sessionsOf(dora)}/${pierna}`, marta.token);

        assert.equal(one.status, 200);
        assert.equal(one.body.session.workoutName, 'Pierna');
        assert.deepEqual(Object.keys(one.body.session).sort(), ['_id', 'exercises', 'finishedAt', 'photos', 'startedAt', 'tracks', 'workoutName']);
        assert.deepEqual(one.body.session.tracks, []);
        assert.deepEqual(one.body.session.photos.map((photo: Json) => photo._id), [shared]);
        assert.deepEqual(list.body.sessions[0], one.body.session);

        const everything = JSON.stringify([list.body, one.body]);

        for (const secret of ['rodilla', hidden, dora.email, 'session-']) {
            assert.ok(!everything.includes(secret), `no debería salir ${secret}`);
        }
    });

    it('descarga la foto compartida, no la privada', async () => {
        const photos = `${sessionsOf(dora)}/${pierna}/photos`;
        const reply = await call('GET', `${photos}/${shared}`, marta.token);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body, PNG);
        assert.equal(reply.cache, 'private, no-store');
        assert.equal((await call('GET', `${photos}/${hidden}`, marta.token)).status, 404);

        // Si la deja solo para ella, deja de verse
        await call('PATCH', `/users/me/sessions/${pierna}/photos/${shared}`, dora.token, { visibility: 'ONLY_ME' });

        assert.equal((await call('GET', `${photos}/${shared}`, marta.token)).status, 404);

        await call('PATCH', `/users/me/sessions/${pierna}/photos/${shared}`, dora.token, { visibility: 'FRIENDS' });
    });

    it('un entrenamiento de otra persona con el id de la amiga responde 404', async () => {
        await befriend(marta, lucia);

        const other = await createSession(lucia.token, '2026-12-02');

        assert.equal((await call('GET', `${sessionsOf(dora)}/${other}`, marta.token)).status, 404);
    });

    it('sin sesión 401 y con un id mal escrito 400', async () => {
        assert.equal((await call('GET', sessionsOf(dora))).status, 401);
        assert.equal((await call('GET', `${sessionsOf(dora)}/${pierna}/photos/${shared}`)).status, 401);
        assert.equal((await call('GET', '/users/me/friends/nada/sessions', marta.token)).status, 400);
        assert.equal((await call('GET', `${sessionsOf(dora)}?page=0`, marta.token)).status, 422);
    });

    it('al dejar de ser amigas deja de verse todo', async () => {
        assert.equal((await call('DELETE', `/users/me/friends/${marta.id}`, dora.token)).status, 204);

        for (const route of [sessionsOf(dora), `${sessionsOf(dora)}/${pierna}`, `${sessionsOf(dora)}/${pierna}/photos/${shared}`]) {
            assert.equal((await call('GET', route, marta.token)).status, 404);
        }
    });
});
