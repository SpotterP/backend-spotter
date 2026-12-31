import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { findRawDocuments, insertRawDocument, startTestServer, TestServer } from './helper/server';

// Tests de la proteina, los hidratos y las grasas de las comidas por HTTP: se guardan calculados a partir
// del alimento, el dia trae sus totales y las comidas antiguas (sin macros) no rompen ni inventan valores.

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

const register = async (server: TestServer, name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body!.token as string;
};

let server: TestServer;
let marta: string;
let pollo: string;
let arroz: string;
let salmon: string;

before(async () => {
    server = await startTestServer();
    marta = await register(server, 'Marta', 'macros@example.com');

    // El catalogo lo carga el seed: aqui se mete por la puerta de atras, con y sin macros a proposito
    pollo = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Pollo a la plancha', caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 });
    arroz = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Arroz cocido', caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28.2, fatPer100g: 0.3 });
    // Un alimento de los de antes: solo calorias
    salmon = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Salmon', caloriesPer100g: 208 });
});

after(async () => {
    await server?.close();
});

describe('GET /foods con macros', () => {
    it('el alimento del catalogo trae su proteina, hidratos y grasas por cada 100 g', async () => {
        const reply = await call(server.baseUrl, 'GET', '/foods?search=pollo', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.foods[0].proteinPer100g, 31);
        assert.equal(reply.body?.foods[0].carbsPer100g, 0);
        assert.equal(reply.body?.foods[0].fatPer100g, 3.6);
    });
});

describe('comidas con macros', () => {
    it('guarda la comida con su proteina, hidratos y grasas calculados para esos gramos', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 150, date: '2026-03-02' });

        assert.equal(reply.status, 201);
        // 165 kcal y 31 g de proteina por 100 g: 150 g son 248 kcal y 46,5 g
        assert.equal(reply.body?.meal.calories, 248);
        assert.equal(reply.body?.meal.protein, 46.5);
        assert.equal(reply.body?.meal.carbs, 0);
        // 3,6 g de grasa por 100 g: 150 g son 5,4 g
        assert.equal(reply.body?.meal.fat, 5.4);
    });

    it('el dia trae los totales de proteina, hidratos y grasas', async () => {
        await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: arroz, grams: 200, date: '2026-03-02' });

        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2026-03-02', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.meals.length, 2);
        // Arroz: 2,7 x 2 = 5,4 de proteina, 28,2 x 2 = 56,4 de hidratos, 0,3 x 2 = 0,6 de grasa
        assert.equal(reply.body?.meals[1].protein, 5.4);
        assert.equal(reply.body?.meals[1].carbs, 56.4);
        assert.equal(reply.body?.meals[1].fat, 0.6);
        assert.equal(reply.body?.totalProtein, 51.9);
        assert.equal(reply.body?.totalCarbs, 56.4);
        assert.equal(reply.body?.totalFat, 6);
        // Las calorias siguen sumandose igual que antes
        assert.equal(reply.body?.totalCalories, 508);
    });

    it('un dia sin comidas deja los totales a 0', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2026-03-09', marta);

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body?.meals, []);
        assert.equal(reply.body?.totalCalories, 0);
        assert.equal(reply.body?.totalProtein, 0);
        assert.equal(reply.body?.totalCarbs, 0);
        assert.equal(reply.body?.totalFat, 0);
    });

    it('un alimento sin macros guarda la comida sin inventarlos', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: salmon, grams: 100, date: '2026-03-03' });

        assert.equal(reply.status, 201);
        assert.equal(reply.body?.meal.calories, 208);
        assert.equal(reply.body?.meal.protein, undefined);
        assert.equal(reply.body?.meal.carbs, undefined);
        assert.equal(reply.body?.meal.fat, undefined);
    });

    it('las comidas antiguas sin macros se leen sin errores y no cuentan en los totales', async () => {
        const [usuario] = await findRawDocuments(server.mongoUrl, 'users', { email: 'macros@example.com' });
        await insertRawDocument(server.mongoUrl, 'meals', {
            user: usuario._id,
            foodName: 'Tortilla de antes',
            grams: 120,
            date: '2026-03-04',
            mealTime: 'comida',
            calories: 240
        });

        const reply = await call(server.baseUrl, 'GET', '/users/me/meals?date=2026-03-04', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.meals.length, 1);
        assert.equal(reply.body?.meals[0].protein, undefined);
        assert.equal(reply.body?.totalCalories, 240);
        assert.equal(reply.body?.totalProtein, 0);
        assert.equal(reply.body?.totalCarbs, 0);
        assert.equal(reply.body?.totalFat, 0);
    });

    it('sin sesion responde 401', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/meals', undefined, { food: pollo, grams: 100 })).status, 401);
        assert.equal((await call(server.baseUrl, 'GET', '/users/me/meals?date=2026-03-02')).status, 401);
    });
});
