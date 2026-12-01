import { randomBytes } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

import { receiveBody } from './body';
import { isValidBucketName, StorageConfig } from './config';
import { errors, S3Error } from './errors';
import { guessContentType } from './mime';
import { AuthContext, authenticate, awsEncode, headerMap, parseQuery } from './sigv4';
import { NewObjectMeta, ObjectMeta, Store, validateKey } from './store';
import { escapeXml, readTags, toXml } from './xml';

// El servidor S3: recibe la petición, comprueba la firma y hace la operación.
// Solo se usa el estilo de ruta de MinIO: http://servidor:9000/<bucket>/<objeto>

interface Context {
    req: IncomingMessage;
    res: ServerResponse;
    method: string;
    bucket: string;
    key: string;
    query: Map<string, string>;
    headers: Map<string, string>;
    auth: AuthContext | undefined;
    requestId: string;
}

const OWNER = { ID: '02d6176db174dc93cb1b899f7c6078f08654445fe8cf1b6ce98d8855f66bdbf4', DisplayName: 'spotter' };
// Consultas de S3 que existen pero que este servidor no hace (versiones, subidas por partes, etiquetas...)
const UNSUPPORTED_SUBRESOURCES = ['uploads', 'uploadId', 'partNumber', 'acl', 'tagging', 'retention', 'legal-hold', 'attributes', 'torrent', 'restore', 'select', 'policy', 'lifecycle', 'cors', 'encryption', 'notification', 'replication', 'object-lock', 'website', 'logging'];
const STORED_HEADERS: [keyof NewObjectMeta, string][] = [
    ['cacheControl', 'cache-control'],
    ['contentDisposition', 'content-disposition'],
    ['contentEncoding', 'content-encoding'],
    ['contentLanguage', 'content-language'],
    ['expires', 'expires']
];
const RESPONSE_OVERRIDES: [string, string][] = [
    ['response-content-type', 'Content-Type'],
    ['response-content-language', 'Content-Language'],
    ['response-expires', 'Expires'],
    ['response-cache-control', 'Cache-Control'],
    ['response-content-disposition', 'Content-Disposition'],
    ['response-content-encoding', 'Content-Encoding']
];
// Lo que se sirve sin credenciales no puede ejecutar nada en el navegador (por si alguien sube un SVG o un HTML)
const PUBLIC_CSP = "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox";

const log = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);

const httpDate = (iso: string) => new Date(iso).toUTCString();

export const createStorageServer = (config: StorageConfig, store: Store): Server => {
    const server = createServer((req, res) => {
        const started = Date.now();
        res.on('finish', () => log(`${req.method} ${(req.url ?? '').split('?')[0]} ${res.statusCode} ${Date.now() - started}ms`));
        handle(config, store, req, res).catch((error: unknown) => sendError(req, res, error, ''));
    });
    return server;
};

