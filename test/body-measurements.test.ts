import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests de las medidas corporales (/users/me/body-measurements), por HTTP contra la API de verdad.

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
const ROUTE = '/users/me/body-measurements';
const COLLECTION = 'bodymeasurements';

let server: TestServer;
let ana: Json;
let carla: Json;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, JSON.stringify(registered.body));

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, JSON.stringify(logged.body));

    return logged.body as Json;
};

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
});

after(async () => {
    await server.close();
});

describe('Medidas corporales', () => {
    it('guarda solo las medidas que se mandan, con la fecha de hoy', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { waistCm: 74.5, armCm: 31 });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));

        const saved = reply.body.bodyMeasurement;

        assert.equal(saved.waistCm, 74.5);
        assert.equal(saved.armCm, 31);
        assert.equal(saved.chestCm, undefined);
        assert.equal(saved.date, new Date().toISOString().slice(0, 10));
        assert.equal(saved.owner, ana.user._id);
    });

    it('no guarda nada sin body, sin medidas, fuera de rango o con el dueño en el cuerpo', async () => {
        const count = await countRawDocuments(server.mongoUrl, COLLECTION);
        const bodies = [undefined, {}, { date: '2026-11-30' }, { waistCm: 5 }, { chestCm: 301 }, { waistCm: 74, owner: carla.user._id }, { waistCm: 74, date: '2026-02-30' }];

        for (const body of bodies) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, body);

            assert.equal(reply.status, 422, `${JSON.stringify(body)} debería responder 422`);
        }

        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), count);
    });

    it('lista de la más reciente a la más vieja, solo las propias', async () => {
        await call(server.baseUrl, 'POST', ROUTE, ana.token, { hipsCm: 96, date: '2026-10-01' });
        await call(server.baseUrl, 'POST', ROUTE, ana.token, { hipsCm: 95, date: '2026-11-01' });

        const mine = await call(server.baseUrl, 'GET', ROUTE, ana.token);
        const dates = mine.body.bodyMeasurements.map((item: Json) => item.date);

        assert.equal(mine.status, 200);
        assert.equal(dates.length, 3);
        assert.deepEqual([...dates].sort().reverse(), dates);

        const other = await call(server.baseUrl, 'GET', ROUTE, carla.token);

        assert.deepEqual(other.body.bodyMeasurements, []);
    });

    it('borra las propias y las de otra persona responden 404', async () => {
        const id = (await call(server.baseUrl, 'POST', ROUTE, ana.token, { thighCm: 55 })).body.bodyMeasurement._id;

        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, carla.token)).status, 404);
        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, ana.token)).status, 204);
        assert.equal((await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, ana.token)).status, 404);

        const list = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.ok(!list.body.bodyMeasurements.some((item: Json) => item._id === id));
    });

    it('sin sesión responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'GET', ROUTE)).status, 401);
        assert.equal((await call(server.baseUrl, 'POST', ROUTE, undefined, { waistCm: 70 })).status, 401);
    });

    it('salen en el export, se importan una sola vez y se borran con la cuenta', async () => {
        const file = (await call(server.baseUrl, 'GET', '/users/me/export', ana.token)).body;

        assert.equal(file.bodyMeasurements.length, 3);

        const first = await call(server.baseUrl, 'POST', '/users/me/import', carla.token, file);
        const second = await call(server.baseUrl, 'POST', '/users/me/import', carla.token, file);

        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(first.body.bodyMeasurements, 3);
        assert.equal(second.body.bodyMeasurements, 0);

        const deleted = await call(server.baseUrl, 'DELETE', '/users/me', ana.token, { password: PASSWORD });

        assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
        // Quedan las 3 que importó Carla: lo de los demás no se toca
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), 3);
    });
});
