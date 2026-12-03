import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de la imagen de cada ejercicio (`mediaUrl` y `mediaType`), por HTTP contra la API de verdad.
// Lo que se comprueba: que el catálogo devuelve los campos nuevos, en `null` cuando el ejercicio no
// tiene imagen, y con su dirección y su tipo cuando la tiene, sin cambiar el resto del contrato.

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
const IMAGE_URL = 'http://localhost:9000/exercise-media/sentadilla-bulgara.gif';

let server: TestServer;
let double: S3Double; // servidor de ficheros de mentira, para no depender de Docker
let beto: Json; // ADMIN: el catálogo lo escribe el backoffice
let marta: Json; // USER: no puede tocar el catálogo

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Busca un ejercicio por su nombre en la página que devuelve el catálogo
const findByName = (reply: Reply, name: string) => (reply.body.exercises as Json[]).find((exercise) => exercise.name === name);

// Sube un archivo como lo haría el backoffice: un formulario con el campo `file`
const uploadMedia = async (route: string, token: string | undefined, bytes: Buffer, filename: string, type: string) => {
    const form = new FormData();

    form.append('file', new Blob([new Uint8Array(bytes)], { type }), filename);

    const response = await fetch(`${server.baseUrl}${route}`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

// Crea un ejercicio por HTTP y devuelve su id
const createExercise = async (name: string, category: string) => {
    const created = await call(server.baseUrl, 'POST', '/exercises', beto.token, { name, category, met: 5 });

    assert.equal(created.status, 201, `no se pudo crear el ejercicio ${name}: ${JSON.stringify(created.body)}`);

    return created.body.exercise._id as string;
};

before(async () => {
    double = await startS3Double();

    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });

    beto = await createUser('Beto');
    marta = await createUser('Marta');

    await setUserRole(server.mongoUrl, beto.user.email, 'ADMIN');

    // Un ejercicio por HTTP, sin imagen: es el que crea el backoffice
    const created = await call(server.baseUrl, 'POST', '/exercises', beto.token, { name: 'Press de banca', category: 'CHEST', met: 6 });

    assert.equal(created.status, 201, `no se pudo crear el ejercicio: ${JSON.stringify(created.body)}`);

    // Un ejercicio con imagen ya guardada, por la puerta de atrás: la subida llega en EJ-03
    await insertRawDocument(server.mongoUrl, 'exercises', {
        name: 'Sentadilla búlgara',
        category: 'LEGS',
        met: 5,
        mediaUrl: IMAGE_URL,
        mediaType: 'GIF',
        isDeleted: false,
        deletedAt: null,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        updatedAt: new Date('2026-12-01T10:00:00.000Z')
    });
});

after(async () => {
    await server.close();
    await double.close();
});

describe('GET /exercises con imágenes', () => {
    it('un ejercicio sin imagen viene con mediaUrl y mediaType en null', async () => {
        const reply = await call(server.baseUrl, 'GET', '/exercises', beto.token);

        assert.equal(reply.status, 200, `el catálogo falló: ${JSON.stringify(reply.body)}`);

        const press = findByName(reply, 'Press de banca');

        assert.ok(press, 'el catálogo no trae el ejercicio recién creado');
        assert.equal(press.mediaUrl, null, `un ejercicio sin imagen debería traer mediaUrl null: ${JSON.stringify(press)}`);
        assert.equal(press.mediaType, null, `un ejercicio sin imagen debería traer mediaType null: ${JSON.stringify(press)}`);
    });

    it('un ejercicio con imagen viene con su dirección y su tipo', async () => {
        const reply = await call(server.baseUrl, 'GET', '/exercises?search=Sentadilla', beto.token);

        assert.equal(reply.status, 200, `el catálogo falló: ${JSON.stringify(reply.body)}`);

        const sentadilla = findByName(reply, 'Sentadilla búlgara');

        assert.ok(sentadilla, `el catálogo no trae el ejercicio con imagen: ${JSON.stringify(reply.body.exercises)}`);
        assert.equal(sentadilla.mediaUrl, IMAGE_URL);
        assert.equal(sentadilla.mediaType, 'GIF');
    });

    it('el resto del ejercicio sigue igual', async () => {
        const reply = await call(server.baseUrl, 'GET', '/exercises?search=Sentadilla', beto.token);
        const sentadilla = findByName(reply, 'Sentadilla búlgara');

        assert.equal(sentadilla.category, 'LEGS');
        assert.equal(sentadilla.met, 5);
        assert.equal(sentadilla.isDeleted, false);
    });
});

