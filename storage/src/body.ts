import { createHash, Hash } from 'node:crypto';
import { createWriteStream, WriteStream } from 'node:fs';
import { once } from 'node:events';
import { crc32 } from 'node:zlib';

import { errors } from './errors';
import { AuthContext, EMPTY_SHA256, hmac, safeEqual, sha256Hex, STREAMING_SIGNED, STREAMING_SIGNED_TRAILER, STREAMING_UNSIGNED_TRAILER, UNSIGNED_PAYLOAD } from './sigv4';

// Recibe el cuerpo de una subida y lo escribe en un fichero temporal, comprobando por el camino:
// - el tamaño (Content-Length, x-amz-decoded-content-length y el máximo del servidor),
// - el hash firmado (x-amz-content-sha256) y las sumas de comprobación (x-amz-checksum-*),
// - y, si llega en trozos "aws-chunked" (lo que hace el SDK con streams), la firma de cada trozo.

export interface ReceivedBody {
    size: number;
    md5: string;
}

export interface ReceiveOptions {
    headers: Map<string, string>;
    auth: AuthContext | undefined;
    maxSize: number;
}

// ---- Sumas de comprobación de S3 (x-amz-checksum-*) ----

const CRC32C_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

interface Checksum {
    update(data: Buffer): void;
    digest(): string;
}

const crcChecksum = (step: (data: Buffer, previous: number) => number): Checksum => {
    let value = 0;
    return {
        update: (data) => {
            value = step(data, value);
        },
        digest: () => {
            const out = Buffer.alloc(4);
            out.writeUInt32BE(value >>> 0);
            return out.toString('base64');
        }
    };
};

const crc32c = (data: Buffer, previous: number): number => {
    let c = ~previous >>> 0;
    for (const byte of data) c = CRC32C_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return ~c >>> 0;
};

const hashChecksum = (algorithm: string): Checksum => {
    const hash = createHash(algorithm);
    return { update: (data) => hash.update(data), digest: () => hash.digest('base64') };
};

const CHECKSUMS: Record<string, () => Checksum> = {
    'x-amz-checksum-crc32': () => crcChecksum((data, previous) => crc32(data, previous)),
    'x-amz-checksum-crc32c': () => crcChecksum(crc32c),
    'x-amz-checksum-sha1': () => hashChecksum('sha1'),
    'x-amz-checksum-sha256': () => hashChecksum('sha256')
};

// ---- Escritura con hashes ----

class Sink {
    private readonly md5: Hash = createHash('md5');
    private readonly sha256: Hash | undefined;
    private readonly checksums = new Map<string, Checksum>();
    size = 0;

    constructor(
        private readonly out: WriteStream,
        private readonly maxSize: number,
        computeSha256: boolean,
        checksumNames: string[]
    ) {
        this.sha256 = computeSha256 ? createHash('sha256') : undefined;
        for (const name of checksumNames) {
            const factory = CHECKSUMS[name];
            if (factory) this.checksums.set(name, factory());
        }
    }

    async write(data: Buffer): Promise<void> {
        if (data.length === 0) return;
        this.size += data.length;
        if (this.size > this.maxSize) throw errors.entityTooLarge();
        this.md5.update(data);
        this.sha256?.update(data);
        for (const checksum of this.checksums.values()) checksum.update(data);
        if (!this.out.write(data)) await once(this.out, 'drain');
    }

    sha256Hex(): string | undefined {
        return this.sha256?.digest('hex');
    }

    md5Hex(): string {
        return this.md5.digest('hex');
    }

    // Compara cada suma recibida (en cabecera o en el trailer) con la calculada
    verifyChecksums(received: Map<string, string>): void {
        for (const [name, checksum] of this.checksums) {
            const expected = received.get(name);
            if (expected !== undefined && !safeEqual(expected, checksum.digest())) throw errors.badDigest();
        }
    }
}

// ---- Cuerpo en trozos (Content-Encoding: aws-chunked) ----

class ChunkedReader {
    private buffer = Buffer.alloc(0);
    private ended = false;

    constructor(private readonly source: AsyncIterator<Buffer>) {}

    private async fill(): Promise<boolean> {
        if (this.ended) return false;
        const next = await this.source.next();
        if (next.done) {
            this.ended = true;
            return false;
        }
        this.buffer = Buffer.concat([this.buffer, next.value]);
        return true;
    }

    async readLine(maxLength = 4096): Promise<string> {
        for (;;) {
            const index = this.buffer.indexOf('\r\n');
            if (index !== -1) {
                const line = this.buffer.subarray(0, index).toString('latin1');
                this.buffer = this.buffer.subarray(index + 2);
                return line;
            }
            if (this.buffer.length > maxLength) throw errors.incompleteBody();
            if (!(await this.fill())) throw errors.incompleteBody();
        }
    }

    async readBytes(length: number): Promise<Buffer> {
        while (this.buffer.length < length) {
            if (!(await this.fill())) throw errors.incompleteBody();
        }
        const data = this.buffer.subarray(0, length);
        this.buffer = this.buffer.subarray(length);
        return data;
    }

    async expectEnd(): Promise<void> {
        while (await this.fill()) {
            // Se lee todo lo que quede para comprobar que no sobra nada
        }
        if (this.buffer.length > 0) throw errors.incompleteBody();
    }
}

const chunkSignature = (auth: AuthContext, previous: string, data: Buffer): string =>
    hmac(auth.signingKey, ['AWS4-HMAC-SHA256-PAYLOAD', auth.amzDate, auth.scope, previous, EMPTY_SHA256, sha256Hex(data)].join('\n')).toString('hex');

