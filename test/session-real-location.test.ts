import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

// Tests de la tarjeta #257: guardar y servir la ubicación real (coordenadas) de cada entreno
type Json = Record<string, any>;

const call = async (method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

let server: TestServer;
let marta: string;
let dora: string;
let doraId: string;
let martaId: string;

let minute = 0;

const baseSession = () => {
    minute += 1;
    const start = new Date(Date.UTC(2026, 11, 20, 8, 0, 0) + minute * 60 * 1000);
    const end = new Date(start.getTime() + 45 * 60 * 1000);
    return { startedAt: start.toISOString(), finishedAt: end.toISOString(), exercises: [] };
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.real@example.com`;
    const registered = await call('POST', '/auth/register', undefined, { name, email, password: 'Password123!' });
    const login = await call('POST', '/auth/login', undefined, { email, password: 'Password123!' });

    return { token: login.body!.token as string, id: registered.body!.user._id as string, email };
};

const BARCELONA = { latitude: 41.3948, longitude: 2.1596, address: 'Av. Diagonal 440, Barcelona', placeId: 'ChIJ5TCOcRaYpBIRCmZHTz37sEQ' };

before(async () => {
    server = await startTestServer();
    const m = await createUser('Marta');
    const d = await createUser('Dora');
    marta = m.token;
    martaId = m.id;
    dora = d.token;
    doraId = d.id;

    // Marta y Dora son amigas
    await call('POST', '/users/me/friends', marta, { email: d.email });
    const pending = await call('GET', '/users/me/friends', dora);
    await call('POST', `/users/me/friends/${pending.body!.requests[0]._id}/accept`, dora);
});

after(async () => {
    await server?.close();
});

describe('ubicación real del entrenamiento (coordinates)', () => {
    it('guarda la ubicación real y la devuelve en alta, detalle, listado, historial de rutina y exportación', async () => {
        const workout = await call('POST', '/users/me/workouts', marta, { name: 'Pierna' });
        assert.equal(workout.status, 201);
        const workoutId = workout.body!.workout._id as string;

        const created = await call('POST', '/users/me/sessions', marta, {
            ...baseSession(),
            workout: workoutId,
            location: 'Gimnasio Diagonal',
            coordinates: BARCELONA
        });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.deepEqual(created.body!.session.coordinates, BARCELONA);
        assert.equal(created.body!.session.location, 'Gimnasio Diagonal');

        const id = created.body!.session._id as string;

        const detail = await call('GET', `/users/me/sessions/${id}`, marta);
        assert.equal(detail.status, 200);
        assert.deepEqual(detail.body!.session.coordinates, BARCELONA);

        const list = await call('GET', '/users/me/sessions?page=1&limit=50', marta);
        assert.deepEqual((list.body!.sessions as Json[]).find((s) => s._id === id)?.coordinates, BARCELONA);

        const history = await call('GET', `/users/me/workouts/${workoutId}/history`, marta);
        assert.equal(history.status, 200);
        assert.deepEqual((history.body!.sessions as Json[]).find((s) => s._id === id)?.coordinates, BARCELONA);

        const exported = await call('GET', '/users/me/export', marta);
        assert.deepEqual((exported.body!.sessions as Json[]).find((s) => s._id === id)?.coordinates, BARCELONA);
    });

    it('guarda coordenadas sin lugar de texto, y solo con latitud y longitud', async () => {
        const created = await call('POST', '/users/me/sessions', marta, { ...baseSession(), coordinates: { latitude: 40.4168, longitude: -3.7038 } });
        assert.equal(created.status, 201);
        assert.deepEqual(created.body!.session.coordinates, { latitude: 40.4168, longitude: -3.7038 });
        assert.equal(created.body!.session.location, undefined);
    });

    it('acepta las coordenadas del límite y no pierde el 0', async () => {
        for (const [latitude, longitude] of [[0, 0], [-90, -180], [90, 180]]) {
            const created = await call('POST', '/users/me/sessions', marta, { ...baseSession(), coordinates: { latitude, longitude } });
            assert.equal(created.status, 201, JSON.stringify(created.body));
            assert.deepEqual(created.body!.session.coordinates, { latitude, longitude });

            const detail = await call('GET', `/users/me/sessions/${created.body!.session._id}`, marta);
            assert.deepEqual(detail.body!.session.coordinates, { latitude, longitude });
        }
    });

    it('no guarda address ni placeId vacíos o con solo espacios', async () => {
        const created = await call('POST', '/users/me/sessions', marta, {
            ...baseSession(),
            coordinates: { latitude: 1, longitude: 2, address: '   ', placeId: '' }
        });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.deepEqual(created.body!.session.coordinates, { latitude: 1, longitude: 2 });

        const trimmed = await call('POST', '/users/me/sessions', marta, {
            ...baseSession(),
            coordinates: { latitude: 1, longitude: 2, address: '  Calle Mayor 1  ', placeId: '  abc  ' }
        });
        assert.deepEqual(trimmed.body!.session.coordinates, { latitude: 1, longitude: 2, address: 'Calle Mayor 1', placeId: 'abc' });
    });

    it('sigue funcionando igual sin coordenadas (solo lugar o nada)', async () => {
        const soloLugar = await call('POST', '/users/me/sessions', marta, { ...baseSession(), location: 'Parque' });
        assert.equal(soloLugar.status, 201);
        assert.equal(soloLugar.body!.session.location, 'Parque');
        assert.equal(soloLugar.body!.session.coordinates, undefined);

        const nada = await call('POST', '/users/me/sessions', marta, baseSession());
        assert.equal(nada.status, 201);
        assert.equal(nada.body!.session.coordinates, undefined);
    });

    it('rechaza con 422 las coordenadas inválidas y no guarda nada', async () => {
        const beforeCount = await countRawDocuments(server.mongoUrl, 'workoutsessions');

        const invalid: Json[] = [
            { longitude: 2 },
            { latitude: 2 },
            { latitude: 91, longitude: 0 },
            { latitude: -90.1, longitude: 0 },
            { latitude: 0, longitude: 181 },
            { latitude: 0, longitude: -180.1 },
            { latitude: 'norte', longitude: 0 },
            { latitude: 0, longitude: null },
            { latitude: 0, longitude: 0, address: 'a'.repeat(201) },
            { latitude: 0, longitude: 0, placeId: 'a'.repeat(121) }
        ];

        for (const coordinates of invalid) {
            const reply = await call('POST', '/users/me/sessions', marta, { ...baseSession(), coordinates });
            assert.equal(reply.status, 422, JSON.stringify(coordinates));
        }

        assert.equal(await countRawDocuments(server.mongoUrl, 'workoutsessions'), beforeCount);
    });

    it('no expone la ubicación en el enlace público ni a las amigas', async () => {
        const created = await call('POST', '/users/me/sessions', marta, { ...baseSession(), location: 'Mi gimnasio', coordinates: BARCELONA });
        const id = created.body!.session._id as string;

        const shared = await call('POST', `/users/me/sessions/${id}/share`, marta);
        assert.equal(shared.status, 201);
        const pub = await call('GET', `/shared/sessions/${shared.body!.token}`);
        assert.equal(pub.status, 200);
        assert.equal(pub.body!.session.coordinates, undefined);
        assert.equal(pub.body!.session.location, undefined);

        const friendList = await call('GET', `/users/me/friends/${martaId}/sessions`, dora);
        assert.equal(friendList.status, 200);
        assert.ok((friendList.body!.sessions as Json[]).length > 0);
        for (const session of friendList.body!.sessions as Json[]) {
            assert.equal(session.coordinates, undefined);
            assert.equal(session.location, undefined);
        }

        const friendDetail = await call('GET', `/users/me/friends/${martaId}/sessions/${id}`, dora);
        assert.equal(friendDetail.status, 200);
        assert.equal(friendDetail.body!.session.coordinates, undefined);
        assert.equal(friendDetail.body!.session.location, undefined);

        assert.ok(doraId);
    });

    it('conserva las coordenadas al exportar e importar', async () => {
        const created = await call('POST', '/users/me/sessions', marta, { ...baseSession(), coordinates: BARCELONA });
        const id = created.body!.session._id as string;

        const exported = await call('GET', '/users/me/export', marta);
        const expSession = (exported.body!.sessions as Json[]).find((s) => s._id === id);

        const imp = await call('POST', '/users/me/import', dora, { routines: [], sessions: [expSession] });
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body!.sessions, 1);

        const list = await call('GET', '/users/me/sessions?page=1&limit=10', dora);
        assert.deepEqual(list.body!.sessions[0].coordinates, BARCELONA);
    });
});
