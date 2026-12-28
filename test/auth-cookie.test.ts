import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';

import jwt from 'jsonwebtoken';

import { setUserRole, startTestServer, TestServer } from './helper/server';

// Tests del refresh token en cookie HttpOnly, por HTTP.
// Un navegador (sin X-Client: mobile) recibe el refresh token en una cookie que JavaScript no puede
// leer, y la API lo lee de ahi. La app movil no tiene cookies: con X-Client: mobile sigue como antes.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const ORIGIN = 'http://localhost:5173';

const call = async (
    baseUrl: string,
    route: string,
    options: { body?: Json; token?: string; cookie?: string; mobile?: boolean } = {}
) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
            ...(options.cookie ? { Cookie: options.cookie } : {}),
            ...(options.mobile ? { 'X-Client': 'mobile' } : {})
        },
        body: JSON.stringify(options.body ?? {})
    });
    const text = await response.text();

    return {
        status: response.status,
        body: text ? (JSON.parse(text) as Json) : null,
        setCookie: response.headers.getSetCookie(),
        headers: response.headers
    };
};

// La cookie del refresh token tal y como la guarda el navegador: "refreshToken=<valor>"
const refreshCookie = (setCookie: string[]) => {
    const line = setCookie.find((entry) => entry.startsWith('refreshToken='));

    return line ? line.split(';')[0] : undefined;
};

let server: TestServer;

// Un servidor pequeno que publica las claves publicas como Keycloak, para probar POST /auth/keycloak
const KEYCLOAK_KID = 'clave-de-prueba';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

let keycloak: http.Server;
let keycloakUrl: string;

before(async () => {
    keycloak = http.createServer((req, res) => {
        if (req.url !== '/realms/spotter/protocol/openid-connect/certs') {
            res.writeHead(404).end();

            return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KEYCLOAK_KID, use: 'sig', alg: 'RS256' }] }));
    });
    await new Promise<void>((resolve) => keycloak.listen(0, '127.0.0.1', resolve));

    const address = keycloak.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    keycloakUrl = `http://127.0.0.1:${port}`;
    server = await startTestServer({
        CORS_ORIGIN: ORIGIN,
        KEYCLOAK_URL: keycloakUrl
    });
});

after(async () => {
    await server.close();
    keycloak.close();
});

// Un access token firmado como los de Keycloak y la llamada a POST /auth/keycloak
const tokenKeycloak = (email: string) =>
    jwt.sign(
        { typ: 'Bearer', email, email_verified: true, name: email.split('@')[0], realm_access: { roles: ['USER'] } },
        privateKey,
        { algorithm: 'RS256', keyid: KEYCLOAK_KID, issuer: `${keycloakUrl}/realms/spotter`, audience: 'spotter-app', expiresIn: '5m' }
    );

