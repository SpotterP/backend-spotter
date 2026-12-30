import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { SmtpDouble, startSmtpDouble } from './helper/smtp';

// Tests del envío de correos por Nightmail, el servidor propio del equipo (issue #223): con Nightmail
// configurado, el correo de restablecer la contraseña sale por su API HTTP (Bearer, remitente y cuerpo
// correctos) y no por SMTP ni por ninguna otra vía; si Nightmail falla, la API lo apunta y no lo manda
// por otro lado. Todo con dobles locales: nada sale a la red.

type Json = Record<string, any>;

const PASSWORD = 'seminari7-test';
const NEW_PASSWORD = 'seminari8-nueva';
const API_KEY = 'nm_test_key_123';
const FROM = 'Spotter <no-reply@spotter.test>';
const stamp = Date.now();

interface Received {
    method: string;
    url: string;
    authorization: string | undefined;
    body: Json;
}

// Doble de Nightmail: solo el endpoint de enviar. Devuelve lo que se le diga para poder provocar fallos
const startNightmailDouble = async (): Promise<{ url: string; received: Received[]; status: () => number; setStatus: (code: number) => void; close: () => Promise<void> }> => {
    const received: Received[] = [];
    let statusCode = 202;

    const server = http.createServer(async (request, response) => {
        let raw = '';

        for await (const chunk of request) {
            raw += String(chunk);
        }

        received.push({
            method: request.method ?? '',
            url: request.url ?? '',
            authorization: request.headers.authorization,
            body: raw ? (JSON.parse(raw) as Json) : {}
        });

        const code = statusCode;

        if (code >= 400) {
            response.writeHead(code, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ error: { code: 'SENDER_REJECTED', message: 'no me gusta ese remitente' }, requestId: 'req_test_1' }));

            return;
        }

        response.writeHead(code, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ id: 'eml_test_1', status: 'queued' }));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    return {
        url: `http://127.0.0.1:${port}`,
        received,
        status: () => statusCode,
        setStatus: (code: number) => {
            statusCode = code;
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve()))
    };
};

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

// El correo se manda sin esperarlo: se espera a que el doble tenga el envío
const waitFor = async (received: Received[], count: number) => {
    for (let i = 0; i < 80; i++) {
        if (received.length >= count) {
            return;
        }

        await pause(100);
    }
};

describe('correo con Nightmail configurado', () => {
    let server: TestServer;
    let nightmail: Awaited<ReturnType<typeof startNightmailDouble>>;

    before(async () => {
        nightmail = await startNightmailDouble();
        server = await startTestServer({
            NIGHTMAIL_API_URL: nightmail.url,
            NIGHTMAIL_API_KEY: API_KEY,
            SMTP_FROM: FROM,
            // Sin SMTP a proposito: la única vía tiene que ser Nightmail
            SMTP_HOST: ''
        });
    });

    after(async () => {
        await server.close();
        await nightmail.close();
    });

    it('el correo de restablecer la contraseña sale por la API de Nightmail', async () => {
        const email = `marta.${stamp}@example.com`;

        await register(server, 'Marta', email);

        const reply = await call(server, 'POST', '/auth/forgot-password', { email });

        assert.equal(reply.status, 204, JSON.stringify(reply.body));

        await waitFor(nightmail.received, 1);

        assert.equal(nightmail.received.length, 1, 'el correo no llegó a Nightmail');

        const [sent] = nightmail.received;

        assert.equal(sent.method, 'POST');
        assert.equal(sent.url, '/v1/emails/send', `ruta inesperada: ${sent.url}`);
        assert.equal(sent.authorization, `Bearer ${API_KEY}`, 'el correo no lleva la clave de Nightmail');
        assert.equal(sent.body.from, FROM, `el remitente no es el configurado: ${sent.body.from}`);
        assert.deepEqual(sent.body.to, [email]);
        assert.match(sent.body.subject, /Restablece tu contraseña de Spotter/);
        assert.match(sent.body.text, /restablecer\?token=[0-9a-f]{64}/, 'el correo no lleva el enlace de restablecer');
    });

    it('el enlace del correo sirve para restablecer la contraseña de verdad', async () => {
        const email = `ana.${stamp}@example.com`;

        await register(server, 'Ana', email);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        await waitFor(nightmail.received, 2);

        const sent = nightmail.received.find((item) => (item.body.to as string[]).includes(email));

        assert.ok(sent, 'no llegó el correo de Ana');

        const token = /restablecer\?token=([0-9a-f]{64})/.exec(String(sent.body.text))?.[1];

        assert.ok(token, 'el correo no lleva token');

        assert.equal((await call(server, 'POST', '/auth/reset-password', { token, newPassword: NEW_PASSWORD })).status, 204);
        assert.equal((await call(server, 'POST', '/auth/login', { email, password: NEW_PASSWORD })).status, 200);
    });

    it('pedir el enlace dos veces manda dos correos (no se agrupan por el mismo contenido)', async () => {
        const email = `dora.${stamp}@example.com`;

        await register(server, 'Dora', email);

        const before = nightmail.received.length;

        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        await waitFor(nightmail.received, before + 2);
        await pause(300);

        assert.equal(nightmail.received.length, before + 2, `llegaron ${nightmail.received.length - before} correos en vez de 2`);
    });
});

