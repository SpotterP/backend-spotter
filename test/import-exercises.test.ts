import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests de `npm run import-exercises`: el comando se ejecuta de verdad (como proceso), contra un Mongo y un
// servidor de ficheros de mentira, y contra un catálogo de mentira que sirve los mismos ficheros que el repo
// ExerciseGymGifsDB (api/es/exercises.json, api/en/exercises.json y los GIF). Lo que se mira es lo que
// verá quien use la API: los ejercicios creados, sus imágenes y que repetir la importación no cambia nada.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const projectRoot = path.resolve(__dirname, '..');

const entry = (id: string, bodyPart: string, nameEs: string, nameEn: string, steps: string[]) => ({
    es: { id, slug: id.split('/')[1], name: nameEs, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: steps, file: `${id}.gif` },
    en: { id, slug: id.split('/')[1], name: nameEn, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: steps.map((s) => `${s} (en)`), file: `${id}.gif` }
});

// El catálogo de mentira. Dos ejercicios comparten nombre en español, como pasa en el real (44 nombres repetidos)
const catalog = [
    entry('biceps/barbell-curl', 'arms', 'Curl con barra', 'Barbell curl', ['Sube la barra', 'Baja la barra']),
    entry('abs/sit-up', 'core', 'Abdominal', 'Sit-up', ['Túmbate', 'Incorpórate']),
    entry('abs/sit-up-v-2', 'core', 'Abdominal', 'Sit-up v. 2', ['Túmbate', 'Incorpórate más']),
    entry('pectorals/bench-press', 'chest', 'Press de banca', 'Bench press', ['Empuja'])
];

const gifOf = (id: string) => Buffer.from(`GIF89a-${id}`);

let catalogServer: http.Server;
let catalogUrl: string;
let missingGifs = new Set<string>(); // ids cuyo GIF da 404 en el catálogo
let catalogEntries = catalog; // lo que sirve el catálogo ahora mismo
let requested: string[] = []; // todo lo que se ha pedido al catálogo

let server: TestServer;
let double: S3Double;
let admin: Json;

const call = async (method: string, route: string, token?: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

// Ejecuta el importador y devuelve su código de salida, lo que escribió y el resumen que imprime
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
                // Estos tests no usan la IA: una clave vacia (que dotenv no pisa) los aisla de la del .env de quien los ejecute
                HELMCODE_API_KEY: '',
                ...extraEnv
            },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let output = '';

        child.stdout.on('data', (chunk) => (output += String(chunk)));
        child.stderr.on('data', (chunk) => (output += String(chunk)));
        child.on('exit', (code) => {
            const line = output.split('\n').find((l) => l.includes('Resumen:'));
            const summary = line ? JSON.parse(line.slice(line.indexOf('Resumen:') + 'Resumen:'.length)) : {};

            resolve({ code, output, summary });
        });
    });

const listExercises = async (search = '') => (await call('GET', `/exercises?limit=100&search=${encodeURIComponent(search)}`, admin.token)).body.exercises as Json[];

const findByExternalId = async (externalId: string) => (await listExercises()).find((exercise) => exercise.externalId === externalId);

before(async () => {
    catalogServer = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);

        requested.push(pathname);

        const lang = /\/api\/(es|en)\/exercises\.json$/.exec(pathname)?.[1] as 'es' | 'en' | undefined;

        if (lang) {
            const exercises = catalogEntries.map((e) => e[lang]);

            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ count: exercises.length, exercises }));

            return;
        }

        const id = pathname.replace(/^\//, '').replace(/\.gif$/, '');

        if (pathname.endsWith('.gif') && !missingGifs.has(id)) {
            res.writeHead(200, { 'Content-Type': 'image/gif' }).end(gifOf(id));

            return;
        }

        res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => catalogServer.listen(0, '127.0.0.1', resolve));
    catalogUrl = `http://127.0.0.1:${(catalogServer.address() as { port: number }).port}`;

    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });

    const email = `admin.${Date.now()}@example.com`;

    await call('POST', '/auth/register', undefined, { name: 'Admin', email, password: PASSWORD });
    await setUserRole(server.mongoUrl, email, 'ADMIN');
    admin = (await call('POST', '/auth/login', undefined, { email, password: PASSWORD })).body;

    // Un ejercicio manual con el mismo nombre que uno del catálogo: la importación no puede chocar con él
    await call('POST', '/exercises', admin.token, { name: 'Press de banca', category: 'CHEST', met: 6 });
});

after(async () => {
    await new Promise((resolve) => catalogServer.close(resolve));
    await server.close();
    await double.close();
});

describe('npm run import-exercises --dry-run', () => {
    it('cuenta lo que haría y no escribe nada', async () => {
        const result = await runImport(['--dry-run']);

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.created, 4, result.output);
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { source: 'gymgifsdb' }), 0, 'el dry-run creó ejercicios');
        assert.equal(double.keys().length, 0, 'el dry-run subió archivos');
        assert.ok(!requested.some((p) => p.endsWith('.gif')), 'el dry-run descargó GIFs');
    });
});

