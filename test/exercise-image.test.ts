import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de la imagen generada de un ejercicio propio (POST /users/me/exercises/:exerciseId/image), por HTTP.
// El doble imita a la API de imagenes de Helmcode (/images/edits): nunca se llama al servicio real.
// La respuesta es un JPEG de verdad (generado con sharp) que la API tiene que normalizar a GIF 360x360.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

const imageForm = (content: Buffer | string, type = 'image/png', filename = 'maquina.png') => {
    const form = new FormData();
    form.append('photo', new Blob([new Uint8Array(typeof content === 'string' ? Buffer.from(content) : content)], { type }), filename);

    return form;
};

const extractKey = (mediaUrl: string): string => {
    // La URL tiene la forma {publicUrl}/{bucket}/{key}.
    // Quitamos el prefijo publicUrl (hasta :XXXX/) y luego el bucket.
    const withoutBase = mediaUrl.split('/').slice(3).join('/');
    // El bucket es 'exercise-media' (configuración del test)
    return withoutBase.startsWith('exercise-media/') ? withoutBase.slice('exercise-media/'.length) : withoutBase;
};

const generateImage = async (baseUrl: string, token: string | undefined, exerciseId: string, form: FormData) => {
    const response = await fetch(`${baseUrl}/users/me/exercises/${exerciseId}/image`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

const register = async (server: TestServer, name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body as Json;
};

const createExercise = async (server: TestServer, token: string, name: string, category: string) => {
    const created = await call(server.baseUrl, 'POST', '/users/me/exercises', token, { name, category });

    assert.equal(created.status, 201, `no se pudo crear el ejercicio ${name}: ${JSON.stringify(created.body)}`);

    return created.body!.exercise._id as string;
};

const findExercise = async (server: TestServer, token: string, exerciseId: string) => {
    const listed = await call(server.baseUrl, 'GET', '/users/me/exercises', token);

    assert.equal(listed.status, 200, JSON.stringify(listed.body));

    return (listed.body!.exercises as Json[]).find((exercise) => exercise._id === exerciseId);
};

interface ProviderRequest {
    pathname: string;
    contentType: string;
    body: string;
}

let provider: http.Server;
let providerUrl: string;
const providerRequests: ProviderRequest[] = [];
let jpegA: Buffer;
let jpegB: Buffer;
let double: S3Double;
let server: TestServer;
let ana: Json;
let carla: Json;

before(async () => {
    // Dos JPEG de tamanos distintos: la API tiene que sacar siempre el mismo GIF 360x360
    jpegA = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#4477aa' } }).jpeg().toBuffer();
    jpegB = await sharp({ create: { width: 300, height: 900, channels: 3, background: '#aa7744' } }).jpeg().toBuffer();

    provider = http.createServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const raw = Buffer.concat(chunks);
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        const body = raw.toString('utf8');

        providerRequests.push({ pathname, contentType: String(request.headers['content-type'] ?? ''), body });

        if (!pathname.endsWith('/images/edits')) {
            response.writeHead(404, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ error: 'not found' }));
            return;
        }

        // Marca para simular que el proveedor falla con una foto concreta
        if (body.includes('PROVFAIL')) {
            response.writeHead(500, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ error: 'provider exploded' }));
            return;
        }

        const jpeg = body.includes('foto-b') ? jpegB : jpegA;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ data: [{ b64_json: jpeg.toString('base64') }] }));
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));

    const address = provider.address();

    if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el proveedor de prueba');
    providerUrl = `http://127.0.0.1:${address.port}/v1`;

    double = await startS3Double();
    server = await startTestServer({
        S3_ENDPOINT: double.url,
        S3_PUBLIC_URL: double.url,
        HELMCODE_API_KEY: 'test-helmcode-key',
        HELMCODE_BASE_URL: providerUrl,
        MEAL_AI_RATE_LIMIT_MAX: '100',
        // Limite pequeno para probar que una foto demasiado grande responde 422
        MEAL_PHOTO_MAX_BYTES: '256'
    });

    ana = await register(server, 'Ana', 'exercise-image-ana@example.com');
    carla = await register(server, 'Carla', 'exercise-image-carla@example.com');
});

after(async () => {
    await server?.close();
    await double?.close();
    await new Promise<void>((resolve, reject) => provider?.close((error) => (error ? reject(error) : resolve())));
});

