import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';

import {
    CopyObjectCommand,
    CreateBucketCommand,
    DeleteObjectCommand,
    DeleteObjectsCommand,
    GetObjectCommand,
    HeadBucketCommand,
    HeadObjectCommand,
    ListBucketsCommand,
    ListObjectsV2Command,
    PutObjectCommand,
    S3Client
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { ConfigError, loadConfig, StorageConfig } from '../src/config';
import { start } from '../src/server';

// Pruebas del servidor de ficheros con el SDK oficial de AWS, el mismo que usará la API.
// Si el SDK funciona contra este servidor como contra MinIO, la API no notará la diferencia.

const USER = 'spotter-test';
const PASSWORD = 'contrasena-de-prueba-123';
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(2048, 7)]);

interface Running {
    url: string;
    dataDir: string;
    close: () => Promise<void>;
}

const run = async (dataDir: string, overrides: Partial<StorageConfig> = {}): Promise<Running> => {
    const config: StorageConfig = {
        rootUser: USER,
        rootPassword: PASSWORD,
        port: 0,
        host: '127.0.0.1',
        dataDir,
        region: 'us-east-1',
        buckets: ['exercise-media', 'privado'],
        publicBuckets: ['exercise-media'],
        maxObjectSize: 64 * 1024,
        ...overrides
    };
    const server = await start(config);
    const { port } = server.address() as AddressInfo;
    return {
        url: `http://127.0.0.1:${port}`,
        dataDir,
        close: () =>
            new Promise((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            })
    };
};

const client = (url: string, secret = PASSWORD, accessKey = USER) =>
    new S3Client({ endpoint: url, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: accessKey, secretAccessKey: secret }, maxAttempts: 1 });

const bytes = async (body: unknown): Promise<Buffer> => Buffer.from(await (body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray());

// Todos los ficheros que hay debajo de una carpeta, para comprobar que nada se escapa de ella
const walk = async (dir: string): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files = await Promise.all(entries.map((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)])));
    return files.flat();
};