const handle = async (config: StorageConfig, store: Store, req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const requestId = randomBytes(8).toString('hex').toUpperCase();
    res.setHeader('Server', 'SpotterStorage');
    res.setHeader('x-amz-request-id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const url = req.url ?? '/';
    const queryIndex = url.indexOf('?');
    const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);
    const rawQuery = queryIndex === -1 ? '' : url.slice(queryIndex + 1);
    const method = req.method ?? 'GET';

    try {
        // Salud, con las mismas rutas que MinIO para que sirvan los healthchecks de siempre
        if (rawPath === '/minio/health/live' && (method === 'GET' || method === 'HEAD')) {
            res.writeHead(200).end();
            return;
        }
        if (rawPath === '/minio/health/ready' && (method === 'GET' || method === 'HEAD')) {
            res.writeHead((await store.isWritable()) ? 200 : 503).end();
            return;
        }

        const [, rawBucket = '', ...rawKey] = rawPath.split('/');
        const decode = (value: string) => {
            try {
                return decodeURIComponent(value);
            } catch {
                throw errors.invalidArgument('The request path is not correctly URL-encoded.');
            }
        };

        const ctx: Context = {
            req,
            res,
            method,
            bucket: decode(rawBucket),
            key: decode(rawKey.join('/')),
            query: new Map(parseQuery(rawQuery)),
            headers: headerMap(req.rawHeaders),
            auth: undefined,
            requestId
        };

        // Preflight CORS del navegador: solo lectura de objetos públicos
        if (method === 'OPTIONS') {
            if (ctx.key !== '' && config.publicBuckets.includes(ctx.bucket)) {
                res.writeHead(204, {
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'GET, HEAD',
                    'Access-Control-Allow-Headers': ctx.headers.get('access-control-request-headers') ?? '',
                    'Access-Control-Max-Age': '86400'
                }).end();
                return;
            }
            throw errors.accessDenied();
        }

        ctx.auth = authenticate({ method, rawPath, rawQuery, rawHeaders: req.rawHeaders }, config);

        if (!ctx.auth) {
            // Sin credenciales solo se puede leer un objeto de un bucket público, por su dirección
            const isPublicRead = (method === 'GET' || method === 'HEAD') && ctx.key !== '' && config.publicBuckets.includes(ctx.bucket) && ![...ctx.query.keys()].some((key) => UNSUPPORTED_SUBRESOURCES.includes(key) || key.startsWith('response-'));
            if (!isPublicRead) throw errors.accessDenied();
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Security-Policy', PUBLIC_CSP);
        }

        if (ctx.bucket === '') {
            if (method !== 'GET') throw errors.methodNotAllowed();
            await listBuckets(ctx, store);
            return;
        }

        if (!isValidBucketName(ctx.bucket)) throw errors.invalidBucketName();
        if ([...ctx.query.keys()].some((key) => UNSUPPORTED_SUBRESOURCES.includes(key))) throw errors.notImplemented();

        if (ctx.key === '') {
            await handleBucket(ctx, store, config);
        } else {
            validateKey(ctx.key);
            await handleObject(ctx, store, config);
        }
    } catch (error) {
        sendError(req, res, error, requestId, rawPath);
    }
};

// ---- Errores ----

const sendError = (req: IncomingMessage, res: ServerResponse, error: unknown, requestId: string, resource = ''): void => {
    const s3Error = error instanceof S3Error ? error : errors.internal();
    // Sin la query: en una URL prefirmada lleva la firma y no debe quedar en el log
    if (!(error instanceof S3Error)) log(`ERROR ${req.method} ${(req.url ?? '').split('?')[0]}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);

    if (res.headersSent) {
        res.destroy();
        return;
    }

    // Si el cuerpo no se ha leído (p. ej. una subida rechazada), se cierra la conexión al terminar
    if (!req.complete) res.setHeader('Connection', 'close');

    const body =
        req.method === 'HEAD'
            ? undefined
            : toXml('Error', { Code: s3Error.code, Message: s3Error.message, Resource: resource, RequestId: requestId }, false);

    res.writeHead(s3Error.status, body ? { 'Content-Type': 'application/xml', 'Content-Length': Buffer.byteLength(body) } : {});
    res.end(body);
    if (!req.complete) req.resume();
};

const sendXml = (res: ServerResponse, status: number, xml: string): void => {
    res.writeHead(status, { 'Content-Type': 'application/xml', 'Content-Length': Buffer.byteLength(xml) }).end(xml);
};

// ---- Buckets ----

const listBuckets = async (ctx: Context, store: Store): Promise<void> => {
    const buckets = await store.listBuckets();
    sendXml(
        ctx.res,
        200,
        toXml('ListAllMyBucketsResult', {
            Owner: OWNER,
            Buckets: { Bucket: buckets.map((bucket) => ({ Name: bucket.name, CreationDate: bucket.created })) }
        })
    );
};

const handleBucket = async (ctx: Context, store: Store, config: StorageConfig): Promise<void> => {
    const { method, query, bucket, res } = ctx;

    if (method === 'PUT') {
        await drain(ctx.req);
        await store.createBucket(bucket);
        res.writeHead(200, { Location: `/${bucket}` }).end();
        return;
    }

    if (method === 'HEAD') {
        await store.requireBucket(bucket);
        res.writeHead(200, { 'x-amz-bucket-region': config.region }).end();
        return;
    }

    if (method === 'DELETE') {
        await store.deleteBucket(bucket);
        res.writeHead(204).end();
        return;
    }

    if (method === 'POST' && query.has('delete')) {
        await deleteObjects(ctx, store, config);
        return;
    }

    if (method !== 'GET') throw errors.methodNotAllowed();
    await store.requireBucket(bucket);

    if (query.has('location')) {
        const region = config.region === 'us-east-1' ? '' : escapeXml(config.region);
        sendXml(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${region}</LocationConstraint>`);
        return;
    }

    if (query.has('versioning')) {
        sendXml(res, 200, toXml('VersioningConfiguration', {}));
        return;
    }

    await listObjects(ctx, store);
};

