import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests de editar el propio perfil y cambiar la contraseña, por HTTP.
// Lo importante: que el rol no se pueda tocar, que un email repetido responda 409, y que una
// contraseña actual incorrecta NO sea un 401 (los clientes lo tomarian por una sesion caducada).

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: Json | null;
}

const send = async (baseUrl: string, method: string, route: string, body?: Json, token?: string): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'X-Client': 'mobile',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'seminari7-test';
const NEW_PASSWORD = 'seminari8-nueva';
const stamp = Date.now();

let server: TestServer;

// Crea un usuario por HTTP y entra con el: devuelve sus tokens
const newUser = async (name: string, email: string) => {
    const registered = await send(server.baseUrl, 'POST', '/auth/register', { name, email, password: PASSWORD });
    assert.equal(registered.status, 201);

    const session = await send(server.baseUrl, 'POST', '/auth/login', { email, password: PASSWORD });
    assert.equal(session.status, 200);

    return session.body as { token: string; refreshToken: string; user: Json };
};

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('PUT /users/me', () => {
    it('cambia el nombre y el email, y la respuesta trae el perfil sin contraseña', async () => {
        const marta = await newUser('Marta', `marta.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me', { name: 'Marta Nueva', email: `marta.nueva.${stamp}@example.com` }, marta.token);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.name, 'Marta Nueva');
        assert.equal(reply.body?.user.email, `marta.nueva.${stamp}@example.com`);
        assert.equal(reply.body?.user.role, 'USER');
        assert.equal(reply.body?.user.password, undefined);

        // Lo ve en su perfil y puede entrar con el email nuevo
        const me = await send(server.baseUrl, 'GET', '/users/me', undefined, marta.token);
        assert.equal(me.body?.user.name, 'Marta Nueva');

        const login = await send(server.baseUrl, 'POST', '/auth/login', { email: `marta.nueva.${stamp}@example.com`, password: PASSWORD });
        assert.equal(login.status, 200);
    });

    it('con solo el nombre vale, y la sesion sigue abierta', async () => {
        const ana = await newUser('Ana', `ana.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me', { name: 'Ana Maria' }, ana.token);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.user.email, `ana.${stamp}@example.com`);
        assert.equal((await send(server.baseUrl, 'GET', '/users/me', undefined, ana.token)).status, 200);
    });

    it('no deja cambiar el rol: 422 y el rol sigue igual', async () => {
        const luis = await newUser('Luis', `luis.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me', { name: 'Luis', role: 'ADMIN' }, luis.token);

        assert.equal(reply.status, 422);
        const me = await send(server.baseUrl, 'GET', '/users/me', undefined, luis.token);
        assert.equal(me.body?.user.role, 'USER');
    });

    it('un email que ya usa otra persona responde 409 y no cambia nada', async () => {
        const uno = await newUser('Uno', `uno.${stamp}@example.com`);
        await newUser('Dos', `dos.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me', { email: `dos.${stamp}@example.com` }, uno.token);

        assert.equal(reply.status, 409);
        const me = await send(server.baseUrl, 'GET', '/users/me', undefined, uno.token);
        assert.equal(me.body?.user.email, `uno.${stamp}@example.com`);
    });

    it('un body vacio, un nombre vacio o un email mal escrito responden 422', async () => {
        const eva = await newUser('Eva', `eva.${stamp}@example.com`);

        assert.equal((await send(server.baseUrl, 'PUT', '/users/me', {}, eva.token)).status, 422);
        assert.equal((await send(server.baseUrl, 'PUT', '/users/me', { name: '' }, eva.token)).status, 422);
        assert.equal((await send(server.baseUrl, 'PUT', '/users/me', { email: 'no-es-un-email' }, eva.token)).status, 422);
    });

    it('sin token responde 401', async () => {
        assert.equal((await send(server.baseUrl, 'PUT', '/users/me', { name: 'X' })).status, 401);
    });

    it('cada uno edita solo el suyo: los datos de otros no cambian', async () => {
        const a = await newUser('Ana A', `a.${stamp}@example.com`);
        const b = await newUser('Ben B', `b.${stamp}@example.com`);

        await send(server.baseUrl, 'PUT', '/users/me', { name: 'Ana Cambiada' }, a.token);

        const meB = await send(server.baseUrl, 'GET', '/users/me', undefined, b.token);
        assert.equal(meB.body?.user.name, 'Ben B');
    });
});

describe('PUT /users/me/password', () => {
    it('con la actual correcta responde 204, entra con la nueva y ya no con la antigua', async () => {
        const rosa = await newUser('Rosa', `rosa.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, rosa.token);

        assert.equal(reply.status, 204);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email: `rosa.${stamp}@example.com`, password: NEW_PASSWORD })).status, 200);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email: `rosa.${stamp}@example.com`, password: PASSWORD })).status, 401);
    });

    it('cierra las sesiones: ni el access token ni el refresh token de antes sirven', async () => {
        const pau = await newUser('Pau', `pau.${stamp}@example.com`);

        await send(server.baseUrl, 'PUT', '/users/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, pau.token);

        assert.equal((await send(server.baseUrl, 'GET', '/users/me', undefined, pau.token)).status, 401);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/refresh', { refreshToken: pau.refreshToken })).status, 401);
    });

    it('con la actual incorrecta responde 400 WRONG_PASSWORD, no 401, y no cambia nada', async () => {
        const iris = await newUser('Iris', `iris.${stamp}@example.com`);

        const reply = await send(server.baseUrl, 'PUT', '/users/me/password', { currentPassword: 'equivocada1', newPassword: NEW_PASSWORD }, iris.token);

        assert.equal(reply.status, 400);
        assert.equal(reply.body?.code, 'WRONG_PASSWORD');
        // La contraseña sigue siendo la de antes y la sesion sigue abierta
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email: `iris.${stamp}@example.com`, password: PASSWORD })).status, 200);
        assert.equal((await send(server.baseUrl, 'GET', '/users/me', undefined, iris.token)).status, 200);
    });

    it('una nueva de menos de 8 caracteres o sin la actual responde 422', async () => {
        const noa = await newUser('Noa', `noa.${stamp}@example.com`);

        assert.equal((await send(server.baseUrl, 'PUT', '/users/me/password', { currentPassword: PASSWORD, newPassword: 'corta' }, noa.token)).status, 422);
        assert.equal((await send(server.baseUrl, 'PUT', '/users/me/password', { newPassword: NEW_PASSWORD }, noa.token)).status, 422);
    });

    it('sin token responde 401', async () => {
        const reply = await send(server.baseUrl, 'PUT', '/users/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });

        assert.equal(reply.status, 401);
    });
});
