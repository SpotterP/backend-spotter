import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { findRawDocuments, insertRawDocument, startTestServer, TestServer } from './helper/server';
import { jpeg } from './helper/images';

// Si el servidor de ficheros falla mientras alguien borra su cuenta, sus fotos (de progreso, de entrenos
// y la de perfil) se apuntan como borrados pendientes y se borran cuando el servidor vuelve.
// La API se arranca con PENDING_DELETION_RETRY_SECONDS=1 para que el reintento (cada hora en produccion)
// llegue durante el test: asi se prueba el reintento real del servidor, sin llamar a nada interno.

type Json = Record<string, any>;

const PUBLIC_BUCKET = 'exercise-media';
const PRIVATE_BUCKET = 'user-photos';
const PASSWORD = 'seminari7-test';

// Servidor de ficheros de juguete que SI distingue el bucket: guarda cada archivo como "bucket/objeto",
// apunta cada peticion como "METODO bucket/objeto" y se puede poner a fallar los DELETE
interface FakeS3 {
    url: string;
    has: (bucket: string, objectName: string) => boolean;
    names: () => string[];
    requests: string[];
    failDeletes: boolean;
    close: () => Promise<void>;
}

const startFakeS3 = async (): Promise<FakeS3> => {
    const stored = new Map<string, Buffer>();
    const fake = { requests: [] as string[], failDeletes: false } as FakeS3;

    const server = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
        const name = pathname.replace(/^\//, '');

        fake.requests.push(`${req.method} ${name}`);

        if (req.method === 'PUT') {
            const chunks: Buffer[] = [];

            req.on('data', (chunk: Buffer) => chunks.push(chunk));
            req.on('end', () => {
                // PUT /bucket (crear el bucket) no guarda nada
                if (name.includes('/')) {
                    stored.set(name, Buffer.concat(chunks));
                }

                res.writeHead(200, { ETag: '"x"' }).end();
            });

            return;
        }

        if (req.method === 'DELETE') {
            if (fake.failDeletes) {
                res.writeHead(500, { 'Content-Type': 'application/xml' }).end('<Error><Code>InternalError</Code><Message>caido</Message></Error>');

                return;
            }

            // Como S3: borrar algo que no esta tambien es 204
            stored.delete(name);
            res.writeHead(204).end();

            return;
        }

        res.writeHead(405).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    fake.url = `http://127.0.0.1:${port}`;
    fake.has = (bucket, objectName) => stored.has(`${bucket}/${objectName}`);
    fake.names = () => [...stored.keys()];
    fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));

    return fake;
};

