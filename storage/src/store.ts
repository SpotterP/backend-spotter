import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { errors } from './errors';

// Almacenamiento en disco. Cada bucket es una carpeta con dos árboles:
//
//   buckets/<bucket>/bucket.json            fecha de creación
//   buckets/<bucket>/meta/<ab>/<hash>.json  metadatos del objeto (nombre, tipo, tamaño, ETag...)
//   buckets/<bucket>/data/<ab>/<hash>.<id>  contenido del objeto
//
// El nombre del fichero es el SHA-256 del nombre del objeto, así que un nombre como "../../etc/passwd"
// nunca sale de la carpeta de datos, y "foto.json" no choca con los metadatos de otro objeto.
// Todo se escribe primero en .spotter/tmp y luego se mueve con rename (que es atómico): un corte a medias
// no deja objetos rotos.

export interface ObjectMeta {
    key: string;
    size: number;
    etag: string;
    lastModified: string;
    contentType: string;
    cacheControl?: string;
    contentDisposition?: string;
    contentEncoding?: string;
    contentLanguage?: string;
    expires?: string;
    userMetadata: Record<string, string>;
    // Nombre del fichero de datos dentro de data/<ab>/
    dataFile: string;
}

export type NewObjectMeta = Omit<ObjectMeta, 'key' | 'size' | 'etag' | 'lastModified' | 'dataFile'>;

const MAX_KEY_BYTES = 1024;

// Mismas reglas que MinIO para los nombres de objeto
export const validateKey = (key: string): void => {
    if (key === '' || Buffer.byteLength(key, 'utf8') > MAX_KEY_BYTES) throw errors.invalidObjectName();
    if (key.startsWith('/') || key.includes('\0') || key.includes('\\')) throw errors.invalidObjectName();
    if (key.split('/').some((segment) => segment === '.' || segment === '..')) throw errors.invalidObjectName();
};

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

export class Store {
    private readonly bucketsDir: string;
    private readonly tmpDir: string;
    // Una cola por objeto: dos subidas al mismo nombre a la vez no se mezclan
    private readonly locks = new Map<string, Promise<unknown>>();

    constructor(private readonly root: string) {
        this.bucketsDir = path.join(root, 'buckets');
        this.tmpDir = path.join(root, '.spotter', 'tmp');
    }

    async init(): Promise<void> {
        await fs.mkdir(this.bucketsDir, { recursive: true });
        // Lo que quedó a medias en un arranque anterior se tira
        await fs.rm(this.tmpDir, { recursive: true, force: true });
        await fs.mkdir(this.tmpDir, { recursive: true });
    }

    // Comprueba que se puede escribir en la carpeta de datos (para /minio/health/ready)
    async isWritable(): Promise<boolean> {
        const probe = this.tmpPath();
        try {
            await fs.writeFile(probe, '');
            await fs.rm(probe, { force: true });
            return true;
        } catch {
            return false;
        }
    }

    tmpPath(): string {
        return path.join(this.tmpDir, randomBytes(16).toString('hex'));
    }

    private bucketDir(bucket: string): string {
        return path.join(this.bucketsDir, bucket);
    }

    private keyHash(key: string): string {
        return createHash('sha256').update(key, 'utf8').digest('hex');
    }

    private metaPath(bucket: string, key: string): string {
        const hash = this.keyHash(key);
        return path.join(this.bucketDir(bucket), 'meta', hash.slice(0, 2), `${hash}.json`);
    }

    dataPath(bucket: string, meta: ObjectMeta): string {
        return path.join(this.bucketDir(bucket), 'data', meta.dataFile.slice(0, 2), meta.dataFile);
    }