const callKeycloak = async (accessToken: string) => {
    const response = await fetch(`${server.baseUrl}/auth/keycloak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken })
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null, setCookie: response.headers.getSetCookie() };
};

const register = async (name: string, email: string) => {
    const reply = await call(server.baseUrl, '/auth/register', { body: { name, email, password: PASSWORD } });

    assert.equal(reply.status, 201);
};

describe('login en un navegador', () => {
    it('manda el refresh token en una cookie HttpOnly y no en el cuerpo', async () => {
        await register('Ana', 'ana@example.com');
        const reply = await call(server.baseUrl, '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD } });

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.token);
        assert.equal(reply.body?.user.email, 'ana@example.com');
        assert.equal(reply.body?.refreshToken, undefined, 'el refresh token no puede ir en el cuerpo');

        const line = reply.setCookie.find((entry) => entry.startsWith('refreshToken='));

        assert.ok(line, 'falta la cookie refreshToken');
        assert.match(line, /HttpOnly/i);
        assert.match(line, /SameSite=Strict/i);
        assert.match(line, /Path=\/auth(;|$)/);
        // 7 dias, lo que dura el refresh token (el exp va en segundos enteros: puede faltar 1 o 2)
        assert.match(line, /Max-Age=(604800|60479[89])(;|$)/);
        assert.doesNotMatch(line, /Secure/i, 'Secure solo en produccion: con http de pruebas el navegador la descartaria');
    });

    it('con la contraseña incorrecta no pone ninguna cookie', async () => {
        const reply = await call(server.baseUrl, '/auth/login', { body: { email: 'ana@example.com', password: 'no-es-la-clave' } });

        assert.equal(reply.status, 401);
        assert.deepEqual(reply.setCookie, []);
    });

    it('Keycloak hace lo mismo', async () => {
        const reply = await callKeycloak(tokenKeycloak('marta@gmail.com'));

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.token);
        assert.equal(reply.body?.refreshToken, undefined);
        assert.ok(refreshCookie(reply.setCookie));
    });

    it('el login de administrador hace lo mismo', async () => {
        await register('Beto', 'beto@example.com');
        await setUserRole(server.mongoUrl, 'beto@example.com', 'ADMIN');
        const reply = await call(server.baseUrl, '/auth/admin/login', { body: { email: 'beto@example.com', password: PASSWORD } });

        assert.equal(reply.status, 200);
        assert.equal(reply.body?.refreshToken, undefined);
        assert.ok(refreshCookie(reply.setCookie));
    });
});

describe('login desde la app movil', () => {
    it('recibe el refresh token en el cuerpo y ninguna cookie, como siempre', async () => {
        const reply = await call(server.baseUrl, '/auth/login', {
            mobile: true,
            body: { email: 'ana@example.com', password: PASSWORD }
        });

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.refreshToken);
        assert.deepEqual(reply.setCookie, []);
    });

    it('renueva el token con el refresh token del cuerpo', async () => {
        const login = await call(server.baseUrl, '/auth/login', {
            mobile: true,
            body: { email: 'ana@example.com', password: PASSWORD }
        });
        const reply = await call(server.baseUrl, '/auth/refresh', { mobile: true, body: { refreshToken: login.body?.refreshToken } });

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.token);
    });
});

describe('contrato de la app movil sin cambios', () => {
    it('refresh sin refreshToken en el cuerpo sigue respondiendo 422, no 401', async () => {
        const reply = await call(server.baseUrl, '/auth/refresh', { mobile: true });

        assert.equal(reply.status, 422);
    });

    it('logout no manda ninguna cookie', async () => {
        const login = await call(server.baseUrl, '/auth/login', {
            mobile: true,
            body: { email: 'ana@example.com', password: PASSWORD }
        });
        const reply = await call(server.baseUrl, '/auth/logout', { mobile: true, token: login.body?.token });

        assert.equal(reply.status, 204);
        assert.deepEqual(reply.setCookie, []);
    });
});

describe('POST /auth/refresh en un navegador', () => {
    it('renueva el access token leyendo la cookie, sin cuerpo', async () => {
        const login = await call(server.baseUrl, '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD } });
        const reply = await call(server.baseUrl, '/auth/refresh', { cookie: refreshCookie(login.setCookie) });

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.ok(reply.body?.token);
        assert.equal(reply.body?.refreshToken, undefined);
    });

    it('sin cookie responde 401', async () => {
        const reply = await call(server.baseUrl, '/auth/refresh');

        assert.equal(reply.status, 401);
        assert.equal(reply.body?.token, undefined);
    });

    it('una cookie que no es un refresh token valido responde 401', async () => {
        const reply = await call(server.baseUrl, '/auth/refresh', { cookie: 'refreshToken=falso' });

        assert.equal(reply.status, 401);
    });

    it('un refresh token que va en el cuerpo no cuenta en un navegador', async () => {
        const login = await call(server.baseUrl, '/auth/login', {
            mobile: true,
            body: { email: 'ana@example.com', password: PASSWORD }
        });
        const reply = await call(server.baseUrl, '/auth/refresh', { body: { refreshToken: login.body?.refreshToken } });

        assert.equal(reply.status, 401);
    });

    it('el preflight desde la web permite la peticion con credenciales', async () => {
        const response = await fetch(`${server.baseUrl}/auth/refresh`, {
            method: 'OPTIONS',
            headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-client' }
        });

        assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    });
});

describe('POST /auth/logout en un navegador', () => {
    it('borra la cookie y los tokens que habia dejan de valer', async () => {
        const login = await call(server.baseUrl, '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD } });
        const cookie = refreshCookie(login.setCookie);
        const logout = await call(server.baseUrl, '/auth/logout', { token: login.body?.token, cookie });

        assert.equal(logout.status, 204);

        const cleared = logout.setCookie.find((entry) => entry.startsWith('refreshToken='));

        assert.ok(cleared, 'logout tenia que mandar la cookie vacia para borrarla');
        assert.match(cleared, /refreshToken=;/);
        assert.match(cleared, /Path=\/auth/);
        assert.match(cleared, /Expires=Thu, 01 Jan 1970/);

        const renewed = await call(server.baseUrl, '/auth/refresh', { cookie });

        assert.equal(renewed.status, 401);
        assert.equal(renewed.body?.code, 'SESSION_REVOKED');
    });
});
