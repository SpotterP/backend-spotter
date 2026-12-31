import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Tests del preflight de CORS para la cabecera X-Client.
// La app (también su build web) manda X-Client para pedir el refresh token en el cuerpo en vez de
// en una cookie: package:http en web no envía cookies. Si el backend no la admite en
// Access-Control-Allow-Headers, el navegador corta el login antes de que llegue, y el botón de la app
// se queda girando. Aquí se comprueba que un navegador de un origen permitido puede pregustar.

const ORIGIN = 'http://localhost:5173';

let server: TestServer;

before(async () => {
    server = await startTestServer({ CORS_ORIGIN: ORIGIN });
});

after(async () => {
    await server.close();
});

const preflight = async (requestHeaders: string) => {
    const response = await fetch(`${server.baseUrl}/auth/login`, {
        method: 'OPTIONS',
        headers: {
            Origin: ORIGIN,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': requestHeaders
        }
    });

    return {
        status: response.status,
        allowOrigin: response.headers.get('access-control-allow-origin'),
        allowHeaders: (response.headers.get('access-control-allow-headers') ?? '').toLowerCase()
    };
};

describe('CORS: la cabecera X-Client', () => {
    it('el preflight del login acepta X-Client y sigue aceptando Content-Type', async () => {
        const { status, allowOrigin, allowHeaders } = await preflight('content-type,x-client');

        assert.equal(status, 204);
        assert.equal(allowOrigin, ORIGIN);
        assert.match(allowHeaders, /\bx-client\b/);
        assert.match(allowHeaders, /\bcontent-type\b/);
    });

    it('el preflight de un origen no permitido no devuelve Allow-Origin', async () => {
        const response = await fetch(`${server.baseUrl}/auth/login`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://evil.example',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'content-type,x-client'
            }
        });

        assert.equal(response.headers.get('access-control-allow-origin'), null);
    });
});
