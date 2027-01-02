import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests del peso corporal del propio usuario (/users/me/body-weights), por HTTP contra la API de verdad.
// Lo que se comprueba: que el peso se guarde con la fecha que se manda o con la de hoy, que un peso
// imposible responda 422 y no guarde nada, y que el dueño salga siempre del token y nunca del cuerpo.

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
const ROUTE = '/users/me/body-weights';
const COLLECTION = 'bodyweights';

let server: TestServer;
let ana: Json; // USER, la dueña del peso
let carla: Json; // USER, la otra

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

// El dia de hoy en el mismo formato que usa la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
    server = await startTestServer();

    ana = await createUser('Ana');
    carla = await createUser('Carla');
});

after(async () => {
    await server.close();
});

describe('POST /users/me/body-weights', () => {
    it('guarda el peso con la fecha de hoy si no se manda', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 78.5 });

        assert.equal(reply.status, 201, `no se guardó el peso: ${JSON.stringify(reply.body)}`);

        const weight = reply.body.bodyWeight;

        assert.equal(weight.weightKg, 78.5);
        assert.equal(String(weight.date).slice(0, 10), today());
        assert.equal(weight.owner, ana.user._id);
    });

    it('guarda la fecha que se manda', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 77, date: '2026-11-30' });

        assert.equal(reply.status, 201, `no se guardó el peso con fecha: ${JSON.stringify(reply.body)}`);
        assert.equal(String(reply.body.bodyWeight.date).slice(0, 10), '2026-11-30');
    });

    it('un peso imposible no se guarda y responde 422 con un mensaje claro', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION);

        for (const weightKg of [0, -5, 400.1, 500, 501]) {
            const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg });

            assert.equal(reply.status, 422, `el peso ${weightKg} debería responder 422: ${JSON.stringify(reply.body)}`);
            assert.equal(typeof reply.body?.message, 'string', `el peso ${weightKg} debe devolver un mensaje claro`);
            if (weightKg > 400) {
                assert.match(reply.body.message, /400/, `el mensaje para ${weightKg} debe indicar el techo: ${reply.body.message}`);
            }
        }

        const after = await countRawDocuments(server.mongoUrl, COLLECTION);

        assert.equal(after, before, 'un peso rechazado no debe guardarse en la base');
    });

    it('acepta el techo exacto de 400 kg', async () => {
        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 400, date: '2026-11-25' });

        assert.equal(reply.status, 201, `el límite superior de 400 kg debería guardarse: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.bodyWeight.weightKg, 400);
    });

    it('el dueño sale del token y no del cuerpo', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION);

        const reply = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 76, owner: carla.user._id });

        assert.equal(reply.status, 422, `el cuerpo no puede elegir el dueño: ${JSON.stringify(reply.body)}`);
        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION), before, 'no debe guardarse nada');
    });
});

describe('GET /users/me/body-weights', () => {
    it('devuelve los pesos del más reciente al más viejo', async () => {
        const nuevos: [number, string][] = [
            [80, '2026-11-28'],
            [81, '2026-12-02'],
            [82, '2026-11-30']
        ];

        for (const [weightKg, date] of nuevos) {
            const created = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg, date });

            assert.equal(created.status, 201, `no se pudo apuntar el peso del ${date}: ${JSON.stringify(created.body)}`);
        }

        const reply = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.equal(reply.status, 200, `el historial falló: ${JSON.stringify(reply.body)}`);

        const dates = reply.body.bodyWeights.map((weight: Json) => weight.date);

        assert.deepEqual([...dates].sort().reverse(), dates, `las fechas no vienen de la más reciente a la más vieja: ${JSON.stringify(dates)}`);
        assert.ok(dates.includes('2026-12-02') && dates.includes('2026-11-28'), 'el historial no trae los pesos apuntados');
    });

    it('cada uno ve solo los suyos y el que no apuntó nada ve la lista vacía', async () => {
        const deAna = await call(server.baseUrl, 'GET', ROUTE, ana.token);
        const deCarla = await call(server.baseUrl, 'GET', ROUTE, carla.token);

        assert.equal(deAna.status, 200, `el historial de Ana falló: ${JSON.stringify(deAna.body)}`);
        assert.ok(deAna.body.bodyWeights.length > 0, 'Ana debería tener pesos apuntados');
        assert.ok(
            deAna.body.bodyWeights.every((weight: Json) => weight.owner === ana.user._id),
            'el historial de Ana trae pesos de otro usuario'
        );

        assert.equal(deCarla.status, 200, `el historial de Carla falló: ${JSON.stringify(deCarla.body)}`);
        assert.deepEqual(deCarla.body.bodyWeights, [], 'el que no apuntó nada ve la lista vacía, no 404');
    });
});

describe('DELETE /users/me/body-weights/:bodyWeightId', () => {
    it('borra un peso propio y deja de aparecer en el historial', async () => {
        const created = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 79, date: '2026-11-27' });

        assert.equal(created.status, 201, `no se pudo apuntar el peso a borrar: ${JSON.stringify(created.body)}`);

        const id = created.body.bodyWeight._id;
        const deleted = await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, ana.token);

        assert.equal(deleted.status, 204, `no se pudo borrar el peso: ${JSON.stringify(deleted.body)}`);

        const list = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.ok(
            !list.body.bodyWeights.some((weight: Json) => weight._id === id),
            'el peso borrado sigue apareciendo en el historial'
        );
    });

    it('no deja borrar el peso de otro usuario', async () => {
        const created = await call(server.baseUrl, 'POST', ROUTE, ana.token, { weightKg: 77.5, date: '2026-11-26' });

        assert.equal(created.status, 201, `no se pudo apuntar el peso de Ana: ${JSON.stringify(created.body)}`);

        const id = created.body.bodyWeight._id;
        const reply = await call(server.baseUrl, 'DELETE', `${ROUTE}/${id}`, carla.token);

        assert.equal(reply.status, 404, `Carla no debería poder borrar el peso de Ana: ${JSON.stringify(reply.body)}`);

        const list = await call(server.baseUrl, 'GET', ROUTE, ana.token);

        assert.ok(list.body.bodyWeights.some((weight: Json) => weight._id === id), 'el peso de Ana se borró desde la sesión de otra');
    });

    it('un peso que no existe responde 404', async () => {
        const reply = await call(server.baseUrl, 'DELETE', `${ROUTE}/6ab3f2fe9c500204a7d5f999`, ana.token);

        assert.equal(reply.status, 404, `un id inexistente debería dar 404: ${JSON.stringify(reply.body)}`);
    });

    it('un id mal formado responde 400', async () => {
        const reply = await call(server.baseUrl, 'DELETE', `${ROUTE}/no-es-un-id`, ana.token);

        assert.equal(reply.status, 400, `un id mal formado debería dar 400: ${JSON.stringify(reply.body)}`);
    });
});
