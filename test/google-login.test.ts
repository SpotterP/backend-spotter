import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { readRawUser, startTestServer, TestServer } from './helper/server';

// Tests de entrar con Google por HTTP. Google no se llama de verdad: el servidor de prueba carga
// test/helper/fake-google.cjs, que da por buenos los tokens "ok:email:nombre".

type Json = Record<string, any>;

const post = async (baseUrl: string, route: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client': 'mobile' },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let serverSinGoogle: TestServer;

before(async () => {
    server = await startTestServer({
        GOOGLE_CLIENT_ID: 'cliente-de-prueba',
        NODE_OPTIONS: '--require ./test/helper/fake-google.cjs'
    });
    serverSinGoogle = await startTestServer();
});

after(async () => {
    await server?.close();
    await serverSinGoogle?.close();
});

describe('POST /auth/google', () => {
    it('la primera vez crea el usuario USER y devuelve la sesion de siempre', async () => {
        const reply = await post(server.baseUrl, '/auth/google', { idToken: 'ok:marta@gmail.com:Marta' });

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.token);
        assert.ok(reply.body?.refreshToken);
        assert.equal(reply.body?.user.email, 'marta@gmail.com');
        assert.equal(reply.body?.user.name, 'Marta');
        assert.equal(reply.body?.user.role, 'USER');
        assert.equal(reply.body?.user.password, undefined);
    });

    it('si ya tiene cuenta con ese email entra en la misma, sin duplicarla', async () => {
        const registered = await post(server.baseUrl, '/auth/register', {
            name: 'Lucia',
            email: 'lucia@gmail.com',
            password: 'seminari7-test'
        });
        const reply = await post(server.baseUrl, '/auth/google', { idToken: 'ok:lucia@gmail.com:Lucia Google' });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user._id, registered.body?.user._id);
        // Sigue con su nombre y su contraseña de siempre
        assert.equal(reply.body?.user.name, 'Lucia');
        assert.equal((await post(server.baseUrl, '/auth/login', { email: 'lucia@gmail.com', password: 'seminari7-test' })).status, 200);
    });

    it('entrar dos veces con Google es siempre la misma cuenta', async () => {
        const first = await post(server.baseUrl, '/auth/google', { idToken: 'ok:pau@gmail.com:Pau' });
        const second = await post(server.baseUrl, '/auth/google', { idToken: 'ok:pau@gmail.com:Pau' });

        assert.equal(first.body?.user._id, second.body?.user._id);
    });

    it('un token falso responde 401', async () => {
        const reply = await post(server.baseUrl, '/auth/google', { idToken: 'token-inventado' });

        assert.equal(reply.status, 401);
    });

    it('con el email sin verificar responde 401 y no crea nada', async () => {
        const reply = await post(server.baseUrl, '/auth/google', { idToken: 'sinverificar:falso@gmail.com:Falso' });

        assert.equal(reply.status, 401);
        assert.equal(await readRawUser(server.mongoUrl, 'falso@gmail.com'), null);
    });

    it('sin body responde 422', async () => {
        const reply = await post(server.baseUrl, '/auth/google');

        assert.equal(reply.status, 422);
    });

    it('una cuenta creada con Google no puede entrar con /auth/login', async () => {
        await post(server.baseUrl, '/auth/google', { idToken: 'ok:nuria@gmail.com:Nuria' });

        for (const password of ['cualquiera', 'seminari7-test', '']) {
            const reply = await post(server.baseUrl, '/auth/login', { email: 'nuria@gmail.com', password });

            assert.equal(reply.status === 401 || reply.status === 422, true, `contraseña "${password}": ${reply.status}`);
        }
    });

    it('sin GOOGLE_CLIENT_ID en el servidor responde 503', async () => {
        const reply = await post(serverSinGoogle.baseUrl, '/auth/google', { idToken: 'ok:marta@gmail.com:Marta' });

        assert.equal(reply.status, 503);
    });
});