const drain = async (req: IncomingMessage): Promise<void> => {
    for await (const chunk of req) void chunk;
};

// Lista los objetos del bucket (v1 y v2), con prefijo, delimitador y paginación
const listObjects = async (ctx: Context, store: Store): Promise<void> => {
    const { query, bucket } = ctx;
    const v2 = query.get('list-type') === '2';
    const prefix = query.get('prefix') ?? '';
    const delimiter = query.get('delimiter') ?? '';
    const urlEncoding = query.get('encoding-type') === 'url';
    if (query.has('encoding-type') && !urlEncoding) throw errors.invalidArgument('Invalid Encoding Method specified in Request');

    const maxKeysRaw = query.get('max-keys') ?? '1000';
    const maxKeys = Math.min(Number(maxKeysRaw), 1000);
    if (!/^\d+$/.test(maxKeysRaw)) throw errors.invalidArgument('Argument maxKeys must be an integer between 0 and 2147483647');

    // Desde dónde se sigue: el token de la página anterior (v2), start-after (v2) o marker (v1)
    let marker = '';
    if (v2 && query.has('continuation-token')) {
        try {
            marker = Buffer.from(query.get('continuation-token')!, 'base64url').toString('utf8');
        } catch {
            throw errors.invalidArgument('The continuation token provided is incorrect');
        }
    } else if (v2) {
        marker = query.get('start-after') ?? '';
    } else {
        marker = query.get('marker') ?? '';
    }

    const encode = (value: string) => (urlEncoding ? awsEncode(value, false) : value);
    const after = (key: string) => Buffer.compare(Buffer.from(key, 'utf8'), Buffer.from(marker, 'utf8')) > 0;

    const contents: ObjectMeta[] = [];
    const prefixes: string[] = [];
    let truncated = false;
    let last = '';

    for (const object of await store.listObjects(bucket)) {
        if (!object.key.startsWith(prefix) || !after(object.key)) continue;
        // Si el marcador es un prefijo común ya devuelto, sus objetos ya se han contado
        if (delimiter !== '' && marker.endsWith(delimiter) && marker.startsWith(prefix) && object.key.startsWith(marker)) continue;

        let commonPrefix: string | undefined;
        if (delimiter !== '') {
            const index = object.key.indexOf(delimiter, prefix.length);
            if (index !== -1) commonPrefix = object.key.slice(0, index + delimiter.length);
        }
        if (commonPrefix !== undefined && prefixes[prefixes.length - 1] === commonPrefix) continue;

        if (contents.length + prefixes.length >= maxKeys) {
            truncated = true;
            break;
        }

        if (commonPrefix !== undefined) {
            prefixes.push(commonPrefix);
            last = commonPrefix;
        } else {
            contents.push(object);
            last = object.key;
        }
    }

    const common = {
        Name: bucket,
        Prefix: encode(prefix),
        Delimiter: delimiter === '' ? undefined : encode(delimiter),
        MaxKeys: maxKeys,
        EncodingType: urlEncoding ? 'url' : undefined,
        IsTruncated: truncated,
        Contents: contents.map((object) => ({
            Key: encode(object.key),
            LastModified: object.lastModified,
            ETag: `"${object.etag}"`,
            Size: object.size,
            Owner: v2 ? undefined : OWNER,
            StorageClass: 'STANDARD'
        })),
        CommonPrefixes: prefixes.map((item) => ({ Prefix: encode(item) }))
    };

    const body = v2
        ? {
              ...common,
              KeyCount: contents.length + prefixes.length,
              ContinuationToken: query.get('continuation-token'),
              StartAfter: query.has('start-after') ? encode(query.get('start-after')!) : undefined,
              NextContinuationToken: truncated ? Buffer.from(last, 'utf8').toString('base64url') : undefined
          }
        : { ...common, Marker: encode(marker), NextMarker: truncated && delimiter !== '' ? encode(last) : undefined };

    sendXml(ctx.res, 200, toXml('ListBucketResult', body));
};

