import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del catálogo de mascotas y de la mascota actual del usuario, por HTTP contra la API de verdad.
// Lo que se comprueba: que el catálogo trae las 32 especies (las 3 originales, las 13 siguientes y las 16 del
// artboard) y cada una con su id, su nombre y su estilo; que la especie elegida se guarda para el
// usuario del token (nunca para un id del cuerpo); que una especie inexistente responde 422; que quien
// no ha elegido ninguna ve null; y que sin sesión se responde 401.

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
const CATALOG_ROUTE = '/pets';
const MY_PET_ROUTE = '/users/me/pet';

let server: TestServer;
let marta: Json; // USER, la dueña de la mascota
let otra: Json; // USER, la otra
let admin: Json; // ADMIN, no tiene mascota (403)

// Crea el usuario por HTTP y devuelve su sesión (token, refreshToken, user)
const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.${Date.now()}@example.com`;

    const registered = await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: PASSWORD });

    assert.equal(registered.status, 201, `no se pudo registrar a ${name}: ${JSON.stringify(registered.body)}`);

    const logged = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: PASSWORD });

    assert.equal(logged.status, 200, `no se pudo entrar como ${name}: ${JSON.stringify(logged.body)}`);

    return logged.body as Json;
};

before(async () => {
    server = await startTestServer();

    marta = await createUser('Marta');
    otra = await createUser('Otra');
    admin = await createUser('Admin');

    // El ADMIN se asciende por la puerta de atras: nadie se asciende a si mismo por HTTP
    await setUserRole(server.mongoUrl, admin.user.email, 'ADMIN');
});

after(async () => {
    await server.close();
});

describe('GET /pets', () => {
    it('el catálogo tiene más de una especie, con Dragón y Panda', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE, marta.token);

        assert.equal(reply.status, 200, `el catálogo falló: ${JSON.stringify(reply.body)}`);

        const pets = reply.body.pets;

        assert.ok(Array.isArray(pets) && pets.length > 1, `el catálogo no trae más de una especie: ${JSON.stringify(reply.body)}`);

        const names = pets.map((pet: Json) => pet.name);

        assert.ok(names.includes('Dragón'), 'falta el Dragón en el catálogo');
        assert.ok(names.includes('Panda'), 'falta el Panda en el catálogo');
    });

    it('el catálogo tiene también las especies nuevas (tiburón, búho, pingüino, unicornio y koala)', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE, marta.token);

        assert.equal(reply.status, 200);

        const esperadas: Array<[string, string]> = [
            ['tiburon', 'Tiburón'],
            ['buho', 'Búho'],
            ['pinguino', 'Pingüino'],
            ['unicornio', 'Unicornio'],
            ['koala', 'Koala']
        ];

        for (const [id, name] of esperadas) {
            const pet = reply.body.pets.find((item: Json) => item.id === id);

            assert.ok(pet, `falta la especie ${id} en el catálogo`);
            assert.equal(pet.name, name, `el nombre de ${id} no es ${name}`);
            assert.ok(['masculino', 'mono'].includes(pet.style), `el estilo de ${id} no es masculino ni mono`);
        }
    });

    it('el catálogo sirve las 32 especies con su id, nombre y estilo exactos', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE, marta.token);

        assert.equal(reply.status, 200);

        const pets = reply.body.pets as Json[];

        assert.equal(pets.length, 32, `el catálogo debería traer 32 especies y trae ${pets.length}`);
        assert.equal(new Set(pets.map((pet) => pet.id)).size, 32, 'el catálogo no puede repetir una especie');

        // Las 13 de antes (sin tocar) y las 16 nuevas, con el id, el nombre y el estilo del artboard
        const esperadas: Array<[string, string, string]> = [
            ['osi', 'Osi', 'masculino'],
            ['zori', 'Zori', 'mono'],
            ['michi', 'Michi', 'mono'],
            ['dragon', 'Dragón', 'masculino'],
            ['panda', 'Panda', 'mono'],
            ['perro', 'Perro', 'masculino'],
            ['gato', 'Gato', 'mono'],
            ['tigre', 'Tigre', 'masculino'],
            ['zorro', 'Zorro', 'mono'],
            ['lobo', 'Lobo', 'masculino'],
            ['conejo', 'Conejo', 'mono'],
            ['tiburon', 'Tiburón', 'masculino'],
            ['buho', 'Búho', 'mono'],
            ['pinguino', 'Pingüino', 'mono'],
            ['unicornio', 'Unicornio', 'mono'],
            ['koala', 'Koala', 'mono'],
            ['leon', 'León', 'masculino'],
            ['elefante', 'Elefante', 'masculino'],
            ['jirafa', 'Jirafa', 'mono'],
            ['mono', 'Mono', 'masculino'],
            ['rana', 'Rana', 'mono'],
            ['tortuga', 'Tortuga', 'masculino'],
            ['ballena', 'Ballena', 'masculino'],
            ['delfin', 'Delfín', 'mono'],
            ['pulpo', 'Pulpo', 'masculino'],
            ['abeja', 'Abeja', 'mono'],
            ['mariposa', 'Mariposa', 'mono'],
            ['dinosaurio', 'Dinosaurio', 'masculino'],
            ['hipopotamo', 'Hipopótamo', 'masculino'],
            ['canguro', 'Canguro', 'mono'],
            ['erizo', 'Erizo', 'masculino'],
            ['mapache', 'Mapache', 'mono']
        ];

        for (const [id, name, style] of esperadas) {
            const pet = pets.find((item) => item.id === id);

            assert.ok(pet, `falta la especie ${id} en el catálogo`);
            assert.equal(pet.name, name, `el nombre de ${id} no es ${name}`);
            assert.equal(pet.style, style, `el estilo de ${id} no es ${style}`);
        }
    });

    it('cada especie trae id estable, nombre en español y estilo', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE, marta.token);

        assert.equal(reply.status, 200);

        for (const pet of reply.body.pets) {
            assert.match(pet.id, /^[a-z0-9-]+$/, `el id ${pet.id} no es estable (minúsculas, números y guiones)`);
            assert.equal(typeof pet.name, 'string');
            assert.ok(pet.name.length > 0, `la especie ${pet.id} no tiene nombre`);
            assert.ok(['masculino', 'mono'].includes(pet.style), `el estilo ${pet.style} no es masculino ni mono`);
        }
    });

    it('hay estilos diferenciados: masculino y mono', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE, marta.token);

        assert.equal(reply.status, 200);

        const styles = new Set(reply.body.pets.map((pet: Json) => pet.style));

        assert.ok(styles.has('masculino'), 'no hay ninguna especie de estilo masculino');
        assert.ok(styles.has('mono'), 'no hay ninguna especie de estilo mono');
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', CATALOG_ROUTE);

        assert.equal(reply.status, 401, `sin sesión debería responder 401: ${JSON.stringify(reply.body)}`);
    });
});

describe('PUT /users/me/pet', () => {
    it('guarda la especie elegida y al volver a pedirla devuelve la nueva (panda y luego dragón)', async () => {
        const panda = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, marta.token, { species: 'panda' });

        assert.equal(panda.status, 200, `no se guardó el panda: ${JSON.stringify(panda.body)}`);
        assert.equal(panda.body.pet.id, 'panda');
        assert.equal(panda.body.pet.name, 'Panda');
        assert.equal(panda.body.pet.style, 'mono');

        const dragon = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, marta.token, { species: 'dragon' });

        assert.equal(dragon.status, 200, `no se guardó el dragón: ${JSON.stringify(dragon.body)}`);
        assert.equal(dragon.body.pet.id, 'dragon');
        assert.equal(dragon.body.pet.name, 'Dragón');

        const actual = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(actual.status, 200, `la mascota actual falló: ${JSON.stringify(actual.body)}`);
        assert.equal(actual.body.pet.id, 'dragon', 'al volver a pedirla debería devolver el dragón');
        assert.equal(actual.body.pet.style, 'masculino');
    });

    it('guarda una especie nueva del artboard (mapache) y luego vuelve al dragón', async () => {
        const mapache = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, marta.token, { species: 'mapache' });

        assert.equal(mapache.status, 200, `no se guardó el mapache: ${JSON.stringify(mapache.body)}`);
        assert.equal(mapache.body.pet.id, 'mapache');
        assert.equal(mapache.body.pet.name, 'Mapache');
        assert.equal(mapache.body.pet.style, 'mono');

        const actual = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(actual.status, 200, `la mascota actual falló: ${JSON.stringify(actual.body)}`);
        assert.equal(actual.body.pet.id, 'mapache', 'al volver a pedirla debería devolver el mapache');
        assert.equal(actual.body.pet.name, 'Mapache');
        assert.equal(actual.body.pet.style, 'mono');

        // Deja la mascota de Marta como estaba (dragón) para el resto de tests
        const dragon = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, marta.token, { species: 'dragon' });

        assert.equal(dragon.status, 200, `no se pudo volver al dragón: ${JSON.stringify(dragon.body)}`);
        assert.equal(dragon.body.pet.id, 'dragon');
    });

    it('una especie inexistente responde 422 y no cambia la mascota actual', async () => {
        const antes = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(antes.status, 200);

        const reply = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, marta.token, { species: 'fenix-del-melo' });

        assert.equal(reply.status, 422, `una especie inexistente debería responder 422: ${JSON.stringify(reply.body)}`);

        const despues = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(despues.status, 200);
        assert.equal(despues.body.pet.id, antes.body.pet.id, 'una especie rechazada no debe cambiar la mascota actual');
    });

    it('el usuario del token manda sobre cualquier id del cuerpo', async () => {
        const deOtraAntes = await call(server.baseUrl, 'GET', MY_PET_ROUTE, otra.token);
        const deMartaAntes = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(deOtraAntes.status, 200);
        assert.equal(deOtraAntes.body.pet, null, 'la otra no debería tener mascota todavía');
        assert.equal(deMartaAntes.status, 200);

        // El cuerpo intenta elegir dueño con ids de otro usuario: se rechaza y no se guarda nada
        const reply = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, otra.token, { species: 'dragon', user: marta.user._id, owner: marta.user._id });

        assert.equal(reply.status, 422, `el cuerpo no puede elegir el dueño: ${JSON.stringify(reply.body)}`);

        const deOtraDespues = await call(server.baseUrl, 'GET', MY_PET_ROUTE, otra.token);
        const deMartaDespues = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(deOtraDespues.body.pet, null, 'la mascota no se guardó para el id del cuerpo');
        assert.equal(deMartaDespues.body.pet.id, deMartaAntes.body.pet.id, 'la mascota de Marta no se tocó');
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, undefined, { species: 'dragon' });

        assert.equal(reply.status, 401, `sin sesión debería responder 401: ${JSON.stringify(reply.body)}`);
    });

    it('un ADMIN no tiene mascota: 403', async () => {
        const reply = await call(server.baseUrl, 'PUT', MY_PET_ROUTE, admin.token, { species: 'dragon' });

        assert.equal(reply.status, 403, `un ADMIN no debería elegir mascota: ${JSON.stringify(reply.body)}`);
    });
});

describe('GET /users/me/pet', () => {
    it('quien no ha elegido ninguna ve null, de forma clara', async () => {
        const reply = await call(server.baseUrl, 'GET', MY_PET_ROUTE, otra.token);

        assert.equal(reply.status, 200, `la mascota actual falló: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body.pet, null, 'sin elegir mascota debería devolver null, no 404');
    });

    it('cada uno ve solo la suya', async () => {
        const deMarta = await call(server.baseUrl, 'GET', MY_PET_ROUTE, marta.token);

        assert.equal(deMarta.status, 200);
        assert.equal(deMarta.body.pet.id, 'dragon');

        const deOtra = await call(server.baseUrl, 'GET', MY_PET_ROUTE, otra.token);

        assert.equal(deOtra.status, 200);
        assert.equal(deOtra.body.pet, null, 'la mascota de otra no debería aparecer en la de Marta');
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'GET', MY_PET_ROUTE);

        assert.equal(reply.status, 401, `sin sesión debería responder 401: ${JSON.stringify(reply.body)}`);
    });
});