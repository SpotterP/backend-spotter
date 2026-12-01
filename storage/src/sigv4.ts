import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { StorageConfig } from './config';
import { errors } from './errors';

// Firma AWS Signature Version 4, la que usan el SDK de AWS, mc y cualquier cliente S3.
// Se comprueba de las dos formas que tiene S3: en la cabecera Authorization y en la dirección (URL prefirmada).
// Referencia: https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html

export const ALGORITHM = 'AWS4-HMAC-SHA256';
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
export const STREAMING_SIGNED = 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD';
export const STREAMING_SIGNED_TRAILER = 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER';
export const STREAMING_UNSIGNED_TRAILER = 'STREAMING-UNSIGNED-PAYLOAD-TRAILER';
export const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

// Diferencia máxima entre la hora del cliente y la del servidor (la misma que S3)
const MAX_SKEW_MS = 15 * 60 * 1000;
const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

export interface SignedRequest {
    method: string;
    // Ruta y query tal y como llegan, sin decodificar
    rawPath: string;
    rawQuery: string;
    // Cabeceras en el formato de Node: [nombre, valor, nombre, valor, ...]
    rawHeaders: string[];
}

export interface AuthContext {
    accessKey: string;
    // Fecha de la firma (YYYYMMDDTHHMMSSZ) y su ámbito (fecha/región/s3/aws4_request)
    amzDate: string;
    scope: string;
    signingKey: Buffer;
    signature: string;
    // Valor de x-amz-content-sha256: hash del cuerpo, UNSIGNED-PAYLOAD o uno de los STREAMING-*
    payloadHash: string;
}

export const sha256Hex = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
export const hmac = (key: Buffer | string, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();

// Codificación de AWS: todo menos A-Z a-z 0-9 - _ . ~ va en %XX (y la barra, solo si se pide)
export const awsEncode = (value: string, encodeSlash = true): string =>
    Array.from(Buffer.from(value, 'utf8'))
        .map((byte) => {
            const char = String.fromCharCode(byte);
            if (/[A-Za-z0-9\-_.~]/.test(char)) return char;
            if (char === '/' && !encodeSlash) return char;
            return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
        })
        .join('');

const decode = (value: string): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        throw errors.invalidArgument('The request path or query is not correctly URL-encoded.');
    }
};

// S3 no normaliza la ruta (no quita "//" ni "..") y la codifica una sola vez
export const canonicalUri = (rawPath: string): string =>
    rawPath
        .split('/')
        .map((segment) => awsEncode(decode(segment)))
        .join('/') || '/';

export const parseQuery = (rawQuery: string): [string, string][] =>
    rawQuery
        .split('&')
        .filter((part) => part !== '')
        .map((part) => {
            const index = part.indexOf('=');
            return index === -1 ? [decode(part), ''] : [decode(part.slice(0, index)), decode(part.slice(index + 1))];
        });

export const canonicalQuery = (params: [string, string][]): string =>
    params
        .map(([key, value]) => [awsEncode(key), awsEncode(value)])
        .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
        .map(([key, value]) => `${key}=${value}`)
        .join('&');

// Junta las cabeceras repetidas con comas y quita espacios de más, como pide SigV4
export const headerMap = (rawHeaders: string[]): Map<string, string> => {
    const map = new Map<string, string[]>();
    for (let i = 0; i < rawHeaders.length; i += 2) {
        const name = rawHeaders[i].toLowerCase();
        const value = rawHeaders[i + 1].trim().replace(/\s+/g, ' ');
        map.set(name, [...(map.get(name) ?? []), value]);
    }
    return new Map([...map].map(([name, values]) => [name, values.join(',')]));
};

const signingKeyCache = new Map<string, Buffer>();

export const signingKey = (secret: string, date: string, region: string): Buffer => {
    const cacheKey = `${secret}|${date}|${region}`;
    const cached = signingKeyCache.get(cacheKey);
    if (cached) return cached;

    const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request');
    // La clave cambia una vez al día: con pocas entradas basta
    if (signingKeyCache.size > 32) signingKeyCache.clear();
    signingKeyCache.set(cacheKey, key);
    return key;
};

