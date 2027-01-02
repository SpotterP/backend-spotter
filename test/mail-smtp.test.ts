import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { SmtpDouble, startSmtpDouble } from './helper/smtp';

// Tests del envío de correos con el servidor propio de Spotter (issue #223): con SMTP configurado, el correo
// de restablecer la contraseña sale por ese servidor (el From configurado y el enlace que funciona), y si el
// servidor no responde la API lo apunta y no lo manda por ninguna otra vía. Se comprueba con un doble de
// servidor SMTP local: nada sale a la red.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const NEW_PASSWORD = 'seminari8-nueva';
const stamp = Date.now();

const call = async (server: TestServer, method: string, route: string, body?: Json) => {
    const response = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const register = async (server: TestServer, name: string, email: string) => {
    const reply = await call(server, 'POST', '/auth/register', { name, email, password: PASSWORD });

    assert.equal(reply.status, 201, `no se pudo registrar: ${JSON.stringify(reply.body)}`);
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Espera a que el doble de SMTP tenga al menos `count` mensajes. El correo se manda sin esperarlo,
// asi que la respuesta 204 puede llegar antes que el mensaje.
const waitForMessages = async (double: SmtpDouble, count: number) => {
    for (let i = 0; i < 80; i++) {
        if (double.messages.length >= count) {
            return;
        }

        await pause(100);
    }
};

describe('correo con el servidor propio configurado', () => {
    let server: TestServer;
    let double: SmtpDouble;

    before(async () => {
        double = await startSmtpDouble();
        server = await startTestServer({
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: String(double.port),
            SMTP_FROM: 'Spotter <no-reply@spotter.test>',
            SMTP_USER: '',
            SMTP_PASS: ''
        });
    });

    after(async () => {
        await server.close();
        await double.close();
    });

    it('el correo de restablecer la contraseña sale por el servidor propio, con el From configurado', async () => {
        const email = `marta.${stamp}@example.com`;

        await register(server, 'Marta', email);

        const reply = await call(server, 'POST', '/auth/forgot-password', { email });

        assert.equal(reply.status, 204, JSON.stringify(reply.body));

        await waitForMessages(double, 1);

        assert.equal(double.messages.length, 1, 'el correo no llegó al servidor propio');

        const [message] = double.messages;

        assert.equal(message.from, 'no-reply@spotter.test', `el remitente no es el configurado: ${message.from}`);
        assert.deepEqual(message.to, [email]);
        assert.match(message.text, /Subject: .*Restablece tu contraseña de Spotter/i);
        assert.match(message.text, /restablecer\?token=[0-9a-f]{64}/, 'el correo no lleva el enlace de restablecer');
        assert.ok(!message.text.includes('@gmail.com'), 'el correo sale por una cuenta de Gmail');
    });

    it('el enlace del correo sirve para restablecer la contraseña de verdad', async () => {
        const email = `ana.${stamp}@example.com`;

        await register(server, 'Ana', email);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        await waitForMessages(double, 2);

        const message = double.messages.find((item) => item.to.includes(email));

        assert.ok(message, 'no llegó el correo de Ana');

        const token = /restablecer\?token=([0-9a-f]{64})/.exec(message.text)?.[1];

        assert.ok(token, 'el correo no lleva token');

        const reset = await call(server, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD });

        assert.equal(reset.status, 204, JSON.stringify(reset.body));

        const login = await call(server, 'POST', '/auth/login', { email, password: NEW_PASSWORD });

        assert.equal(login.status, 200, `la contraseña nueva no vale: ${JSON.stringify(login.body)}`);
    });

    it('pedir el enlace dos veces manda dos correos, uno por petición', async () => {
        const email = `dora.${stamp}@example.com`;

        await register(server, 'Dora', email);

        const before = double.messages.length;

        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        await waitForMessages(double, before + 2);
        await pause(300);

        assert.equal(double.messages.length, before + 2, `llegaron ${double.messages.length - before} correos en vez de 2`);
    });
});

describe('correo cuando el servidor propio no responde', () => {
    let server: TestServer;
    let double: SmtpDouble;

    before(async () => {
        // El doble escucha en su puerto, pero la API apunta a un puerto cerrado: así se ve que, cuando el
        // servidor propio falla, el correo no se manda por otra vía (el doble no recibe nada)
        double = await startSmtpDouble();
        server = await startTestServer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_FROM: 'Spotter <no-reply@spotter.test>' });
    });

    after(async () => {
        await server.close();
        await double.close();
    });

    it('responde igual (204), apunta el fallo y no lo manda por otra vía', async () => {
        const email = `rosa.${stamp}@example.com`;

        await register(server, 'Rosa', email);

        const reply = await call(server, 'POST', '/auth/forgot-password', { email });

        assert.equal(reply.status, 204, `el fallo del correo no debe cambiar la respuesta: ${JSON.stringify(reply.body)}`);

        await pause(1000);

        assert.equal(double.messages.length, 0, 'el correo salió por otro servidor');
        assert.match(server.output(), /No se pudo enviar el correo a/, 'la API no apuntó el fallo del envío');
        assert.ok(!server.output().includes('restablecer?token='), 'el enlace del correo acabó en el log');
    });
});

describe('correo sin SMTP configurado (desarrollo)', () => {
    let server: TestServer;
    let double: SmtpDouble;

    before(async () => {
        double = await startSmtpDouble();
        server = await startTestServer();
    });

    after(async () => {
        await server.close();
        await double.close();
    });

    it('el correo se escribe en la consola y no se conecta a ningún servidor', async () => {
        const email = `lola.${stamp}@example.com`;

        await register(server, 'Lola', email);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        for (let i = 0; i < 30 && !server.output().includes('[correo de prueba]'); i++) {
            await pause(100);
        }

        assert.match(server.output(), /\[correo de prueba\] Para: /, 'sin SMTP el correo no se escribió en la consola');
        assert.equal(double.messages.length, 0, 'sin SMTP configurado se conectó a un servidor de correo');
    });
});