describe('servidor de ficheros (S3)', () => {
    let root: string;
    let server: Running;
    let s3: S3Client;

    before(async () => {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'spotter-storage-'));
        server = await run(path.join(root, 'data'));
        s3 = client(server.url);
    });

    after(async () => {
        await server.close();
        await fs.rm(root, { recursive: true, force: true });
    });

    it('el bucket exercise-media existe desde el primer arranque', async () => {
        const { Buckets } = await s3.send(new ListBucketsCommand({}));
        assert.deepEqual(
            Buckets?.map((bucket) => bucket.Name),
            ['exercise-media', 'privado']
        );
        await s3.send(new HeadBucketCommand({ Bucket: 'exercise-media' }));
    });

    it('sube un GIF (cuerpo en memoria) y se descarga igual, byte a byte', async () => {
        const put = await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'ejercicios/sentadilla-bulgara.gif', Body: GIF, ContentType: 'image/gif' }));
        assert.match(put.ETag ?? '', /^"[0-9a-f]{32}"$/);

        const got = await s3.send(new GetObjectCommand({ Bucket: 'exercise-media', Key: 'ejercicios/sentadilla-bulgara.gif' }));
        assert.equal(got.ContentType, 'image/gif');
        assert.equal(got.ContentLength, GIF.length);
        assert.deepEqual(await bytes(got.Body), GIF);
    });

    it('sube un objeto enviado como stream (aws-chunked con checksum en el trailer)', async () => {
        const data = Buffer.alloc(40 * 1024, 3);
        await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'stream.png', Body: Readable.from([data.subarray(0, 10000), data.subarray(10000)]), ContentLength: data.length, ContentType: 'image/png' }));

        const got = await s3.send(new GetObjectCommand({ Bucket: 'exercise-media', Key: 'stream.png' }));
        assert.deepEqual(await bytes(got.Body), data);
    });

    it('acepta nombres con espacios, +, acentos y carpetas', async () => {
        for (const key of ['press banca.png', 'a+b.png', 'Sentadilla búlgara/ñandú 1.gif', 'x.json', 'carpeta/x.json']) {
            await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: key, Body: Buffer.from(key) }));
            const got = await s3.send(new GetObjectCommand({ Bucket: 'exercise-media', Key: key }));
            assert.equal((await bytes(got.Body)).toString(), key);
        }
    });

    it('cualquiera ve una imagen por su dirección, sin credenciales', async () => {
        const response = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'image/gif');
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), GIF);

        const head = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`, { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get('content-length'), String(GIF.length));
    });

    it('la caché del navegador recibe 304 si la imagen no ha cambiado', async () => {
        const first = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`);
        await first.arrayBuffer();
        const again = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`, { headers: { 'If-None-Match': first.headers.get('etag')! } });
        assert.equal(again.status, 304);
    });

    it('sirve trozos de la imagen (Range) para vídeos y GIFs grandes', async () => {
        const response = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`, { headers: { Range: 'bytes=0-5' } });
        assert.equal(response.status, 206);
        assert.equal(response.headers.get('content-range'), `bytes 0-5/${GIF.length}`);
        assert.equal(Buffer.from(await response.arrayBuffer()).toString(), 'GIF89a');
    });

    it('nadie de fuera puede ver qué hay guardado (listar sin credenciales es 403)', async () => {
        for (const url of [`${server.url}/exercise-media`, `${server.url}/exercise-media?list-type=2`, `${server.url}/`]) {
            const response = await fetch(url);
            const text = await response.text();
            assert.equal(response.status, 403, url);
            assert.match(text, /<Code>AccessDenied<\/Code>/);
            assert.doesNotMatch(text, /sentadilla/);
        }
    });

    it('sin credenciales no se puede subir ni borrar', async () => {
        const put = await fetch(`${server.url}/exercise-media/intruso.gif`, { method: 'PUT', body: 'x' });
        assert.equal(put.status, 403);
        const del = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`, { method: 'DELETE' });
        assert.equal(del.status, 403);
        await s3.send(new HeadObjectCommand({ Bucket: 'exercise-media', Key: 'ejercicios/sentadilla-bulgara.gif' }));
        await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: 'exercise-media', Key: 'intruso.gif' })), { name: 'NotFound' });
    });

    it('un bucket privado no se ve ni por dirección', async () => {
        await s3.send(new PutObjectCommand({ Bucket: 'privado', Key: 'secreto.txt', Body: 'x' }));
        const response = await fetch(`${server.url}/privado/secreto.txt`);
        assert.equal(response.status, 403);
    });

    it('con una contraseña o un usuario inventados no se guarda nada', async () => {
        await assert.rejects(s3.send.call(client(server.url, 'otra-contrasena-123'), new PutObjectCommand({ Bucket: 'exercise-media', Key: 'falso.gif', Body: GIF })), { name: 'SignatureDoesNotMatch' });
        await assert.rejects(client(server.url, PASSWORD, 'otro-usuario').send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'falso.gif', Body: GIF })), { name: 'InvalidAccessKeyId' });
        await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: 'exercise-media', Key: 'falso.gif' })), { name: 'NotFound' });
    });

    it('un nombre con ../ no sale de la carpeta de datos', async () => {
        for (const key of ['../../fuera.txt', 'a/../../fuera.txt', '..']) {
            await assert.rejects(s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: key, Body: 'x' })), { name: 'XMinioInvalidObjectName' }, key);
        }
        for (const file of await walk(root)) {
            assert.ok(file.startsWith(path.join(root, 'data')), file);
        }
        await assert.rejects(fs.access(path.join(root, 'fuera.txt')));
    });

    it('rechaza un objeto más grande que el máximo', async () => {
        await assert.rejects(s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'enorme.gif', Body: Buffer.alloc(65 * 1024) })), { name: 'EntityTooLarge' });
        await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: 'exercise-media', Key: 'enorme.gif' })), { name: 'NotFound' });
    });

    it('al reemplazar un objeto se queda el nuevo y el fichero viejo se borra', async () => {
        await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'reemplazo.png', Body: 'uno' }));
        const before = (await walk(root)).length;
        await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'reemplazo.png', Body: 'dos' }));
        const got = await s3.send(new GetObjectCommand({ Bucket: 'exercise-media', Key: 'reemplazo.png' }));
        assert.equal((await bytes(got.Body)).toString(), 'dos');
        assert.equal((await walk(root)).length, before);
    });

    it('lista con prefijo, carpetas (delimitador) y páginas', async () => {
        for (const key of ['lista/a.gif', 'lista/b.gif', 'lista/sub/c.gif', 'lista/sub/d.gif', 'lista/z.gif']) {
            await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: key, Body: 'x' }));
        }
        const folders = await s3.send(new ListObjectsV2Command({ Bucket: 'exercise-media', Prefix: 'lista/', Delimiter: '/' }));
        assert.deepEqual(
            folders.Contents?.map((item) => item.Key),
            ['lista/a.gif', 'lista/b.gif', 'lista/z.gif']
        );
        assert.deepEqual(
            folders.CommonPrefixes?.map((item) => item.Prefix),
            ['lista/sub/']
        );

        const keys: string[] = [];
        let token: string | undefined;
        do {
            const page = await s3.send(new ListObjectsV2Command({ Bucket: 'exercise-media', Prefix: 'lista/', MaxKeys: 2, ContinuationToken: token }));
            keys.push(...(page.Contents ?? []).map((item) => item.Key!));
            token = page.NextContinuationToken;
        } while (token);
        assert.deepEqual(keys, ['lista/a.gif', 'lista/b.gif', 'lista/sub/c.gif', 'lista/sub/d.gif', 'lista/z.gif']);
    });

    it('copia un objeto y borra varios de una vez', async () => {
        await s3.send(new CopyObjectCommand({ Bucket: 'exercise-media', Key: 'copia.gif', CopySource: 'exercise-media/ejercicios/sentadilla-bulgara.gif' }));
        const copy = await s3.send(new GetObjectCommand({ Bucket: 'exercise-media', Key: 'copia.gif' }));
        assert.equal(copy.ContentType, 'image/gif');
        assert.deepEqual(await bytes(copy.Body), GIF);

        const result = await s3.send(new DeleteObjectsCommand({ Bucket: 'exercise-media', Delete: { Objects: [{ Key: 'copia.gif' }, { Key: 'stream.png' }] } }));
        assert.deepEqual(result.Deleted?.map((item) => item.Key).sort(), ['copia.gif', 'stream.png']);
        await assert.rejects(s3.send(new HeadObjectCommand({ Bucket: 'exercise-media', Key: 'copia.gif' })), { name: 'NotFound' });
    });

    it('una URL prefirmada da acceso temporal a un bucket privado', async () => {
        const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: 'privado', Key: 'secreto.txt' }), { expiresIn: 60 });
        const response = await fetch(url);
        assert.equal(response.status, 200);
        assert.equal(await response.text(), 'x');

        const tampered = url.replace('secreto.txt', 'otro.txt');
        assert.equal((await fetch(tampered)).status, 403);
    });

    it('una URL prefirmada de subida no sirve para copiar un objeto privado (cabecera x-amz-* sin firmar)', async () => {
        const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: 'exercise-media', Key: 'robado.txt' }), { expiresIn: 60 });

        const attack = await fetch(url, { method: 'PUT', headers: { 'x-amz-copy-source': '/privado/secreto.txt' } });
        assert.equal(attack.status, 403);
        assert.equal((await fetch(`${server.url}/exercise-media/robado.txt`)).status, 404);

        // La misma URL, usada como se firmó, sí sube el fichero
        const upload = await fetch(url, { method: 'PUT', body: 'hola' });
        assert.equal(upload.status, 200);
        assert.equal(await (await fetch(`${server.url}/exercise-media/robado.txt`)).text(), 'hola');
    });

    it('al borrar una imagen su dirección responde 404', async () => {
        await s3.send(new DeleteObjectCommand({ Bucket: 'exercise-media', Key: 'ejercicios/sentadilla-bulgara.gif' }));
        const response = await fetch(`${server.url}/exercise-media/ejercicios/sentadilla-bulgara.gif`);
        assert.equal(response.status, 404);
        assert.match(await response.text(), /<Code>NoSuchKey<\/Code>/);
    });

    it('responde a los healthchecks de MinIO', async () => {
        assert.equal((await fetch(`${server.url}/minio/health/live`)).status, 200);
        assert.equal((await fetch(`${server.url}/minio/health/ready`)).status, 200);
    });

    it('las imágenes siguen ahí después de reiniciar', async () => {
        await s3.send(new PutObjectCommand({ Bucket: 'exercise-media', Key: 'persistente.gif', Body: GIF }));
        await server.close();

        server = await run(path.join(root, 'data'));
        s3 = client(server.url);
        const response = await fetch(`${server.url}/exercise-media/persistente.gif`);
        assert.equal(response.status, 200);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), GIF);
    });

    it('rechaza una petición con la hora muy desfasada', async () => {
        const skewed = new S3Client({
            endpoint: server.url,
            region: 'us-east-1',
            forcePathStyle: true,
            credentials: { accessKeyId: USER, secretAccessKey: PASSWORD },
            maxAttempts: 1,
            systemClockOffset: -60 * 60 * 1000
        });
        await assert.rejects(skewed.send(new ListBucketsCommand({})), { name: 'RequestTimeTooSkewed' });
    });

    it('crear un bucket que ya existe da BucketAlreadyOwnedByYou', async () => {
        await assert.rejects(s3.send(new CreateBucketCommand({ Bucket: 'exercise-media' })), { name: 'BucketAlreadyOwnedByYou' });
    });
});

describe('configuración', () => {
    it('sin la contraseña no arranca y dice qué falta', () => {
        assert.throws(() => loadConfig({ STORAGE_ROOT_USER: 'spotter' }), (error: unknown) => error instanceof ConfigError && /STORAGE_ROOT_PASSWORD/.test(error.message));
    });

    it('sin usuario ni contraseña dice las dos', () => {
        assert.throws(() => loadConfig({}), /STORAGE_ROOT_USER, STORAGE_ROOT_PASSWORD/);
    });

    it('una contraseña de menos de 8 caracteres no vale', () => {
        assert.throws(() => loadConfig({ STORAGE_ROOT_USER: 'spotter', STORAGE_ROOT_PASSWORD: 'corta' }), /al menos 8/);
    });

    it('acepta las variables de MinIO y crea exercise-media por defecto', () => {
        const config = loadConfig({ MINIO_ROOT_USER: 'spotter', MINIO_ROOT_PASSWORD: 'contrasena-larga' });
        assert.equal(config.rootUser, 'spotter');
        assert.deepEqual(config.buckets, ['exercise-media']);
        assert.deepEqual(config.publicBuckets, ['exercise-media']);
        assert.equal(config.port, 9000);
    });
});
