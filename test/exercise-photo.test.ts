import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, insertRawDocument, startTestServer, TestServer } from './helper/server';

// Tests de las propuestas de ejercicios por foto (POST /users/me/exercises/suggest-photo), por HTTP.
// El doble imita a la IA de vision (Helmcode): nunca se llama al servicio real. Segun el texto del
// contenido de la "foto" contesta una cosa u otra.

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

const photoForm = (content: string, type = 'image/png', filename = 'maquina.png') => {
    const form = new FormData();
    form.append('photo', new Blob([content], { type }), filename);

    return form;
};

const suggest = async (baseUrl: string, token: string | undefined, form: FormData) => {
    const response = await fetch(`${baseUrl}/users/me/exercises/suggest-photo`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

const register = async (server: TestServer, name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });

    return (await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' })).body!.token as string;
};

// Lo que contesta el doble segun lo que lleve la foto: lo que se ve en ella viaja en base64 dentro del data URI
const answerFor = (photoText: string): Json => {
    if (photoText.includes('polea')) {
        return {
            recognized: true,
            suggestions: [
                {
                    name: 'Jalón al pecho',
                    nameEn: 'Lat pulldown',
                    category: 'BACK',
                    muscle: 'dorsal ancho',
                    equipment: 'polea alta',
                    instructions: ['Agarra la barra ancha', 'Tira hacia el pecho'],
                    difference: 'Agarre ancho y torso inclinado hacia atrás'
                },
                {
                    name: 'Remo en polea baja',
                    category: 'BACK',
                    equipment: 'polea baja',
                    instructions: ['Siéntate con la espalda recta', 'Tira del agarre hacia el abdomen'],
                    difference: 'Agarre cerrado y torso vertical'
                }
            ]
        };
    }
    if (photoText.includes('prensa')) {
        return { recognized: true, suggestions: [{ name: 'Prensa de piernas', category: 'LEGS', muscle: 'cuádriceps', instructions: ['Empuja la plataforma'] }] };
    }
    if (photoText.includes('rara')) {
        // Una propuesta con categoria que no existe y otra sin nombre: no valen
        return { recognized: true, suggestions: [{ name: 'Inventado', category: 'NADA' }, { category: 'ARMS' }] };
    }

    return { recognized: false, reason: 'la foto está borrosa y no se ve ninguna máquina' };
};

let provider: http.Server;
let providerUrl: string;
let imageSeen = false;
let server: TestServer;
let token: string;

before(async () => {
    provider = http.createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += String(chunk);

        const requestBody = JSON.parse(body) as { messages: Array<{ role: string; content?: unknown }> };
        let photoText = '';

        for (const message of requestBody.messages) {
            if (Array.isArray(message.content)) {
                for (const part of message.content as Json[]) {
                    if (part?.type === 'image_url' && typeof part.image_url?.url === 'string' && part.image_url.url.startsWith('data:image/')) {
                        imageSeen = true;
                        photoText = Buffer.from(part.image_url.url.split(',')[1], 'base64').toString();
                    }
                }
            }
        }

        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answerFor(photoText)) } }] }));
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));

    const address = provider.address();

    if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el proveedor de prueba');
    providerUrl = `http://127.0.0.1:${address.port}/v1`;

    server = await startTestServer({
        HELMCODE_API_KEY: 'test-helmcode-key',
        HELMCODE_BASE_URL: providerUrl,
        MEAL_AI_RATE_LIMIT_MAX: '100',
        MEAL_PHOTO_MAX_BYTES: '256'
    });
    token = await register(server, 'Marta', 'exercise-photo@example.com');
});

after(async () => {
    await server?.close();
    await new Promise<void>((resolve, reject) => provider?.close((error) => (error ? reject(error) : resolve())));
});