    private async withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
        const previous = this.locks.get(name) ?? Promise.resolve();
        const run = previous.catch(() => undefined).then(task);
        this.locks.set(name, run);
        try {
            return await run;
        } finally {
            if (this.locks.get(name) === run) this.locks.delete(name);
        }
    }

    // ---- Buckets ----

    async bucketExists(bucket: string): Promise<boolean> {
        try {
            await fs.access(path.join(this.bucketDir(bucket), 'bucket.json'));
            return true;
        } catch {
            return false;
        }
    }

    async requireBucket(bucket: string): Promise<void> {
        if (!(await this.bucketExists(bucket))) throw errors.noSuchBucket();
    }

    async createBucket(bucket: string): Promise<void> {
        await this.withLock(`bucket:${bucket}`, async () => {
            if (await this.bucketExists(bucket)) throw errors.bucketAlreadyOwnedByYou();
            await fs.mkdir(path.join(this.bucketDir(bucket), 'meta'), { recursive: true });
            await fs.mkdir(path.join(this.bucketDir(bucket), 'data'), { recursive: true });
            await this.writeJson(path.join(this.bucketDir(bucket), 'bucket.json'), { created: new Date().toISOString() });
        });
    }

    async listBuckets(): Promise<{ name: string; created: string }[]> {
        const names = await fs.readdir(this.bucketsDir);
        const buckets = [];
        for (const name of names.sort()) {
            try {
                const info = JSON.parse(await fs.readFile(path.join(this.bucketDir(name), 'bucket.json'), 'utf8')) as { created: string };
                buckets.push({ name, created: info.created });
            } catch {
                // Carpeta que no es un bucket: se ignora
            }
        }
        return buckets;
    }

    async deleteBucket(bucket: string): Promise<void> {
        await this.withLock(`bucket:${bucket}`, async () => {
            await this.requireBucket(bucket);
            if ((await this.listObjects(bucket)).length > 0) throw errors.bucketNotEmpty();
            await fs.rm(this.bucketDir(bucket), { recursive: true, force: true });
        });
    }

    // ---- Objetos ----

    async getMeta(bucket: string, key: string): Promise<ObjectMeta> {
        try {
            return JSON.parse(await fs.readFile(this.metaPath(bucket, key), 'utf8')) as ObjectMeta;
        } catch (error) {
            if (isMissing(error)) throw errors.noSuchKey();
            throw error;
        }
    }

    // Guarda como objeto el fichero temporal ya recibido. Si el nombre ya existía, lo reemplaza.
    async commit(bucket: string, key: string, tmpFile: string, body: { size: number; md5: string }, info: NewObjectMeta): Promise<ObjectMeta> {
        return this.withLock(`${bucket}/${key}`, async () => {
            await this.requireBucket(bucket);

            const hash = this.keyHash(key);
            const meta: ObjectMeta = {
                ...info,
                key,
                size: body.size,
                etag: body.md5,
                lastModified: new Date().toISOString(),
                dataFile: `${hash}.${randomBytes(8).toString('hex')}`
            };

            let previous: ObjectMeta | undefined;
            try {
                previous = await this.getMeta(bucket, key);
            } catch {
                previous = undefined;
            }

            const dataPath = this.dataPath(bucket, meta);
            await fs.mkdir(path.dirname(dataPath), { recursive: true });
            await fs.rename(tmpFile, dataPath);

            const metaPath = this.metaPath(bucket, key);
            await fs.mkdir(path.dirname(metaPath), { recursive: true });
            await this.writeJson(metaPath, meta);

            if (previous) await fs.rm(this.dataPath(bucket, previous), { force: true });
            return meta;
        });
    }

    async deleteObject(bucket: string, key: string): Promise<void> {
        await this.withLock(`${bucket}/${key}`, async () => {
            await this.requireBucket(bucket);
            let meta: ObjectMeta;
            try {
                meta = await this.getMeta(bucket, key);
            } catch {
                // Como en S3: borrar algo que no existe no es un error
                return;
            }
            await fs.rm(this.metaPath(bucket, key), { force: true });
            await fs.rm(this.dataPath(bucket, meta), { force: true });
        });
    }

    // Todos los objetos del bucket, ordenados por nombre. Pensado para cientos o pocos miles de imágenes.
    async listObjects(bucket: string): Promise<ObjectMeta[]> {
        const metaDir = path.join(this.bucketDir(bucket), 'meta');
        const objects: ObjectMeta[] = [];
        let groups: string[];
        try {
            groups = await fs.readdir(metaDir);
        } catch (error) {
            if (isMissing(error)) return [];
            throw error;
        }
        for (const group of groups) {
            for (const file of await fs.readdir(path.join(metaDir, group))) {
                if (!file.endsWith('.json')) continue;
                try {
                    objects.push(JSON.parse(await fs.readFile(path.join(metaDir, group, file), 'utf8')) as ObjectMeta);
                } catch {
                    // Un objeto borrado mientras se lista: se salta
                }
            }
        }
        // S3 ordena por los bytes UTF-8 del nombre
        return objects.sort((a, b) => Buffer.compare(Buffer.from(a.key, 'utf8'), Buffer.from(b.key, 'utf8')));
    }

    private async writeJson(target: string, value: unknown): Promise<void> {
        const tmp = this.tmpPath();
        await fs.writeFile(tmp, JSON.stringify(value), { flag: 'wx' });
        await fs.rename(tmp, target);
    }
}
