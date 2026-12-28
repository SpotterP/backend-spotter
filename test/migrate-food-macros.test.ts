import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { foodsSeed } from '../src/seed-data';
import { backfillFoodMacros } from '../src/services/FoodService';
import { findRawDocuments, insertRawDocument, startTestServer, TestServer } from './helper/server';

// Tests de la migracion que rellena los macros de los alimentos del catalogo antiguo (npm run migrate-food-macros).
// Se llama a la funcion exportada contra la misma base que levanta el servidor de tests: lo que se mira es que
// solo rellene lo que falta, que respete lo que ya hay y que una comida apuntada despues salga con macros.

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
let connection: mongoose.Connection;
let pollo: string;
let marta: string;

// El alimento tal y como quedaria despues de migrar, por la puerta de atras
const foodInDb = async (name: string) => {
    const [food] = await findRawDocuments(server.mongoUrl, 'foods', { name });

    return food;
};

before(async () => {
    server = await startTestServer();
    connection = await mongoose.createConnection(server.mongoUrl).asPromise();

    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name: 'Marta', email: 'migracion@example.com', password: 'seminari7-test' });
    marta = (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email: 'migracion@example.com', password: 'seminari7-test' })).body!.token as string;
});

after(async () => {
    await connection?.close();
    await server?.close();
});

describe('migrate-food-macros', () => {
    it('un alimento antiguo sin macros recibe los del seed', async () => {
        // Un alimento de los de antes: solo calorias
        pollo = await insertRawDocument(server.mongoUrl, 'foods', { name: 'Pollo a la plancha', caloriesPer100g: 165 });

        const updated = await backfillFoodMacros(foodsSeed, connection.collection('foods'));
        const food = await foodInDb('Pollo a la plancha');

        assert.equal(updated, 1);
        assert.equal(food.proteinPer100g, 31);
        assert.equal(food.carbsPer100g, 0);
        assert.equal(food.fatPer100g, 3.6);
        // Las calorias no se tocan
        assert.equal(food.caloriesPer100g, 165);
    });

    it('los valores propios y un 0 se respetan: solo rellena lo que falta', async () => {
        // Un alimento con su propia proteina y sus hidratos a 0 (un 0 es un valor, no un hueco)
        await insertRawDocument(server.mongoUrl, 'foods', { name: 'Avena', caloriesPer100g: 389, proteinPer100g: 15, carbsPer100g: 0 });

        await backfillFoodMacros(foodsSeed, connection.collection('foods'));
        const food = await foodInDb('Avena');

        assert.equal(food.proteinPer100g, 15);
        assert.equal(food.carbsPer100g, 0);
        // Lo que le faltaba lo trae el seed (grasa: 6,9 g por 100 g)
        assert.equal(food.fatPer100g, 6.9);
    });

    it('rellena el hueco de un macro que es null y deja los otros como estaban', async () => {
        await insertRawDocument(server.mongoUrl, 'foods', { name: 'Arroz cocido', caloriesPer100g: 130, proteinPer100g: null, carbsPer100g: 30 });

        await backfillFoodMacros(foodsSeed, connection.collection('foods'));
        const food = await foodInDb('Arroz cocido');

        assert.equal(food.proteinPer100g, 2.7);
        assert.equal(food.carbsPer100g, 30);
        assert.equal(food.fatPer100g, 0.3);
    });

    it('un alimento que no esta en el seed no cambia, y no se crean alimentos', async () => {
        await insertRawDocument(server.mongoUrl, 'foods', { name: 'Tarta de la abuela', caloriesPer100g: 350 });

        const before = await findRawDocuments(server.mongoUrl, 'foods', {});
        await backfillFoodMacros(foodsSeed, connection.collection('foods'));
        const after = await findRawDocuments(server.mongoUrl, 'foods', {});
        const tarta = await foodInDb('Tarta de la abuela');

        assert.equal(after.length, before.length);
        assert.deepEqual(Object.keys(tarta).filter((key) => key.endsWith('Per100g')), ['caloriesPer100g']);
    });

    it('la segunda pasada no modifica nada', async () => {
        await insertRawDocument(server.mongoUrl, 'foods', { name: 'Plátano', caloriesPer100g: 89 });

        // Primero rellena los macros de este (los de los otros tests ya estan)
        assert.equal(await backfillFoodMacros(foodsSeed, connection.collection('foods')), 1);
        // Y la segunda vez ya no hay nada que rellenar
        assert.equal(await backfillFoodMacros(foodsSeed, connection.collection('foods')), 0);

        const food = await foodInDb('Plátano');

        assert.equal(food.proteinPer100g, 1.1);
        assert.equal(food.carbsPer100g, 22.8);
        assert.equal(food.fatPer100g, 0.3);
    });

    it('no toca las comidas ya guardadas', async () => {
        const [usuario] = await findRawDocuments(server.mongoUrl, 'users', { email: 'migracion@example.com' });
        const mealId = await insertRawDocument(server.mongoUrl, 'meals', {
            user: usuario._id,
            foodName: 'Tortilla de antes',
            grams: 120,
            date: '2026-03-05',
            mealTime: 'comida',
            calories: 240
        });

        await backfillFoodMacros(foodsSeed, connection.collection('foods'));
        const meal = await connection.collection('meals').findOne({ _id: new mongoose.Types.ObjectId(mealId) });

        // Los macros de una comida apuntada se quedan como estaban: la migracion solo mira los alimentos
        assert.deepEqual(
            Object.keys(meal ?? {}).filter((key) => key === 'protein' || key === 'carbs' || key === 'fat'),
            []
        );
        assert.equal(meal?.calories, 240);
    });

    it('una comida apuntada despues de migrar sale con sus macros', async () => {
        const reply = await call(server.baseUrl, 'POST', '/users/me/meals', marta, { food: pollo, grams: 150, date: '2026-03-02' });

        assert.equal(reply.status, 201);
        assert.equal(reply.body?.meal.calories, 248);
        assert.equal(reply.body?.meal.protein, 46.5);
        assert.equal(reply.body?.meal.carbs, 0);
        assert.equal(reply.body?.meal.fat, 5.4);
    });
});