describe('primera importación', () => {
    before(async () => {
        missingGifs = new Set(['pectorals/bench-press']);
    });

    it('crea los ejercicios con nombre en español e inglés, categoría e instrucciones', async () => {
        const result = await runImport();

        assert.equal(result.summary.created, 4, result.output);

        const curl = await findByExternalId('biceps/barbell-curl');

        assert.ok(curl, 'no se creó el curl');
        assert.equal(curl.name, 'Curl con barra');
        assert.equal(curl.nameEn, 'Barbell curl');
        assert.equal(curl.category, 'ARMS');
        assert.equal(curl.source, 'gymgifsdb');
        assert.equal(curl.muscle, 'biceps');
        assert.equal(curl.equipment, 'barbell');
        assert.deepEqual(curl.instructions, ['Sube la barra', 'Baja la barra']);
        assert.deepEqual(curl.instructionsEn, ['Sube la barra (en)', 'Baja la barra (en)']);
        assert.equal(curl.mediaCustom, false);
        assert.equal((await findByExternalId('abs/sit-up')).category, 'CORE');
    });

    it('el GIF se copia a nuestro servidor de ficheros y el ejercicio apunta a él', async () => {
        const curl = await findByExternalId('biceps/barbell-curl');

        assert.equal(curl.mediaType, 'GIF');
        assert.ok(curl.mediaUrl.startsWith(`${double.url}/exercise-media/`), `la imagen no está en nuestro bucket: ${curl.mediaUrl}`);
        assert.ok(!curl.mediaUrl.includes('jsdelivr'), 'se está usando el CDN de origen');

        const bajada = await fetch(curl.mediaUrl);

        assert.equal(bajada.status, 200);
        assert.deepEqual(Buffer.from(await bajada.arrayBuffer()), gifOf('biceps/barbell-curl'));
    });

    it('los nombres repetidos en español se distinguen con el nombre en inglés', async () => {
        const first = await findByExternalId('abs/sit-up');
        const second = await findByExternalId('abs/sit-up-v-2');

        assert.equal(first.name, 'Abdominal (Sit-up)');
        assert.equal(second.name, 'Abdominal (Sit-up v. 2)');
    });

    it('un nombre que ya usa un ejercicio manual tampoco choca', async () => {
        const imported = await findByExternalId('pectorals/bench-press');

        assert.equal(imported.name, 'Press de banca (Bench press)');
        assert.equal((await listExercises('Press de banca')).filter((e) => e.name === 'Press de banca').length, 1, 'el manual desapareció o se duplicó');
    });

    it('un GIF que falla no aborta el resto: el ejercicio se crea sin imagen y se avisa', async () => {
        const broken = await findByExternalId('pectorals/bench-press');

        assert.equal(broken.mediaUrl, null);
        assert.equal((await runImport()).code, 1, 'con un GIF fallido el comando debería terminar con error');
    });
});

describe('importar otra vez', () => {
    it('no cambia nada y solo reintenta la imagen que faltaba', async () => {
        missingGifs = new Set();
        requested = [];
        const before = double.keys().length;

        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.created, 0);
        assert.equal(result.summary.updated, 0);
        assert.equal(result.summary.unchanged, 4);
        assert.equal(result.summary.mediaUploaded, 1);
        assert.equal(double.keys().length, before + 1, 'subió más archivos de los necesarios');
        assert.equal(requested.filter((p) => p.endsWith('.gif')).length, 1, 'volvió a descargar GIFs que ya tenía');
        assert.ok((await findByExternalId('pectorals/bench-press')).mediaUrl, 'la imagen que faltaba no se subió');
        assert.equal((await listExercises()).filter((e) => e.source === 'gymgifsdb').length, 4, 'se duplicó algún ejercicio');
    });

    it('si el origen cambia las instrucciones, se actualizan; el nombre editado a mano no se pisa', async () => {
        const curl = await findByExternalId('biceps/barbell-curl');

        const edited = await call('PUT', `/exercises/${curl._id}`, admin.token, { name: 'Curl de bíceps con barra', nameEn: 'Biceps barbell curl', category: 'ARMS' });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));

        catalogEntries = catalog.map((e) => (e.es.id === 'biceps/barbell-curl' ? entry(e.es.id, 'arms', 'Curl con barra', 'Barbell curl', ['Sube', 'Baja', 'Respira']) : e));

        const result = await runImport();

        assert.equal(result.summary.updated, 1, result.output);

        const after = await findByExternalId('biceps/barbell-curl');

        assert.deepEqual(after.instructions, ['Sube', 'Baja', 'Respira']);
        assert.equal(after.name, 'Curl de bíceps con barra');
        assert.equal(after.nameEn, 'Biceps barbell curl');
    });

    it('la imagen puesta a mano por un ADMIN no se pisa', async () => {
        const curl = await findByExternalId('biceps/barbell-curl');
        const form = new FormData();

        form.append('file', new Blob([new Uint8Array(Buffer.from('GIF89a-manual'))], { type: 'image/gif' }), 'mia.gif');

        const replaced = await fetch(`${server.baseUrl}/exercises/${curl._id}/media`, { method: 'PUT', headers: { Authorization: `Bearer ${admin.token}` }, body: form });

        assert.equal(replaced.status, 200);

        const manualUrl = (await replaced.json()).exercise.mediaUrl;

        requested = [];
        await runImport();

        const after = await findByExternalId('biceps/barbell-curl');

        assert.equal(after.mediaUrl, manualUrl, 'el importador pisó la imagen del ADMIN');
        assert.ok(!requested.includes('/biceps/barbell-curl.gif'), 'descargó el GIF de un ejercicio con imagen propia');
    });

    it('un ejercicio que el ADMIN borró no resucita', async () => {
        const sitUp = await findByExternalId('abs/sit-up');

        await call('DELETE', `/exercises/${sitUp._id}`, admin.token);

        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { externalId: 'abs/sit-up', isDeleted: false }), 0, 'el ejercicio borrado volvió');
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { externalId: 'abs/sit-up' }), 1, 'se creó un duplicado del borrado');
    });
});