// Borra varios objetos en una sola petición (POST /<bucket>?delete)
const deleteObjects = async (ctx: Context, store: Store, config: StorageConfig): Promise<void> => {
    await store.requireBucket(ctx.bucket);
    const tmp = store.tmpPath();
    let xml: string;
    try {
        await receiveBody(ctx.req, tmp, { headers: ctx.headers, auth: ctx.auth, maxSize: Math.min(config.maxObjectSize, 2 * 1024 * 1024) });
        xml = await fs.readFile(tmp, 'utf8');
    } finally {
        await fs.rm(tmp, { force: true });
    }

    if (!xml.includes('<Delete')) throw errors.malformedXml();
    const quiet = readTags(xml, 'Quiet')[0] === 'true';
    const keys = readTags(xml, 'Object').map((object) => readTags(object, 'Key')[0]);
    if (keys.length === 0 || keys.length > 1000 || keys.some((key) => key === undefined)) throw errors.malformedXml();

    const deleted: { Key: string }[] = [];
    const failed: { Key: string; Code: string; Message: string }[] = [];
    for (const key of keys) {
        try {
            validateKey(key);
            await store.deleteObject(ctx.bucket, key);
            deleted.push({ Key: key });
        } catch (error) {
            const s3Error = error instanceof S3Error ? error : errors.internal();
            failed.push({ Key: key, Code: s3Error.code, Message: s3Error.message });
        }
    }

    sendXml(ctx.res, 200, toXml('DeleteResult', { Deleted: quiet ? [] : deleted, Error: failed }));
};

// ---- Objetos ----

const handleObject = async (ctx: Context, store: Store, config: StorageConfig): Promise<void> => {
    switch (ctx.method) {
        case 'PUT':
            if (ctx.headers.has('x-amz-copy-source')) return copyObject(ctx, store);
            return putObject(ctx, store, config);
        case 'GET':
        case 'HEAD':
            return getObject(ctx, store);
        case 'DELETE':
            await store.deleteObject(ctx.bucket, ctx.key);
            ctx.res.writeHead(204).end();
            return;
        default:
            throw errors.methodNotAllowed();
    }
};

