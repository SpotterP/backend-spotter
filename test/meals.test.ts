import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { insertRawDocument, setUserRole, startTestServer, TestServer } from './helper/server';

// Tests de los alimentos y las comidas por HTTP: buscar un alimento, apuntar lo que come Marta,
// ver su dia con el total de calorias y borrar.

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
let otra: string;
let admin: string;
let pollo: string;
let arroz: string;

const registrar = async (name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body!.token as string;
};

before(async () => {
    server = await startTestServer();
    marta = await registrar('Marta', 'marta@example.com');
    otra = await registrar('Otra', 'otra@example.com');
    await registrar('Admin', 'admin@example.com');
    await setUserRole(server.mongoUrl, 'admin@example.com', 'ADMIN');
    admin = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: 'admin@example.com', password: 'seminari7-test' })).body!.token;

    // El catalogo no se crea por HTTP (lo carga el seed): aqui se mete por la puerta de atras
    pollo = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Pollo a la plancha', caloriesPer100g: 165 });
    arroz = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Arroz cocido', caloriesPer100g: 130 });
    await insertRawDocument(server.mongoUrl, 'foods', { name: 'Salmón', caloriesPer100g: 208 });
});

after(async () => {
    await server?.close();
});

describe('GET /foods', () => {
    it('busca un alimento por su nombre', async () => {
        const reply = await call(server.baseUrl, 'GET', '/foods?search=pollo', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.foods.length, 1);
        assert.equal(reply.body?.foods[0].name, 'Pollo a la plancha');
        assert.equal(reply.body?.foods[0].caloriesPer100g, 165);
    });

    it('no distingue mayusculas ni tildes', async () => {
        for (const search of ['SALMON', 'salmón', 'Salmon']) {
            const reply = await call(server.baseUrl, 'GET', `/foods?search=${encodeURIComponent(search)}`, marta);

            assert.equal(reply.body?.foods.length, 1, search);
        }
    });

    it('si no existe, la lista va vacia', async () => {
        const reply = await call(server.baseUrl, 'GET', '/foods?search=xyz', marta);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body?.foods, []);
    });

    it('sin busqueda lista todos por orden alfabetico, con paginacion', async () => {
        const reply = await call(server.baseUrl, 'GET', '/foods', marta);

        assert.deepEqual(reply.body?.foods.map((f: Json) => f.name), ['Arroz cocido', 'Pollo a la plancha', 'Salmón']);
        assert.equal(reply.body?.pagination.total, 3);
    });

    it('un texto con simbolos raros no rompe la busqueda', async () => {
        const reply = await call(server.baseUrl, 'GET', `/foods?search=${encodeURIComponent('(.*')}`, marta);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body?.foods, []);
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/foods')).status, 401);
    });
});

