import { ChildProcess, spawn } from 'child_process';
import { randomBytes } from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';

import dotenv from 'dotenv';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Levanta una API de verdad para los tests: una base vacia (en memoria, o en el Mongo de TEST_MONGO_URL)
// y el servidor arrancado con tsx en un puerto libre. Los tests hablan por HTTP y no importan nada de src/, porque lo
// que se rompe en produccion es el contrato HTTP, no las funciones internas.
//
// El codigo de la aplicacion no se toca: el servidor es el mismo que se despliega, solo que con
// variables de entorno de test.

export interface TestServer {
    baseUrl: string;
    mongoUrl: string;
    // Todo lo que la API ha escrito en la consola hasta ahora. Sin servidor de correo, el correo de
    // recuperar la contraseña sale ahi, y los tests lo leen para sacar el enlace
    output: () => string;
    // Cierra el servidor y borra su base. Se llama siempre, aunque un test falle
    close: () => Promise<void>;
}

const projectRoot = path.resolve(__dirname, '..', '..');

// Un Mongo ya instalado para los tests (opcional). Sale del entorno o del .env, y del .env solo se lee esta
// variable: el resto no debe cambiar lo que prueban los tests.
const externalMongoUrl = () => {
    if (process.env.TEST_MONGO_URL !== undefined) {
        return process.env.TEST_MONGO_URL.trim();
    }

    const envFile = path.join(projectRoot, '.env');

    return fs.existsSync(envFile) ? (dotenv.parse(fs.readFileSync(envFile)).TEST_MONGO_URL ?? '').trim() : '';
};

// Prepara una base vacia para una corrida: en el Mongo de TEST_MONGO_URL si lo hay, o en uno en memoria.
// El nombre lleva una parte aleatoria: los archivos de test corren a la vez y comparten el Mongo externo.
const createTestDatabase = async () => {
    const dbName = `spotter_test_${Date.now()}_${randomBytes(4).toString('hex')}`;
    const external = externalMongoUrl();

    if (!external) {
        const mongo = await MongoMemoryServer.create();

        return { mongoUrl: `${mongo.getUri()}${dbName}`, cleanUp: async () => void (await mongo.stop()) };
    }

    const url = new URL(external);
    // La base de la direccion se ignora siempre: los tests nunca escriben en una base que ya exista
    url.pathname = `/${dbName}`;

    // Sin authSource, Mongo buscaria el usuario en la base recien inventada
    if (url.username && !url.searchParams.has('authSource')) {
        url.searchParams.set('authSource', 'admin');
    }

    const mongoUrl = url.toString();

    const cleanUp = async () => {
        const connection = await mongoose.createConnection(mongoUrl).asPromise();

        try {
            await connection.dropDatabase();
        } finally {
            await connection.close();
        }
    };

    return { mongoUrl, cleanUp };
};

// Pide al sistema un puerto libre, para no chocar con el 1337 del desarrollo ni con otra corrida.
// Queda una carrera minima entre cerrar esta sonda y que el servidor pida el mismo numero:
// es la forma habitual de hacerlo sin meter en el codigo una opcion que solo usan los tests.
const freePort = () =>
    new Promise<number>((resolve, reject) => {
        const probe = net.createServer();

        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address();
            const port = typeof address === 'object' && address ? address.port : 0;

            probe.close(() => resolve(port));
        });
    });

// Neutraliza claves y direcciones externas por defecto para que ningun test herede el .env local
// ni intente hablar con Keycloak, Helmcode, USDA, GitHub o SMTP reales.
// Cada test que prueba un proveedor pasa su propio doble local en extraEnv.
export const OFFLINE_PROVIDER_ENV: Record<string, string> = {
    HELMCODE_API_KEY: '',
    HELMCODE_BASE_URL: 'http://127.0.0.1:1/v1',
    HELMCODE_TIMEOUT_MS: '5000',
    HELMCODE_WHISPER_TIMEOUT_MS: '5000',
    USDA_FDC_API_KEY: '',
    USDA_FDC_BASE_URL: 'http://127.0.0.1:1/fdc/v1',
    KEYCLOAK_URL: '',
    CATALOG_BASE_URL: 'http://127.0.0.1:1',
    CATALOG_SYNC_HOURS: '0',
    SMTP_HOST: '',
    SPOTIFY_CLIENT_ID: '',
    SPOTIFY_CLIENT_SECRET: '',
    SPOTIFY_REDIRECT_URI: '',
    SPOTIFY_API_BASE_URL: 'http://127.0.0.1:1/v1',
    SPOTIFY_ACCOUNTS_BASE_URL: 'http://127.0.0.1:1',
    SPOTIFY_TIMEOUT_MS: '5000'
};

// Espera a que la API conteste /ping. Si el proceso se cae antes, se para en el acto y devuelve
// lo que alcanzo a escribir: sin eso, un fallo de arranque se ve como 30 segundos de espera muda.
const waitForPing = async (baseUrl: string, child: ChildProcess, output: () => string) => {
    const deadline = Date.now() + 30_000;

    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            throw new Error(`La API se cerro antes de arrancar (codigo ${child.exitCode}):\n${output()}`);
        }

        try {
            const response = await fetch(`${baseUrl}/ping`, { signal: AbortSignal.timeout(2000) });

            if (response.ok) {
                return;
            }
        } catch {
            // Todavia no escucha: se reintenta
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error(`La API no respondio en 30 segundos:\n${output()}`);
};