const metaFromHeaders = (ctx: Context): NewObjectMeta => {
    const meta: NewObjectMeta = {
        contentType: ctx.headers.get('content-type') ?? guessContentType(ctx.key),
        userMetadata: {}
    };
    for (const [field, header] of STORED_HEADERS) {
        const value = ctx.headers.get(header);
        // "aws-chunked" es solo la forma de enviar el cuerpo, no se guarda
        if (value === undefined) continue;
        if (header === 'content-encoding') {
            const rest = value
                .split(',')
                .map((item) => item.trim())
                .filter((item) => item !== 'aws-chunked' && item !== '');
            if (rest.length > 0) meta.contentEncoding = rest.join(',');
            continue;
        }
        (meta as unknown as Record<string, string>)[field] = value;
    }
    for (const [name, value] of ctx.headers) {
        if (name.startsWith('x-amz-meta-')) meta.userMetadata[name.slice('x-amz-meta-'.length)] = value;
    }
    return meta;
};

const putObject = async (ctx: Context, store: Store, config: StorageConfig): Promise<void> => {
    await store.requireBucket(ctx.bucket);
    const tmp = store.tmpPath();
    try {
        const body = await receiveBody(ctx.req, tmp, { headers: ctx.headers, auth: ctx.auth, maxSize: config.maxObjectSize });
        const meta = await store.commit(ctx.bucket, ctx.key, tmp, body, metaFromHeaders(ctx));
        ctx.res.writeHead(200, { ETag: `"${meta.etag}"` }).end();
    } finally {
        await fs.rm(tmp, { force: true });
    }
};

const copyObject = async (ctx: Context, store: Store): Promise<void> => {
    // x-amz-copy-source: /<bucket>/<objeto> (codificado como URL, a veces sin la barra inicial)
    const source = ctx.headers.get('x-amz-copy-source')!.split('?')[0];
    let decoded: string;
    try {
        decoded = decodeURIComponent(source).replace(/^\//, '');
    } catch {
        throw errors.invalidArgument('Copy Source must mention the source bucket and key: sourcebucket/sourcekey.');
    }
    const slash = decoded.indexOf('/');
    if (slash <= 0 || slash === decoded.length - 1) throw errors.invalidArgument('Copy Source must mention the source bucket and key: sourcebucket/sourcekey.');
    const sourceBucket = decoded.slice(0, slash);
    const sourceKey = decoded.slice(slash + 1);
    if (!isValidBucketName(sourceBucket)) throw errors.invalidBucketName();
    validateKey(sourceKey);

    await drain(ctx.req);
    await store.requireBucket(sourceBucket);
    await store.requireBucket(ctx.bucket);

    const sourceMeta = await store.getMeta(sourceBucket, sourceKey);
    const replace = (ctx.headers.get('x-amz-metadata-directive') ?? 'COPY').toUpperCase() === 'REPLACE';
    if (sourceBucket === ctx.bucket && sourceKey === ctx.key && !replace) {
        throw errors.invalidArgument('This copy request is illegal because it is trying to copy an object to itself without changing the object\'s metadata.');
    }

    const tmp = store.tmpPath();
    try {
        await fs.copyFile(store.dataPath(sourceBucket, sourceMeta), tmp);
        const { key: _key, size: _size, etag: _etag, lastModified: _lastModified, dataFile: _dataFile, ...copied } = sourceMeta;
        const info = replace ? metaFromHeaders(ctx) : copied;
        const meta = await store.commit(ctx.bucket, ctx.key, tmp, { size: sourceMeta.size, md5: sourceMeta.etag }, info);
        sendXml(ctx.res, 200, toXml('CopyObjectResult', { LastModified: meta.lastModified, ETag: `"${meta.etag}"` }));
    } finally {
        await fs.rm(tmp, { force: true });
    }
};

// "bytes=0-99", "bytes=100-" o "bytes=-100"; si no se entiende, se ignora (como S3)
const parseRange = (header: string | undefined, size: number): { start: number; end: number } | undefined | 'invalid' => {
    if (!header) return undefined;
    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match || (match[1] === '' && match[2] === '')) return undefined;
    if (match[1] === '') {
        const suffix = Number(match[2]);
        if (suffix === 0) return 'invalid';
        return { start: Math.max(size - suffix, 0), end: size - 1 };
    }
    const start = Number(match[1]);
    const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
    if (start >= size || start > end) return 'invalid';
    return { start, end };
};