describe('POST /exercises/:exerciseId/media', () => {
    it('sube un GIF y el ejercicio queda con su imagen', async () => {
        const exerciseId = await createExercise('Zancada búlgara', 'LEGS');
        const gif = Buffer.alloc(2 * 1024 * 1024, 7); // 2 MB, como el GIF del issue

        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, beto.token, gif, 'zancada.gif', 'image/gif');

        assert.equal(reply.status, 201, `no se pudo subir el GIF: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.exercise.mediaType, 'GIF', 'el tipo no quedó como GIF');
        assert.ok(reply.body.exercise.mediaUrl.includes('/exercise-media/'), `la dirección no apunta al servidor de ficheros: ${reply.body.exercise.mediaUrl}`);

        // La imagen se ve al momento desde la dirección devuelta
        const bajada = await fetch(reply.body.exercise.mediaUrl);

        assert.equal(bajada.status, 200, 'la dirección devuelta no sirve la imagen');
        assert.equal(Buffer.from(await bajada.arrayBuffer()).length, gif.length);

        // Y el catálogo la devuelve con el ejercicio
        const catalogo = await call(server.baseUrl, 'GET', '/exercises?search=Zancada', beto.token);
        const zancada = findByName(catalogo, 'Zancada búlgara');

        assert.equal(zancada.mediaUrl, reply.body.exercise.mediaUrl);
    });

    it('un archivo que no es una imagen no se guarda y se explica qué se acepta', async () => {
        const exerciseId = await createExercise('Remo con barra', 'BACK');

        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, beto.token, Buffer.from('%PDF-1.4'), 'rutina.pdf', 'application/pdf');

        assert.equal(reply.status, 422, `un PDF debería dar 422: ${JSON.stringify(reply.body)}`);
        assert.match(reply.body.message, /JPEG|PNG|GIF|WebP/, `el mensaje no dice qué formatos se aceptan: ${JSON.stringify(reply.body)}`);

        const catalogo = await call(server.baseUrl, 'GET', '/exercises?search=Remo', beto.token);

        assert.equal(findByName(catalogo, 'Remo con barra').mediaUrl, null, 'el ejercicio quedó con imagen después de rechazar el archivo');
    });

    it('una imagen de más de 5 MB no se guarda', async () => {
        const exerciseId = await createExercise('Peso muerto', 'BACK');
        const grande = Buffer.alloc(6 * 1024 * 1024, 1);

        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, beto.token, grande, 'grande.png', 'image/png');

        assert.equal(reply.status, 422, `más de 5 MB debería dar 422: ${JSON.stringify(reply.body)}`);
    });

    it('una persona normal no puede poner imágenes', async () => {
        const exerciseId = await createExercise('Dominadas', 'BACK');

        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, marta.token, Buffer.alloc(10, 1), 'x.gif', 'image/gif');

        assert.equal(reply.status, 403, `un USER debería recibir 403: ${JSON.stringify(reply.body)}`);
    });

    it('sin sesión no se puede subir nada', async () => {
        const exerciseId = await createExercise('Fondos', 'ARMS');

        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, undefined, Buffer.alloc(10, 1), 'x.gif', 'image/gif');

        assert.equal(reply.status, 401, `sin sesión debería dar 401: ${JSON.stringify(reply.body)}`);
    });

    it('un ejercicio que no existe responde 404', async () => {
        const reply = await uploadMedia('/exercises/6ab3f2fe9c500204a7d5f999/media', beto.token, Buffer.alloc(10, 1), 'x.gif', 'image/gif');

        assert.equal(reply.status, 404, `un ejercicio inexistente debería dar 404: ${JSON.stringify(reply.body)}`);
    });

    it('un id mal formado responde 400', async () => {
        const reply = await uploadMedia('/exercises/no-es-un-id/media', beto.token, Buffer.alloc(10, 1), 'x.gif', 'image/gif');

        assert.equal(reply.status, 400, `un id mal formado debería dar 400: ${JSON.stringify(reply.body)}`);
    });
});

describe('PUT y DELETE /exercises/:exerciseId/media', () => {
    // Sube una imagen y devuelve la dirección que quedó en el ejercicio
    const subir = async (exerciseId: string, type: string, filename: string) => {
        const reply = await uploadMedia(`/exercises/${exerciseId}/media`, beto.token, Buffer.alloc(1024, 3), filename, type);

        assert.equal(reply.status, 201, `no se pudo subir la imagen: ${JSON.stringify(reply.body)}`);

        return reply.body.exercise.mediaUrl as string;
    };

    it('la imagen nueva sustituye a la anterior y la vieja deja de servir', async () => {
        const exerciseId = await createExercise('Hip thrust', 'LEGS');
        const vieja = await subir(exerciseId, 'image/gif', 'hip.gif');

        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(Buffer.alloc(1024, 4))], { type: 'image/png' }), 'hip.png');

        const reply = await fetch(`${server.baseUrl}/exercises/${exerciseId}/media`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${beto.token}` },
            body: form
        });
        const cuerpo = await reply.json();

        assert.equal(reply.status, 200, `no se pudo cambiar la imagen: ${JSON.stringify(cuerpo)}`);
        assert.notEqual(cuerpo.exercise.mediaUrl, vieja, 'la dirección no cambió');
        assert.equal(cuerpo.exercise.mediaType, 'IMAGE');

        const anterior = await fetch(vieja);

        assert.equal(anterior.status, 404, 'la imagen vieja sigue sirviéndose');

        const nueva = await fetch(cuerpo.exercise.mediaUrl);

        assert.equal(nueva.status, 200, 'la imagen nueva no se sirve');
    });

    it('quitar la imagen deja el ejercicio sin ella, pero vivo', async () => {
        const exerciseId = await createExercise('Curl de bíceps', 'ARMS');
        const url = await subir(exerciseId, 'image/webp', 'curl.webp');

        const reply = await call(server.baseUrl, 'DELETE', `/exercises/${exerciseId}/media`, beto.token);

        assert.equal(reply.status, 200, `no se pudo quitar la imagen: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.exercise.mediaUrl, null);
        assert.equal(reply.body.exercise.mediaType, null);

        assert.equal((await fetch(url)).status, 404, 'el archivo sigue en el servidor de ficheros');

        const catalogo = await call(server.baseUrl, 'GET', '/exercises?search=Curl', beto.token);

        assert.ok(findByName(catalogo, 'Curl de bíceps'), 'el ejercicio desapareció al quitarle la imagen');
    });

    it('una persona normal no puede cambiar ni quitar la imagen', async () => {
        const exerciseId = await createExercise('Plancha', 'CORE');
        await subir(exerciseId, 'image/png', 'plancha.png');

        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(Buffer.alloc(10, 1))], { type: 'image/png' }), 'otra.png');

        const cambiar = await fetch(`${server.baseUrl}/exercises/${exerciseId}/media`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${marta.token}` },
            body: form
        });
        const quitar = await call(server.baseUrl, 'DELETE', `/exercises/${exerciseId}/media`, marta.token);

        assert.equal(cambiar.status, 403, 'un USER no debería poder cambiar la imagen');
        assert.equal(quitar.status, 403, 'un USER no debería poder quitar la imagen');
    });
});

