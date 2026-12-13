import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de los datos del catálogo de ejercicios que alimenta el importador: el nombre en inglés, el origen
// (externalId y source) y la marca mediaCustom, que dice que un ADMIN puso la imagen a mano.
// Todo por HTTP contra la API de verdad, y por la puerta de atrás solo lo que la API no deja escribir.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
}

const call = async (method: string, route: string, token?: string, body?: Json): Promise<Reply> => {
    const response = await fetch(`${server.baseUrl}${route}`, {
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

// Sube, cambia o quita la imagen como lo hace el backoffice
const mediaCall = async (method: 'POST' | 'PUT' | 'DELETE', exerciseId: string, bytes?: Buffer) => {
    const form = new FormData();

    if (bytes) {
        form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/gif' }), 'x.gif');
    }

    const response = await fetch(`${server.baseUrl}/exercises/${exerciseId}/media`, {
        method,
        headers: { Authorization: `Bearer ${admin.token}` },
        ...(bytes ? { body: form } : {})
    });

    return { status: response.status, body: await response.json() };
};

const PASSWORD = 'seminari7-test';

let server: TestServer;
let double: S3Double;
let admin: Json;

const createAdmin = async () => {
    const email = `admin.${Date.now()}@example.com`;

    await call('POST', '/auth/register', undefined, { name: 'Admin', email, password: PASSWORD });
    await setUserRole(server.mongoUrl, email, 'ADMIN');

    const logged = await call('POST', '/auth/login', undefined, { email, password: PASSWORD });

    return logged.body as Json;
};

const createExercise = async (name: string, extra: Json = {}) => {
    const created = await call('POST', '/exercises', admin.token, { name, category: 'ARMS', met: 5, ...extra });

    assert.equal(created.status, 201, `no se pudo crear ${name}: ${JSON.stringify(created.body)}`);

    return created.body.exercise as Json;
};

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    admin = await createAdmin();
});

after(async () => {
    await server.close();
    await double.close();
});

describe('nombre en inglés', () => {
    it('se guarda al crear y se devuelve en el catálogo', async () => {
        const created = await createExercise('Curl con barra', { nameEn: 'Barbell curl' });

        assert.equal(created.nameEn, 'Barbell curl');

        const listed = await call('GET', '/exercises?search=Curl con barra', admin.token);

        assert.equal(listed.body.exercises[0].nameEn, 'Barbell curl');
    });

    it('un ejercicio sin nombre en inglés lo trae en null', async () => {
        const created = await createExercise('Curl martillo');

        assert.equal(created.nameEn, null);
    });

    it('se puede cambiar al actualizar el ejercicio', async () => {
        const created = await createExercise('Curl concentrado');

        const updated = await call('PUT', `/exercises/${created._id}`, admin.token, { name: 'Curl concentrado', category: 'ARMS', nameEn: 'Concentration curl' });

        assert.equal(updated.status, 200, JSON.stringify(updated.body));
        assert.equal(updated.body.exercise.nameEn, 'Concentration curl');
    });
});

describe('buscador por nombre en cualquier idioma', () => {
    it('encuentra el ejercicio por su nombre en inglés, en catalán y en español, sin distinguir mayúsculas', async () => {
        const created = await createExercise('Dominadas lastradas', { nameEn: 'Weighted pull-up', nameCa: 'Dominades llastrades' });

        for (const text of ['Weighted pull', 'weighted PULL-UP', 'Dominades llast', 'Dominadas lastr']) {
            const listed = await call('GET', `/exercises?search=${encodeURIComponent(text)}`, admin.token);

            assert.equal(listed.status, 200, JSON.stringify(listed.body));
            assert.deepEqual(listed.body.exercises.map((exercise: Json) => exercise._id), [created._id], `buscando "${text}"`);
            assert.equal(listed.body.pagination.total, 1);
        }
    });

    it('un texto que no está en ningún nombre no devuelve nada y los caracteres de regex se tratan como texto', async () => {
        await createExercise('Remo sentado', { nameEn: 'Seated row', nameCa: 'Rem assegut' });

        const none = await call('GET', '/exercises?search=Nada%20as%C3%AD', admin.token);
        const regex = await call('GET', `/exercises?search=${encodeURIComponent('.*')}`, admin.token);

        assert.equal(none.body.exercises.length, 0);
        assert.equal(regex.body.exercises.length, 0);
    });
});

describe('nombre en catalán', () => {
    it('se guarda al crear y se devuelve en el catálogo', async () => {
        const created = await createExercise('Curl amb barra base', { nameCa: 'Curl amb barra' });

        assert.equal(created.nameCa, 'Curl amb barra');

        const listed = await call('GET', '/exercises?search=Curl amb barra base', admin.token);

        assert.equal(listed.body.exercises[0].nameCa, 'Curl amb barra');
        assert.deepEqual(listed.body.exercises[0].instructionsCa, []);
    });

    it('un ejercicio sin nombre en catalán lo trae en null', async () => {
        const created = await createExercise('Curl sense català');

        assert.equal(created.nameCa, null);
    });

    it('se puede cambiar al actualizar el ejercicio', async () => {
        const created = await createExercise('Curl concentrat base');

        const updated = await call('PUT', `/exercises/${created._id}`, admin.token, { name: 'Curl concentrat base', category: 'ARMS', nameCa: 'Curl concentrat' });

        assert.equal(updated.status, 200, JSON.stringify(updated.body));
        assert.equal(updated.body.exercise.nameCa, 'Curl concentrat');
    });

    it('instructionsCa no se acepta por la API: lo escribe el importador', async () => {
        const reply = await call('POST', '/exercises', admin.token, { name: 'Intruso català', category: 'ARMS', instructionsCa: ['Puja'] });

        assert.equal(reply.status, 422, JSON.stringify(reply.body));
    });
});

describe('origen del catálogo', () => {
    it('un ejercicio creado a mano es de origen manual y sin externalId', async () => {
        const created = await createExercise('Fondos en banco');

        assert.equal(created.source, 'manual');
        assert.equal(created.externalId, null);
        assert.equal(created.mediaCustom, false);
    });

    it('la API no deja poner externalId ni source: los escribe el importador', async () => {
        const reply = await call('POST', '/exercises', admin.token, { name: 'Intruso', category: 'ARMS', externalId: 'biceps/intruso', source: 'gymgifsdb' });

        assert.equal(reply.status, 422, JSON.stringify(reply.body));
    });

    it('dos ejercicios activos no pueden tener el mismo externalId', async () => {
        const base = { category: 'ARMS', source: 'gymgifsdb', externalId: 'biceps/barbell-curl', isDeleted: false, deletedAt: null, mediaUrl: null, mediaType: null };

        await insertRawDocument(server.mongoUrl, 'exercises', { ...base, name: 'Primero' });

        await assert.rejects(insertRawDocument(server.mongoUrl, 'exercises', { ...base, name: 'Segundo' }), /E11000|duplicate/i);
    });
});

describe('mediaCustom: la imagen puesta a mano', () => {
    const gif = Buffer.alloc(1024, 3);

    it('subir una imagen desde el backoffice marca el ejercicio', async () => {
        const created = await createExercise('Press francés');
        const reply = await mediaCall('POST', created._id, gif);

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaCustom, true);
    });

    it('cambiar la imagen la deja marcada', async () => {
        const created = await createExercise('Extensión de tríceps');

        await mediaCall('POST', created._id, gif);

        const reply = await mediaCall('PUT', created._id, Buffer.alloc(1024, 4));

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaCustom, true);
    });

    it('quitar la imagen también cuenta como decisión del ADMIN', async () => {
        const created = await createExercise('Patada de tríceps');

        await mediaCall('POST', created._id, gif);

        const reply = await mediaCall('DELETE', created._id);

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.exercise.mediaUrl, null);
        assert.equal(reply.body.exercise.mediaCustom, true);
    });
});
