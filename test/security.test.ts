import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests de la seguridad de la API por HTTP: limite de intentos, cabeceras, CORS y secretos.

const login = (baseUrl: string, email: string, password: string) =>
    fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
    });

describe('limite de intentos', () => {
    let server: TestServer;

    before(async () => {
        // Limite pequeño para no tener que hacer 10 peticiones en cada test
        server = await startTestServer({ AUTH_RATE_LIMIT_MAX: '3' });
    });

    after(async () => {
        await server.close();
    });

    it('tras 3 intentos el cuarto responde 429 con Retry-After', async () => {
        for (let i = 0; i < 3; i++) {
            const response = await login(server.baseUrl, 'nadie@example.com', 'incorrecta1');

            assert.equal(response.status, 401);
        }

        const blocked = await login(server.baseUrl, 'nadie@example.com', 'incorrecta1');
        const body = (await blocked.json()) as { code: string };

        assert.equal(blocked.status, 429);
        assert.equal(body.code, 'TOO_MANY_REQUESTS');
        assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    });

    it('el registro comparte el contador y tambien responde 429', async () => {
        const response = await fetch(`${server.baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'x', email: 'x@example.com', password: 'seminari7-test' })
        });

        assert.equal(response.status, 429);
    });

    it('el refresh tiene su propio contador y un limite mas alto', async () => {
        for (let i = 0; i < 4; i++) {
            const response = await fetch(`${server.baseUrl}/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Client': 'mobile' },
                body: JSON.stringify({ refreshToken: 'falso' })
            });

            assert.notEqual(response.status, 429);
        }
    });

    it('otras rutas no tienen limite', async () => {
        for (let i = 0; i < 5; i++) {
            const response = await fetch(`${server.baseUrl}/ping`);

            assert.equal(response.status, 200);
        }
    });
});

describe('un uso normal no se bloquea', () => {
    let server: TestServer;

    before(async () => {
        server = await startTestServer({ AUTH_RATE_LIMIT_MAX: '3' });
    });

    after(async () => {
        await server.close();
    });

    it('registrarse y entrar una vez responde 201 y 200', async () => {
        const email = `marta.${Date.now()}@example.com`;
        const register = await fetch(`${server.baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Marta', email, password: 'seminari7-test' })
        });

        assert.equal(register.status, 201);
        assert.equal((await login(server.baseUrl, email, 'seminari7-test')).status, 200);
    });
});

describe('cabeceras y CORS', () => {
    let server: TestServer;

    before(async () => {
        server = await startTestServer({ CORS_ORIGIN: 'http://localhost:5173' });
    });

    after(async () => {
        await server.close();
    });

    it('lleva las cabeceras de helmet y no X-Powered-By', async () => {
        const response = await fetch(`${server.baseUrl}/ping`);

        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(response.headers.get('x-powered-by'), null);
    });

    it('CORS solo acepta el origen configurado', async () => {
        const allowed = await fetch(`${server.baseUrl}/ping`, { headers: { Origin: 'http://localhost:5173' } });
        const other = await fetch(`${server.baseUrl}/ping`, { headers: { Origin: 'http://otra-web.example' } });

        assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
        assert.notEqual(other.headers.get('access-control-allow-origin'), 'http://otra-web.example');
    });
});

describe('CORS con credenciales', () => {
    let server: TestServer;

    before(async () => {
        // Dos origenes, como la web y el backoffice
        server = await startTestServer({ CORS_ORIGIN: 'http://localhost:5173, http://localhost:4200' });
    });

    after(async () => {
        await server.close();
    });

    it('cada origen de la lista se acepta con Allow-Credentials', async () => {
        for (const origin of ['http://localhost:5173', 'http://localhost:4200']) {
            const response = await fetch(`${server.baseUrl}/ping`, { headers: { Origin: origin } });

            assert.equal(response.headers.get('access-control-allow-origin'), origin);
            assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
        }
    });

    it('un origen que no esta en la lista no se refleja ni recibe credenciales', async () => {
        const response = await fetch(`${server.baseUrl}/ping`, { headers: { Origin: 'http://otra-web.example' } });

        assert.equal(response.headers.get('access-control-allow-origin'), null);
        assert.equal(response.headers.get('access-control-allow-credentials'), null);
    });

    it('sin cabecera Origin (app movil, curl) la API responde igual', async () => {
        const response = await fetch(`${server.baseUrl}/ping`);

        assert.equal(response.status, 200);
    });

    it('el preflight tambien deja pasar las credenciales', async () => {
        const response = await fetch(`${server.baseUrl}/auth/refresh`, {
            method: 'OPTIONS',
            headers: { Origin: 'http://localhost:4200', 'Access-Control-Request-Method': 'POST' }
        });

        assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    });
});

describe('CORS abierto con *', () => {
    let server: TestServer;

    before(async () => {
        server = await startTestServer({ CORS_ORIGIN: '*' });
    });

    after(async () => {
        await server.close();
    });

    it('no manda Allow-Credentials: con * una cookie no deberia viajar', async () => {
        const response = await fetch(`${server.baseUrl}/ping`, { headers: { Origin: 'http://cualquiera.example' } });

        assert.equal(response.headers.get('access-control-allow-credentials'), null);
    });
});

describe('secretos en produccion', () => {
    // Arranca la API sin Mongo: la configuracion se lee antes de conectar, asi que o se niega a
    // arrancar enseguida o llega a intentar conectar (y entonces el test la corta)
    const arrancar = (secret: string) =>
        spawnSync(process.execPath, ['--import', 'tsx', path.join('src', 'server.ts')], {
            cwd: path.resolve(__dirname, '..'),
            env: {
                ...process.env,
                NODE_ENV: 'production',
                MONGO_URL: 'mongodb://127.0.0.1:1/no-existe?serverSelectionTimeoutMS=500',
                JWT_SECRET: secret,
                JWT_REFRESH_SECRET: 'b'.repeat(40),
                // El servidor tambien exige estas para arrancar: el test mira el largo del secreto,
                // no que falte otra variable
                S3_ENDPOINT: 'http://127.0.0.1:1',
                S3_PUBLIC_URL: 'http://127.0.0.1:1',
                S3_KEY: 'test-key',
                S3_SECRET: 'test-secret'
            },
            encoding: 'utf8',
            timeout: 15_000
        });

    it('con un secreto corto se niega a arrancar y dice cual', () => {
        const result = arrancar('corto');

        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /JWT_SECRET tiene que tener al menos 32 caracteres/);
    });

    it('con secretos largos pasa la comprobacion de la configuracion', () => {
        const result = arrancar('a'.repeat(40));

        assert.doesNotMatch(result.stderr, /tiene que tener al menos 32/);
    });
});
