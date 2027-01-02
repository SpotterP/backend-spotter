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

// Un formulario multipart con el audio en el campo `audio`, como lo manda la app.
const audioForm = (content: string, type = 'audio/webm', filename = 'comida.webm') => {
    const form = new FormData();
    form.append('audio', new Blob([content], { type }), filename);
    return form;
};

const postAudio = async (baseUrl: string, token: string | undefined, form: FormData) => {
    const response = await fetch(`${baseUrl}/users/me/meals/estimate-audio`, {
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

// El doble imita a Helmcode (Whisper y Qwen 4) y a USDA. Nunca se llama a los servicios reales.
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

        if (pathname.endsWith('/audio/transcriptions')) {
            // Un audio con SILENCE se trata como silencio: Whisper devuelve el texto vacio
            const text = body.includes('SILENCE') ? '' : 'He desayunado tostadas, he comido pollo y para cenar un yogur';
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ text }));
            return;
        }

        if (pathname.endsWith('/foods/search')) {
            const { query = '' } = JSON.parse(body) as { query?: string };
            const food = /toast|bread/i.test(query)
                ? { fdcId: 101, description: 'Bread, toasted', dataType: 'Survey (FNDDS)', foodNutrients: [...energy(300), ...macros(9, 49, 3.2)] }
                : /chicken/i.test(query)
                  ? { fdcId: 102, description: 'Chicken, breast', dataType: 'Survey (FNDDS)', foodNutrients: [...energy(165), ...macros(31, 0, 3.6)] }
                  : { fdcId: 103, description: 'Yogurt, plain', dataType: 'Survey (FNDDS)', foodNutrients: [...energy(100), ...macros(3.5, 4.7, 3.3)] };
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ foods: [food] }));
            return;
        }

        const requestBody = JSON.parse(body) as { messages: Array<{ role: string; content?: string }> };
        const isSelection = requestBody.messages.some((message) => message.content?.includes('USDA_FoodData_Central'));
        const content = isSelection
            ? {
                  items: [
                      { fdcId: 101, grams: 80, mealTime: 'desayuno' },
                      { fdcId: 102, grams: 150, mealTime: 'comida' },
                      { fdcId: 103, grams: 125, mealTime: 'cena' }
                  ]
              }
            : {
                  items: [
                      { query: 'toasted bread', grams: 80, mealTime: 'desayuno' },
                      { query: 'chicken breast', grams: 150, mealTime: 'comida' },
                      { query: 'plain yogurt', grams: 125, mealTime: 'cena' }
                  ]
              };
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
        MEAL_AI_RATE_LIMIT_MAX: '100'
    });
    userToken = await register(server, 'Marta', 'meal-audio@example.com');
});

after(async () => {
    await server?.close();
    await new Promise<void>((resolve, reject) => provider?.close((error) => (error ? reject(error) : resolve())));
});

describe('POST /users/me/meals/estimate-audio', () => {
    it('requires an authenticated session', async () => {
        assert.equal((await postAudio(server.baseUrl, undefined, audioForm('hola'))).status, 401);
    });

    it('transcribes, splits by meal and adds up the day', async () => {
        const audio = await postAudio(server.baseUrl, userToken, audioForm('audio del dia'));
        assert.equal(audio.status, 200, `Provider requests: ${providerRequests.join(', ')}`);
        assert.match(audio.body.transcription, /desayunado/);
        assert.equal(audio.body.items.length, 3);

        // Cada alimento lleva su token firmado para guardarlo luego con /batch
        for (const item of audio.body.items) {
            assert.equal(typeof item.estimateToken, 'string');
            assert.ok(item.estimateToken.includes('.'));
        }

        assert.equal(audio.body.items[0].mealTime, 'desayuno');
        assert.equal(audio.body.byMeal.desayuno.length, 1);
        assert.equal(audio.body.byMeal.comida.length, 1);
        assert.equal(audio.body.byMeal.cena.length, 1);
        assert.equal(audio.body.byMeal.snack.length, 0);

        assert.equal(audio.body.totals.desayuno, 240);
        assert.equal(audio.body.totals.comida, 248);
        assert.equal(audio.body.totals.cena, 125);
        assert.equal(audio.body.totals.day, 613);
        // Los macros de cada alimento y los del dia entero (tostadas 80 g, pollo 150 g, yogur 125 g)
        assert.equal(audio.body.items[0].protein, 7.2);
        assert.equal(audio.body.macros.protein, 58.1);
        assert.equal(audio.body.macros.carbs, 45.1);
        assert.equal(audio.body.macros.fat, 12.1);
        assert.equal(audio.body.source, 'USDA FoodData Central');

        // El audio no apunta nada en el diario
        assert.equal(await countRawDocuments(server.mongoUrl, 'meals'), 0);
    });

    it('rejects an empty or silent audio with 422', async () => {
        const audio = await postAudio(server.baseUrl, userToken, audioForm('SILENCE'));
        assert.equal(audio.status, 422);
        assert.match(audio.body.message, /No se ha entendido el audio/);
    });

    it('rejects a missing file or a wrong type with 422', async () => {
        assert.equal((await postAudio(server.baseUrl, userToken, new FormData())).status, 422);
        assert.equal((await postAudio(server.baseUrl, userToken, audioForm('texto', 'text/plain', 'nota.txt'))).status, 422);
    });

    it('returns 503 when the AI provider is unreachable', async () => {
        const broken = await startTestServer({
            HELMCODE_API_KEY: 'test-key',
            USDA_FDC_API_KEY: 'test-key',
            HELMCODE_BASE_URL: 'http://127.0.0.1:1/v1',
            MEAL_AI_RATE_LIMIT_MAX: '100'
        });
        try {
            const token = await register(broken, 'Ana', 'meal-audio-down@example.com');
            assert.equal((await postAudio(broken.baseUrl, token, audioForm('hola'))).status, 503);
        } finally {
            await broken.close();
        }
    });
});
