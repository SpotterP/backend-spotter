import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { readRawUser, startTestServer, TestServer } from './helper/server';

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

        // La cuenta queda marcada como borrada, no desaparece de la base: los datos sí se van (MD-04)
        const enLaBase = await readRawUser(server.mongoUrl, ana.user.email);

        assert.ok(enLaBase, 'la cuenta desapareció de la base: tenía que quedar marcada como borrada');
        assert.equal(enLaBase.isDeleted, true, 'la cuenta no quedó marcada como borrada');
        assert.ok(enLaBase.deletedAt, 'la cuenta no tiene fecha de borrado');
    });
});
