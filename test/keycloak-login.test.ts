import assert from 'node:assert/strict';
import { generateKeyPairSync, KeyObject } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import jwt from 'jsonwebtoken';

import { readRawUser, startTestServer, TestServer } from './helper/server';

// Tests de entrar con Keycloak por HTTP. No hace falta Docker: un servidor pequeño publica las claves publicas
// como hace Keycloak, y los tokens se firman aqui con la clave privada.

type Json = Record<string, any>;

const KID = 'clave-de-prueba';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

let keycloak: http.Server;
let issuer: string;
let server: TestServer;
let serverSinKeycloak: TestServer;
let serverKeycloakCaido: TestServer;

// Un access token como los de Keycloak. "claims" cambia o añade datos
const token = (email: string, claims: Json = {}, key: KeyObject = privateKey) =>
    jwt.sign(
        { typ: 'Bearer', email, email_verified: true, name: email.split('@')[0], realm_access: { roles: ['USER'] }, ...claims },
        key,
        // Si el test ya trae iss, aud o exp, no se ponen otra vez
        {
            algorithm: 'RS256',
            keyid: KID,
            ...(claims.iss ? {} : { issuer }),
            ...(claims.aud ? {} : { audience: 'spotter-app' }),
            ...(claims.exp ? {} : { expiresIn: '5m' })
        }
    );

const request = async (baseUrl: string, method: string, route: string, body?: Json, accessToken?: string) => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'X-Client': 'mobile',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
};

const enter = (accessToken: string) => request(server.baseUrl, 'POST', '/auth/keycloak', { accessToken });

before(async () => {
    keycloak = http.createServer((req, res) => {
        if (req.url !== '/realms/spotter/protocol/openid-connect/certs') {
            res.writeHead(404).end();

            return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] }));
    });
    await new Promise<void>((resolve) => keycloak.listen(0, '127.0.0.1', resolve));

    const address = keycloak.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    issuer = `${url}/realms/spotter`;
    const env = { AUTH_RATE_LIMIT_MAX: '100' };

    server = await startTestServer({ ...env, KEYCLOAK_URL: url });
    serverSinKeycloak = await startTestServer({ ...env, KEYCLOAK_URL: '' });
    // En el puerto 1 no escucha nadie
    serverKeycloakCaido = await startTestServer({ ...env, KEYCLOAK_URL: 'http://127.0.0.1:1' });
});

after(async () => {
    await server?.close();
    await serverSinKeycloak?.close();
    await serverKeycloakCaido?.close();
    keycloak?.close();
});

describe('POST /auth/keycloak', () => {
    it('la primera vez crea el usuario USER y devuelve la sesion de Spotter', async () => {
        const reply = await enter(token('laura@example.com'));

        assert.equal(reply.status, 200);
        assert.ok(reply.body?.refreshToken);
        assert.equal(reply.body?.user.role, 'USER');
        assert.equal(reply.body?.user.password, undefined);
        assert.equal((await request(server.baseUrl, 'GET', '/users/me', undefined, reply.body?.token)).status, 200);
    });

    it('con una cuenta existente entra en la misma y no le cambia la contraseña', async () => {
        const credentials = { email: 'marta@example.com', password: 'seminari7-test' };
        const registered = await request(server.baseUrl, 'POST', '/auth/register', { name: 'Marta', ...credentials });
        const reply = await enter(token('Marta@example.com'));

        assert.equal(reply.body?.user._id, registered.body?.user._id);
        assert.equal((await request(server.baseUrl, 'POST', '/auth/login', credentials)).status, 200);
    });

    it('el rol sale de Keycloak: con ADMIN entra en las rutas de administracion y sin el, 403', async () => {
        const admin = await enter(token('carlos@example.com', { realm_access: { roles: ['USER', 'ADMIN'] } }));

        assert.equal(admin.body?.user.role, 'ADMIN');
        assert.equal((await request(server.baseUrl, 'GET', `/users/${admin.body?.user._id}`, undefined, admin.body?.token)).status, 200);

        // Se le quita ADMIN en Keycloak: en la siguiente entrada deja de serlo
        const user = await enter(token('carlos@example.com'));

        assert.equal(user.body?.user.role, 'USER');
        // El token que tenia de ADMIN ya no vale, aunque no haya caducado
        assert.equal((await request(server.baseUrl, 'GET', `/users/${user.body?.user._id}`, undefined, admin.body?.token)).status, 401);
        assert.equal((await request(server.baseUrl, 'GET', '/users/me', undefined, user.body?.token)).status, 200);
        assert.equal((await request(server.baseUrl, 'GET', `/users/${user.body?.user._id}`, undefined, user.body?.token)).status, 403);
    });

    it('al pasar a ADMIN una cuenta que ya existia, su contraseña y sus sesiones dejan de valer', async () => {
        const credentials = { email: 'jefa@example.com', password: 'seminari7-test' };

        await request(server.baseUrl, 'POST', '/auth/register', { name: 'Intruso', ...credentials });
        const before = await request(server.baseUrl, 'POST', '/auth/login', credentials);
        const reply = await enter(token('jefa@example.com', { realm_access: { roles: ['ADMIN'] } }));

        assert.equal(reply.body?.user.role, 'ADMIN');
        assert.equal((await request(server.baseUrl, 'POST', '/auth/login', credentials)).status, 401);
        assert.equal((await request(server.baseUrl, 'GET', '/users/me', undefined, before.body?.token)).status, 401);
    });

    it('un token que no vale responde 401 y no crea nada', async () => {
        const email = 'falso@example.com';
        const now = Math.floor(Date.now() / 1000);
        const invalid = [
            'token-inventado',
            // Tiene forma de JWT, pero lo de dentro no es JSON
            `${Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID })).toString('base64url')}.${Buffer.from('no-json').toString('base64url')}.AAAA`,
            token(email, { exp: now - 60 }),
            token(email, {}, otherKey),
            token(email, { iss: 'http://otro-servidor/realms/spotter' }),
            token(email, { aud: 'otra-aplicacion' }),
            token(email, { typ: 'ID' }),
            token(email, { email_verified: false })
        ];

        for (const [index, accessToken] of invalid.entries()) {
            assert.equal((await enter(accessToken)).status, 401, `token ${index}`);
        }

        assert.equal(await readRawUser(server.mongoUrl, email), null);
    });

    it('sin body o sin el token responde 422', async () => {
        assert.equal((await request(server.baseUrl, 'POST', '/auth/keycloak')).status, 422);
        assert.equal((await request(server.baseUrl, 'POST', '/auth/keycloak', {})).status, 422);
    });

    it('despues de cerrar sesion el access token ya no vale', async () => {
        const session = await enter(token('pau@example.com'));

        assert.equal((await request(server.baseUrl, 'POST', '/auth/logout', undefined, session.body?.token)).status, 204);
        assert.equal((await request(server.baseUrl, 'GET', '/users/me', undefined, session.body?.token)).status, 401);
    });

    it('sin KEYCLOAK_URL o con Keycloak caido responde 503', async () => {
        const body = { accessToken: token('marta@example.com') };

        assert.equal((await request(serverSinKeycloak.baseUrl, 'POST', '/auth/keycloak', body)).status, 503);
        assert.equal((await request(serverKeycloakCaido.baseUrl, 'POST', '/auth/keycloak', body)).status, 503);
    });
});
