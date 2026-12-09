import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';
import { jpeg, png } from './helper/images';

// Tests de las fotos de progreso (/users/me/progress-photos), por HTTP contra la API de verdad,
// con un servidor de ficheros de mentira. Son fotos muy personales: solo las ve su dueña

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const ROUTE = '/users/me/progress-photos';
const COLLECTION = 'progressphotos';
const MB = 1024 * 1024;

let server: TestServer;
let double: S3Double;
let marta: Json;
let dora: Json;

const call = async (method: string, route: string, token?: string, body?: FormData) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        ...(body ? { body } : {})
    });
    const type = response.headers.get('content-type') ?? '';
    const data: any = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());

    return { status: response.status, body: data, type, cache: response.headers.get('cache-control') };
};

const form = (file: Buffer, type: string, name = 'foto') => {
    const data = new FormData();

    data.append('file', new Blob([new Uint8Array(file)], { type }), name);

    return data;
};

const createUser = async (name: string) => {
    const email = `${name.toLowerCase()}.progreso@example.com`;

    await fetch(`${server.baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password: PASSWORD })
    });

    const login = await fetch(`${server.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD })
    });

    return (await login.json()) as Json;
};

const today = () => new Date().toISOString().slice(0, 10);

const stored = () => countRawDocuments(server.mongoUrl, COLLECTION);

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    marta = await createUser('Marta');
    dora = await createUser('Dora');
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('Fotos de progreso', () => {
    it('subo una foto JPG de 2 MB: 201, con la fecha de hoy y sin dirección pública', async () => {
        const files = double.keys().length;
        const reply = await call('POST', ROUTE, marta.token, form(jpeg(2 * MB), 'image/jpeg'));

        assert.equal(reply.status, 201, JSON.stringify(reply.body));
        assert.match(reply.body.photo._id, /^[0-9a-f]{24}$/);
        assert.equal(reply.body.photo.contentType, 'image/jpeg');
        assert.equal(reply.body.photo.date, today());
        assert.equal(reply.body.photo.createdAt.slice(0, 10), today());
        assert.equal(reply.body.photo.key, undefined);
        assert.ok(!JSON.stringify(reply.body).includes('http'), 'no sale ninguna dirección');
        assert.equal(double.keys().length, files + 1);
        assert.equal(await stored(), 1);
    });

    it('rechaza un PDF, una foto de 20 MB o la falta de archivo con 422 y no guarda nada', async () => {
        const files = double.keys().length;
        const documents = await stored();
        const big = Buffer.alloc(20 * MB);

        jpeg(1024).copy(big);

        const bad: [string, FormData | undefined][] = [
            ['PDF', form(Buffer.from('%PDF-1.4 hola'), 'application/pdf', 'informe.pdf')],
            ['PDF que dice ser JPG', form(Buffer.from('%PDF-1.4 hola'), 'image/jpeg')],
            ['20 MB', form(big, 'image/jpeg')],
            ['sin archivo', undefined]
        ];

        for (const [name, body] of bad) {
            const reply = await call('POST', ROUTE, marta.token, body);

            assert.equal(reply.status, 422, name);
            assert.equal(typeof reply.body.message, 'string', name);
        }

        assert.equal(double.keys().length, files);
        assert.equal(await stored(), documents);
    });

    it('ver mis fotos: 200, solo las mías y de la más reciente a la más antigua', async () => {
        // Dora tambien tiene una, que no debe salir en la lista de Marta
        await call('POST', ROUTE, dora.token, form(png(2048), 'image/png'));

        const mine = await call('GET', ROUTE, marta.token);
        const older = mine.body.photos[0]._id;
        const created = await call('POST', ROUTE, marta.token, form(png(4096), 'image/png'));
        const list = await call('GET', ROUTE, marta.token);

        assert.equal(list.status, 200);
        assert.deepEqual(list.body.photos.map((photo: Json) => photo._id), [created.body.photo._id, older]);
        assert.deepEqual(list.body.photos.map((photo: Json) => photo.contentType), ['image/png', 'image/jpeg']);
        assert.ok(list.body.photos.every((photo: Json) => photo.date === today() && photo.key === undefined));
    });

    it('descargo la imagen con mi sesión, con su tipo y sin cache compartida', async () => {
        const file = png(3000, 7);
        const created = await call('POST', ROUTE, marta.token, form(file, 'image/png'));
        const image = await call('GET', `${ROUTE}/${created.body.photo._id}`, marta.token);

        assert.equal(image.status, 200);
        assert.equal(image.type, 'image/png');
        assert.ok(image.cache?.startsWith('private'));
        assert.deepEqual(image.body, file);
    });

    it('las veo solo yo: la foto de Dora o una que no existe responde 404', async () => {
        const created = await call('POST', ROUTE, dora.token, form(jpeg(1024), 'image/jpeg'));

        assert.equal(created.status, 201);
        assert.equal((await call('GET', `${ROUTE}/${created.body.photo._id}`, marta.token)).status, 404);
        assert.equal((await call('GET', `${ROUTE}/aaaaaaaaaaaaaaaaaaaaaaaa`, marta.token)).status, 404);
        assert.equal((await call('GET', `${ROUTE}/no-es-un-id`, marta.token)).status, 400);
        // Dora si la ve
        assert.equal((await call('GET', `${ROUTE}/${created.body.photo._id}`, dora.token)).status, 200);
    });

    it('sin sesión responde 401 y no guarda nada', async () => {
        const files = double.keys().length;
        const documents = await stored();
        const anyPhoto = (await call('GET', ROUTE, marta.token)).body.photos[0]._id;

        assert.equal((await call('GET', ROUTE)).status, 401);
        assert.equal((await call('GET', `${ROUTE}/${anyPhoto}`)).status, 401);
        assert.equal((await call('POST', ROUTE, undefined, form(jpeg(1024), 'image/jpeg'))).status, 401);
        assert.equal(double.keys().length, files);
        assert.equal(await stored(), documents);
    });
});

