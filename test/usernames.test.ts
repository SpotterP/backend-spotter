import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests del nombre de usuario: se genera solo, se puede cambiar y sirve para añadir amigos, por HTTP.

type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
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
const stamp = Date.now();

let server: TestServer;
let marta: string;
let ana: string;

const createUser = async (name: string, mail: string) => {
    const email = `${mail}.${stamp}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD })).body.token as string;
};

const me = async (token: string) => (await call(server.baseUrl, 'GET', '/users/me', token)).body.user;

describe('nombre de usuario', () => {
    before(async () => {
        server = await startTestServer();
        marta = await createUser('María José', 'maria');
        ana = await createUser('María José', 'maria2');
    });

    after(async () => {
        await server.close();
    });

    it('sale del nombre, sin acentos ni espacios, y no se repite', async () => {
        const first = (await me(marta)).username;
        const second = (await me(ana)).username;

        assert.match(first, /^mariajose\d*$/);
        assert.match(second, /^mariajose\d+$/);
        assert.notEqual(first, second);
    });

    it('se puede cambiar y se guarda en minusculas', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', ana, { username: `Ana.${stamp}` });

        assert.equal(reply.status, 200);
        assert.equal((await me(ana)).username, `ana.${stamp}`);
    });

    it('uno ocupado responde 409 y uno mal escrito 422', async () => {
        const taken = await call(server.baseUrl, 'PUT', '/users/me', marta, { username: `ANA.${stamp}` });
        assert.equal(taken.status, 409);

        for (const username of ['ab', 'con espacios', 'x'.repeat(21), '']) {
            assert.equal((await call(server.baseUrl, 'PUT', '/users/me', marta, { username })).status, 422, username);
        }
    });

    it('se añade por nombre de usuario, con o sin @, y no se ve el email', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/friends', marta, { username: `@Ana.${stamp}` });
        assert.equal(reply.status, 201);

        const list = await call(server.baseUrl, 'GET', '/users/me/friends', marta);
        assert.equal(list.body.sent[0].user.username, `ana.${stamp}`);
        assert.equal(list.body.sent[0].user.email, undefined);
    });

    it('si no existe responde 404, y sin nombre ni email 422', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/friends', marta, { username: 'nadie.aqui' })).status, 404);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/friends', marta, {})).status, 422);
    });
});

describe('registro simultaneo', () => {
    it('dos personas con el mismo nombre se registran a la vez y las dos se crean', async () => {
        const local = await startTestServer();

        try {
            const respuestas = await Promise.all(
                ['a', 'b', 'c'].map((letra) =>
                    call(local.baseUrl, 'POST', '/auth/register', undefined, {
                        name: 'Marta Simultanea',
                        email: `simultanea.${letra}.${stamp}@example.com`,
                        password: PASSWORD
                    })
                )
            );

            assert.deepEqual(respuestas.map((r) => r.status), [201, 201, 201]);

            const nombres = respuestas.map((r) => r.body.user.username);

            assert.equal(new Set(nombres).size, 3);
        } finally {
            await local.close();
        }
    });

    it('con el email repetido sigue respondiendo 409', async () => {
        const local = await startTestServer();

        try {
            const body = { name: 'Marta Repetida', email: `repetida.${stamp}@example.com`, password: PASSWORD };

            assert.equal((await call(local.baseUrl, 'POST', '/auth/register', undefined, body)).status, 201);
            assert.equal((await call(local.baseUrl, 'POST', '/auth/register', undefined, body)).status, 409);
        } finally {
            await local.close();
        }
    });
});
