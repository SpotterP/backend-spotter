import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { readRawUser, startTestServer, TestServer, updateRawUser } from './helper/server';

// Tests de recuperar la contraseña por HTTP: pedir el correo y elegir la contraseña nueva.
// Sin servidor de correo, la API escribe el correo en su consola; los tests lo leen de ahi para
// sacar el token, igual que lo haria Marta del enlace.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: Json | null;
}

const send = async (baseUrl: string, method: string, route: string, body?: Json, token?: string): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'X-Client': 'mobile',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'seminari7-test';
const NEW_PASSWORD = 'seminari8-nueva';
const stamp = Date.now();

let server: TestServer;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Crea un usuario por HTTP y entra con el
const newUser = async (name: string, email: string) => {
    const registered = await send(server.baseUrl, 'POST', '/auth/register', { name, email, password: PASSWORD });
    assert.equal(registered.status, 201);

    const session = await send(server.baseUrl, 'POST', '/auth/login', { email, password: PASSWORD });
    assert.equal(session.status, 200);

    return session.body as { token: string; refreshToken: string };
};

// Los tokens que aparecen en el correo a este email, en orden. Espera un poco, porque el correo se
// envia sin esperarlo y llega a la consola despues de responder 204
const tokensSentTo = async (email: string, expected: number): Promise<string[]> => {
    for (let i = 0; i < 40; i++) {
        const found = [...server.output().matchAll(new RegExp(`Para: ${email.replace('.', '\\.')}[\\s\\S]*?restablecer\\?token=([0-9a-f]{64})`, 'g'))].map((m) => m[1]);

        if (found.length >= expected) {
            return found;
        }

        await pause(100);
    }

    return [];
};

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

describe('POST /auth/forgot-password', () => {
    it('con un email registrado responde 204 y envia un correo con el enlace y el codigo', async () => {
        const email = `marta.${stamp}@example.com`;
        await newUser('Marta', email);

        const reply = await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);

        assert.equal(reply.status, 204);
        assert.match(token, /^[0-9a-f]{64}$/);
        // El correo lleva el enlace a la web y el mismo token como codigo para la app
        assert.match(server.output(), new RegExp(`http://localhost:5173/restablecer\\?token=${token}`));
        assert.ok(server.output().includes(`\n${token}\n`));
    });

    it('con un email que no existe responde 204 igual y no envia ningun correo', async () => {
        const email = `nadie.${stamp}@example.com`;

        const reply = await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        await pause(500);

        assert.equal(reply.status, 204);
        assert.equal(server.output().includes(`Para: ${email}`), false);
    });

    it('un usuario borrado no recibe correo', async () => {
        const email = `borrada.${stamp}@example.com`;
        await newUser('Borrada', email);
        await updateRawUser(server.mongoUrl, email, { isDeleted: true });

        const reply = await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        await pause(500);

        assert.equal(reply.status, 204);
        assert.equal(server.output().includes(`Para: ${email}`), false);
    });

    it('en la base solo se guarda el hash del token, nunca el token', async () => {
        const email = `hash.${stamp}@example.com`;
        await newUser('Hash', email);

        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);
        const stored = await readRawUser(server.mongoUrl, email);

        assert.equal(typeof stored?.passwordResetTokenHash, 'string');
        assert.notEqual(stored?.passwordResetTokenHash, token);
        assert.equal(JSON.stringify(stored).includes(token), false);
        // Caduca en una hora, mas o menos
        const minutes = (new Date(stored?.passwordResetExpires).getTime() - Date.now()) / 60000;
        assert.ok(minutes > 55 && minutes <= 60);
    });

    it('un email mal escrito o sin email responde 422', async () => {
        assert.equal((await send(server.baseUrl, 'POST', '/auth/forgot-password', { email: 'no-es-un-email' })).status, 422);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/forgot-password', {})).status, 422);
    });

    it('pedir otro correo anula el enlace anterior', async () => {
        const email = `dos.${stamp}@example.com`;
        await newUser('Dos', email);

        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        await tokensSentTo(email, 1);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [first, second] = await tokensSentTo(email, 2);

        assert.notEqual(first, second);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { token: first, newPassword: NEW_PASSWORD })).status, 400);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { token: second, newPassword: NEW_PASSWORD })).status, 204);
    });
});

