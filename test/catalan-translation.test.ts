import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de la traducción al catalán del importador (`npm run import-exercises`): el comando se ejecuta de
// verdad (como proceso) contra un catálogo de mentira, un servidor de ficheros de mentira y un PROVEEDOR DE IA
// de mentira (http.Server local con /chat/completions) que "traduce" prefijando «ca:» a cada cadena.
// Lo que se mira es lo que verá quien use la API: nameCa e instructionsCa de cada ejercicio.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const projectRoot = path.resolve(__dirname, '..');
const API_KEY = 'test-translate-key';

const entry = (id: string, bodyPart: string, nameEs: string, nameEn: string, steps: string[]) => ({
    es: { id, slug: id.split('/')[1], name: nameEs, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: steps, file: `${id}.gif` },
    en: { id, slug: id.split('/')[1], name: nameEn, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: steps.map((s) => `${s} (en)`), file: `${id}.gif` }
});

// 'Baja la barra' se repite entre dos ejercicios; el último tiene 41 pasos (más de un lote de 40)
const bigSteps = Array.from({ length: 41 }, (_, i) => `Paso ${i + 1}`);
const baseCatalog = [
    entry('biceps/barbell-curl', 'arms', 'Curl con barra', 'Barbell curl', ['Sube la barra', 'Baja la barra']),
    entry('abs/sit-up', 'core', 'Abdominal', 'Sit-up', ['Túmbate', 'Baja la barra']),
    entry('pectorals/bench-press', 'chest', 'Press de banca', 'Bench press', ['Empuja']),
    entry('legs/big-one', 'legs', 'Ejercicio largo', 'Big one', bigSteps)
];
// Cadenas únicas: 4 nombres + 4 pasos sueltos (Sube la barra, Baja la barra, Túmbate, Empuja) + 41
const UNIQUE_STRINGS = 4 + 4 + 41;

let catalogEntries = baseCatalog;
let catalogServer: http.Server;
let catalogUrl: string;

// El proveedor de IA de mentira
type Mode = 'ok' | 'wrongLength' | 'error500' | 'reordered' | 'identical';
let mode: Mode = 'ok';
let failMarker: string | null = null; // si un lote contiene esta cadena, el proveedor falla (con `mode` de fallo)
let failMode: Exclude<Mode, 'ok'> = 'error500';
let providerRequests: { auth: string | undefined; body: Json; strings: string[] }[] = [];
let provider: http.Server;
let providerUrl: string;

let server: TestServer;
let double: S3Double;
let admin: Json;
let scratch: string;

