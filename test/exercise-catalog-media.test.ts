import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de la imagen de los ejercicios propios: si se llaman como un ejercicio del catálogo con GIF,
// se quedan con ese mismo GIF, y el archivo no se borra mientras lo use otro ejercicio.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'seminari7-test';
let server: TestServer;
let double: S3Double;
let beto: Json; // ADMIN
let marta: Json; // USER
let catalogId: string;
let catalogGif: string;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.catalog-media.${Date.now()}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
};

// Sube o cambia la imagen de un ejercicio como lo hace el backoffice
const sendMedia = async (method: 'POST' | 'PUT', exerciseId: string, filename: string, type: string) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(Buffer.alloc(1024, method === 'POST' ? 5 : 6))], { type }), filename);

    const response = await fetch(`${server.baseUrl}/exercises/${exerciseId}/media`, {
        method,
        headers: { Authorization: `Bearer ${beto.token}` },
        body: form
    });

    return { status: response.status, body: (await response.json()) as Json };
};

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    beto = await createUser('Beto');
    marta = await createUser('Marta');
    await setUserRole(server.mongoUrl, beto.user.email, 'ADMIN');

    // El ejercicio del catálogo, con su GIF, como el que deja el importador
    const created = await call(server.baseUrl, 'POST', '/exercises', beto.token, { name: 'Jalón al pecho', nameEn: 'Lat pulldown', category: 'BACK', met: 5 });

    assert.equal(created.status, 201, JSON.stringify(created.body));
    catalogId = created.body.exercise._id;

    const uploaded = await sendMedia('POST', catalogId, 'jalon.gif', 'image/gif');

    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    catalogGif = uploaded.body.exercise.mediaUrl;
});

after(async () => {
    await server.close();
    await double.close();
});

describe('POST /users/me/exercises con la imagen del catálogo', () => {
    it('si el nombre en inglés coincide, el ejercicio propio lleva el mismo GIF', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/exercises', marta.token, { name: 'Mi jalón', nameEn: 'lat PULLDOWN', category: 'BACK' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaUrl, catalogGif);
        assert.equal(reply.body.exercise.mediaType, 'GIF');
    });

    it('también coincide por el nombre en español, sin mirar acentos ni mayúsculas', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/exercises', marta.token, { name: 'jalon al pecho', category: 'BACK' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaUrl, catalogGif);
    });

    it('si no hay ninguno que se llame igual, se queda sin imagen', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/exercises', marta.token, { name: 'Remo en máquina rara', nameEn: 'Weird row', category: 'BACK' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaUrl, null);
        assert.equal(reply.body.exercise.mediaType, null);
    });

    it('si el ejercicio ya trae su imagen, no se cambia', async () => {
        const own = 'https://example.com/mi-foto.png';
        const reply = await call(server.baseUrl, 'POST', '/users/me/exercises', marta.token, { name: 'Jalón con mi foto', nameEn: 'Lat pulldown', category: 'BACK', mediaUrl: own });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaUrl, own);
    });
});

describe('el GIF compartido no se borra', () => {
    it('al cambiar la imagen del catálogo, el ejercicio propio sigue viendo el GIF', async () => {
        const replaced = await sendMedia('PUT', catalogId, 'jalon.png', 'image/png');

        assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
        assert.notEqual(replaced.body.exercise.mediaUrl, catalogGif);
        assert.equal((await fetch(catalogGif)).status, 200, 'el GIF que usa el ejercicio propio se ha borrado');

        // La imagen nueva solo la usa el catálogo: al quitarla sí se borra del servidor
        const nueva = replaced.body.exercise.mediaUrl as string;
        const removed = await call(server.baseUrl, 'DELETE', `/exercises/${catalogId}/media`, beto.token);

        assert.equal(removed.status, 200, JSON.stringify(removed.body));
        assert.equal((await fetch(nueva)).status, 404, 'una imagen que nadie usa debería borrarse');
        assert.equal((await fetch(catalogGif)).status, 200);
    });
});
