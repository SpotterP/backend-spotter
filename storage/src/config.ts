// Configuración del servidor de ficheros, leída de las variables de entorno.
// Si falta algo obligatorio, el servidor no arranca y dice qué dato falta (igual que la API con JWT_SECRET).

export interface StorageConfig {
    // Usuario y contraseña del servidor: son la clave de acceso S3 (access key y secret key)
    rootUser: string;
    rootPassword: string;
    port: number;
    host: string;
    dataDir: string;
    region: string;
    // Buckets que se crean solos al arrancar
    buckets: string[];
    // Buckets cuyos objetos se pueden ver sin credenciales, solo por su dirección (como "mc anonymous set download")
    publicBuckets: string[];
    // Tamaño máximo de un objeto, en bytes
    maxObjectSize: number;
}

export class ConfigError extends Error {}

// Primero el nombre propio y, si no está, el de MinIO: así sirve un compose escrito para MinIO
const read = (env: NodeJS.ProcessEnv, name: string, minioName?: string): string | undefined => {
    const value = env[name] ?? (minioName ? env[minioName] : undefined);
    return value === undefined || value.trim() === '' ? undefined : value.trim();
};

const list = (value: string | undefined): string[] =>
    (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');

// Reglas de nombre de bucket de S3: 3 a 63 caracteres, minúsculas, números, puntos y guiones
export const isValidBucketName = (name: string): boolean =>
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) && !name.includes('..') && !/^\d+\.\d+\.\d+\.\d+$/.test(name) && name !== 'minio';

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): StorageConfig => {
    const missing: string[] = [];

    const rootUser = read(env, 'STORAGE_ROOT_USER', 'MINIO_ROOT_USER');
    const rootPassword = read(env, 'STORAGE_ROOT_PASSWORD', 'MINIO_ROOT_PASSWORD');

    if (!rootUser) missing.push('STORAGE_ROOT_USER');
    if (!rootPassword) missing.push('STORAGE_ROOT_PASSWORD');

    if (missing.length > 0) {
        throw new ConfigError(`Faltan variables de entorno del servidor de ficheros: ${missing.join(', ')}. Cópialas de storage/.env.example.`);
    }

    // Mismos mínimos que MinIO
    if (rootUser!.length < 3) throw new ConfigError('STORAGE_ROOT_USER tiene que tener al menos 3 caracteres.');
    if (rootPassword!.length < 8) throw new ConfigError('STORAGE_ROOT_PASSWORD tiene que tener al menos 8 caracteres.');

    const port = Number(read(env, 'STORAGE_PORT') ?? '9000');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError('STORAGE_PORT tiene que ser un puerto entre 1 y 65535.');

    const maxMb = Number(read(env, 'STORAGE_MAX_OBJECT_SIZE_MB') ?? '50');
    if (!Number.isFinite(maxMb) || maxMb <= 0) throw new ConfigError('STORAGE_MAX_OBJECT_SIZE_MB tiene que ser un número mayor que 0.');

    const buckets = list(read(env, 'STORAGE_BUCKETS') ?? 'exercise-media');
    const publicBuckets = list(read(env, 'STORAGE_PUBLIC_BUCKETS') ?? 'exercise-media');

    for (const bucket of [...buckets, ...publicBuckets]) {
        if (!isValidBucketName(bucket)) throw new ConfigError(`El nombre de bucket "${bucket}" no es válido (3 a 63 caracteres: minúsculas, números, puntos y guiones).`);
    }

    return {
        rootUser: rootUser!,
        rootPassword: rootPassword!,
        port,
        host: read(env, 'STORAGE_HOST') ?? '0.0.0.0',
        dataDir: read(env, 'STORAGE_DATA_DIR') ?? '/data',
        region: read(env, 'STORAGE_REGION', 'MINIO_REGION') ?? 'us-east-1',
        buckets,
        publicBuckets,
        maxObjectSize: Math.floor(maxMb * 1024 * 1024)
    };
};
