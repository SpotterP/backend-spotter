import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, insertRawDocument, readRawUser, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de borrar la cuenta del propio usuario (DELETE /users/me), por HTTP contra la API de verdad.
// Lo que se comprueba: que con la contraseña equivocada no se borre nada y responda 400 con su código,
// y que con la contraseña buena la cuenta desaparezca, el token viejo deje de valer y no se pueda
// volver a entrar.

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

let server: TestServer;
let ana: Json; // USER, la que se borra al final

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// Apunta un entrenamiento terminado por la puerta de atrás: crearlo por HTTP necesita un ejercicio
// del catálogo, y el catálogo de un entorno de test empieza vacío
const insertSession = async (user: Json) => {
    await insertRawDocument(server.mongoUrl, 'workoutsessions', {
        user: new mongoose.Types.ObjectId(user.user._id),
        startedAt: new Date('2026-11-22T18:00:00.000Z'),
        finishedAt: new Date('2026-11-22T19:00:00.000Z'),
        exercises: [{ exercise: new mongoose.Types.ObjectId(), sets: [{ reps: 10, weight: 50 }] }]
    });
};

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
});

after(async () => {
    await server.close();
});

describe('DELETE /users/me', () => {
    it('con la contraseña equivocada no borra nada', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me', ana.token, { password: 'no-es-la-buena' });

        assert.equal(reply.status, 400, `una contraseña equivocada debería dar 400: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.code, 'WRONG_PASSWORD', `falta el código WRONG_PASSWORD: ${JSON.stringify(reply.body)}`);

        const sigueViva = await call(server.baseUrl, 'GET', '/users/me', ana.token);

        assert.equal(sigueViva.status, 200, 'la cuenta se borró aunque la contraseña era incorrecta');
    });

    it('con la contraseña correcta borra la cuenta y la sesión deja de valer', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me', ana.token, { password: PASSWORD });

        assert.equal(reply.status, 204, `no se pudo borrar la cuenta: ${JSON.stringify(reply.body)}`);

        const tokenViejo = await call(server.baseUrl, 'GET', '/users/me', ana.token);

        assert.equal(tokenViejo.status, 401, 'el token viejo sigue valiendo después de borrar la cuenta');

        const login = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: ana.user.email, password: PASSWORD });

        assert.equal(login.status, 401, 'la cuenta borrada puede volver a entrar');

        // La cuenta queda marcada como borrada, no desaparece de la base: los datos sí se van (MD-04).
        // Su email pasa a uno inventado, así que se busca por ese
        const enLaBase = await readRawUser(server.mongoUrl, `borrado-${ana.user._id}@borrado.invalid`);

        assert.ok(enLaBase, 'la cuenta desapareció de la base: tenía que quedar marcada como borrada');
        assert.equal(enLaBase.isDeleted, true, 'la cuenta no quedó marcada como borrada');
        assert.ok(enLaBase.deletedAt, 'la cuenta no tiene fecha de borrado');
    });
});

describe('DELETE /users/me borra también lo suyo', () => {
    it('se van sus rutinas, entrenamientos y pesos, y lo de otra persona no se toca', async () => {
        const dora = await createUser('Dora');
        const otra = await createUser('Otra');

        assert.equal((await call(server.baseUrl, 'POST', '/users/me/workouts', dora.token, { name: 'Pierna de Dora' })).status, 201);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/body-weights', dora.token, { weightKg: 70 })).status, 201);
        await insertSession(dora);

        assert.equal((await call(server.baseUrl, 'POST', '/users/me/workouts', otra.token, { name: 'Brazo de Otra' })).status, 201);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/body-weights', otra.token, { weightKg: 55 })).status, 201);

        const borrar = await call(server.baseUrl, 'DELETE', '/users/me', dora.token, { password: PASSWORD });

        assert.equal(borrar.status, 204, `no se pudo borrar la cuenta de Dora: ${JSON.stringify(borrar.body)}`);

        const idDora = new mongoose.Types.ObjectId(dora.user._id);

        assert.equal(await countRawDocuments(server.mongoUrl, 'workouts', { owner: idDora }), 0, 'quedaron rutinas de Dora');
        assert.equal(await countRawDocuments(server.mongoUrl, 'workoutsessions', { user: idDora }), 0, 'quedaron entrenamientos de Dora');
        assert.equal(await countRawDocuments(server.mongoUrl, 'bodyweights', { owner: idDora }), 0, 'quedaron pesos de Dora');

        const idOtra = new mongoose.Types.ObjectId(otra.user._id);

        assert.equal(await countRawDocuments(server.mongoUrl, 'workouts', { owner: idOtra }), 1, 'se borró la rutina de otra persona');
        assert.equal(await countRawDocuments(server.mongoUrl, 'bodyweights', { owner: idOtra }), 1, 'se borraron los pesos de otra persona');
    });
});

describe('DELETE /users/me siendo ADMIN', () => {
    it('el único ADMIN no puede borrarse', async () => {
        const unico = await createUser('Unico');

        await setUserRole(server.mongoUrl, unico.user.email, 'ADMIN');

        const reply = await call(server.baseUrl, 'DELETE', '/users/me', unico.token, { password: PASSWORD });

        assert.equal(reply.status, 409, `el único ADMIN debería recibir 409: ${JSON.stringify(reply.body)}`);

        const sigueViva = await call(server.baseUrl, 'GET', '/users/me', unico.token);

        assert.equal(sigueViva.status, 200, 'el único ADMIN se borró igual');
    });

    it('con dos ADMIN, el que se borra desaparece y queda el otro', async () => {
        const segundo = await createUser('Segundo');

        await setUserRole(server.mongoUrl, segundo.user.email, 'ADMIN');

        const reply = await call(server.baseUrl, 'DELETE', '/users/me', segundo.token, { password: PASSWORD });

        assert.equal(reply.status, 204, `con dos ADMIN debería poder borrarse: ${JSON.stringify(reply.body)}`);

        const enLaBase = await readRawUser(server.mongoUrl, `borrado-${segundo.user._id}@borrado.invalid`);

        assert.equal(enLaBase?.isDeleted, true, 'el ADMIN que se borró sigue activo');

        const admins = await countRawDocuments(server.mongoUrl, 'users', { role: 'ADMIN', isDeleted: false });

        assert.ok(admins >= 1, 'la app se quedó sin administradores');
    });
});
