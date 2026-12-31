import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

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
    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body.token as string;
};

let provider: http.Server;
let providerUrl: string;
const providerRequests: string[] = [];
let server: TestServer;
let userToken: string;

before(async () => {
    provider = http.createServer(async (request, response) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        providerRequests.push(pathname);
        let body = '';
        for await (const chunk of request) body += String(chunk);
        if (pathname.endsWith('/foods/search')) {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ foods: [{
                fdcId: 12345,
                description: 'Pasta, cooked',
                dataType: 'Survey (FNDDS)',
                foodNutrients: [
                    { nutrientId: 1008, nutrientName: 'Energy', value: 158, unitName: 'kcal' },
                    // Proteina, hidratos y grasa por cada 100 g
                    { nutrientId: 1003, nutrientName: 'Protein', value: 5.8, unitName: 'g' },
                    { nutrientId: 1005, nutrientName: 'Carbohydrate, by difference', value: 30.9, unitName: 'g' },
                    { nutrientId: 1004, nutrientName: 'Total lipid (fat)', value: 0.9, unitName: 'g' }
                ]
            }] }));
            return;
        }

        const requestBody = JSON.parse(body) as { messages: Array<{ role: string; content?: string }> };
        const isSelection = requestBody.messages.some((message) => message.content?.includes('USDA_FoodData_Central'));
        const content = isSelection ? { items: [{ fdcId: 12345, grams: 200 }] } : { items: [{ query: 'cooked pasta', grams: 200 }] };
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el proveedor de prueba');
    providerUrl = `http://127.0.0.1:${address.port}/v1`;

    server = await startTestServer({
        HELMCODE_API_KEY: 'test-helmcode-key',
        USDA_FDC_API_KEY: 'test-usda-key',
        HELMCODE_BASE_URL: providerUrl,
        USDA_FDC_BASE_URL: providerUrl
    });
    userToken = await register(server, 'Marta', 'meal-ai@example.com');
});

after(async () => {
    await server?.close();
    await new Promise<void>((resolve, reject) => provider?.close((error) => error ? reject(error) : resolve()));
});

describe('POST /users/me/meals/estimate', () => {
    it('requires an authenticated session', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/meals/estimate', undefined, { description: 'Pasta' })).status, 401);
    });

    it('rejects empty and overlong descriptions with 422', async () => {
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/meals/estimate', userToken, { description: '  ' })).status, 422);
        assert.equal((await call(server.baseUrl, 'POST', '/users/me/meals/estimate', userToken, { description: 'a'.repeat(501) })).status, 422);
    });

    it('returns USDA-based results and saves only after confirmation', async () => {
        const estimate = await call(server.baseUrl, 'POST', '/users/me/meals/estimate', userToken, { description: 'Un plato de pasta, unos 200 gramos' });
        assert.equal(estimate.status, 200, `Provider requests: ${providerRequests.join(', ')}`);
        assert.equal(estimate.body.items[0].food.caloriesPer100g, 158);
        assert.equal(estimate.body.items[0].calories, 316);
        assert.equal(estimate.body.items[0].source.name, 'USDA FoodData Central');
        // La propuesta lleva los macros del alimento y los del total (200 g de pasta)
        assert.equal(estimate.body.items[0].food.proteinPer100g, 5.8);
        assert.equal(estimate.body.items[0].protein, 11.6);
        assert.equal(estimate.body.totalProtein, 11.6);
        assert.equal(estimate.body.totalCarbs, 61.8);
        assert.equal(estimate.body.totalFat, 1.8);

        const saved = await call(server.baseUrl, 'POST', '/users/me/meals/batch', userToken, {
            items: [{ estimateToken: estimate.body.items[0].estimateToken, grams: 200 }]
        });
        assert.equal(saved.status, 201);
        assert.equal(saved.body.totalCalories, 316);
        // Al confirmar, los macros se guardan en la comida
        assert.equal(saved.body.meals[0].protein, 11.6);
        assert.equal(saved.body.meals[0].carbs, 61.8);
        assert.equal(saved.body.meals[0].fat, 1.8);
        assert.equal(saved.body.totalProtein, 11.6);
    });

    it('no inventa macros cuando USDA no los trae', async () => {
        // Un USDA de mentira que solo devuelve calorias, como las referencias antiguas
        const sinMacros = http.createServer(async (request, response) => {
            const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
            let body = '';
            for await (const chunk of request) body += String(chunk);
            if (pathname.endsWith('/foods/search')) {
                response.writeHead(200, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ foods: [{ fdcId: 777, description: 'Rice, cooked', dataType: 'SR Legacy', foodNutrients: [{ nutrientId: 1008, nutrientName: 'Energy', value: 130, unitName: 'kcal' }] }] }));
                return;
            }
            const requestBody = JSON.parse(body) as { messages: Array<{ role: string; content?: string }> };
            const isSelection = requestBody.messages.some((message) => message.content?.includes('USDA_FoodData_Central'));
            const content = isSelection ? { items: [{ fdcId: 777, grams: 100 }] } : { items: [{ query: 'cooked rice', grams: 100 }] };
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
        });
        await new Promise<void>((resolve) => sinMacros.listen(0, '127.0.0.1', resolve));
        const address = sinMacros.address();
        if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el proveedor de prueba');

        const otro = await startTestServer({
            HELMCODE_API_KEY: 'test-helmcode-key',
            USDA_FDC_API_KEY: 'test-usda-key',
            HELMCODE_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
            USDA_FDC_BASE_URL: `http://127.0.0.1:${address.port}/v1`
        });
        try {
            const token = await register(otro, 'Ana', 'meal-ai-sin-macros@example.com');
            const estimate = await call(otro.baseUrl, 'POST', '/users/me/meals/estimate', token, { description: 'Un plato de arroz' });
            assert.equal(estimate.status, 200);
            assert.equal(estimate.body.items[0].food.proteinPer100g, undefined);
            assert.equal(estimate.body.items[0].protein, undefined);
            assert.equal(estimate.body.totalProtein, 0);

            const saved = await call(otro.baseUrl, 'POST', '/users/me/meals/batch', token, {
                items: [{ estimateToken: estimate.body.items[0].estimateToken, grams: 100 }]
            });
            assert.equal(saved.status, 201);
            assert.equal(saved.body.meals[0].protein, undefined);
            assert.equal(saved.body.totalProtein, 0);
        } finally {
            await otro.close();
            await new Promise<void>((resolve, reject) => sinMacros.close((error) => (error ? reject(error) : resolve())));
        }
    });
});