describe('comidas de Marta', () => {
    let mealId: string;

    it('apunta lo que come y calcula las calorias (165 x 150 g)', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 150, date: '2025-06-14' });

        assert.equal(reply.status, 201);
        assert.equal(reply.body?.meal.calories, 248);
        assert.equal(reply.body?.meal.grams, 150);
        assert.equal(reply.body?.meal.food.name, 'Pollo a la plancha');
        mealId = reply.body?.meal._id;
    });

    it('su dia trae las comidas y el total de calorias', async () => {
        await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: arroz, grams: 200, date: '2025-06-14' });
        // Otro dia: no cuenta
        await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: arroz, grams: 100, date: '2025-06-15' });

        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2025-06-14', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.meals.length, 2);
        assert.equal(reply.body?.meals[0].food.name, 'Pollo a la plancha');
        // 248 del pollo + 260 del arroz (130 x 2)
        assert.equal(reply.body?.totalCalories, 508);
    });

    it('un dia sin comidas va vacio y con total 0', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2026-01-01', marta);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body?.meals, []);
        assert.equal(reply.body?.totalCalories, 0);
    });

    it('apunta la hora de la comida y sin hora es snack', async () => {
        const conHora = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 150, date: '2025-07-01', mealTime: 'comida' });
        const sinHora = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: arroz, grams: 200, date: '2025-07-01' });

        assert.equal(conHora.status, 201);
        assert.equal(conHora.body?.meal.mealTime, 'comida');
        assert.equal(sinHora.status, 201);
        assert.equal(sinHora.body?.meal.mealTime, 'snack');

        const dia = await call(server.baseUrl, 'GET', '/users/me/meals?date=2025-07-01', marta);
        assert.deepEqual(dia.body?.meals.map((meal: { mealTime: string }) => meal.mealTime), ['comida', 'snack']);

        for (const meal of [conHora.body?.meal, sinHora.body?.meal]) {
            await call(server.baseUrl, 'DELETE', `/users/me/meals/${meal._id}`, marta);
        }
    });

    it('una hora que no existe responde 422', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 100, mealTime: 'medianoche' });

        assert.equal(reply.status, 422);
    });

    it('sin date usa hoy', async () => {
        await call(server.baseUrl, 'POST', '/users/me/meals', otra, { food: arroz, grams: 100 });
        const reply = await call(server.baseUrl, 'GET', '/users/me/meals', otra);

        assert.equal(reply.body?.date, new Date().toISOString().slice(0, 10));
        assert.equal(reply.body?.totalCalories, 130);
    });

    it('cada usuario ve solo sus comidas', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2025-06-14', otra);

        assert.deepEqual(reply.body?.meals, []);
    });

    it('una fecha fuera de rango (muy lejana en el pasado o futuro) responde 422 con un mensaje claro y no guarda la comida', async () => {
        const now = new Date();
        const fourYearsAgo = new Date(Date.UTC(now.getUTCFullYear() - 4, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
        const eightDaysAhead = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 8)).toISOString().slice(0, 10);

        for (const badDate of ['2020-01-01', fourYearsAgo, eightDaysAhead, '2030-01-01']) {
            const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 150, date: badDate });

            assert.equal(reply.status, 422, `la fecha ${badDate} debería responder 422: ${JSON.stringify(reply.body)}`);
            assert.equal(typeof reply.body?.message, 'string');
            assert.match(reply.body.message, /fecha/i, `mensaje poco claro para ${badDate}: ${reply.body.message}`);

            const day = await call(server.baseUrl, 'GET', `/users/me/meals?date=${badDate}`, marta);
            assert.deepEqual(day.body?.meals, [], `no debe crearse comida para ${badDate}`);
        }

        const batchReply = await call(server.baseUrl, 'POST', '/users/me/meals/batch', marta, {
            items: [{ food: pollo, grams: 150 }],
            date: '2030-01-01'
        });

        assert.equal(batchReply.status, 422, `batch con fecha lejana debería responder 422: ${JSON.stringify(batchReply.body)}`);
        assert.match(batchReply.body?.message ?? '', /fecha/i);
    });

    it('una fecha reciente dentro del rango permitido se guarda (201)', async () => {
        const now = new Date();
        const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 100, date: tomorrow });

        assert.equal(reply.status, 201, `mañana (${tomorrow}) debería guardarse: ${JSON.stringify(reply.body)}`);
        assert.equal(reply.body?.meal.date, tomorrow);
        await call(server.baseUrl, 'DELETE', `/users/me/meals/${reply.body?.meal._id}`, marta);
    });

    it('gramos incorrectos, fecha incorrecta o sin body responden 422', async () => {
        for (const body of [{ food: pollo, grams: 0 }, { food: pollo, grams: -5 }, { food: pollo, grams: 'mucho' }, { food: pollo, grams: 100, date: '2026-02-30' }, { grams: 100 }, undefined]) {
            const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, body);

            assert.equal(reply.status, 422, JSON.stringify(body));
        }
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/meals?date=mañana', marta)).status, 422);
    });

    it('un alimento que no existe responde 404', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: '6ab2d1ad9ada2730451295a7', grams: 100 });

        assert.equal(reply.status, 404);
    });

    it('la comida de otro usuario no se puede borrar (404)', async () => {
        const reply = await call(server.baseUrl, 'DELETE', `/users/me/meals/${mealId}`, otra);

        assert.equal(reply.status, 404);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/meals?date=2025-06-14', marta)).body?.meals.length, 2);
    });

    it('borra una comida y el total baja', async () => {
        const reply = await call(server.baseUrl, 'DELETE', `/users/me/meals/${mealId}`, marta);

        assert.equal(reply.status, 204);

        const day = await call(server.baseUrl, 'GET', '/users/me/meals?date=2025-06-14', marta);

        assert.equal(day.body?.meals.length, 1);
        assert.equal(day.body?.totalCalories, 260);
        // Borrarla otra vez: ya no existe
        assert.equal((await call(server.baseUrl, 'DELETE', `/users/me/meals/${mealId}`, marta)).status, 404);
    });

    it('un id mal formado responde 400', async () => {
        assert.equal((await call(server.baseUrl, 'DELETE', '/users/me/meals/abc', marta)).status, 400);
    });

    it('sin sesion responde 401 y un ADMIN no tiene comidas (403)', async () => {
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/meals')).status, 401);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/meals', admin)).status, 403);
    });
});
