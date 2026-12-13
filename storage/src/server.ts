import { createStorageServer } from './app';
import { ConfigError, loadConfig, StorageConfig } from './config';
import { Store } from './store';

// Arranque del servidor de ficheros: lee la configuración, prepara la carpeta de datos,
// crea los buckets que falten y se pone a escuchar.

const write = (line: string) => process.stdout.write(`${line}\n`);

export const start = async (config: StorageConfig) => {
    const store = new Store(config.dataDir);
    await store.init();

    // Los buckets de STORAGE_BUCKETS se crean solos: no hay que hacerlo a mano con mc
    for (const bucket of new Set([...config.buckets, ...config.publicBuckets])) {
        if (!(await store.bucketExists(bucket))) {
            await store.createBucket(bucket);
            write(`Bucket creado: ${bucket}`);
        }
    }

    const server = createStorageServer(config, store);
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, resolve);
    });

    write(`Servidor de ficheros escuchando en http://${config.host}:${config.port} (datos en ${config.dataDir})`);
    write(`Buckets públicos (solo lectura por dirección): ${config.publicBuckets.join(', ') || 'ninguno'}`);
    return server;
};

if (require.main === module) {
    let config: StorageConfig;
    try {
        config = loadConfig();
    } catch (error) {
        if (error instanceof ConfigError) {
            process.stderr.write(`No se puede arrancar el servidor de ficheros: ${error.message}\n`);
            process.exit(1);
        }
        throw error;
    }

    start(config)
        .then((server) => {
            // docker stop manda SIGTERM: se termina lo que esté en marcha y se cierra
            const stop = () => server.close(() => process.exit(0));
            process.on('SIGTERM', stop);
            process.on('SIGINT', stop);
        })
        .catch((error: unknown) => {
            process.stderr.write(`No se puede arrancar el servidor de ficheros: ${error instanceof Error ? error.message : String(error)}\n`);
            process.exit(1);
        });
}
