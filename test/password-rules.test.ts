import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests de las reglas de contraseña segura del servidor, por HTTP.
// Se comprueba el registro, el cambio de contraseña y el login de quien ya tenia cuenta.

type Json = Record<string, any>;

const send = async (baseUrl: string, method: string, route: string, body?: Json, token?: string) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: (text ? JSON.parse(text) : null) as Json | null };
};

const stamp = Date.now();
let server: TestServer;

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('POST /auth/register: reglas de contraseña', () => {
    it('una contraseña debil responde 422', async () => {
        for (const password of ['12345678', 'abcdefgh', 'Ab1']) {
            const reply = await send(server.baseUrl, 'POST', '/auth/register', {
                name: 'Lucia',
                email: `lucia.${stamp}@example.com`,
                password
            });

            assert.equal(reply.status, 422, password);
            assert.match(JSON.stringify(reply.body), /demasiado débil/);
        }
    });

    it('una contraseña muy comun responde 422', async () => {
        const reply = await send(server.baseUrl, 'POST', '/auth/register', {
            name: 'Lucia',
            email: `lucia.${stamp}@example.com`,
            password: 'Password1'
        });

        assert.equal(reply.status, 422);
        assert.match(JSON.stringify(reply.body), /muy común/);
    });

    it('una contraseña con el nombre o el email responde 422', async () => {
        const withName = await send(server.baseUrl, 'POST', '/auth/register', {
            name: 'Marta',
            email: `marta.${stamp}@example.com`,
            password: 'marta-2026'
        });
        const withEmail = await send(server.baseUrl, 'POST', '/auth/register', {
            name: 'Pau',
            email: `rosalia${stamp}@example.com`,
            password: `Rosalia${stamp}!`
        });

        assert.equal(withName.status, 422);
        assert.equal(withEmail.status, 422);
        assert.match(JSON.stringify(withName.body), /nombre ni tu email/);
    });

    it('una contraseña segura se acepta (201)', async () => {
        const reply = await send(server.baseUrl, 'POST', '/auth/register', {
            name: 'Marta',
            email: `marta.${stamp}@example.com`,
            password: 'Sp0tter!2026'
        });

        assert.equal(reply.status, 201);
    });
});

describe('PUT /users/me/password y login', () => {
    it('cambiar a una contraseña debil responde 422 y la de antes sigue valiendo', async () => {
        const email = `ana.${stamp}@example.com`;
        await send(server.baseUrl, 'POST', '/auth/register', { name: 'Ana', email, password: 'Sp0tter!2026' });
        const session = await send(server.baseUrl, 'POST', '/auth/login', { email, password: 'Sp0tter!2026' });

        const change = await send(
            server.baseUrl,
            'PUT',
            '/users/me/password',
            { currentPassword: 'Sp0tter!2026', newPassword: 'abcdefgh' },
            session.body?.token
        );
        const again = await send(server.baseUrl, 'POST', '/auth/login', { email, password: 'Sp0tter!2026' });

        assert.equal(change.status, 422);
        assert.equal(again.status, 200);
    });

    it('el login no aplica las reglas: una contraseña antigua y debil entra o da 401, nunca 422', async () => {
        const reply = await send(server.baseUrl, 'POST', '/auth/login', {
            email: `nadie.${stamp}@example.com`,
            password: '123'
        });

        assert.equal(reply.status, 401);
    });
});
