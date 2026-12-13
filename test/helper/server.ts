import { ChildProcess, spawn } from 'child_process';
import net from 'net';
import path from 'path';

import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Levanta una API de verdad para los tests: un Mongo propio en memoria y el servidor arrancado
// con tsx en un puerto libre. Los tests hablan por HTTP y no importan nada de src/, porque lo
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
    // Cierra el servidor y el Mongo. Se llama siempre, aunque un test falle
    close: () => Promise<void>;
}

const projectRoot = path.resolve(__dirname, '..', '..');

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

// Espera a que la API conteste /ping. Si el proceso se cae antes, se para en el acto y devuelve
// lo que alcanzo a escribir: sin eso, un fallo de arranque se ve como 30 segundos de espera muda.
const waitForPing = async (baseUrl: string, child: ChildProcess, output: () => string) => {
    const deadline = Date.now() + 30_000;

    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            throw new Error(`La API se cerro antes de arrancar (codigo ${child.exitCode}):\n${output()}`);
        }

        try {
            const response = await fetch(`${baseUrl}/ping`);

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
    const mongo = await MongoMemoryServer.create();
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Una base por corrida: nunca se roza la de desarrollo, y dos corridas a la vez no se pisan
    const mongoUrl = `${mongo.getUri()}spotter_test_${Date.now()}`;

    const child = spawn(process.execPath, ['--import', 'tsx', path.join('src', 'server.ts')], {
        cwd: projectRoot,
        env: {
            ...process.env,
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
            await new Promise((resolve) => child.once('exit', resolve));
        }

        await mongo.stop();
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
