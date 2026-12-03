import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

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
let beto: Json; // ADMIN: el catálogo lo escribe el backoffice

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

before(async () => {
    server = await startTestServer();

    beto = await createUser('Beto');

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
