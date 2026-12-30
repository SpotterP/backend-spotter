import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, findRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de la retirada de la integracion con Strava (tarjeta #234): la API ya no
// procesa nada de Strava ni guarda datos de Strava para el usuario.
//
// Contrato nuevo:
//  - Las rutas /users/me/strava dejan de existir: con token responden 404. Sin token
//    responden 401 como cualquier otra ruta /users: el token se comprueba antes de
//    enrutar, asi que la ruta tampoco se hace publica al quitarla.
//  - Guardar un entrenamiento no devuelve ni guarda ningun dato de Strava: ni la
//    respuesta de la API ni el documento de la base llevan campos strava*.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
    text: string;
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

    let parsed: any = null;

    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = null;
    }

    return { status: response.status, body: parsed, text };
};

const PASSWORD = 'seminari7-test';

let server: TestServer;
let ana: Json; // USER, la que guarda entrenamientos
let bench: string; // id del ejercicio del catalogo

// Crea el usuario por HTTP y devuelve su sesion (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

before(async () => {
    server = await startTestServer();

    // Hace falta un ejercicio del catalogo para poder guardar entrenamientos por HTTP
    const jefe = await createUser('Jefe');
    await setUserRole(server.mongoUrl, jefe.user.email, 'ADMIN');

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: jefe.user.email, password: PASSWORD });
    const created = await call(server.baseUrl, 'POST', '/exercises', logged.body.token, { name: 'Press banca', category: 'CHEST' });

    assert.equal(created.status, 201, JSON.stringify(created.body));
    bench = created.body.exercise._id;

    ana = await createUser('Ana');
});

after(async () => {
    await server.close();
});

describe('La integracion con Strava ya no existe (tarjeta #234)', () => {
    it('GET /users/me/strava responde 404 con token', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/strava', ana.token);

        assert.equal(reply.status, 404, `GET con token deberia dar 404: ${reply.text}`);
    });

    it('GET /users/me/strava responde 401 sin token (como el resto de rutas /users)', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/strava');

        assert.equal(reply.status, 401, `GET sin token deberia dar 401: ${reply.text}`);
    });

    it('POST /users/me/strava responde 404 con token y con codigo', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/strava', ana.token, { code: 'codigo-cualquiera' });

        assert.equal(reply.status, 404, `POST con token deberia dar 404: ${reply.text}`);
    });

    it('POST /users/me/strava responde 401 sin token (como el resto de rutas /users)', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/strava');

        assert.equal(reply.status, 401, `POST sin token deberia dar 401: ${reply.text}`);
    });

    it('DELETE /users/me/strava responde 404 con token', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/strava', ana.token);

        assert.equal(reply.status, 404, `DELETE con token deberia dar 404: ${reply.text}`);
    });

    it('DELETE /users/me/strava responde 401 sin token (como el resto de rutas /users)', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/strava');

        assert.equal(reply.status, 401, `DELETE sin token deberia dar 401: ${reply.text}`);
    });

    it('guardar un entrenamiento no devuelve ni guarda ningun dato de Strava', async () => {
        const guardado = await call(server.baseUrl, 'POST', '/users/me/sessions', ana.token, {
            startedAt: '2026-12-30T18:00:00.000Z',
            finishedAt: '2026-12-30T19:00:00.000Z',
            exercises: [{ exercise: bench, sets: [{ reps: 10, weight: 50 }] }]
        });

        assert.equal(guardado.status, 201, `el entreno se guarda: ${guardado.text}`);
        assert.ok(!guardado.text.toLowerCase().includes('strava'), `la respuesta del guardado lleva datos de Strava: ${guardado.text}`);

        // En la base de datos: el documento del entreno no lleva campos strava*
        const docs = await findRawDocuments(server.mongoUrl, 'workoutsessions', { user: new mongoose.Types.ObjectId(ana.user._id) });

        assert.ok(docs.length > 0, 'deberia haber quedado el entreno guardado');
        assert.ok(
            !docs.some((doc) => Object.keys(doc).some((key) => key.toLowerCase().includes('strava'))),
            `el entreno guardado lleva campos de Strava: ${JSON.stringify(docs)}`
        );

        // La lista tambien: leer los entrenamientos no devuelve nada de Strava
        const lista = await call(server.baseUrl, 'GET', '/users/me/sessions', ana.token);

        assert.equal(lista.status, 200, `la lista responde: ${lista.text}`);
        assert.ok(!lista.text.toLowerCase().includes('strava'), `la lista lleva datos de Strava: ${lista.text}`);

        // Y no existe ninguna coleccion de conexiones con Strava con datos
        assert.equal(await countRawDocuments(server.mongoUrl, 'stravaconnections'), 0, 'no deberia haber conexiones de Strava guardadas');
    });
});
