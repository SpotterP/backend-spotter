import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, insertRawDocument, readRawUser, setUserRole, startTestServer, TestServer, updateRawUser } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';
import { jpeg } from './helper/images';

// Tests del borrado real de los datos al eliminar la cuenta (DELETE /users/me), por HTTP contra la API
// de verdad: comidas, suplementos, amistades, foto y datos personales. Lo de otras personas no se tiene que tocar.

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

// Crea un entrenamiento hecho con una foto y devuelve la clave del archivo en el servidor de ficheros
const subirFotoEntreno = async (user: Json) => {
    const sesion = await call(server.baseUrl, 'POST', '/users/me/sessions', user.token, { startedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T11:00:00.000Z', exercises: [] });

    assert.equal(sesion.status, 201, `no se pudo crear el entrenamiento: ${JSON.stringify(sesion.body)}`);

    const antes = new Set(double.keys());
    const form = new FormData();

    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'entreno.jpg');

    const response = await fetch(`${server.baseUrl}/users/me/sessions/${sesion.body.session._id}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${user.token}` }, body: form });

    assert.equal(response.status, 201, 'no se pudo subir la foto del entrenamiento');

    const nueva = double.keys().find((item) => !antes.has(item));

    assert.ok(nueva, 'no se guardó el archivo de la foto del entrenamiento');

    return nueva;
};

// Le da a una persona de todo: foto de perfil, fotos de progreso y de entrenos, rutina, peso, medida, comida
const llenarDeDatos = async (user: Json) => {
    const owner = new mongoose.Types.ObjectId(user.user._id);
    const archivos = [await subirFoto(user), await subirFotoProgreso(user), await subirFotoEntreno(user)];

    await insertRawDocument(server.mongoUrl, 'workouts', { owner, name: 'Pierna', exercises: [] });
    await insertRawDocument(server.mongoUrl, 'bodyweights', { owner, weightKg: 60, date: '2026-12-01' });
    await insertRawDocument(server.mongoUrl, 'bodymeasurements', { owner, date: '2026-12-01', waistCm: 70 });
    await insertRawDocument(server.mongoUrl, 'heartrates', { owner, bpm: 62, date: '2026-12-01' });
    await insertRawDocument(server.mongoUrl, 'readinesssignals', { owner, date: '2026-12-01', sleepHours: 7, source: 'MANUAL' });
    await insertMeal(user);
    await insertRawDocument(server.mongoUrl, 'supplements', { owner, name: 'Creatina', dose: '5 g', reminderTime: '08:30' });

    return archivos;
};

// Cuantos registros suyos quedan en cada coleccion
const registrosDe = async (user: Json) => {
    const id = new mongoose.Types.ObjectId(user.user._id);

    return {
        workouts: await countRawDocuments(server.mongoUrl, 'workouts', { owner: id }),
        sessions: await countRawDocuments(server.mongoUrl, 'workoutsessions', { user: id }),
        weights: await countRawDocuments(server.mongoUrl, 'bodyweights', { owner: id }),
        measurements: await countRawDocuments(server.mongoUrl, 'bodymeasurements', { owner: id }),
        heartRates: await countRawDocuments(server.mongoUrl, 'heartrates', { owner: id }),
        readiness: await countRawDocuments(server.mongoUrl, 'readinesssignals', { owner: id }),
        meals: await countRawDocuments(server.mongoUrl, 'meals', { user: id }),
        supplements: await countRawDocuments(server.mongoUrl, 'supplements', { owner: id }),
        progress: await countRawDocuments(server.mongoUrl, 'progressphotos', { owner: id }),
        friendships: await countRawDocuments(server.mongoUrl, 'friendships', { $or: [{ requester: id }, { recipient: id }] })
    };
};

const hacerseAmigas = async (a: Json, b: Json) => {
    const solicitud = await call(server.baseUrl, 'POST', '/users/me/friends', a.token, { email: b.user.email });

    assert.equal(solicitud.status, 201, `no se pudo pedir la amistad: ${JSON.stringify(solicitud.body)}`);
    assert.equal((await call(server.baseUrl, 'POST', `/users/me/friends/${solicitud.body.friendship._id}/accept`, b.token)).status, 200);
};