// Sube una foto y devuelve su id y la clave que se guardo en el servidor de ficheros
const upload = async (token: string) => {
    const before = new Set(double.keys());
    const created = await call('POST', ROUTE, token, form(jpeg(1024), 'image/jpeg'));

    assert.equal(created.status, 201, JSON.stringify(created.body));

    const key = double.keys().find((item) => !before.has(item));

    assert.ok(key, 'no se guardó el archivo');

    return { id: created.body.photo._id as string, key };
};

describe('Borrar una foto de progreso', () => {
    it('borro una foto mía: 204, sin registro y sin archivo en el servidor de ficheros', async () => {
        const photo = await upload(marta.token);
        const documents = await stored();

        const reply = await call('DELETE', `${ROUTE}/${photo.id}`, marta.token);

        assert.equal(reply.status, 204, JSON.stringify(reply.body));
        assert.equal(await stored(), documents - 1);
        assert.equal(double.object(photo.key), undefined, 'el archivo sigue en el servidor de ficheros');
        assert.equal((await call('GET', `${ROUTE}/${photo.id}`, marta.token)).status, 404);
        assert.ok(!(await call('GET', ROUTE, marta.token)).body.photos.some((item: Json) => item._id === photo.id));
    });

    it('la foto de Dora o una que no existe responde 404 y no se borra nada; un id mal formado, 400', async () => {
        const photo = await upload(dora.token);
        const documents = await stored();
        const files = double.keys().length;

        assert.equal((await call('DELETE', `${ROUTE}/${photo.id}`, marta.token)).status, 404);
        assert.equal((await call('DELETE', `${ROUTE}/aaaaaaaaaaaaaaaaaaaaaaaa`, marta.token)).status, 404);
        assert.equal((await call('DELETE', `${ROUTE}/no-es-un-id`, marta.token)).status, 400);
        assert.equal(await stored(), documents);
        assert.equal(double.keys().length, files);
        assert.ok(double.object(photo.key), 'se borró el archivo de Dora');
        assert.equal((await call('GET', `${ROUTE}/${photo.id}`, dora.token)).status, 200);
    });

    it('sin sesión responde 401 y no se borra nada', async () => {
        const photo = await upload(marta.token);
        const documents = await stored();

        assert.equal((await call('DELETE', `${ROUTE}/${photo.id}`)).status, 401);
        assert.equal(await stored(), documents);
        assert.ok(double.object(photo.key), 'se borró el archivo');
    });
});
