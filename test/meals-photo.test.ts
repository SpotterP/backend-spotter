import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';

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

// Un formulario multipart con la foto en el campo `photo`, como lo manda la app.
const photoForm = (content: string, type = 'image/png', filename = 'comida.png') => {
    const form = new FormData();
    form.append('photo', new Blob([content], { type }), filename);
    return form;
};

const postPhoto = async (baseUrl: string, token: string | undefined, form: FormData) => {
    const response = await fetch(`${baseUrl}/users/me/meals/estimate-photo`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

const register = async (server: TestServer, name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });
    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body.token as string;
};

const energy = (value: number) => [{ nutrientId: 1008, nutrientName: 'Energy', value, unitName: 'kcal' }];
// Proteina (1003), hidratos (1005) y grasa (1004) por cada 100 g, como los devuelve USDA
const macros = (protein: number, carbs: number, fat: number) => [
    { nutrientId: 1003, nutrientName: 'Protein', value: protein, unitName: 'g' },
    { nutrientId: 1005, nutrientName: 'Carbohydrate, by difference', value: carbs, unitName: 'g' },
    { nutrientId: 1004, nutrientName: 'Total lipid (fat)', value: fat, unitName: 'g' }
];

// El doble imita a Helmcode (Qwen 4) y a USDA. Nunca se llama a los servicios reales.
let provider: http.Server;
let providerUrl: string;
const providerRequests: string[] = [];
let imageUrlSeen = false;
let server: TestServer;
let userToken: string;

before(async () => {
    provider = http.createServer(async (request, response) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        providerRequests.push(pathname);
        let body = '';
        for await (const chunk of request) body += String(chunk);

        if (pathname.endsWith('/foods/search')) {
            const { query = '' } = JSON.parse(body) as { query?: string };
            const food = /rico|rice/i.test(query)
                ? { fdcId: 202, description: 'Rice, white, cooked', dataType: 'Survey (FNDDS)', foodNutrients: [...energy(130), ...macros(2.7, 28.2, 0.3)] }
                : { fdcId: 201, description: 'Chicken, breast, grilled', dataType: 'Survey (FNDDS)', foodNutrients: [...energy(165), ...macros(31, 0, 3.6)] };
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ foods: [food] }));
            return;
        }

        const requestBody = JSON.parse(body) as { messages: Array<{ role: string; content?: unknown }> };
        const isSelection = requestBody.messages.some(
            (message) => typeof message.content === 'string' && message.content.includes('USDA_FoodData_Central')
        );

        const content = isSelection
            ? { items: [{ fdcId: 201, grams: 150, mealTime: 'comida' }, { fdcId: 202, grams: 120, mealTime: 'comida' }] }
            : {
                  description: 'Un plato de pollo a la plancha con arroz blanco',
                  items: [
                      { query: 'grilled chicken breast', grams: 150, mealTime: 'comida' },
                      { query: 'white rice', grams: 120, mealTime: 'comida' }
                  ]
              };

        // La foto tiene que ir en el mensaje como image_url con data URI base64.
        if (!isSelection) {
            for (const message of requestBody.messages) {
                if (Array.isArray(message.content)) {
                    imageUrlSeen = message.content.some(
                        (part: any) => part?.type === 'image_url' && typeof part?.image_url?.url === 'string' && part.image_url.url.startsWith('data:image/')
                    );
                }
            }
        }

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
        USDA_FDC_BASE_URL: providerUrl,
        MEAL_AI_RATE_LIMIT_MAX: '100',
        // Limite pequeño para poder probar que una foto demasiado grande responde 422
        MEAL_PHOTO_MAX_BYTES: '256'
    });
    userToken = await register(server, 'Marta', 'meal-photo@example.com');
});

after(async () => {
    await server?.close();
    await new Promise<void>((resolve, reject) => provider?.close((error) => (error ? reject(error) : resolve())));
});

describe('POST /users/me/meals/estimate-photo', () => {
    it('requires an authenticated session', async () => {
        assert.equal((await postPhoto(server.baseUrl, undefined, photoForm('foto'))).status, 401);
    });

    it('recognises the photo, splits by meal and adds up the day', async () => {
        const photo = await postPhoto(server.baseUrl, userToken, photoForm('foto'));
        assert.equal(photo.status, 200, `Provider requests: ${providerRequests.join(', ')}`);
        assert.match(photo.body.description, /pollo/i);
        assert.equal(photo.body.items.length, 2);

        // Cada alimento lleva su token firmado para guardarlo luego con /batch
        for (const item of photo.body.items) {
            assert.equal(typeof item.estimateToken, 'string');
            assert.ok(item.estimateToken.includes('.'));
            assert.equal(typeof item.mealTime, 'string');
        }

        assert.equal(photo.body.byMeal.comida.length, 2);
        assert.equal(photo.body.byMeal.desayuno.length, 0);
        assert.equal(photo.body.byMeal.cena.length, 0);
        assert.equal(photo.body.byMeal.snack.length, 0);

        assert.equal(photo.body.totals.comida, 404);
        assert.equal(photo.body.totals.day, 404);
        // Los macros de cada alimento (pollo 150 g y arroz 120 g) y los del dia
        assert.equal(photo.body.items[0].food.proteinPer100g, 31);
        assert.equal(photo.body.items[0].protein, 46.5);
        assert.equal(photo.body.macros.protein, 49.7);
        assert.equal(photo.body.macros.carbs, 33.8);
        assert.equal(photo.body.macros.fat, 5.8);
        assert.equal(photo.body.source, 'USDA FoodData Central');

        // La peticion a la IA lleva la imagen como image_url
        assert.equal(imageUrlSeen, true);

        // La foto no apunta nada en el diario
        assert.equal(await countRawDocuments(server.mongoUrl, 'meals'), 0);
    });

    it('rejects a missing file or a wrong type with 422', async () => {
        assert.equal((await postPhoto(server.baseUrl, userToken, new FormData())).status, 422);
        assert.equal((await postPhoto(server.baseUrl, userToken, photoForm('texto', 'text/plain', 'nota.txt'))).status, 422);
    });

    it('rejects a photo that is too large with 422', async () => {
        assert.equal((await postPhoto(server.baseUrl, userToken, photoForm('x'.repeat(300)))).status, 422);
    });

    it('returns 503 when the AI provider is unreachable', async () => {
        const broken = await startTestServer({
            HELMCODE_API_KEY: 'test-key',
            USDA_FDC_API_KEY: 'test-key',
            HELMCODE_BASE_URL: 'http://127.0.0.1:1/v1',
            MEAL_AI_RATE_LIMIT_MAX: '100'
        });
        try {
            const token = await register(broken, 'Ana', 'meal-photo-down@example.com');
            assert.equal((await postPhoto(broken.baseUrl, token, photoForm('foto'))).status, 503);
        } finally {
            await broken.close();
        }
    });
});
