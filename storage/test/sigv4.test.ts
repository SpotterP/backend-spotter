import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';

import { receiveBody } from '../src/body';
import { StorageConfig } from '../src/config';
import { authenticate, canonicalUri, headerMap } from '../src/sigv4';

// Ejemplo oficial de AWS de subida en trozos firmados (STREAMING-AWS4-HMAC-SHA256-PAYLOAD), la forma que usan
// mc y minio-go. Las firmas son las de la documentación, así que la prueba no depende de nuestro propio firmado:
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-streaming.html

const config: StorageConfig = {
    rootUser: 'AKIAIOSFODNN7EXAMPLE',
    rootPassword: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    port: 9000,
    host: '127.0.0.1',
    dataDir: '',
    region: 'us-east-1',
    buckets: [],
    publicBuckets: [],
    maxObjectSize: 1024 * 1024
};

const NOW = new Date(Date.UTC(2013, 4, 24, 0, 0, 30));
const SEED = '4f232c4386841ef735655705268965c44a0e4690baa4adea153f7db9fa80a0a9';
const CHUNKS: [number, string][] = [
    [65536, 'ad80c730a21e5b8d04586a2213dd63b9a0e99e0e2307b0ade35a65485a288648'],
    [1024, '0055627c9e194cb4542bae2aa5492e3c1575bbb81b612b7d234b86a503ef5497'],
    [0, 'b6c6ea8a5354eaf15b3cb7646744f4275b71ea724fed81ceb9323e279d449df9']
];

const rawHeaders = (signature = SEED) => [
    'Host',
    's3.amazonaws.com',
    'x-amz-date',
    '20130524T000000Z',
    'x-amz-storage-class',
    'REDUCED_REDUNDANCY',
    'Authorization',
    `AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=content-encoding;content-length;host;x-amz-content-sha256;x-amz-date;x-amz-decoded-content-length;x-amz-storage-class,Signature=${signature}`,
    'x-amz-content-sha256',
    'STREAMING-AWS4-HMAC-SHA256-PAYLOAD',
    'Content-Encoding',
    'aws-chunked',
    'x-amz-decoded-content-length',
    '66560',
    'Content-Length',
    '66824'
];

const body = (chunks = CHUNKS) =>
    Buffer.concat(chunks.flatMap(([size, signature]) => [Buffer.from(`${size.toString(16)};chunk-signature=${signature}\r\n`), Buffer.alloc(size, 'a'), Buffer.from('\r\n')]));

const request = (signature?: string) => ({ method: 'PUT', rawPath: '/examplebucket/chunkObject.txt', rawQuery: '', rawHeaders: rawHeaders(signature) });

describe('firma SigV4 con trozos firmados (ejemplo de AWS)', () => {
    let dir: string;

    before(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spotter-sigv4-'));
    });

    after(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    it('acepta la firma de la cabecera y la de cada trozo', async () => {
        const auth = authenticate(request(), config, NOW);
        assert.ok(auth);

        const file = path.join(dir, 'ok');
        const received = await receiveBody(Readable.from([body()]), file, { headers: headerMap(rawHeaders()), auth, maxSize: config.maxObjectSize });
        assert.equal(received.size, 66560);
        assert.deepEqual(await fs.readFile(file), Buffer.alloc(66560, 'a'));
    });

    it('rechaza un trozo con la firma cambiada', async () => {
        const auth = authenticate(request(), config, NOW);
        const altered: [number, string][] = [CHUNKS[0], [1024, '0'.repeat(64)], CHUNKS[2]];
        await assert.rejects(receiveBody(Readable.from([body(altered)]), path.join(dir, 'mal'), { headers: headerMap(rawHeaders()), auth, maxSize: config.maxObjectSize }), { code: 'SignatureDoesNotMatch' });
    });

    it('rechaza un contenido cambiado aunque las firmas sean las buenas', async () => {
        const auth = authenticate(request(), config, NOW);
        const tampered = body();
        tampered[100] = 'b'.charCodeAt(0);
        await assert.rejects(receiveBody(Readable.from([tampered]), path.join(dir, 'cambiado'), { headers: headerMap(rawHeaders()), auth, maxSize: config.maxObjectSize }), { code: 'SignatureDoesNotMatch' });
    });

    it('rechaza la cabecera con otra firma', () => {
        assert.throws(() => authenticate(request('1'.repeat(64)), config, NOW), { code: 'SignatureDoesNotMatch' });
    });

    it('rechaza la petición si la hora está desfasada más de 15 minutos', () => {
        assert.throws(() => authenticate(request(), config, new Date(NOW.getTime() + 16 * 60 * 1000)), { code: 'RequestTimeTooSkewed' });
    });
});

describe('ruta canónica', () => {
    it('codifica una sola vez y deja las barras', () => {
        assert.equal(canonicalUri('/exercise-media/press%20banca.png'), '/exercise-media/press%20banca.png');
        assert.equal(canonicalUri('/exercise-media/a+b.png'), '/exercise-media/a%2Bb.png');
        assert.equal(canonicalUri('/exercise-media/%C3%B1and%C3%BA.gif'), '/exercise-media/%C3%B1and%C3%BA.gif');
        assert.equal(canonicalUri('/'), '/');
    });
});
