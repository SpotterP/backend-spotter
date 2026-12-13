import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { setUserRole, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';

// Tests del job que sincroniza el catálogo dentro del servidor de la API (CATALOG_SYNC_HOURS). Se arranca
// la API de verdad contra un catálogo de mentira y se mira por HTTP si los ejercicios aparecen solos.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';

const entry = (id: string, bodyPart: string, nameEs: string, nameEn: string) => ({
    es: { id, slug: id.split('/')[1], name: nameEs, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: ['Haz'], file: `${id}.gif` },
    en: { id, slug: id.split('/')[1], name: nameEn, muscle: id.split('/')[0], bodyPart, equipment: 'barbell', category: 'strength', secondaryMuscles: [], instructions: ['Do'], file: `${id}.gif` }
});

const catalog = [entry('biceps/barbell-curl', 'arms', 'Curl con barra', 'Barbell curl'), entry('pectorals/bench-press', 'chest', 'Press de banca', 'Bench press')];

let catalogServer: http.Server;
let catalogUrl: string;
let double: S3Double;
let catalogRequests = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const loginAdmin = async (server: TestServer) => {
    const email = `admin.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`;
    const post = (route: string, body: Json) =>
        fetch(`${server.baseUrl}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    await post('/auth/register', { name: 'Admin', email, password: PASSWORD });
    await setUserRole(server.mongoUrl, email, 'ADMIN');

    return ((await (await post('/auth/login', { email, password: PASSWORD })).json()) as Json).token as string;
};

const imported = async (server: TestServer, token: string) => {
    const response = await fetch(`${server.baseUrl}/exercises?limit=100`, { headers: { Authorization: `Bearer ${token}` } });

    return ((await response.json()) as Json).exercises.filter((e: Json) => e.source === 'gymgifsdb') as Json[];
};

before(async () => {
    catalogServer = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);

        catalogRequests++;

        const lang = /\/api\/(es|en)\/exercises\.json$/.exec(pathname)?.[1] as 'es' | 'en' | undefined;

        if (lang) {
            const exercises = catalog.map((e) => e[lang]);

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
    double = await startS3Double();
});

after(async () => {
    await new Promise((resolve) => catalogServer.close(resolve));
    await double.close();
});

describe('sincronización del catálogo dentro del servidor', () => {
    it('con CATALOG_SYNC_HOURS los ejercicios aparecen solos, sin ejecutar el script', async () => {
        const server = await startTestServer({
            CATALOG_BASE_URL: catalogUrl,
            CATALOG_SYNC_HOURS: '1',
            CATALOG_SYNC_START_DELAY_SECONDS: '1',
            S3_ENDPOINT: double.url,
            S3_PUBLIC_URL: double.url,
            HELMCODE_API_KEY: ''
        });

        try {
            const token = await loginAdmin(server);
            const deadline = Date.now() + 30_000;
            let found: Json[] = [];

            while (Date.now() < deadline) {
                found = await imported(server, token);

                if (found.length === catalog.length) {
                    break;
                }

                await sleep(500);
            }

            assert.equal(found.length, catalog.length, `la sincronización no importó nada:\n${server.output()}`);
            assert.ok(found.every((e) => e.mediaUrl?.startsWith(double.url)), 'los GIF no se copiaron');
        } finally {
            await server.close();
        }
    });

    it('un intervalo muy largo (720 h, mensual) no inunda el catálogo: solo hace la pasada inicial', async () => {
        const server = await startTestServer({
            CATALOG_BASE_URL: catalogUrl,
            CATALOG_SYNC_HOURS: '720',
            CATALOG_SYNC_START_DELAY_SECONDS: '0',
            S3_ENDPOINT: double.url,
            S3_PUBLIC_URL: double.url,
            HELMCODE_API_KEY: ''
        });

        try {
            const before = catalogRequests;

            await sleep(4_000);

            // Una pasada = 2 JSON + 2 GIF como mucho
            assert.ok(catalogRequests - before <= 4, `pidió el catálogo ${catalogRequests - before} veces en 4 s`);
        } finally {
            await server.close();
        }
    });

    it('sin CATALOG_SYNC_HOURS el servidor arranca y no importa nada', async () => {
        const server = await startTestServer({
            CATALOG_BASE_URL: catalogUrl,
            CATALOG_SYNC_START_DELAY_SECONDS: '1',
            S3_ENDPOINT: double.url,
            S3_PUBLIC_URL: double.url,
            HELMCODE_API_KEY: ''
        });

        try {
            const before = catalogRequests;
            const token = await loginAdmin(server);

            await sleep(4_000);

            assert.equal((await imported(server, token)).length, 0, 'importó sin estar activada');
            assert.equal(catalogRequests, before, 'pidió el catálogo sin estar activada');
        } finally {
            await server.close();
        }
    });
});