describe('confirmaciÃ³n y limites de las estimaciones', () => {
    it('rejects a tampered and expired estimate token', async () => {
        const estimate = await call(server.baseUrl, 'POST', '/users/me/meals/estimate', userToken, { description: 'Pasta cocida' });
        assert.equal(estimate.status, 200, `Provider requests: ${providerRequests.join(', ')}`);
        const validToken = estimate.body.items[0].estimateToken as string;
        const signatureStart = validToken.lastIndexOf('.') + 1;
        const signature = validToken.slice(signatureStart);
        const tampered = `${validToken.slice(0, signatureStart)}${signature[0] === 'a' ? 'b' : 'a'}${signature.slice(1)}`;

        for (const estimateToken of [tampered, expiredToken()]) {
            assert.equal((await call(server.baseUrl, 'POST', '/users/me/meals/batch', userToken, {
                items: [{ estimateToken, grams: 200 }]
            })).status, 422);
        }
    });

    it('returns 503 when Helmcode is unreachable', async () => {
        const broken = await startTestServer({
            HELMCODE_API_KEY: 'test-key',
            USDA_FDC_API_KEY: 'test-key',
            HELMCODE_BASE_URL: 'http://127.0.0.1:1/v1'
        });
        try {
            const token = await register(broken, 'Ana', 'meal-ai-down@example.com');
            assert.equal((await call(broken.baseUrl, 'POST', '/users/me/meals/estimate', token, { description: 'Pasta' })).status, 503);
        } finally {
            await broken.close();
        }
    });

    it('enforces the per-user request limit with 429', async () => {
        const limited = await startTestServer({
            MEAL_AI_RATE_LIMIT_MAX: '1',
            HELMCODE_API_KEY: '',
            USDA_FDC_API_KEY: ''
        });
        try {
            const token = await register(limited, 'Leo', 'meal-ai-limit@example.com');
            assert.equal((await call(limited.baseUrl, 'POST', '/users/me/meals/estimate', token, { description: 'Pasta' })).status, 503);
            assert.equal((await call(limited.baseUrl, 'POST', '/users/me/meals/estimate', token, { description: 'Arroz cocido' })).status, 429);
        } finally {
            await limited.close();
        }
    });
});

const expiredToken = () => {
    const payload = Buffer.from(JSON.stringify({
        fdcId: 12345,
        name: 'Pasta, cooked',
        dataType: 'Survey (FNDDS)',
        caloriesPer100g: 158,
        expiresAt: Date.now() - 1
    })).toString('base64url');
    const signature = createHmac('sha256', 'test-access-secret').update(payload).digest('base64url');
    return `${payload}.${signature}`;
};
