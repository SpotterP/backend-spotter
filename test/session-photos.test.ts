import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de las fotos de un entrenamiento, por HTTP contra la API de verdad, con un servidor de ficheros de mentira

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';

// Los primeros bytes de cada tipo, que es lo que mira la API
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]);

let server: TestServer;
let double: S3Double;
let marta: Json;
let dora: Json;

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

    return { status: response.status, body: data, type, cache: response.headers.get('cache-control') };
};

const form = (file: Buffer, type: string, visibility?: string) => {
    const data = new FormData();

    data.append('file', new Blob([new Uint8Array(file)], { type }), 'foto');
    if (visibility) data.append('visibility', visibility);

    return data;
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.fotos@example.com`;

    await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    return (await call('POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
};

const createSession = async (token: string) => {
    const reply = await call('POST', '/users/me/sessions', token, { startedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T11:00:00.000Z', exercises: [] });

    assert.equal(reply.status, 201, JSON.stringify(reply.body));

    return reply.body.session._id as string;
};

const photos = (sessionId: string) => `/users/me/sessions/${sessionId}/photos`;

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    marta = await createUser('Marta');
    dora = await createUser('Dora');
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('Fotos de un entrenamiento', () => {
    it('sube una foto, por defecto solo para mí, y sale con el entrenamiento sin el nombre del archivo', async () => {
        const session = await createSession(marta.token);
        const reply = await call('POST', photos(session), marta.token, form(JPG, 'image/jpeg'));

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.photo.visibility, 'ONLY_ME');
        assert.equal(reply.body.photo.key, undefined);

        const read = await call('GET', `/users/me/sessions/${session}`, marta.token);
        const list = await call('GET', '/users/me/sessions', marta.token);
        const file = await call('GET', '/users/me/export', marta.token);

        assert.deepEqual(read.body.session.photos.map((photo: Json) => photo._id), [reply.body.photo._id]);
        for (const body of [read.body, list.body, file.body]) {
            assert.ok(!JSON.stringify(body).includes('"key"'), 'el nombre del archivo no debe salir');
        }

        const image = await call('GET', `${photos(session)}/${reply.body.photo._id}`, marta.token);

        assert.equal(image.status, 200);
        assert.equal(image.type, 'image/jpeg');
        assert.ok(image.cache?.startsWith('private'));
        assert.deepEqual(image.body, JPG);
    });

    it('sube para las amigas, cambia quién la ve y la borra junto con su archivo', async () => {
        const session = await createSession(marta.token);
        const created = await call('POST', photos(session), marta.token, form(PNG, 'image/png', 'FRIENDS'));

        assert.equal(created.body.photo.visibility, 'FRIENDS');

        const route = `${photos(session)}/${created.body.photo._id}`;
        const changed = await call('PATCH', route, marta.token, { visibility: 'ONLY_ME' });

        assert.equal(changed.status, 200);
        assert.equal(changed.body.photo.visibility, 'ONLY_ME');
        assert.equal((await call('PATCH', route, marta.token, { visibility: 'TODOS' })).status, 422);
        assert.equal((await call('PATCH', route, marta.token, {})).status, 422);

        const files = double.keys().length;

        assert.equal((await call('DELETE', route, marta.token)).status, 204);
        assert.equal(double.keys().length, files - 1);
        assert.equal((await call('GET', route, marta.token)).status, 404);
    });

    it('rechaza lo que no vale y no guarda nada', async () => {
        const session = await createSession(marta.token);
        const files = double.keys().length;
        const big = Buffer.alloc(11 * 1024 * 1024);

        JPG.copy(big);

        const bad: [string, FormData | undefined][] = [
            ['PDF', form(Buffer.from('%PDF-1.4'), 'application/pdf')],
            ['PDF que dice ser JPG', form(Buffer.from('%PDF-1.4'), 'image/jpeg')],
            ['demasiado grande', form(big, 'image/jpeg')],
            ['visibilidad incorrecta', form(JPG, 'image/jpeg', 'TODOS')],
            ['sin archivo', undefined]
        ];

        for (const [name, body] of bad) {
            assert.equal((await call('POST', photos(session), marta.token, body)).status, 422, name);
        }

        assert.equal(double.keys().length, files);
    });

    it('como mucho 5 fotos, aunque lleguen a la vez', async () => {
        const session = await createSession(marta.token);
        const files = double.keys().length;
        const replies = await Promise.all(Array.from({ length: 7 }, () => call('POST', photos(session), marta.token, form(JPG, 'image/jpeg'))));
        const codes = replies.map((reply) => reply.status).sort();

        assert.deepEqual(codes, [201, 201, 201, 201, 201, 409, 409]);
        assert.equal(double.keys().length, files + 5);
        assert.equal((await call('POST', photos(session), marta.token, form(JPG, 'image/jpeg'))).status, 409);
    });

    it('lo de otra persona responde 404 y sin sesión 401', async () => {
        const session = await createSession(dora.token);
        const created = await call('POST', photos(session), dora.token, form(JPG, 'image/jpeg', 'FRIENDS'));
        const route = `${photos(session)}/${created.body.photo._id}`;

        assert.equal((await call('POST', photos(session), marta.token, form(JPG, 'image/jpeg'))).status, 404);
        assert.equal((await call('GET', route, marta.token)).status, 404);
        assert.equal((await call('PATCH', route, marta.token, { visibility: 'ONLY_ME' })).status, 404);
        assert.equal((await call('DELETE', route, marta.token)).status, 404);
        assert.equal((await call('POST', photos(session), undefined, form(JPG, 'image/jpeg'))).status, 401);
        assert.equal((await call('GET', route)).status, 401);
    });

    it('al borrar la cuenta se borran sus archivos y no los de otra persona', async () => {
        const before = double.keys().length;
        const deleted = await call('DELETE', '/users/me', marta.token, { password: PASSWORD });

        assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
        assert.ok(before > 1);
        // Solo queda la foto de Dora
        assert.equal(double.keys().length, 1);
    });
});
