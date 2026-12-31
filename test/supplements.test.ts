import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, findRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los suplementos del usuario (issue #224): Marta apunta lo que toma con la hora a la que quiere
// que se le recuerde, y lo consulta, lo cambia o lo borra. Lo que se mira es lo que vera la app por HTTP.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const stamp = Date.now();
const ROUTE = '/users/me/supplements';
const COLLECTION = 'supplements';

let server: TestServer;
let marta: string;
let ana: string;
let admin: string;

const call = async (method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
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

const login = async (email: string) => (await call('POST', '/auth/login', undefined, { email, password: PASSWORD })).body.token as string;

const createUser = async (name: string) => {
    const email = `${name}.${stamp}@example.com`;

    assert.equal((await call('POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201, `no se pudo registrar ${name}`);

    return email;
};

before(async () => {
    server = await startTestServer();

    const adminEmail = await createUser('jefe');

    await setUserRole(server.mongoUrl, adminEmail, 'ADMIN');

    marta = await login(await createUser('marta'));
    ana = await login(await createUser('ana'));
    admin = await login(adminEmail);
});

after(async () => {
    await server.close();
});

describe('POST /users/me/supplements', () => {
    it('guarda el suplemento con su dosis y su hora de recordatorio', async () => {
        const reply = await call('POST', ROUTE, marta, { name: 'Creatina', dose: '5 g', reminderTime: '08:30', notes: 'En ayunas' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.supplement.name, 'Creatina');
        assert.equal(reply.body.supplement.dose, '5 g');
        assert.equal(reply.body.supplement.reminderTime, '08:30');
        assert.equal(reply.body.supplement.notes, 'En ayunas');
        assert.equal(reply.body.supplement.isDeleted, false);
    });

    it('el nombre es obligatorio', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION, { isDeleted: false });

        for (const body of [{ dose: '5 g' }, { name: '' }, { name: '   ' }, undefined]) {
            const reply = await call('POST', ROUTE, marta, body);

            assert.equal(reply.status, 422, `debería responder 422 para ${JSON.stringify(body)}: ${JSON.stringify(reply.body)}`);
        }

        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION, { isDeleted: false }), before, 'un suplemento rechazado no debe guardarse');
    });

    it('una hora que no existe responde 422 y no guarda nada', async () => {
        const before = await countRawDocuments(server.mongoUrl, COLLECTION, { isDeleted: false });

        for (const reminderTime of ['25:00', '7:30', '08:60', 'ocho', '08']) {
            const reply = await call('POST', ROUTE, marta, { name: `Mal ${reminderTime}`, reminderTime });

            assert.equal(reply.status, 422, `la hora ${reminderTime} debería responder 422: ${JSON.stringify(reply.body)}`);
        }

        assert.equal(await countRawDocuments(server.mongoUrl, COLLECTION, { isDeleted: false }), before, 'un suplemento rechazado no debe guardarse');
    });

    it('acepta los extremos del día: 00:00 y 23:59', async () => {
        for (const reminderTime of ['00:00', '23:59']) {
            const reply = await call('POST', ROUTE, marta, { name: `Hora ${reminderTime}`, reminderTime });

            assert.equal(reply.status, 201, `la hora ${reminderTime} debería guardarse: ${JSON.stringify(reply.body)}`);
            assert.equal(reply.body.supplement.reminderTime, reminderTime);
        }
    });

    it('sin dosis ni hora también se guarda (no es obligatorio)', async () => {
        const reply = await call('POST', ROUTE, marta, { name: 'Vitamina D' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.supplement.reminderTime, undefined);
        assert.equal(reply.body.supplement.dose, undefined);
    });

    it('un campo de texto vacío se guarda como si no se hubiera enviado', async () => {
        const reply = await call('POST', ROUTE, marta, { name: 'Vitamina C', dose: '', reminderTime: '', notes: '' });

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.equal(reply.body.supplement.reminderTime, undefined, 'una hora vacía no es una hora');
        assert.equal(reply.body.supplement.dose, undefined);
        assert.equal(reply.body.supplement.notes, undefined);
    });

    it('sin sesión responde 401 y un ADMIN 403', async () => {
        assert.equal((await call('POST', ROUTE, undefined, { name: 'Creatina' })).status, 401);
        assert.equal((await call('POST', ROUTE, admin, { name: 'Creatina' })).status, 403);
    });
});

describe('GET /users/me/supplements', () => {
    it('devuelve mis suplementos por orden alfabético', async () => {
        const reply = await call('GET', ROUTE, marta);

        assert.equal(reply.status, 200);
        assert.ok(Array.isArray(reply.body.supplements));

        const names = reply.body.supplements.map((s: Json) => s.name);

        assert.deepEqual(names, [...names].sort((a: string, b: string) => a.localeCompare(b)), 'la lista no sale ordenada');
        assert.ok(names.includes('Creatina'));
        assert.ok(names.includes('Vitamina D'));
    });

    it('quien no ha apuntado ninguno ve la lista vacía', async () => {
        const reply = await call('GET', ROUTE, ana);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body.supplements, []);
    });

    it('cada uno ve solo los suyos', async () => {
        await call('POST', ROUTE, ana, { name: 'Omega 3', reminderTime: '21:00' });

        const deMarta = await call('GET', ROUTE, marta);
        const deAna = await call('GET', ROUTE, ana);

        assert.ok(!deMarta.body.supplements.some((s: Json) => s.name === 'Omega 3'), 'Marta ve un suplemento de Ana');
        assert.deepEqual(deAna.body.supplements.map((s: Json) => s.name), ['Omega 3']);
    });

    it('sin sesión responde 401', async () => {
        assert.equal((await call('GET', ROUTE)).status, 401);
    });
});

describe('PUT /users/me/supplements/:supplementId', () => {
    it('cambia los datos del suplemento', async () => {
        const created = await call('POST', ROUTE, marta, { name: 'Magnesio', dose: '2 capsulas', reminderTime: '22:00' });

        const reply = await call('PUT', `${ROUTE}/${created.body.supplement._id}`, marta, { name: 'Magnesio citrato', reminderTime: '23:00' });

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.supplement.name, 'Magnesio citrato');
        assert.equal(reply.body.supplement.reminderTime, '23:00');
        // Lo que no se envia se queda vacio: la peticion reemplaza el suplemento entero
        assert.equal(reply.body.supplement.dose, undefined, 'la dosis vieja se quedó guardada');

        const listed = await call('GET', ROUTE, marta);
        const saved = listed.body.supplements.find((s: Json) => s._id === created.body.supplement._id);

        assert.equal(saved.name, 'Magnesio citrato');
    });

    it('dejar vacío lo que se quiere borrar funciona igual que no enviarlo', async () => {
        const created = await call('POST', ROUTE, marta, { name: 'Omega 3', dose: '1 capsula', reminderTime: '21:00', notes: 'Con la cena' });

        const reply = await call('PUT', `${ROUTE}/${created.body.supplement._id}`, marta, { name: 'Omega 3', dose: '', reminderTime: '' });

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body.supplement.dose, undefined, 'la dosis vacía se quedó guardada');
        assert.equal(reply.body.supplement.reminderTime, undefined, 'la hora vacía se quedó guardada');
        // La nota no se envía: se borra, como el resto de lo que no va
        assert.equal(reply.body.supplement.notes, undefined);
    });

    it('el nombre sigue siendo obligatorio al actualizar', async () => {
        const created = await call('POST', ROUTE, marta, { name: 'Zinc' });

        assert.equal((await call('PUT', `${ROUTE}/${created.body.supplement._id}`, marta, { dose: '1' })).status, 422);
    });

    it('el suplemento de otra persona responde 404 y no se toca', async () => {
        const created = await call('POST', ROUTE, ana, { name: 'Hierro', reminderTime: '09:00' });

        const reply = await call('PUT', `${ROUTE}/${created.body.supplement._id}`, marta, { name: 'Hierro robado' });

        assert.equal(reply.status, 404, JSON.stringify(reply.body));

        const listed = await call('GET', ROUTE, ana);

        assert.equal(listed.body.supplements.find((s: Json) => s._id === created.body.supplement._id).name, 'Hierro');
    });

    it('un id mal formado responde 400 y uno que no existe 404', async () => {
        assert.equal((await call('PUT', `${ROUTE}/no-es-un-id`, marta, { name: 'X' })).status, 400);
        assert.equal((await call('PUT', `${ROUTE}/6ab3f2fe9c500204a7d5f999`, marta, { name: 'X' })).status, 404);
    });

    it('sin sesión responde 401', async () => {
        assert.equal((await call('PUT', `${ROUTE}/6ab3f2fe9c500204a7d5f999`, undefined, { name: 'X' })).status, 401);
    });
});