// Variables de entorno extra para un test concreto (por ejemplo, un limite de intentos pequeño)
export const startTestServer = async (extraEnv: Record<string, string> = {}): Promise<TestServer> => {
    // Una base por corrida: nunca se roza la de desarrollo, y dos corridas a la vez no se pisan
    const { mongoUrl, cleanUp } = await createTestDatabase();
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;

    const child = spawn(process.execPath, ['--import', 'tsx', path.join('src', 'server.ts')], {
        cwd: projectRoot,
        env: {
            ...process.env,
            ...OFFLINE_PROVIDER_ENV,
            NODE_ENV: 'test',
            SERVER_PORT: String(port),
            MONGO_URL: mongoUrl,
            // Secretos de juguete: los tokens que se firman con ellos no valen fuera de estos tests
            JWT_SECRET: 'test-access-secret',
            JWT_REFRESH_SECRET: 'test-refresh-secret',
            // Limite muy alto para que los tests que entran muchas veces no se topen con el 429
            AUTH_RATE_LIMIT_MAX: '1000',
            // Servidor de ficheros de juguete: los tests que suben archivos pasan su propio doble
            // por extraEnv, y los demás solo necesitan que la API arranque
            S3_ENDPOINT: 'http://127.0.0.1:1',
            S3_PUBLIC_URL: 'http://127.0.0.1:1',
            S3_BUCKET: 'exercise-media',
            S3_KEY: 'test-key',
            S3_SECRET: 'test-secret',
            ...extraEnv
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let output = '';
    child.stdout?.on('data', (chunk) => (output += String(chunk)));
    child.stderr?.on('data', (chunk) => (output += String(chunk)));

    const close = async () => {
        if (child.exitCode === null) {
            child.kill('SIGTERM');
            await new Promise<void>((resolve) => {
                const forceKill = setTimeout(() => {
                    if (child.exitCode === null) {
                        child.kill('SIGKILL');
                    }
                    resolve();
                }, 5_000);
                forceKill.unref();
                child.once('close', () => {
                    clearTimeout(forceKill);
                    resolve();
                });
            });
        }

        await cleanUp();
    };

    try {
        await waitForPing(baseUrl, child, () => output);
    } catch (error) {
        await close();
        throw error;
    }

    return { baseUrl, mongoUrl, output: () => output, close };
};

// Cambia el rol de un usuario ya creado. No hay forma de hacerlo por HTTP a proposito (nadie se
// asciende a si mismo), asi que los tests de permisos necesitan un ADMIN y lo crean por la puerta
// de atras. Va contra la misma base que levanto startTestServer.
export const setUserRole = async (mongoUrl: string, email: string, role: 'ADMIN' | 'USER') => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        const result = await connection.collection('users').updateOne({ email }, { $set: { role } });

        if (result.matchedCount !== 1) {
            throw new Error(`No hay ningun usuario con el email ${email}`);
        }
    } finally {
        await connection.close();
    }
};

// Lee un usuario tal cual esta en la base (con la contraseña y los campos ocultos), para comprobar
// lo que no se ve por HTTP, por ejemplo que el token de recuperar la contraseña se guarda con hash.
export const readRawUser = async (mongoUrl: string, email: string) => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        return await connection.collection('users').findOne({ email });
    } finally {
        await connection.close();
    }
};

// Cambia campos de un usuario ya creado, por la puerta de atras (por ejemplo, dejar un token
// caducado sin esperar una hora, o marcar un usuario como borrado)
export const updateRawUser = async (mongoUrl: string, email: string, changes: Record<string, unknown>) => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        const result = await connection.collection('users').updateOne({ email }, { $set: changes });

        if (result.matchedCount !== 1) {
            throw new Error(`No hay ningun usuario con el email ${email}`);
        }
    } finally {
        await connection.close();
    }
};

// Inserta un documento tal cual en una coleccion, por la puerta de atras (por ejemplo una plantilla de rutina,
// que no tiene ruta para crearla: las carga el seed)
export const insertRawDocument = async (mongoUrl: string, collection: string, document: Record<string, unknown>) => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        const result = await connection.collection(collection).insertOne(document);

        return String(result.insertedId);
    } finally {
        await connection.close();
    }
};

// Lee los documentos de una coleccion tal y como estan en la base, por la puerta de atras.
// Sirve para ver lo que la API guarda y no enseña por HTTP (por ejemplo, la cola de borrados pendientes).
export const findRawDocuments = async (mongoUrl: string, collection: string, filter: Record<string, unknown> = {}) => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        return await connection.collection(collection).find(filter).toArray();
    } finally {
        await connection.close();
    }
};

// Cuenta los documentos de una coleccion tal y como estan en la base, por la puerta de atras.
// Sirve para comprobar lo que una respuesta 4xx promete y no se ve por HTTP: que el dato no se guardo.
export const countRawDocuments = async (mongoUrl: string, collection: string, filter: Record<string, unknown> = {}) => {
    const connection = await mongoose.createConnection(mongoUrl).asPromise();

    try {
        return await connection.collection(collection).countDocuments(filter);
    } finally {
        await connection.close();
    }
};