describe('Nightmail delante de SMTP', () => {
    let server: TestServer;
    let nightmail: Awaited<ReturnType<typeof startNightmailDouble>>;
    let smtp: SmtpDouble;

    before(async () => {
        nightmail = await startNightmailDouble();
        smtp = await startSmtpDouble();
        server = await startTestServer({
            NIGHTMAIL_API_URL: nightmail.url,
            NIGHTMAIL_API_KEY: API_KEY,
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: String(smtp.port),
            SMTP_FROM: FROM
        });
    });

    after(async () => {
        await server.close();
        await smtp.close();
        await nightmail.close();
    });

    it('con los dos configurados, el correo sale solo por Nightmail', async () => {
        const email = `rosa.${stamp}@example.com`;

        await register(server, 'Rosa', email);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        await waitFor(nightmail.received, 1);
        await pause(500);

        assert.equal(nightmail.received.length, 1, 'el correo no salió por Nightmail');
        assert.equal(smtp.messages.length, 0, 'además de Nightmail se usó SMTP');
    });
});

describe('Nightmail cuando falla', () => {
    let server: TestServer;
    let nightmail: Awaited<ReturnType<typeof startNightmailDouble>>;
    let smtp: SmtpDouble;

    before(async () => {
        nightmail = await startNightmailDouble();
        smtp = await startSmtpDouble();
        server = await startTestServer({
            NIGHTMAIL_API_URL: nightmail.url,
            NIGHTMAIL_API_KEY: API_KEY,
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: String(smtp.port),
            SMTP_FROM: FROM
        });
        nightmail.setStatus(500);
    });

    after(async () => {
        await server.close();
        await smtp.close();
        await nightmail.close();
    });

    it('responde igual (204), apunta el fallo con su código y no lo manda por otra vía', async () => {
        const email = `lola.${stamp}@example.com`;

        await register(server, 'Lola', email);

        const reply = await call(server, 'POST', '/auth/forgot-password', { email });

        assert.equal(reply.status, 204, `el fallo del correo no debe cambiar la respuesta: ${JSON.stringify(reply.body)}`);

        await waitFor(nightmail.received, 1);
        await pause(500);

        assert.match(server.output(), /Nightmail rechazo el correo a/, 'la API no apuntó el rechazo de Nightmail');
        assert.match(server.output(), /HTTP 500/, 'el log no dice qué contestó Nightmail');
        assert.match(server.output(), /SENDER_REJECTED/, 'el log no lleva el código de error de Nightmail');
        assert.equal(smtp.messages.length, 0, 'cuando Nightmail falla, el correo sale por SMTP');
        assert.ok(!server.output().includes('restablecer?token='), 'el enlace del correo acabó en el log');
    });
});

describe('Nightmail a medias (sin clave)', () => {
    let server: TestServer;
    let nightmail: Awaited<ReturnType<typeof startNightmailDouble>>;

    before(async () => {
        nightmail = await startNightmailDouble();
        // URL sin clave: no está configurado, así que se sigue con la consola del desarrollo
        server = await startTestServer({ NIGHTMAIL_API_URL: nightmail.url, NIGHTMAIL_API_KEY: '', SMTP_HOST: '' });
    });

    after(async () => {
        await server.close();
        await nightmail.close();
    });

    it('no llama a Nightmail y el correo se sigue viendo en la consola', async () => {
        const email = `irene.${stamp}@example.com`;

        await register(server, 'Irene', email);
        assert.equal((await call(server, 'POST', '/auth/forgot-password', { email })).status, 204);

        for (let i = 0; i < 30 && !server.output().includes('[correo de prueba]'); i++) {
            await pause(100);
        }

        assert.match(server.output(), /\[correo de prueba\] Para: /, 'sin clave no se usó la consola');
        assert.equal(nightmail.received.length, 0, 'se llamó a Nightmail sin clave');
    });
});
