import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, insertRawDocument, readRawUser, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';
import { jpeg } from './helper/images';

// Tests del borrado real de los datos al eliminar la cuenta (DELETE /users/me), por HTTP contra la API
// de verdad: comidas, amistades, foto y datos personales. Lo de otras personas no se tiene que tocar.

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

let server: TestServer;
let double: S3Double;

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}@example.com`;

    assert.equal((await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD })).status, 201);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200);

    return logged.body as Json;
};

// Sube la foto de perfil y devuelve la clave del fichero en el servidor de ficheros
const subirFoto = async (user: Json) => {
    const form = new FormData();

    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'foto.jpg');

    const response = await fetch(`${server.baseUrl}/users/me/avatar`, { method: 'PUT', headers: { Authorization: `Bearer ${user.token}` }, body: form });

    assert.equal(response.status, 200, 'no se pudo subir la foto');

    const url: string = ((await response.json()) as Json).user.avatarUrl;

    return decodeURIComponent(url.split('/').pop() ?? '');
};

// Sube una foto de progreso y devuelve la clave del fichero en el servidor de ficheros (bucket privado)
const subirFotoProgreso = async (user: Json) => {
    const antes = new Set(double.keys());
    const form = new FormData();

    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'progreso.jpg');

    const response = await fetch(`${server.baseUrl}/users/me/progress-photos`, { method: 'POST', headers: { Authorization: `Bearer ${user.token}` }, body: form });

    assert.equal(response.status, 201, 'no se pudo subir la foto de progreso');

    const key = double.keys().find((item) => !antes.has(item));

    assert.ok(key, 'no se guardó el archivo de la foto de progreso');

    return key;
};

// Apunta una comida por la puerta de atrás: crearla por HTTP necesita un alimento del catálogo
const insertMeal = (user: Json) =>
    insertRawDocument(server.mongoUrl, 'meals', {
        user: new mongoose.Types.ObjectId(user.user._id),
        food: new mongoose.Types.ObjectId(),
        grams: 150,
        date: '2026-12-02',
        mealType: 'LUNCH'
    });

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('DELETE /users/me borra comidas, amistades, foto y datos personales', () => {
    it('Marta borra su cuenta y no queda nada suyo, pero lo de Dora sigue igual', async () => {
        const marta = await createUser('Marta');
        const dora = await createUser('Dora');
        const lucia = await createUser('Lucia');

        // Marta y Dora son amigas; Dora y Lucía también (esa no es de Marta)
        const solicitud = await call(server.baseUrl, 'POST', '/users/me/friends', marta.token, { email: dora.user.email });

        await call(server.baseUrl, 'POST', `/users/me/friends/${solicitud.body.friendship._id}/accept`, dora.token);

        const otra = await call(server.baseUrl, 'POST', '/users/me/friends', dora.token, { email: lucia.user.email });

        await call(server.baseUrl, 'POST', `/users/me/friends/${otra.body.friendship._id}/accept`, lucia.token);

        await insertMeal(marta);
        await insertMeal(dora);

        const fotoMarta = await subirFoto(marta);
        const fotoDora = await subirFoto(dora);
        const progresoMarta = [await subirFotoProgreso(marta), await subirFotoProgreso(marta)];
        const progresoDora = await subirFotoProgreso(dora);

        await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightKg: 60, calorieGoal: 2000 });

        const borrar = await call(server.baseUrl, 'DELETE', '/users/me', marta.token, { password: PASSWORD });

        assert.equal(borrar.status, 204, `no se pudo borrar la cuenta: ${JSON.stringify(borrar.body)}`);

        const idMarta = new mongoose.Types.ObjectId(marta.user._id);
        const idDora = new mongoose.Types.ObjectId(dora.user._id);

        assert.equal(await countRawDocuments(server.mongoUrl, 'meals', { user: idMarta }), 0, 'quedaron comidas de Marta');
        assert.equal(await countRawDocuments(server.mongoUrl, 'friendships', { $or: [{ requester: idMarta }, { recipient: idMarta }] }), 0, 'quedaron amistades de Marta');

        const amigasDeDora = await call(server.baseUrl, 'GET', '/users/me/friends', dora.token);

        assert.deepEqual(amigasDeDora.body.friends.map((f: Json) => f.name), ['Lucia'], 'Marta sigue en la lista de Dora');

        assert.equal(double.object(fotoMarta), undefined, 'la foto de Marta sigue en el servidor de ficheros');
        assert.equal(await countRawDocuments(server.mongoUrl, 'progressphotos', { owner: idMarta }), 0, 'quedaron fotos de progreso de Marta en la base');
        assert.deepEqual(progresoMarta.filter((key) => double.object(key) !== undefined), [], 'quedaron fotos de progreso de Marta en el servidor de ficheros');

        const enLaBase = await readRawUser(server.mongoUrl, `borrado-${marta.user._id}@borrado.invalid`);

        assert.ok(enLaBase, 'la cuenta tenía que quedar marcada como borrada con un email inventado');
        assert.equal(enLaBase.isDeleted, true);
        assert.equal(enLaBase.name, 'Usuario borrado');
        assert.equal(enLaBase.avatarUrl, null);
        assert.equal(enLaBase.weightKg, undefined, 'quedó su peso');
        assert.equal(enLaBase.calorieGoal, undefined, 'quedó su objetivo de calorías');
        assert.equal(enLaBase.password, '!', 'quedó el hash de su contraseña');
        assert.equal(await readRawUser(server.mongoUrl, marta.user.email), null, 'quedó su email real en la base');

        // Lo de Dora sigue igual
        assert.equal(await countRawDocuments(server.mongoUrl, 'meals', { user: idDora }), 1, 'se borró la comida de Dora');
        assert.ok(double.object(fotoDora), 'se borró la foto de Dora');
        assert.equal(await countRawDocuments(server.mongoUrl, 'progressphotos', { owner: idDora }), 1, 'se borró la foto de progreso de Dora');
        assert.ok(double.object(progresoDora), 'se borró el archivo de la foto de progreso de Dora');
    });

    it('con la contraseña equivocada no se borra nada', async () => {
        const nora = await createUser('Nora');
        const foto = await subirFoto(nora);

        await insertMeal(nora);

        const reply = await call(server.baseUrl, 'DELETE', '/users/me', nora.token, { password: 'no-es-la-buena' });

        assert.equal(reply.status, 400);
        assert.equal(await countRawDocuments(server.mongoUrl, 'meals', { user: new mongoose.Types.ObjectId(nora.user._id) }), 1, 'se borró una comida');
        assert.ok(double.object(foto), 'se borró la foto');
    });

    it('después de borrar la cuenta se puede registrar otra vez el mismo email', async () => {
        const vera = await createUser('Vera');

        assert.equal((await call(server.baseUrl, 'DELETE', '/users/me', vera.token, { password: PASSWORD })).status, 204);

        const otraVez = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name: 'Vera', email: vera.user.email, password: PASSWORD });

        assert.equal(otraVez.status, 201, `no se pudo volver a registrar: ${JSON.stringify(otraVez.body)}`);
    });
});