const call = async (method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const runImport = (args: string[] = [], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number | null; output: string; summary: Json }>((resolve) => {
        const child = spawn(process.execPath, ['--import', 'tsx', path.join('src', 'import-exercises.ts'), ...args], {
            cwd: projectRoot,
            env: {
                ...process.env,
                NODE_ENV: 'test',
                MONGO_URL: server.mongoUrl,
                JWT_SECRET: 'test-access-secret',
                JWT_REFRESH_SECRET: 'test-refresh-secret',
                S3_ENDPOINT: double.url,
                S3_PUBLIC_URL: double.url,
                S3_BUCKET: 'exercise-media',
                S3_KEY: 'test-key',
                S3_SECRET: 'test-secret',
                CATALOG_BASE_URL: catalogUrl,
                HELMCODE_BASE_URL: providerUrl,
                HELMCODE_API_KEY: API_KEY,
                ...extraEnv
            },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let output = '';

        child.stdout.on('data', (chunk) => (output += String(chunk)));
        child.stderr.on('data', (chunk) => (output += String(chunk)));
        // 'close' espera a que stdout y stderr terminen de vaciarse; con 'exit' bajo carga paralela puede faltar la línea Resumen:
        child.on('close', (code) => {
            const line = output.split('\n').find((l) => l.includes('Resumen:'));
            const summary = line ? JSON.parse(line.slice(line.indexOf('Resumen:') + 'Resumen:'.length)) : {};

            resolve({ code, output, summary });
        });
    });

const listExercises = async () => (await call('GET', '/exercises?limit=100', admin.token)).body.exercises as Json[];
const findByExternalId = async (externalId: string) => (await listExercises()).find((exercise) => exercise.externalId === externalId);
const sent = () => providerRequests.flatMap((request) => request.strings);

before(async () => {
    catalogServer = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
        const lang = /\/api\/(es|en)\/exercises\.json$/.exec(pathname)?.[1] as 'es' | 'en' | undefined;

        if (lang) {
            const exercises = catalogEntries.map((e) => e[lang]);

            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ count: exercises.length, exercises }));

            return;
        }

        if (pathname.endsWith('.gif')) {
            res.writeHead(200, { 'Content-Type': 'image/gif' }).end(Buffer.from('GIF89a'));

            return;
        }

        res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => catalogServer.listen(0, '127.0.0.1', resolve));
    catalogUrl = `http://127.0.0.1:${(catalogServer.address() as { port: number }).port}`;

    provider = http.createServer(async (request, response) => {
        let raw = '';

        for await (const chunk of request) {
            raw += String(chunk);
        }

        const body = JSON.parse(raw) as Json;
        // Cada texto viaja con su indice ({ id, es }) y la respuesta lo devuelve ({ id, ca }); un array de cadenas sueltas tambien se entiende
        const items = JSON.parse(body.messages.at(-1).content) as Array<string | { id: number; es: string }>;
        const strings = items.map((item) => (typeof item === 'string' ? item : item.es));
        const wrap = (texts: string[]) => items.map((item, index) => (typeof item === 'string' ? texts[index] : { id: item.id, ca: texts[index] }));

        providerRequests.push({ auth: request.headers.authorization, body, strings });

        const failing = mode !== 'ok' ? mode : failMarker && strings.includes(failMarker) ? failMode : 'ok';

        if (failing === 'error500') {
            response.writeHead(500).end('boom');

            return;
        }

        let translated: unknown[];

        if (failing === 'wrongLength') {
            translated = wrap(strings).slice(1);
        } else if (failing === 'identical') {
            translated = wrap(strings); // devuelve el mismo español, sin traducir
        } else if (failing === 'reordered') {
            translated = wrap(strings.map((s) => `ca:${s}`)).reverse(); // traduce bien pero en otro orden
        } else {
            translated = wrap(strings.map((s) => `ca:${s}`));
        }

        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(translated) } }] }));
    });

    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    providerUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}/v1`;

    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });

    const email = `admin.${Date.now()}@example.com`;

    await call('POST', '/auth/register', undefined, { name: 'Admin', email, password: PASSWORD });
    await setUserRole(server.mongoUrl, email, 'ADMIN');
    admin = (await call('POST', '/auth/login', undefined, { email, password: PASSWORD })).body;

    scratch = mkdtempSync(path.join(os.tmpdir(), 'catalan-overrides-'));
});

after(async () => {
    await new Promise((resolve) => catalogServer.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    await server.close();
    await double.close();
    rmSync(scratch, { recursive: true, force: true });
});

describe('sin HELMCODE_API_KEY', () => {
    it('no llama a nadie, los ejercicios se quedan sin catalán, avisa una vez y no es un error', async () => {
        const result = await runImport([], { HELMCODE_API_KEY: '' });

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.created, 4, result.output);
        assert.equal(result.summary.translated, 0);
        assert.deepEqual(result.summary.failed, []);
        assert.equal(providerRequests.length, 0, 'llamó a la IA sin clave');
        assert.equal(result.output.split('sin HELMCODE_API_KEY').length - 1, 1, `el aviso debía salir una vez:\n${result.output}`);

        const curl = await findByExternalId('biceps/barbell-curl');

        assert.equal(curl.nameCa, null);
        assert.deepEqual(curl.instructionsCa, []);
    });
});

describe('--dry-run', () => {
    it('no llama a la IA, no escribe nada y cuenta las cadenas por traducir', async () => {
        const result = await runImport(['--dry-run']);

        assert.equal(result.code, 0, result.output);
        assert.equal(providerRequests.length, 0, 'el dry-run llamó a la IA');
        assert.equal(result.summary.toTranslate, UNIQUE_STRINGS, result.output);
        assert.equal(result.summary.translated, 0);
        assert.equal((await findByExternalId('biceps/barbell-curl')).nameCa, null, 'el dry-run escribió');
    });
});

describe('traducción con la IA', () => {
    it('un lote que falla (también al reintentar) deja solo a ese ejercicio sin catalán, anotado en failed y con exit 1', async () => {
        providerRequests = [];
        failMarker = 'Paso 41';
        failMode = 'wrongLength';

        const result = await runImport();

        assert.equal(result.code, 1, result.output);
        assert.equal(result.summary.toTranslate, 0);
        assert.deepEqual(result.summary.failed.map((f: Json) => f.id), ['legs/big-one'], result.output);
        // lote 1 una vez, lote 2 dos veces (reintento)
        assert.equal(providerRequests.length, 3, JSON.stringify(providerRequests.map((r) => r.strings.length)));

        const curl = await findByExternalId('biceps/barbell-curl');

        assert.equal(curl.nameCa, 'ca:Curl con barra');
        assert.deepEqual(curl.instructionsCa, ['ca:Sube la barra', 'ca:Baja la barra']);
        assert.deepEqual((await findByExternalId('abs/sit-up')).instructionsCa, ['ca:Túmbate', 'ca:Baja la barra']);

        const big = await findByExternalId('legs/big-one');

        assert.equal(big.nameCa, 'ca:Ejercicio largo');
        assert.deepEqual(big.instructionsCa, [], 'se dejó una traducción a medias');
        assert.equal(big.instructions.length, 41, 'el resto del ejercicio se importa igual');
    });

    it('las peticiones llevan la clave, reasoning_effort none y las cadenas repetidas se envían una sola vez', async () => {
        assert.ok(providerRequests.every((r) => r.auth === `Bearer ${API_KEY}`));
        assert.ok(providerRequests.every((r) => r.body.reasoning_effort === 'none'));
        assert.ok(providerRequests.every((r) => r.strings.length <= 40), 'un lote pasó de 40');
        assert.ok(providerRequests.every((r) => new Set(r.strings).size === r.strings.length), 'un lote llevaba cadenas repetidas');

        // Con CONCURRENCY = 2 los dos lotes pueden llegar en cualquier orden: se distinguen por su contenido y no por providerRequests[0]
        const okBatches = providerRequests.filter((r) => !r.strings.includes('Paso 41'));
        const failedBatches = providerRequests.filter((r) => r.strings.includes('Paso 41'));

        assert.equal(okBatches.length, 1, 'el lote válido debía enviarse una sola vez');
        assert.equal(failedBatches.length, 2, 'el lote que falla debía enviarse una vez y reintentarse una vez');

        const distinctSent = [...okBatches[0].strings, ...failedBatches[0].strings];

        assert.equal(distinctSent.filter((s) => s === 'Baja la barra').length, 1, 'una cadena repetida entre ejercicios se envió más de una vez');
        assert.equal(new Set(distinctSent).size, distinctSent.length, 'una misma cadena salió en dos lotes distintos');
        assert.equal(distinctSent.length, UNIQUE_STRINGS);
    });

    it('la siguiente pasada (IA arreglada) solo rellena lo que faltaba', async () => {
        providerRequests = [];
        failMarker = null;

        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.updated, 1, result.output);
        assert.equal(result.summary.translated, 41, result.output);
        assert.ok(!sent().includes('Curl con barra'), 'volvió a traducir lo que ya estaba');

        const big = await findByExternalId('legs/big-one');

        assert.deepEqual(big.instructionsCa, bigSteps.map((s) => `ca:${s}`));
    });

    it('una segunda pasada no llama a la IA ni cambia nada', async () => {
        providerRequests = [];

        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(providerRequests.length, 0, 'volvió a llamar a la IA');
        assert.equal(result.summary.created, 0);
        assert.equal(result.summary.updated, 0);
        assert.equal(result.summary.unchanged, 4);
        assert.equal(result.summary.translated, 0);
    });

    it('un nameCa corregido por un ADMIN no se pisa', async () => {
        const curl = await findByExternalId('biceps/barbell-curl');
        const edited = await call('PUT', `/exercises/${curl._id}`, admin.token, { name: curl.name, category: 'ARMS', nameCa: 'Curl amb barra (admin)' });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));

        providerRequests = [];

        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.updated, 0, result.output);
        assert.equal(providerRequests.length, 0);
        assert.equal((await findByExternalId('biceps/barbell-curl')).nameCa, 'Curl amb barra (admin)');
    });

    it('un error 500 del proveedor deja al ejercicio sin catalán (tras un reintento) y la siguiente pasada lo rellena', async () => {
        catalogEntries = [...baseCatalog, entry('arms/new-one', 'arms', 'Nuevo uno', 'New one', ['Haz uno'])];
        providerRequests = [];
        failMarker = 'Nuevo uno';
        failMode = 'error500';

        const failed = await runImport();

        assert.equal(failed.code, 1, failed.output);
        assert.deepEqual(failed.summary.failed.map((f: Json) => f.id), ['arms/new-one'], failed.output);
        assert.equal(providerRequests.length, 2, 'debía reintentar una vez');

        const created = await findByExternalId('arms/new-one');

        assert.equal(created.nameCa, null);
        assert.deepEqual(created.instructionsCa, []);
        assert.equal(created.name, 'Nuevo uno', 'el ejercicio debía importarse igualmente');

        providerRequests = [];
        failMarker = null;

        const fixed = await runImport();

        assert.equal(fixed.code, 0, fixed.output);
        assert.deepEqual(sent().sort(), ['Haz uno', 'Nuevo uno']);
        assert.equal((await findByExternalId('arms/new-one')).nameCa, 'ca:Nuevo uno');
        assert.deepEqual((await findByExternalId('arms/new-one')).instructionsCa, ['ca:Haz uno']);
    });

    it('una respuesta con longitud incorrecta tampoco se acepta', async () => {
        catalogEntries = [...catalogEntries, entry('arms/new-two', 'arms', 'Nuevo dos', 'New two', ['Haz dos', 'Haz tres'])];
        providerRequests = [];
        mode = 'wrongLength';

        const result = await runImport();

        mode = 'ok';

        assert.equal(result.code, 1, result.output);
        assert.deepEqual(result.summary.failed.map((f: Json) => f.id), ['arms/new-two']);

        const created = await findByExternalId('arms/new-two');

        assert.equal(created.nameCa, null);
        assert.deepEqual(created.instructionsCa, []);
    });
});

describe('respuestas de la IA que no son una traducción correcta', () => {
    const steps = ['Coloca la barra sobre los hombros con las manos abiertas', 'Baja despacio hasta que los muslos queden paralelos al suelo'];

    it('si devuelve los elementos en otro orden, cada texto recibe SU traducción', async () => {
        catalogEntries = [...catalogEntries, entry('arms/order-one', 'arms', 'Orden uno', 'Order one', steps)];
        providerRequests = [];
        mode = 'reordered';

        const result = await runImport();

        mode = 'ok';

        assert.equal(result.code, 0, result.output);

        const created = await findByExternalId('arms/order-one');

        assert.equal(created.nameCa, 'ca:Orden uno', 'el nombre recibió la traducción de otro texto');
        assert.deepEqual(created.instructionsCa, steps.map((s) => `ca:${s}`), 'los pasos recibieron traducciones de otros textos');
    });

    it('si devuelve el mismo español sin traducir, no se guarda como catalán y se reintenta en la siguiente pasada', async () => {
        catalogEntries = [...catalogEntries, entry('arms/same-one', 'arms', 'Mismo uno', 'Same one', steps)];
        providerRequests = [];
        mode = 'identical';

        const result = await runImport();

        mode = 'ok';

        assert.equal(result.code, 1, result.output);
        assert.deepEqual(result.summary.failed.map((f: Json) => f.id), ['arms/same-one'], result.output);

        const created = await findByExternalId('arms/same-one');

        assert.deepEqual(created.instructionsCa, [], 'se guardó español como si fuera catalán');

        const retry = await runImport();

        assert.equal(retry.code, 0, retry.output);
        assert.deepEqual((await findByExternalId('arms/same-one')).instructionsCa, steps.map((s) => `ca:${s}`));
    });
});

describe('correcciones a mano (CATALOG_OVERRIDES_FILE)', () => {
    it('lo que está en el fichero gana sobre lo guardado y sobre la IA', async () => {
        const file = path.join(scratch, 'overrides.cjs');

        writeFileSync(
            file,
            `module.exports = { catalanOverrides: {
                'biceps/barbell-curl': { name: 'Curl amb barra', instructions: ['Puja', 'Baixa'] },
                'arms/new-two': { name: 'Nou dos', instructions: ['Fes dos', 'Fes tres'] }
            } };`
        );

        providerRequests = [];

        const result = await runImport([], { CATALOG_OVERRIDES_FILE: file });

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.updated, 2, result.output);

        const curl = await findByExternalId('biceps/barbell-curl');

        assert.equal(curl.nameCa, 'Curl amb barra');
        assert.deepEqual(curl.instructionsCa, ['Puja', 'Baixa']);

        const two = await findByExternalId('arms/new-two');

        assert.equal(two.nameCa, 'Nou dos');
        assert.deepEqual(two.instructionsCa, ['Fes dos', 'Fes tres']);
        // Las correcciones no se traducen: solo se habría enviado lo que no corrige nadie
        assert.deepEqual(sent(), []);
    });
});
