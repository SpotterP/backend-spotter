import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests de la tarjeta #245: indicar dónde se ha entrenado (sin limitarse a gimnasios)
type Json = Record<string, any>;

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let marta: string;

const baseSession = (offsetMinutes: number) => {
    const start = new Date(Date.UTC(2026, 11, 20, 10, offsetMinutes, 0));
    const end = new Date(start.getTime() + 45 * 60 * 1000);
    return { startedAt: start.toISOString(), finishedAt: end.toISOString(), exercises: [] };
};

before(async () => {
    server = await startTestServer();
    await call(server.baseUrl, 'POST', '/auth/register', undefined, {
        name: 'Marta',
        email: 'marta.lugar@example.com',
        password: 'Password123!'
    });
    const login = await call(server.baseUrl, 'POST', '/auth/login', undefined, {
        email: 'marta.lugar@example.com',
        password: 'Password123!'
    });
    marta = login.body!.token as string;
});

after(async () => {
    await server?.close();
});

describe('lugar del entrenamiento (location)', () => {
    it('guarda y devuelve un lugar libre (calistenia, calle, ruta de running) en alta, listado y detalle', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, {
            ...baseSession(0),
            location: '  Parque de calistenia del Retiro  '
        });

        assert.equal(created.status, 201);
        assert.equal(created.body!.session.location, 'Parque de calistenia del Retiro');

        const id = created.body!.session._id as string;
        const detail = await call(server.baseUrl, 'GET', `/users/me/sessions/${id}`, marta);
        assert.equal(detail.status, 200);
        assert.equal(detail.body!.session.location, 'Parque de calistenia del Retiro');

        const list = await call(server.baseUrl, 'GET', '/users/me/sessions?page=1&limit=10', marta);
        assert.equal(list.status, 200);
        const found = (list.body!.sessions as Json[]).find((s) => s._id === id);
        assert.ok(found);
        assert.equal(found.location, 'Parque de calistenia del Retiro');
    });

    it('acepta entrenamientos sin lugar o con solo espacios sin guardar texto vacío', async () => {
        const sinLugar = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, baseSession(10));
        assert.equal(sinLugar.status, 201);
        assert.equal(sinLugar.body!.session.location, undefined);

        const espacios = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, {
            ...baseSession(20),
            location: '   '
        });
        assert.equal(espacios.status, 201);
        assert.equal(espacios.body!.session.location, undefined);
    });

    it('rechaza con 422 un lugar de más de 120 caracteres o que no sea texto', async () => {
        const beforeCount = await countRawDocuments(server.mongoUrl, 'workoutsessions');

        const tooLong = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, {
            ...baseSession(30),
            location: 'a'.repeat(121)
        });
        assert.equal(tooLong.status, 422);

        const wrongType = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, {
            ...baseSession(40),
            location: 12345 as unknown as string
        });
        assert.equal(wrongType.status, 422);

        const afterCount = await countRawDocuments(server.mongoUrl, 'workoutsessions');
        assert.equal(afterCount, beforeCount);
    });

    it('responde 401 si no hay sesión iniciada', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/sessions', undefined, {
            ...baseSession(50),
            location: 'Ruta del río'
        });
        assert.equal(reply.status, 401);
    });

    it('conserva el lugar al exportar e importar los datos y no lo expone en enlaces públicos', async () => {
        const created = await call(server.baseUrl, 'POST', '/users/me/sessions', marta, {
            ...baseSession(60),
            location: 'Circuito de barras en la playa'
        });
        assert.equal(created.status, 201);
        const sessionId = created.body!.session._id as string;

        const shared = await call(server.baseUrl, 'POST', `/users/me/sessions/${sessionId}/share`, marta);
        assert.equal(shared.status, 201);
        const pub = await call(server.baseUrl, 'GET', `/shared/sessions/${shared.body!.token}`);
        assert.equal(pub.status, 200);
        assert.equal(pub.body!.session.location, undefined);

        const exported = await call(server.baseUrl, 'GET', '/users/me/export', marta);
        assert.equal(exported.status, 200);
        const expSession = (exported.body!.sessions as Json[]).find((s) => s._id === sessionId);
        assert.equal(expSession?.location, 'Circuito de barras en la playa');

        // Otra cuenta importa el archivo y recupera también el lugar
        await call(server.baseUrl, 'POST', '/auth/register', undefined, {
            name: 'Otra',
            email: 'otra.lugar@example.com',
            password: 'Password123!'
        });
        const otraToken = (
            await call(server.baseUrl, 'POST', '/auth/login', undefined, {
                email: 'otra.lugar@example.com',
                password: 'Password123!'
            })
        ).body!.token as string;

        const imp = await call(server.baseUrl, 'POST', '/users/me/import', otraToken, {
            routines: [],
            sessions: [expSession]
        });
        assert.equal(imp.status, 200);
        assert.equal(imp.body!.sessions, 1);

        const otraList = await call(server.baseUrl, 'GET', '/users/me/sessions?page=1&limit=10', otraToken);
        assert.equal(otraList.body!.sessions[0].location, 'Circuito de barras en la playa');
    });
});