export const safeEqual = (a: string, b: string): boolean => {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
};

// "20261201T101500Z" -> Date
const parseAmzDate = (value: string): Date | undefined => {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
    if (!match) return undefined;
    const [, y, mo, d, h, mi, s] = match.map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
};

const buildStringToSign = (amzDate: string, scope: string, canonicalRequest: string): string => [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

// Como en S3, toda cabecera x-amz-* que llegue tiene que ir firmada. Si no, alguien podría coger una URL
// prefirmada para subir un fichero y añadirle, por ejemplo, x-amz-copy-source para copiar un objeto privado.
const requireSignedAmzHeaders = (headers: Map<string, string>, signedList: string[], malformed: (message: string) => Error, allowUnsigned: string[] = []) => {
    for (const name of headers.keys()) {
        if (name.startsWith('x-amz-') && !signedList.includes(name) && !allowUnsigned.includes(name)) {
            throw malformed(`There were headers present in the request which were not signed: ${name}`);
        }
    }
};

const checkCredential = (credential: string, amzDate: string, config: StorageConfig, malformed: (message: string) => Error) => {
    // Credential = <access key>/<fecha>/<región>/s3/aws4_request
    const parts = credential.split('/');
    if (parts.length !== 5 || parts[3] !== 's3' || parts[4] !== 'aws4_request') throw malformed('The credential is mal-formed; expecting "<YOUR-AKID>/YYYYMMDD/REGION/SERVICE/aws4_request".');

    const [accessKey, date, region] = parts;
    if (!safeEqual(accessKey, config.rootUser)) throw errors.invalidAccessKeyId();
    if (date !== amzDate.slice(0, 8)) throw malformed('The credential date does not match the request date.');
    if (region !== config.region) throw malformed(`The authorization header is malformed; the region '${region}' is wrong; expecting '${config.region}'.`);

    return { accessKey, date, region, scope: parts.slice(1).join('/') };
};

// Devuelve el contexto de la firma si la petición viene firmada, o undefined si es anónima.
// Lanza un error de S3 si viene firmada pero la firma no vale.
export const authenticate = (request: SignedRequest, config: StorageConfig, now = new Date()): AuthContext | undefined => {
    const headers = headerMap(request.rawHeaders);
    const query = parseQuery(request.rawQuery);
    const authorization = headers.get('authorization');
    const presigned = query.some(([key]) => key === 'X-Amz-Signature');

    if (authorization && presigned) throw errors.invalidArgument('Only one auth mechanism allowed; only the X-Amz-Algorithm query parameter, Signature query string parameter or the Authorization header should be specified');
    if (authorization) return authenticateHeader(request, headers, query, authorization, config, now);
    if (presigned) return authenticatePresigned(request, headers, query, config, now);
    return undefined;
};

const authenticateHeader = (request: SignedRequest, headers: Map<string, string>, query: [string, string][], authorization: string, config: StorageConfig, now: Date): AuthContext => {
    if (!authorization.startsWith(`${ALGORITHM} `)) {
        throw errors.authorizationMalformed('Only the AWS4-HMAC-SHA256 signature (SigV4) is supported.');
    }

    // Credential=..., SignedHeaders=..., Signature=...
    const fields = new Map(
        authorization
            .slice(ALGORITHM.length + 1)
            .split(',')
            .map((field) => field.trim())
            .map((field) => [field.slice(0, field.indexOf('=')), field.slice(field.indexOf('=') + 1)] as [string, string])
    );
    const credential = fields.get('Credential');
    const signedHeaders = fields.get('SignedHeaders');
    const signature = fields.get('Signature');
    if (!credential || !signedHeaders || !signature) throw errors.authorizationMalformed('The authorization header is malformed.');

    const payloadHash = headers.get('x-amz-content-sha256');
    if (!payloadHash) throw errors.missingSecurityHeader('x-amz-content-sha256');

    const amzDate = headers.get('x-amz-date');
    const date = amzDate ? parseAmzDate(amzDate) : undefined;
    if (!amzDate || !date) throw errors.accessDenied('AWS authentication requires a valid Date or x-amz-date header');
    if (Math.abs(now.getTime() - date.getTime()) > MAX_SKEW_MS) throw errors.requestTimeTooSkewed();

    const { accessKey, date: day, scope } = checkCredential(credential, amzDate, config, errors.authorizationMalformed);

    const signedList = signedHeaders.split(';');
    if (!signedList.includes('host')) throw errors.authorizationMalformed('The host header must be signed.');
    requireSignedAmzHeaders(headers, signedList, errors.accessDenied);

    const canonicalRequest = [
        request.method,
        canonicalUri(request.rawPath),
        canonicalQuery(query),
        signedList.map((name) => `${name}:${headers.get(name) ?? ''}\n`).join(''),
        signedHeaders,
        payloadHash
    ].join('\n');

    const key = signingKey(config.rootPassword, day, config.region);
    const expected = hmac(key, buildStringToSign(amzDate, scope, canonicalRequest)).toString('hex');
    if (!safeEqual(expected, signature)) throw errors.signatureDoesNotMatch();

    return { accessKey, amzDate, scope, signingKey: key, signature, payloadHash };
};

const authenticatePresigned = (request: SignedRequest, headers: Map<string, string>, query: [string, string][], config: StorageConfig, now: Date): AuthContext => {
    const get = (name: string) => query.find(([key]) => key === name)?.[1];

    const algorithm = get('X-Amz-Algorithm');
    const credential = get('X-Amz-Credential');
    const amzDate = get('X-Amz-Date');
    const expires = get('X-Amz-Expires');
    const signedHeaders = get('X-Amz-SignedHeaders');
    const signature = get('X-Amz-Signature');

    if (algorithm !== ALGORITHM) throw errors.authorizationQueryMalformed('X-Amz-Algorithm only supports "AWS4-HMAC-SHA256"');
    if (!credential || !amzDate || !expires || !signedHeaders || !signature) throw errors.authorizationQueryMalformed('Query-string authentication version 4 requires the X-Amz-Algorithm, X-Amz-Credential, X-Amz-Signature, X-Amz-Date, X-Amz-SignedHeaders, and X-Amz-Expires parameters.');

    const date = parseAmzDate(amzDate);
    if (!date) throw errors.authorizationQueryMalformed('X-Amz-Date must be in the ISO8601 Long Format "yyyyMMdd\'T\'HHmmss\'Z\'"');

    const seconds = Number(expires);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_PRESIGN_SECONDS) throw errors.authorizationQueryMalformed('X-Amz-Expires must be between 1 and 604800 seconds');
    if (date.getTime() - now.getTime() > MAX_SKEW_MS) throw errors.requestTimeTooSkewed();
    if (now.getTime() > date.getTime() + seconds * 1000) throw errors.expiredPresign();

    const { accessKey, date: day, scope } = checkCredential(credential, amzDate, config, errors.authorizationQueryMalformed);

    const signedList = signedHeaders.split(';');
    if (!signedList.includes('host')) throw errors.authorizationQueryMalformed('The host header must be signed.');
    // En una URL prefirmada, x-amz-content-sha256 puede ir sin firmar (solo declara cómo va el cuerpo)
    requireSignedAmzHeaders(headers, signedList, errors.accessDenied, ['x-amz-content-sha256']);

    // En una URL prefirmada el cuerpo no va firmado, salvo que el cliente mande su hash
    const payloadHash = headers.get('x-amz-content-sha256') ?? UNSIGNED_PAYLOAD;

    const canonicalRequest = [
        request.method,
        canonicalUri(request.rawPath),
        canonicalQuery(query.filter(([key]) => key !== 'X-Amz-Signature')),
        signedList.map((name) => `${name}:${headers.get(name) ?? ''}\n`).join(''),
        signedHeaders,
        payloadHash
    ].join('\n');

    const key = signingKey(config.rootPassword, day, config.region);
    const expected = hmac(key, buildStringToSign(amzDate, scope, canonicalRequest)).toString('hex');
    if (!safeEqual(expected, signature)) throw errors.signatureDoesNotMatch();

    return { accessKey, amzDate, scope, signingKey: key, signature, payloadHash };
};