describe('la imagen dentro de un entrenamiento', () => {
    // Apunta un entrenamiento del usuario con ese ejercicio, por la puerta de atrás
    const insertSession = (user: Json, exerciseId: string) =>
        insertRawDocument(server.mongoUrl, 'workoutsessions', {
            user: new mongoose.Types.ObjectId(user.user._id),
            startedAt: new Date('2026-12-02T18:00:00.000Z'),
            finishedAt: new Date('2026-12-02T19:00:00.000Z'),
            exercises: [{ exercise: new mongoose.Types.ObjectId(exerciseId), sets: [{ reps: 10, weight: 50 }] }]
        });

    it('el detalle del entrenamiento trae cada ejercicio con su imagen', async () => {
        const exerciseId = await createExercise('Sentadilla frontal', 'LEGS');
        const subida = await uploadMedia(`/exercises/${exerciseId}/media`, beto.token, Buffer.alloc(512, 2), 'frontal.gif', 'image/gif');
        const sessionId = await insertSession(marta, exerciseId);

        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);

        assert.equal(reply.status, 200, `el entrenamiento falló: ${JSON.stringify(reply.body)}`);

        const bloque = reply.body.session.exercises[0];

        assert.equal(bloque.exercise.mediaUrl, subida.body.exercise.mediaUrl, 'el ejercicio del entrenamiento no trae su imagen');
        assert.equal(bloque.exercise.mediaType, 'GIF');
    });

    it('un ejercicio sin imagen viene igual, sin errores', async () => {
        const exerciseId = await createExercise('Sentadilla sin foto', 'LEGS');
        const sessionId = await insertSession(marta, exerciseId);

        const reply = await call(server.baseUrl, 'GET', `/users/me/sessions/${sessionId}`, marta.token);

        assert.equal(reply.status, 200, `el entrenamiento sin imagen falló: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.session.exercises[0].exercise.mediaUrl, null);
        assert.equal(reply.body.session.exercises[0].exercise.name, 'Sentadilla sin foto');
    });
});