describe('POST /users/me/exercises/suggest-photo', () => {
    it('identifica un ejercicio: 200 con nombre, categoría, músculo, material e instrucciones', async () => {
        const reply = await suggest(server.baseUrl, token, photoForm('prensa'));

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(reply.body!.suggestions.length, 1);

        const [prensa] = reply.body!.suggestions;

        assert.equal(prensa.name, 'Prensa de piernas');
        assert.equal(prensa.category, 'LEGS');
        assert.equal(prensa.muscle, 'cuádriceps');
        assert.deepEqual(prensa.instructions, ['Empuja la plataforma']);
        // La peticion a la IA llevaba la foto como image_url
        assert.equal(imageSeen, true);
    });

    it('si la máquina permite varios ejercicios, devuelve las opciones y la diferencia visible', async () => {
        const reply = await suggest(server.baseUrl, token, photoForm('polea'));

        assert.equal(reply.status, 200);
        assert.deepEqual(reply.body!.suggestions.map((s: Json) => s.name), ['Jalón al pecho', 'Remo en polea baja']);
        assert.match(reply.body!.suggestions[0].difference, /Agarre ancho/);
        assert.match(reply.body!.suggestions[1].difference, /Agarre cerrado/);
        assert.ok(reply.body!.suggestions.every((s: Json) => s.equipment && s.instructions.length > 0));
    });

    it('cada propuesta lleva el GIF del ejercicio del catálogo que se llama igual', async () => {
        const gif = 'http://localhost:9000/exercise-media/catalog-lat-pulldown.gif';
        await insertRawDocument(server.mongoUrl, 'exercises', {
            name: 'Jalón al pecho con polea', nameEn: 'Lat pulldown', category: 'BACK', mediaUrl: gif, mediaType: 'GIF',
            owner: null, isDeleted: false, deletedAt: null, createdAt: new Date(), updatedAt: new Date()
        });

        const reply = await suggest(server.baseUrl, token, photoForm('polea'));

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        const [jalon, remo] = reply.body!.suggestions;
        assert.equal(jalon.mediaUrl, gif);
        assert.equal(jalon.mediaType, 'GIF');
        assert.equal(remo.mediaUrl, undefined, 'una propuesta sin ejercicio parecido no lleva imagen');
    });

    it('una foto borrosa o sin máquinas responde 422 con el motivo', async () => {
        const reply = await suggest(server.baseUrl, token, photoForm('borrosa'));

        assert.equal(reply.status, 422);
        assert.match(reply.body!.message, /borrosa/);
    });

    it('si la IA propone cosas que no valen (categoría inventada, sin nombre) responde 422', async () => {
        const reply = await suggest(server.baseUrl, token, photoForm('rara'));

        assert.equal(reply.status, 422);
        assert.match(reply.body!.message, /No se ha reconocido/);
    });

    it('sin archivo, con un PDF o con una foto demasiado grande responde 422', async () => {
        assert.equal((await suggest(server.baseUrl, token, new FormData())).status, 422);
        assert.equal((await suggest(server.baseUrl, token, photoForm('%PDF-1.4', 'application/pdf', 'rutina.pdf'))).status, 422);
        assert.equal((await suggest(server.baseUrl, token, photoForm('x'.repeat(300)))).status, 422);
    });

    it('sin sesión responde 401', async () => {
        assert.equal((await suggest(server.baseUrl, undefined, photoForm('prensa'))).status, 401);
    });

    it('no guarda la foto ni ningún ejercicio', async () => {
        const antes = await countRawDocuments(server.mongoUrl, 'exercises');

        await suggest(server.baseUrl, token, photoForm('polea'));

        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises'), antes);
    });

    it('si la IA no está configurada responde 503', async () => {
        const sinIa = await startTestServer({ HELMCODE_API_KEY: '', MEAL_AI_RATE_LIMIT_MAX: '100' });

        try {
            const t = await register(sinIa, 'Ana', 'exercise-photo-sin-ia@example.com');

            assert.equal((await suggest(sinIa.baseUrl, t, photoForm('prensa'))).status, 503);
        } finally {
            await sinIa.close();
        }
    });

    it('si la IA no responde responde 503', async () => {
        const caida = await startTestServer({ HELMCODE_API_KEY: 'k', HELMCODE_BASE_URL: 'http://127.0.0.1:1/v1', MEAL_AI_RATE_LIMIT_MAX: '100' });

        try {
            const t = await register(caida, 'Ana', 'exercise-photo-caida@example.com');

            assert.equal((await suggest(caida.baseUrl, t, photoForm('prensa'))).status, 503);
        } finally {
            await caida.close();
        }
    });

    it('al llegar al límite de propuestas responde 429', async () => {
        const limitado = await startTestServer({ HELMCODE_API_KEY: 'k', HELMCODE_BASE_URL: providerUrl, MEAL_AI_RATE_LIMIT_MAX: '2' });

        try {
            const t = await register(limitado, 'Ana', 'exercise-photo-limite@example.com');
            const statuses: number[] = [];

            for (let i = 0; i < 3; i++) statuses.push((await suggest(limitado.baseUrl, t, photoForm('prensa'))).status);

            assert.deepEqual(statuses, [200, 200, 429]);
        } finally {
            await limitado.close();
        }
    });
});