describe('POST /auth/reset-password', () => {
    it('con un token valido responde 204, entra con la nueva y no con la antigua', async () => {
        const email = `rosa.${stamp}@example.com`;
        await newUser('Rosa', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);

        const reply = await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD });

        assert.equal(reply.status, 204);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email, password: NEW_PASSWORD })).status, 200);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email, password: PASSWORD })).status, 401);
    });

    it('cierra las sesiones de antes: ni el access token ni el refresh token sirven', async () => {
        const email = `pau.${stamp}@example.com`;
        const session = await newUser('Pau', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);

        await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD });

        assert.equal((await send(server.baseUrl, 'GET', '/users/me', undefined, session.token)).status, 401);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/refresh', { refreshToken: session.refreshToken })).status, 401);
    });

    it('el token es de un solo uso: la segunda vez responde 400 INVALID_RESET_TOKEN', async () => {
        const email = `uso.${stamp}@example.com`;
        await newUser('Uso', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);

        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD })).status, 204);
        const second = await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: 'otra-contraseña-9' });

        assert.equal(second.status, 400);
        assert.equal(second.body?.code, 'INVALID_RESET_TOKEN');
        // La contraseña es la de la primera vez
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email, password: NEW_PASSWORD })).status, 200);
    });

    it('un token caducado responde 400 y no cambia nada', async () => {
        const email = `caduca.${stamp}@example.com`;
        await newUser('Caduca', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);
        await updateRawUser(server.mongoUrl, email, { passwordResetExpires: new Date(Date.now() - 1000) });

        const reply = await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD });

        assert.equal(reply.status, 400);
        assert.equal(reply.body?.code, 'INVALID_RESET_TOKEN');
        assert.equal((await send(server.baseUrl, 'POST', '/auth/login', { email, password: PASSWORD })).status, 200);
    });

    it('un token inventado responde 400, con el mismo mensaje que uno caducado', async () => {
        const reply = await send(server.baseUrl, 'POST', '/auth/reset-password', { token: 'a'.repeat(64), newPassword: NEW_PASSWORD });

        assert.equal(reply.status, 400);
        assert.equal(reply.body?.code, 'INVALID_RESET_TOKEN');
    });

    it('una contraseña nueva de menos de 8 caracteres o sin token responde 422 y no gasta el token', async () => {
        const email = `corta.${stamp}@example.com`;
        await newUser('Corta', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);

        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: 'corta' })).status, 422);
        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { newPassword: NEW_PASSWORD })).status, 422);
        // El token sigue valiendo
        assert.equal((await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD })).status, 204);
    });

    it('un usuario borrado despues de pedir el correo ya no puede usar el token', async () => {
        const email = `baja.${stamp}@example.com`;
        await newUser('Baja', email);
        await send(server.baseUrl, 'POST', '/auth/forgot-password', { email });
        const [token] = await tokensSentTo(email, 1);
        await updateRawUser(server.mongoUrl, email, { isDeleted: true });

        const reply = await send(server.baseUrl, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD });

        assert.equal(reply.status, 400);
    });
});

describe('limite de intentos', () => {
    let limited: TestServer;

    before(async () => {
        limited = await startTestServer({ AUTH_RATE_LIMIT_MAX: '2' });
    });

    after(async () => {
        await limited.close();
    });

    it('forgot-password tiene el mismo limite que el login: el tercer intento responde 429', async () => {
        const call = () => send(limited.baseUrl, 'POST', '/auth/forgot-password', { email: 'alguien@example.com' });

        assert.equal((await call()).status, 204);
        assert.equal((await call()).status, 204);
        assert.equal((await call()).status, 429);
    });
});
