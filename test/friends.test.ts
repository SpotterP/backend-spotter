import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests de los amigos del propio usuario (/users/me/friends), por HTTP contra la API de verdad.
// Lo que se comprueba: enviar y aceptar una solicitud, la lista, quitar a una amiga, los casos
// que fallan (repetida, a una misma, email que no existe, sin sesion) y que no se vea el email.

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
const ROUTE = '/users/me/friends';

let server: TestServer;

// Crea el usuario por HTTP y devuelve su sesion (token, refreshToken, user) y su email
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return { ...(logged.body as Json), email };
};

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('amigos', () => {
    it('Marta envia una solicitud, Ana la acepta y salen en la lista de las dos', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        // Marta envia la solicitud por email
        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });

        assert.equal(sent.status, 201);
        assert.equal(sent.body.friendship.status, 'PENDING');

        // Ana la ve como solicitud recibida y Marta como enviada, y todavia no son amigas
        const anaList = await call(server.baseUrl, 'GET', ROUTE, ana.token);
        const martaList = await call(server.baseUrl, 'GET', ROUTE, marta.token);

        assert.equal(anaList.status, 200);
        assert.equal(anaList.body.friends.length, 0);
        assert.equal(anaList.body.requests.length, 1);
        assert.equal(anaList.body.requests[0].user.name, 'Marta');
        assert.equal(martaList.body.sent.length, 1);
        assert.equal(martaList.body.requests.length, 0);

        // Marta no puede aceptar su propia solicitud
        const own = await call(server.baseUrl, 'POST', `${ROUTE}/${sent.body.friendship._id}/accept`, marta.token);

        assert.equal(own.status, 404);

        // Ana la acepta
        const accepted = await call(server.baseUrl, 'POST', `${ROUTE}/${sent.body.friendship._id}/accept`, ana.token);

        assert.equal(accepted.status, 200);
        assert.equal(accepted.body.friendship.status, 'ACCEPTED');

        // Ahora cada una sale en la lista de la otra, solo con id y nombre
        const anaAfter = await call(server.baseUrl, 'GET', ROUTE, ana.token);
        const martaAfter = await call(server.baseUrl, 'GET', ROUTE, marta.token);

        assert.deepEqual(anaAfter.body.friends.map((f: Json) => f.name), ['Marta']);
        assert.deepEqual(martaAfter.body.friends.map((f: Json) => f.name), ['Ana']);
        assert.equal(anaAfter.body.requests.length, 0);
        assert.equal(martaAfter.body.sent.length, 0);
        assert.equal(martaAfter.body.friends[0].email, undefined);

        // Aceptarla otra vez ya no se puede: no esta pendiente
        const again = await call(server.baseUrl, 'POST', `${ROUTE}/${sent.body.friendship._id}/accept`, ana.token);

        assert.equal(again.status, 404);
    });

    it('sin amigos ni solicitudes, las listas van vacias', async () => {
        const luis = await createUser('Luis');

        const list = await call(server.baseUrl, 'GET', ROUTE, luis.token);

        assert.equal(list.status, 200);
        assert.deepEqual(list.body, { friends: [], requests: [], sent: [] });
    });

    it('quitar a una amiga las quita a las dos', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });

        await call(server.baseUrl, 'POST', `${ROUTE}/${sent.body.friendship._id}/accept`, ana.token);

        const removed = await call(server.baseUrl, 'DELETE', `${ROUTE}/${ana.user._id}`, marta.token);

        assert.equal(removed.status, 204);

        const martaList = await call(server.baseUrl, 'GET', ROUTE, marta.token);
        const anaList = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(martaList.body.friends.length, 0);
        assert.equal(anaList.body.friends.length, 0);

        // Si ya no son amigas, volver a quitarla da 404
        const again = await call(server.baseUrl, 'DELETE', `${ROUTE}/${ana.user._id}`, marta.token);

        assert.equal(again.status, 404);
    });

    it('no se puede repetir la solicitud, ni enviarla en sentido contrario', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const first = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });

        assert.equal(first.status, 201);

        const repeated = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });
        const opposite = await call(server.baseUrl, 'POST', ROUTE, ana.token, { email: marta.email });

        assert.equal(repeated.status, 409);
        assert.equal(opposite.status, 409);

        // Sigue habiendo una sola solicitud
        const list = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(list.body.requests.length, 1);
    });

    it('no se puede enviar a una misma por username ni por email (400 con mensaje claro)', async () => {
        const marta = await createUser('Marta');
        const ownUsername = marta.user.username as string;

        assert.ok(ownUsername, 'la usuaria debe tener username');

        for (const payload of [{ username: ownUsername }, { username: `@${ownUsername.toUpperCase()}` }, { email: marta.email }]) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, payload);

            assert.equal(reply.status, 400, `debería responder 400 para ${JSON.stringify(payload)}: ${JSON.stringify(reply.body)}`);
            assert.equal(reply.body?.message, 'No puedes pedir amistad a ti misma');
        }

        const list = await call(server.baseUrl, 'GET', ROUTE, marta.token);

        assert.deepEqual(list.body, { friends: [], requests: [], sent: [] });
    });

    it('un username o email que no existe responde 404 con usuario no encontrado', async () => {
        const marta = await createUser('Marta');

        for (const payload of [{ username: 'nadie_existe_aqui' }, { email: 'nadie@example.com' }]) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, marta.token, payload);

            assert.equal(reply.status, 404, `debería responder 404 para ${JSON.stringify(payload)}: ${JSON.stringify(reply.body)}`);
            assert.deepEqual(reply.body, { message: 'Usuario no encontrado' });
        }
    });

    it('sin email o con un email mal escrito responde 422', async () => {
        const marta = await createUser('Marta');

        const withoutEmail = await call(server.baseUrl, 'POST', ROUTE, marta.token, {});
        const badEmail = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: 'esto-no-es-un-email' });

        assert.equal(withoutEmail.status, 422);
        assert.equal(badEmail.status, 422);
    });

    it('sin sesion responde 401', async () => {
        const post = await call(server.baseUrl, 'POST', ROUTE, undefined, { email: 'ana@example.com' });
        const get = await call(server.baseUrl, 'GET', ROUTE);

        assert.equal(post.status, 401);
        assert.equal(get.status, 401);
    });

    it('una solicitud de otra persona no se puede aceptar (404)', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');
        const carla = await createUser('Carla');

        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });
        const intruder = await call(server.baseUrl, 'POST', `${ROUTE}/${sent.body.friendship._id}/accept`, carla.token);

        assert.equal(intruder.status, 404);
    });

    it('Marta cancela una solicitud que envio (204) y desaparece de las dos listas', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });
        const deleted = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/${sent.body.friendship._id}`, marta.token);

        assert.equal(deleted.status, 204);

        const martaList = await call(server.baseUrl, 'GET', ROUTE, marta.token);
        const anaList = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(martaList.body.sent.length, 0);
        assert.equal(anaList.body.requests.length, 0);
    });

    it('Ana rechaza una solicitud que recibio (204) y Marta puede volver a enviarla', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });
        const deleted = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/${sent.body.friendship._id}`, ana.token);

        assert.equal(deleted.status, 204);

        const again = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });

        assert.equal(again.status, 201);
    });

    it('una solicitud ya aceptada no se puede borrar (404) y la amistad sigue', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');

        const sent = await call(server.baseUrl, 'POST', ROUTE, marta.token, { email: ana.email });
        const requestId = sent.body.friendship._id;

        await call(server.baseUrl, 'POST', `${ROUTE}/${requestId}/accept`, ana.token);

        const byMarta = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/${requestId}`, marta.token);
        const byAna = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/${requestId}`, ana.token);
        const list = await call(server.baseUrl, 'GET', ROUTE, marta.token);

        assert.equal(byMarta.status, 404);
        assert.equal(byAna.status, 404);
        assert.equal(list.body.friends.length, 1);
    });

    it('una solicitud entre otras personas no se puede borrar (404)', async () => {
        const marta = await createUser('Marta');
        const ana = await createUser('Ana');
        const carla = await createUser('Carla');

        const sent = await call(server.baseUrl, 'POST', ROUTE, ana.token, { email: carla.email });
        const intruder = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/${sent.body.friendship._id}`, marta.token);
        const carlaList = await call(server.baseUrl, 'GET', ROUTE, carla.token);

        assert.equal(intruder.status, 404);
        assert.equal(carlaList.body.requests.length, 1);
    });

    it('sin sesion responde 401 y con un id mal formado responde 400', async () => {
        const marta = await createUser('Marta');

        const noToken = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/6ab3f2fe9c500204a7d5f8a2`);
        const badId = await call(server.baseUrl, 'DELETE', `${ROUTE}/requests/abc`, marta.token);

        assert.equal(noToken.status, 401);
        assert.equal(badId.status, 400);
    });
});