describe('DELETE /users/me/supplements/:supplementId', () => {
    it('borra mi suplemento y deja de salir en la lista', async () => {
        const created = await call('POST', ROUTE, marta, { name: 'Borrar', reminderTime: '10:00' });
        const id = created.body.supplement._id;

        assert.equal((await call('DELETE', `${ROUTE}/${id}`, marta)).status, 204);

        const listed = await call('GET', ROUTE, marta);

        assert.ok(!listed.body.supplements.some((s: Json) => s._id === id), 'el suplemento borrado sigue en la lista');
        assert.equal((await call('DELETE', `${ROUTE}/${id}`, marta)).status, 404, 'borrar dos veces debería ser 404');
    });

    it('el borrado es lógico: el registro sigue en la base marcado como borrado', async () => {
        const created = await call('POST', ROUTE, marta, { name: 'Logico' });
        const id = created.body.supplement._id;

        assert.equal((await call('DELETE', `${ROUTE}/${id}`, marta)).status, 204);

        const [raw] = await findRawDocuments(server.mongoUrl, COLLECTION, { _id: new mongoose.Types.ObjectId(id) });

        assert.ok(raw, 'el suplemento desapareció de la base en vez de quedar borrado lógicamente');
        assert.equal(raw.isDeleted, true);
        assert.ok(raw.deletedAt, 'no se apuntó cuándo se borró');
    });

    it('no deja borrar el suplemento de otra persona', async () => {
        const created = await call('POST', ROUTE, ana, { name: 'Intocable' });
        const id = created.body.supplement._id;

        assert.equal((await call('DELETE', `${ROUTE}/${id}`, marta)).status, 404);

        const listed = await call('GET', ROUTE, ana);

        assert.ok(listed.body.supplements.some((s: Json) => s._id === id), 'Ana perdió un suplemento suyo');
    });

    it('sin sesión responde 401', async () => {
        assert.equal((await call('DELETE', `${ROUTE}/6ab3f2fe9c500204a7d5f999`)).status, 401);
    });
});