const call = async (method: string, route: string, token?: string, body?: Json) => {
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

let server: TestServer;
let s3: FakeS3;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}@example.com`;

    assert.equal((await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call('POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Sube un archivo y devuelve el nombre nuevo que aparece en el servidor de ficheros ("bucket/objeto")
const upload = async (route: string, method: string, token: string, expected: number) => {
    const before = new Set(s3.names());
    const form = new FormData();

    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'foto.jpg');

    const response = await fetch(`${server.baseUrl}${route}`, { method, headers: { Authorization: `Bearer ${token}` }, body: form });

    assert.equal(response.status, expected, `no se pudo subir a ${route}`);

    const created = s3.names().find((item) => !before.has(item));

    assert.ok(created, `no se guardo el archivo de ${route}`);

    const [bucket, ...rest] = created.split('/');

    return { bucket, objectName: rest.join('/') };
};

const pending = async () =>
    (await findRawDocuments(server.mongoUrl, 'pendingfiledeletions'))
        .map((item) => ({ bucket: item.bucket, objectName: item.objectName, attempts: item.attempts, lastError: item.lastError, createdAt: item.createdAt }));

const waitFor = async (check: () => Promise<boolean>, what: string) => {
    const deadline = Date.now() + 20_000;

    while (Date.now() < deadline) {
        if (await check()) {
            return;
        }

        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    throw new Error(`No llego a pasar: ${what}\n${server.output()}`);
};

const sorted = (items: { bucket: string; objectName: string }[]) =>
    items.map((item) => `${item.bucket}/${item.objectName}`).sort();

before(async () => {
    s3 = await startFakeS3();
    server = await startTestServer({
        S3_ENDPOINT: s3.url,
        S3_PUBLIC_URL: s3.url,
        S3_BUCKET: PUBLIC_BUCKET,
        S3_PRIVATE_BUCKET: PRIVATE_BUCKET,
        PENDING_DELETION_RETRY_SECONDS: '1'
    });
});

after(async () => {
    await server?.close();
    await s3?.close();
});

describe('Borrar la cuenta con el servidor de ficheros caido no deja fotos huerfanas', () => {
    it('apunta los archivos como pendientes, DELETE /users/me sigue dando 204 y al volver el servidor se borran', async () => {
        const marta = await createUser('Marta');

        const avatar = await upload('/users/me/avatar', 'PUT', marta.token, 200);
        const progress = await upload('/users/me/progress-photos', 'POST', marta.token, 201);

        const session = await call('POST', '/users/me/sessions', marta.token, { startedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T11:00:00.000Z', exercises: [] });

        assert.equal(session.status, 201, `no se pudo crear el entrenamiento: ${JSON.stringify(session.body)}`);

        const sessionPhoto = await upload(`/users/me/sessions/${session.body.session._id}/photos`, 'POST', marta.token, 201);

        assert.equal(avatar.bucket, PUBLIC_BUCKET, 'la foto de perfil tenia que ir al bucket publico');
        assert.equal(progress.bucket, PRIVATE_BUCKET, 'la foto de progreso tenia que ir al bucket privado');
        assert.equal(sessionPhoto.bucket, PRIVATE_BUCKET, 'la foto del entreno tenia que ir al bucket privado');

        const files = [avatar, progress, sessionPhoto];

        // Se cae el servidor de ficheros
        s3.failDeletes = true;

        const deleted = await call('DELETE', '/users/me', marta.token, { password: PASSWORD });

        assert.equal(deleted.status, 204, `borrar la cuenta tenia que dar 204 aunque falle el servidor de ficheros: ${JSON.stringify(deleted.body)}`);

        // Los tres archivos siguen ahi y estan apuntados como pendientes, cada uno con su bucket
        assert.deepEqual(files.filter((file) => !s3.has(file.bucket, file.objectName)), [], 'se borro un archivo con el servidor caido?');
        assert.deepEqual(sorted(await pending()), sorted(files), 'la cola de borrados pendientes no tiene los archivos de Marta');

        for (const item of await pending()) {
            assert.ok(item.createdAt instanceof Date, 'el pendiente no tiene fecha de alta');
            assert.ok(item.lastError, 'el pendiente no guarda el error');
        }

        // Mientras siga caido, cada reintento suma un intento y el pendiente se queda
        await waitFor(async () => (await pending()).every((item) => item.attempts >= 1), 'que un reintento fallido sume un intento');

        assert.deepEqual(sorted(await pending()), sorted(files), 'un reintento fallido saco algo de la cola');

        // Un pendiente cuyo archivo ya no esta cuenta como borrado
        await insertRawDocument(server.mongoUrl, 'pendingfiledeletions', { bucket: PRIVATE_BUCKET, objectName: 'ya-no-esta.jpg', attempts: 0, lastError: 'caido', createdAt: new Date() });

        // Vuelve el servidor de ficheros: el siguiente reintento lo borra todo y vacia la cola
        s3.failDeletes = false;

        await waitFor(async () => (await pending()).length === 0, 'que la cola de borrados pendientes se vacie');

        assert.deepEqual(files.filter((file) => s3.has(file.bucket, file.objectName)), [], 'quedaron archivos de Marta en el servidor de ficheros');

        // Cada archivo se borro de SU bucket
        for (const file of files) {
            assert.ok(s3.requests.includes(`DELETE ${file.bucket}/${file.objectName}`), `no se pidio borrar ${file.bucket}/${file.objectName}`);
        }

        assert.ok(s3.requests.includes(`DELETE ${PRIVATE_BUCKET}/ya-no-esta.jpg`), 'no se reintento el pendiente cuyo archivo ya no estaba');
    });

    it('si el servidor de ficheros funciona, borrar la cuenta no deja nada pendiente', async () => {
        s3.failDeletes = false;

        const dora = await createUser('Dora');
        const avatar = await upload('/users/me/avatar', 'PUT', dora.token, 200);
        const progress = await upload('/users/me/progress-photos', 'POST', dora.token, 201);

        assert.equal((await call('DELETE', '/users/me', dora.token, { password: PASSWORD })).status, 204);

        assert.equal(s3.has(avatar.bucket, avatar.objectName), false, 'quedo la foto de perfil');
        assert.equal(s3.has(progress.bucket, progress.objectName), false, 'quedo la foto de progreso');
        assert.deepEqual(await pending(), [], 'quedo algo pendiente con el servidor funcionando');
    });
});
