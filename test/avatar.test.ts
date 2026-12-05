import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de la foto de perfil (`avatarUrl`) por HTTP contra la API de verdad, con un servidor de ficheros de mentira.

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

let server: TestServer;
let double: S3Double;
let marta: string;

const registrar = async (name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });
    const login = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' });

    return login.body!.token as string;
};

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    marta = await registrar('Marta', 'marta@example.com');
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('avatarUrl en el perfil', () => {
    it('sin foto, GET /users/me trae avatarUrl en null', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.user.avatarUrl, null, `un usuario sin foto debería traer avatarUrl null: ${JSON.stringify(reply.body)}`);
    });

    it('la dirección de la foto no se puede escribir a mano en PUT /users/me', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { avatarUrl: 'http://malo.example.com/foto.jpg' });

        assert.equal(reply.status, 422, `avatarUrl no debería aceptarse en el perfil: ${JSON.stringify(reply.body)}`);

        const after = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(after.body.user.avatarUrl, null);
    });
});