const getObject = async (ctx: Context, store: Store, retry = true): Promise<void> => {
    const { res, headers, query } = ctx;
    await store.requireBucket(ctx.bucket);
    const meta = await store.getMeta(ctx.bucket, ctx.key);

    const etag = `"${meta.etag}"`;
    const lastModified = new Date(meta.lastModified);
    const objectHeaders: Record<string, string | number> = {
        'Content-Type': meta.contentType,
        ETag: etag,
        'Last-Modified': httpDate(meta.lastModified),
        'Accept-Ranges': 'bytes'
    };
    if (meta.cacheControl) objectHeaders['Cache-Control'] = meta.cacheControl;
    if (meta.contentDisposition) objectHeaders['Content-Disposition'] = meta.contentDisposition;
    if (meta.contentEncoding) objectHeaders['Content-Encoding'] = meta.contentEncoding;
    if (meta.contentLanguage) objectHeaders['Content-Language'] = meta.contentLanguage;
    if (meta.expires) objectHeaders.Expires = meta.expires;
    for (const [name, value] of Object.entries(meta.userMetadata)) objectHeaders[`x-amz-meta-${name}`] = value;
    // Con credenciales se puede pedir otro tipo o nombre de descarga en la respuesta (como en S3)
    if (ctx.auth) {
        for (const [param, header] of RESPONSE_OVERRIDES) {
            const value = query.get(param);
            if (value !== undefined) objectHeaders[header] = value;
        }
    }

    // Peticiones condicionales: la caché del navegador pregunta si la imagen ha cambiado
    const ifMatch = headers.get('if-match');
    const ifNoneMatch = headers.get('if-none-match');
    const ifModifiedSince = headers.get('if-modified-since');
    const ifUnmodifiedSince = headers.get('if-unmodified-since');
    const matches = (list: string) => list.split(',').some((item) => item.trim() === '*' || item.trim().replace(/^W\//, '') === etag);
    const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

    if ((ifMatch && !matches(ifMatch)) || (!ifMatch && ifUnmodifiedSince && seconds(lastModified) > seconds(new Date(ifUnmodifiedSince)))) {
        throw new S3Error('PreconditionFailed', 412, 'At least one of the pre-conditions you specified did not hold');
    }
    if ((ifNoneMatch && matches(ifNoneMatch)) || (!ifNoneMatch && ifModifiedSince && seconds(lastModified) <= seconds(new Date(ifModifiedSince)))) {
        res.writeHead(304, { ETag: etag, 'Last-Modified': objectHeaders['Last-Modified'] }).end();
        return;
    }

    const range = parseRange(headers.get('range'), meta.size);
    if (range === 'invalid') {
        res.setHeader('Content-Range', `bytes */${meta.size}`);
        throw errors.invalidRange();
    }

    const start = range?.start ?? 0;
    const end = range?.end ?? meta.size - 1;
    const length = meta.size === 0 ? 0 : end - start + 1;
    if (range) objectHeaders['Content-Range'] = `bytes ${start}-${end}/${meta.size}`;
    objectHeaders['Content-Length'] = length;

    if (ctx.method === 'HEAD') {
        res.writeHead(range ? 206 : 200, objectHeaders).end();
        return;
    }

    // Se abre el fichero antes de responder: si otra subida lo acaba de reemplazar, se vuelve a leer
    let handle: fs.FileHandle;
    try {
        handle = await fs.open(store.dataPath(ctx.bucket, meta), 'r');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' && retry) return getObject(ctx, store, false);
        throw error;
    }

    res.writeHead(range ? 206 : 200, objectHeaders);
    if (length === 0) {
        await handle.close();
        res.end();
        return;
    }
    await pipeline(createReadStream('', { fd: handle, start, end }), res);
};