const NADA = { workouts: 0, sessions: 0, weights: 0, measurements: 0, heartRates: 0, readiness: 0, meals: 0, supplements: 0, progress: 0, friendships: 0 };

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

        await call(server.baseUrl, 'PUT', '/users/me', marta.token, { weightKg: 60, weightGoalKg: 55, calorieGoal: 2000 });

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
        assert.equal(enLaBase.weightGoalKg, undefined, 'quedó su objetivo de peso');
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

    it('con una avatarUrl que no se puede leer, la cuenta se borra igual y devuelve 204', async () => {
        const lola = await createUser('Lola');

        await insertMeal(lola);
        await updateRawUser(server.mongoUrl, lola.user.email, { avatarUrl: 'http://127.0.0.1:1/exercise-media/%E0%A4%A' });

        const borrar = await call(server.baseUrl, 'DELETE', '/users/me', lola.token, { password: PASSWORD });

        assert.equal(borrar.status, 204, `no se pudo borrar la cuenta: ${JSON.stringify(borrar.body)}`);
        assert.equal(await countRawDocuments(server.mongoUrl, 'meals', { user: new mongoose.Types.ObjectId(lola.user._id) }), 0, 'quedaron comidas de Lola');
        assert.equal(await readRawUser(server.mongoUrl, lola.user.email), null, 'quedó su email real en la base');
    });

    it('después de borrar la cuenta se puede registrar otra vez el mismo email', async () => {
        const vera = await createUser('Vera');

        assert.equal((await call(server.baseUrl, 'DELETE', '/users/me', vera.token, { password: PASSWORD })).status, 204);

        const otraVez = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name: 'Vera', email: vera.user.email, password: PASSWORD });

        assert.equal(otraVez.status, 201, `no se pudo volver a registrar: ${JSON.stringify(otraVez.body)}`);
    });
});

// El borrado definitivo de un ADMIN (DELETE /users/:userId/hard y DELETE /users/hard) borra lo mismo que
// cuando la persona borra su propia cuenta: sus registros y sus archivos. Lo de los demás no se toca.
describe('El borrado definitivo de un ADMIN borra también los datos y las fotos', () => {
    let admin: Json;

    before(async () => {
        admin = await createUser('Admin');

        await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
    });

    it('DELETE /users/:userId/hard borra sus registros y sus archivos, y lo de Olga sigue igual', async () => {
        const irene = await createUser('Irene');
        const olga = await createUser('Olga');

        await hacerseAmigas(irene, olga);

        const archivosIrene = await llenarDeDatos(irene);
        const archivosOlga = await llenarDeDatos(olga);

        const borrar = await call(server.baseUrl, 'DELETE', `/users/${irene.user._id}/hard`, admin.token);

        assert.equal(borrar.status, 204, `no se pudo borrar: ${JSON.stringify(borrar.body)}`);
        assert.equal(await readRawUser(server.mongoUrl, irene.user.email), null, 'el usuario sigue en la base');
        assert.deepEqual(await registrosDe(irene), NADA, 'quedaron registros de Irene');
        assert.deepEqual(archivosIrene.filter((nombre) => double.object(nombre) !== undefined), [], 'quedaron archivos de Irene');

        assert.deepEqual(await registrosDe(olga), { workouts: 1, sessions: 1, weights: 1, measurements: 1, heartRates: 1, readiness: 1, meals: 1, supplements: 1, progress: 1, friendships: 0 }, 'se tocaron los registros de Olga');
        assert.deepEqual(archivosOlga.filter((nombre) => double.object(nombre) === undefined), [], 'se borraron archivos de Olga');

        // Un id que no existe sigue respondiendo 404
        assert.equal((await call(server.baseUrl, 'DELETE', `/users/${irene.user._id}/hard`, admin.token)).status, 404);
    });

    it('DELETE /users/hard borra a varios con sus registros y archivos, y lo de Rosa sigue igual', async () => {
        const paula = await createUser('Paula');
        const quima = await createUser('Quima');
        const rosa = await createUser('Rosa');

        await hacerseAmigas(paula, rosa);
        await hacerseAmigas(rosa, quima);

        const archivos = [...(await llenarDeDatos(paula)), ...(await llenarDeDatos(quima))];
        const archivosRosa = await llenarDeDatos(rosa);
        const inexistente = String(new mongoose.Types.ObjectId());

        const borrar = await call(server.baseUrl, 'DELETE', '/users/hard', admin.token, { ids: [paula.user._id, quima.user._id, inexistente] });

        assert.equal(borrar.status, 200, `no se pudo borrar: ${JSON.stringify(borrar.body)}`);
        assert.deepEqual(borrar.body, { deleted: 2 });
        assert.deepEqual(await registrosDe(paula), NADA, 'quedaron registros de Paula');
        assert.deepEqual(await registrosDe(quima), NADA, 'quedaron registros de Quima');
        assert.deepEqual(archivos.filter((nombre) => double.object(nombre) !== undefined), [], 'quedaron archivos de Paula o Quima');

        assert.deepEqual(await registrosDe(rosa), { workouts: 1, sessions: 1, weights: 1, measurements: 1, heartRates: 1, readiness: 1, meals: 1, supplements: 1, progress: 1, friendships: 0 }, 'se tocaron los registros de Rosa');
        assert.deepEqual(archivosRosa.filter((nombre) => double.object(nombre) === undefined), [], 'se borraron archivos de Rosa');
    });
});