describe('ejercicios que desaparecen del catálogo', () => {
    // Activos del catálogo en este punto: curl, abs/sit-up-v-2 y bench-press (abs/sit-up lo borró el ADMIN)
    const withoutExercise = (id: string) => catalog.filter((e) => e.es.id !== id);
    const activeCount = (filter: Record<string, unknown> = {}) => countRawDocuments(server.mongoUrl, 'exercises', { source: 'gymgifsdb', isDeleted: false, ...filter });

    it('freno: si se fueran a borrar más de la mitad, no se borra nada y el resumen lo explica', async () => {
        catalogEntries = catalog.filter((e) => e.es.id === 'biceps/barbell-curl');

        const result = await runImport();

        assert.equal(result.code, 1, result.output);
        assert.equal(result.summary.removed, 0, result.output);
        assert.equal(result.summary.failed.length, 1, result.output);
        assert.equal(result.summary.failed[0].id, '*');
        assert.match(result.summary.failed[0].reason, /mitad/);
        assert.equal(await activeCount(), 3, 'el freno no evitó el borrado');
    });

    it('freno: un catálogo vacío no borra nada', async () => {
        catalogEntries = [];

        const result = await runImport();

        assert.equal(result.code, 1, result.output);
        assert.equal(result.summary.removed, 0);
        assert.equal(result.summary.failed[0].id, '*');
        assert.match(result.summary.failed[0].reason, /vac/);
        assert.equal(await activeCount(), 3, 'un catálogo vacío vació la base');
    });

    it('--dry-run cuenta lo que se quitaría y no borra', async () => {
        catalogEntries = withoutExercise('abs/sit-up-v-2');

        const result = await runImport(['--dry-run']);

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.removed, 1, result.output);
        assert.equal(await activeCount(), 3, 'el dry-run borró');
    });

    it('un ejercicio que sale del catálogo se borra (lógico); el manual y los que siguen no se tocan', async () => {
        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.removed, 1, result.output);
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { externalId: 'abs/sit-up-v-2', isDeleted: true, deletedAt: { $type: 'date' } }), 1, 'no quedó borrado de forma lógica');
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { externalId: 'abs/sit-up-v-2' }), 1, 'se borró físicamente');
        assert.equal((await findByExternalId('abs/sit-up-v-2')).isDeleted, true, 'la API no lo ve como borrado');
        assert.ok(await findByExternalId('biceps/barbell-curl'), 'el curl desapareció');
        assert.equal(await countRawDocuments(server.mongoUrl, 'exercises', { source: 'manual', name: 'Press de banca', isDeleted: false }), 1, 'se tocó el ejercicio manual');
    });

    it('repetir la importación no vuelve a quitar nada', async () => {
        const result = await runImport();

        assert.equal(result.code, 0, result.output);
        assert.equal(result.summary.removed, 0);
    });

    it('freno: un catálogo con ids totalmente distintos (URL o versión equivocada) no vacía la base', async () => {
        // Hay 2 activos del catálogo. El catálogo nuevo trae 2 ejercicios con otros ids: al importarlos se crean
        // 2 más, pero el freno se mide contra los que había ANTES de importar, no contra los recién creados
        catalogEntries = [entry('zz/new-one', 'arms', 'Nuevo uno', 'New one', ['Haz']), entry('zz/new-two', 'arms', 'Nuevo dos', 'New two', ['Haz'])];

        const dry = await runImport(['--dry-run']);

        assert.equal(dry.summary.removed, 0, `el dry-run no frena: ${dry.output}`);

        const result = await runImport();

        assert.equal(result.code, 1, result.output);
        assert.equal(result.summary.removed, 0, result.output);
        assert.equal(result.summary.failed.find((f: Json) => f.id === '*')?.reason.includes('mitad'), true, result.output);
        assert.equal(await activeCount({ externalId: { $in: ['biceps/barbell-curl', 'pectorals/bench-press'] } }), 2, 'se borraron los ejercicios de antes');
    });
});
