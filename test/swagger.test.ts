import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';

// Comprueba que la especificacion de Swagger que sirve la API por HTTP no tiene referencias rotas
// ni omisiones en los codigos de estado documentados respecto a las rutas reales.

type OpenApiDoc = {
    components?: {
        schemas?: Record<string, unknown>;
        responses?: Record<string, unknown>;
    };
    paths: Record<string, Record<string, { responses?: Record<string, Record<string, unknown>> }>>;
};

let server: TestServer;
let doc: OpenApiDoc;

// Extrae el objeto swaggerDoc del script de arranque de swagger-ui-express
const loadServedSpec = async (baseUrl: string): Promise<OpenApiDoc> => {
    const response = await fetch(`${baseUrl}/api-docs/swagger-ui-init.js`);
    assert.equal(response.status, 200);

    const script = await response.text();
    const match = script.match(/(?:var|let) options = (\{[\s\S]*?\});\s*\n\s*url = options\.swaggerUrl/);
    assert.ok(match, 'No se encontro el bloque options en swagger-ui-init.js');

    const options = JSON.parse(match[1]) as { swaggerDoc?: OpenApiDoc };
    assert.ok(options.swaggerDoc, 'Falta swaggerDoc en swagger-ui-init.js');

    return options.swaggerDoc;
};

before(async () => {
    server = await startTestServer();
    doc = await loadServedSpec(server.baseUrl);
});

after(async () => {
    await server.close();
});

describe('Documentación Swagger (OpenAPI)', () => {
    it('GET /api-docs/ sirve la documentación con 200', async () => {
        const response = await fetch(`${server.baseUrl}/api-docs/`);
        const html = await response.text();

        assert.equal(response.status, 200);
        assert.match(html, /swagger-ui/i);
    });

    it('todas las referencias $ref de paths existen en components', () => {
        const schemas = new Set(Object.keys(doc.components?.schemas ?? {}));
        const responses = new Set(Object.keys(doc.components?.responses ?? {}));
        const broken: string[] = [];

        const walk = (value: unknown, where: string) => {
            if (!value || typeof value !== 'object') return;
            const record = value as Record<string, unknown>;

            if (typeof record.$ref === 'string') {
                const match = record.$ref.match(/^#\/components\/(schemas|responses)\/(.+)$/);
                if (match) {
                    const target = match[1] === 'schemas' ? schemas : responses;
                    if (!target.has(match[2])) {
                        broken.push(`${where} -> ${record.$ref}`);
                    }
                }
            }

            for (const [key, nested] of Object.entries(record)) {
                walk(nested, `${where}.${key}`);
            }
        };

        walk(doc.paths, 'paths');
        assert.deepEqual(broken, []);
    });

    it('POST /users/me/exercises apunta a Unprocessable en 422 y documenta 403 y 409', () => {
        const responses = doc.paths['/users/me/exercises'].post.responses ?? {};

        assert.equal(responses['422']?.$ref, '#/components/responses/Unprocessable');
        assert.equal(responses['403']?.$ref, '#/components/responses/Forbidden');
        assert.equal(responses['409']?.$ref, '#/components/responses/Conflict');
    });

    it('DELETE /users/me documenta 404 y 409 además de 204, 400, 401 y 422', () => {
        const codes = Object.keys(doc.paths['/users/me'].delete.responses ?? {}).sort();

        assert.deepEqual(codes, ['204', '400', '401', '404', '409', '422']);
    });

    it('POST /auth/keycloak describe el 503 sin reutilizar ServerError (500)', () => {
        const response503 = doc.paths['/auth/keycloak'].post.responses?.['503'];

        assert.ok(response503);
        assert.equal(response503.$ref, undefined);
        assert.match(String(response503.description ?? ''), /Keycloak/i);
    });

    it('todas las rutas /users/me/* protegidas por rol USER documentan 403 y las de fotos con id documentan 400', () => {
        const userOnlyPattern = /^\/users\/me\/(achievements|body-measurements|body-weights|friends|heart-rate|meals|exercises|workouts|progress|progress-photos|sessions)/;

        for (const [routePath, methods] of Object.entries(doc.paths)) {
            for (const [method, operation] of Object.entries(methods)) {
                if (method === 'parameters') continue;
                const codes = Object.keys(operation.responses ?? {});

                if (userOnlyPattern.test(routePath)) {
                    assert.ok(codes.includes('403'), `Falta 403 en ${method.toUpperCase()} ${routePath}`);
                }

                if (routePath.includes('{') && !routePath.includes('{token}')) {
                    assert.ok(codes.includes('400'), `Falta 400 en ${method.toUpperCase()} ${routePath}`);
                }
            }
        }
    });
});