const trailerSignature = (auth: AuthContext, previous: string, trailer: string): string =>
    hmac(auth.signingKey, ['AWS4-HMAC-SHA256-TRAILER', auth.amzDate, auth.scope, previous, sha256Hex(trailer)].join('\n')).toString('hex');

const receiveChunked = async (source: AsyncIterator<Buffer>, sink: Sink, options: ReceiveOptions, received: Map<string, string>): Promise<void> => {
    const mode = options.headers.get('x-amz-content-sha256');
    const signed = mode === STREAMING_SIGNED || mode === STREAMING_SIGNED_TRAILER;
    const withTrailer = mode === STREAMING_SIGNED_TRAILER || mode === STREAMING_UNSIGNED_TRAILER || options.headers.has('x-amz-trailer');
    if (signed && !options.auth) throw errors.accessDenied();

    const reader = new ChunkedReader(source);
    let previous = options.auth?.signature ?? '';

    for (;;) {
        // Cabecera del trozo: "<tamaño en hex>[;chunk-signature=<firma>]"
        const header = await reader.readLine();
        const [sizeHex, ...extensions] = header.split(';');
        if (!/^[0-9a-fA-F]+$/.test(sizeHex.trim())) throw errors.incompleteBody();
        const size = parseInt(sizeHex.trim(), 16);
        if (size > options.maxSize) throw errors.entityTooLarge();

        const data = await reader.readBytes(size);

        if (signed) {
            const given = extensions.find((ext) => ext.startsWith('chunk-signature='))?.slice('chunk-signature='.length);
            const expected = chunkSignature(options.auth!, previous, data);
            if (!given || !safeEqual(given, expected)) throw errors.signatureDoesNotMatch();
            previous = expected;
        }

        await sink.write(data);

        if (size === 0) break;
        if ((await reader.readBytes(2)).toString('latin1') !== '\r\n') throw errors.incompleteBody();
    }

    if (withTrailer) {
        // Trailer: líneas "nombre:valor" y, si va firmado, "x-amz-trailer-signature:<firma>"; termina con una línea vacía
        let canonicalTrailer = '';
        let givenSignature: string | undefined;
        for (;;) {
            const line = await reader.readLine();
            if (line === '') break;
            const index = line.indexOf(':');
            if (index === -1) throw errors.incompleteBody();
            const name = line.slice(0, index).trim().toLowerCase();
            const value = line.slice(index + 1).trim();
            if (name === 'x-amz-trailer-signature') {
                givenSignature = value;
            } else {
                received.set(name, value);
                canonicalTrailer += `${name}:${value}\n`;
            }
        }
        if (mode === STREAMING_SIGNED_TRAILER) {
            const expected = trailerSignature(options.auth!, previous, canonicalTrailer);
            if (!givenSignature || !safeEqual(givenSignature, expected)) throw errors.signatureDoesNotMatch();
        }
    } else if ((await reader.readLine()) !== '') {
        throw errors.incompleteBody();
    }

    await reader.expectEnd();
};

// ---- Entrada principal ----

export const receiveBody = async (source: AsyncIterable<Buffer>, filePath: string, options: ReceiveOptions): Promise<ReceivedBody> => {
    const { headers, auth, maxSize } = options;
    const payloadHash = auth?.payloadHash ?? UNSIGNED_PAYLOAD;
    const chunked = payloadHash.startsWith('STREAMING-') || (headers.get('content-encoding') ?? '').split(',').some((value) => value.trim() === 'aws-chunked');

    const contentLength = headers.get('content-length');
    if (contentLength === undefined && headers.get('transfer-encoding') === undefined) throw errors.missingContentLength();

    const declared = chunked ? headers.get('x-amz-decoded-content-length') : contentLength;
    if (declared !== undefined && Number(declared) > maxSize) throw errors.entityTooLarge();

    // Sumas de comprobación: las que vienen en cabecera y las que anuncia el trailer
    const checksumNames = Object.keys(CHECKSUMS).filter((name) => headers.has(name) || (headers.get('x-amz-trailer') ?? '').toLowerCase().split(',').map((n) => n.trim()).includes(name));
    const received = new Map(checksumNames.filter((name) => headers.has(name)).map((name) => [name, headers.get(name)!]));

    const verifySha = /^[0-9a-f]{64}$/.test(payloadHash);
    const out = createWriteStream(filePath, { flags: 'wx' });
    const opened = once(out, 'open');
    const sink = new Sink(out, maxSize, verifySha, checksumNames);

    try {
        await opened;
        const iterator = source[Symbol.asyncIterator]();
        if (chunked) {
            await receiveChunked(iterator, sink, options, received);
        } else {
            for (let next = await iterator.next(); !next.done; next = await iterator.next()) await sink.write(next.value);
        }

        if (declared !== undefined && sink.size !== Number(declared)) throw errors.incompleteBody();
        if (verifySha && sink.sha256Hex() !== payloadHash) throw errors.contentSha256Mismatch();
        sink.verifyChecksums(received);

        const contentMd5 = headers.get('content-md5');
        const md5 = sink.md5Hex();
        if (contentMd5 !== undefined && Buffer.from(md5, 'hex').toString('base64') !== contentMd5) throw errors.badDigest();

        out.end();
        await once(out, 'finish');
        return { size: sink.size, md5 };
    } catch (error) {
        out.destroy();
        throw error;
    }
};