describe('POST /users/me/exercises/:exerciseId/image', () => {
    it('genera un GIF 360x360 con el formato de la app y actualiza mi ejercicio (S1)', async () => {
        const exerciseId = await createExercise(server, ana.token, 'Remo en polea', 'BACK');
        const before = providerRequests.length;

        const reply = await generateImage(server.baseUrl, ana.token, exerciseId, imageForm('foto-a-maquina'));

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body!.exercise._id, exerciseId);
        assert.equal(reply.body!.exercise.mediaType, 'GIF');
        assert.match(reply.body!.exercise.mediaUrl, /\/exercise-media\/my-exercise-.+\.gif$/);

        // El archivo guardado es un GIF89a de 360x360 sobre fondo blanco
        const url = String(reply.body!.exercise.mediaUrl);
        const key = extractKey(url);
        const stored = double.object(key);

        assert.ok(stored, `no se subio el GIF al almacen (key=${key}, keys=${JSON.stringify(double.keys())}, url=${url})`);

        assert.ok(stored, `no se subio el GIF al almacen (claves: ${double.keys().join(', ')})`);
        assert.equal(double.contentType(key), 'image/gif');
        assert.equal(stored!.subarray(0, 6).toString('ascii'), 'GIF89a');

        const metadata = await sharp(stored!).metadata();

        assert.equal(metadata.format, 'gif');
        assert.equal(metadata.width, 360);
        assert.equal(metadata.height, 360);

        // El ejercicio guarda la direccion nueva al consultarlo
        const saved = await findExercise(server, ana.token, exerciseId);

        assert.equal(saved.mediaUrl, reply.body!.exercise.mediaUrl);
        assert.equal(saved.mediaType, 'GIF');

        // La peticion al proveedor: multipart con el modelo, el prompt y las dos imagenes de referencia
        assert.equal(providerRequests.length, before + 1);

        const sent = providerRequests[providerRequests.length - 1];

        assert.match(sent.pathname, /\/images\/edits$/);
        assert.match(sent.contentType, /^multipart\/form-data/);
        assert.match(sent.body, /flux-2-klein/);
        assert.match(sent.body, /512x512/);
        assert.match(sent.body, /b64_json/);
        assert.match(sent.body, /Remo en polea/);
        assert.match(sent.body, /anatomical illustration/i);
        assert.equal((sent.body.match(/name="image"/g) ?? []).length, 2, 'debian ir la foto de la maquina y el fotograma de estilo');
    });

    it('dos fotos de maquinas distintas producen el mismo formato de GIF (S2)', async () => {
        const firstId = await createExercise(server, ana.token, 'Prensa de piernas', 'LEGS');
        const secondId = await createExercise(server, ana.token, 'Jalon al pecho', 'BACK');

        const first = await generateImage(server.baseUrl, ana.token, firstId, imageForm('foto-a-prensa'));
        const second = await generateImage(server.baseUrl, ana.token, secondId, imageForm('foto-b-polea'));

        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(second.status, 200, JSON.stringify(second.body));
        assert.equal(first.body!.exercise.mediaType, 'GIF');
        assert.equal(second.body!.exercise.mediaType, 'GIF');

        const firstKey = extractKey(first.body!.exercise.mediaUrl);
        const secondKey = extractKey(second.body!.exercise.mediaUrl);
        const firstBytes = double.object(firstKey);
        const secondBytes = double.object(secondKey);

        assert.ok(firstBytes, `no se encontro first GIF (key=${firstKey}, keys=${JSON.stringify(double.keys())})`);
        assert.ok(secondBytes, `no se encontro second GIF (key=${secondKey}, keys=${JSON.stringify(double.keys())})`);

        for (const bytes of [firstBytes!, secondBytes!]) {
            assert.equal(bytes.subarray(0, 6).toString('ascii'), 'GIF89a');

            const metadata = await sharp(bytes).metadata();

            assert.equal(metadata.format, 'gif');
            assert.equal(metadata.width, 360);
            assert.equal(metadata.height, 360);
        }

        assert.equal(double.contentType(secondKey), double.contentType(firstKey));
        assert.notEqual(firstKey, secondKey);
    });

    it('si Helmcode no esta configurado responde 503 y el ejercicio se queda sin imagen', async () => {
        const sinIa = await startTestServer({ HELMCODE_API_KEY: '', MEAL_AI_RATE_LIMIT_MAX: '100' });

        try {
            const user = await register(sinIa, 'Ana', 'exercise-image-sin-ia@example.com');
            const exerciseId = await createExercise(sinIa, user.token, 'Press militar', 'SHOULDERS');

            assert.equal((await generateImage(sinIa.baseUrl, user.token, exerciseId, imageForm('foto-a'))).status, 503);

            const saved = await findExercise(sinIa, user.token, exerciseId);

            assert.equal(saved.mediaUrl, null);
            assert.equal(saved.mediaType, null);
        } finally {
            await sinIa.close();
        }
    });

    it('si Helmcode falla responde 503 y el ejercicio no cambia ni se sube nada', async () => {
        const exerciseId = await createExercise(server, ana.token, 'Curl de biceps', 'ARMS');
        const keysBefore = double.keys().length;

        const reply = await generateImage(server.baseUrl, ana.token, exerciseId, imageForm('PROVFAIL-maquina'));

        assert.equal(reply.status, 503);
        assert.equal(double.keys().length, keysBefore, 'no se debio subir ningun archivo si el proveedor falla');

        const saved = await findExercise(server, ana.token, exerciseId);

        assert.equal(saved.mediaUrl, null);
        assert.equal(saved.mediaType, null);
    });

    it('un ejercicio de otra persona, borrado o del catalogo responde 404 y no cambia', async () => {
        const anaExerciseId = await createExercise(server, ana.token, 'Dominadas', 'BACK');

        // De otra persona
        assert.equal((await generateImage(server.baseUrl, carla.token, anaExerciseId, imageForm('foto-a'))).status, 404);

        // Borrado logicamente: se inserta tal cual para no depender de una ruta de borrado propia
        const deletedId = await insertRawDocument(server.mongoUrl, 'exercises', {
            name: 'Ejercicio borrado',
            category: 'LEGS',
            source: 'manual',
            owner: new mongoose.Types.ObjectId(ana.user._id as string),
            isDeleted: true,
            deletedAt: new Date(),
            mediaUrl: null,
            mediaType: null
        });

        assert.equal((await generateImage(server.baseUrl, ana.token, deletedId, imageForm('foto-a'))).status, 404);

        // Ejercicio del catalogo (sin dueno)
        const catalogId = await insertRawDocument(server.mongoUrl, 'exercises', {
            name: 'Ejercicio del catalogo',
            category: 'CHEST',
            source: 'manual',
            owner: null,
            isDeleted: false,
            deletedAt: null,
            mediaUrl: null,
            mediaType: null
        });

        assert.equal((await generateImage(server.baseUrl, ana.token, catalogId, imageForm('foto-a'))).status, 404);

        // Id inexistente y id con formato invalido
        assert.equal((await generateImage(server.baseUrl, ana.token, new mongoose.Types.ObjectId().toString(), imageForm('foto-a'))).status, 404);
        assert.equal((await generateImage(server.baseUrl, ana.token, 'no-es-un-id', imageForm('foto-a'))).status, 400);

        // El ejercicio de Ana sigue sin imagen
        const saved = await findExercise(server, ana.token, anaExerciseId);

        assert.equal(saved.mediaUrl, null);
        assert.equal(saved.mediaType, null);
    });

    it('sin sesion responde 401 y con rol ADMIN responde 403', async () => {
        const exerciseId = await createExercise(server, ana.token, 'Fondos en paralelas', 'CHEST');

        assert.equal((await generateImage(server.baseUrl, undefined, exerciseId, imageForm('foto-a'))).status, 401);

        const admin = await register(server, 'Admin', 'exercise-image-admin@example.com');

        await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
        const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: admin.user.email, password: PASSWORD });

        assert.equal((await generateImage(server.baseUrl, logged.body!.token, exerciseId, imageForm('foto-a'))).status, 403);
    });

    it('una foto que falta, no es imagen o es demasiado grande responde 422 sin llamar al proveedor', async () => {
        const exerciseId = await createExercise(server, ana.token, 'Remo con barra', 'BACK');
        const before = providerRequests.length;

        assert.equal((await generateImage(server.baseUrl, ana.token, exerciseId, new FormData())).status, 422);
        assert.equal(
            (await generateImage(server.baseUrl, ana.token, exerciseId, imageForm('%PDF-1.4', 'application/pdf', 'rutina.pdf'))).status,
            422
        );
        assert.equal((await generateImage(server.baseUrl, ana.token, exerciseId, imageForm('x'.repeat(300)))).status, 422);

        assert.equal(providerRequests.length, before, 'no se debio llamar al proveedor con una foto invalida');

        const saved = await findExercise(server, ana.token, exerciseId);

        assert.equal(saved.mediaUrl, null);
        assert.equal(saved.mediaType, null);
    });
});
