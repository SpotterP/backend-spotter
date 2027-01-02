import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { countRawDocuments, readRawUser, startTestServer, TestServer } from './helper/server';

// Tests del sexo declarado al registrarse (tarjeta backend-spotter#251).
// Lo que se comprueba es el contrato por HTTP: el registro guarda la respuesta si se envia,
// la crea igualmente si no se envia y no guarda nada para esa cuenta, y un valor que no existe
// responde 422 sin crear la cuenta.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: Json | null;
}

const post = async (baseUrl: string, route: string, body: Json): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            // La app movil no tiene cookies: recibe y envia el refresh token por el cuerpo
            'X-Client': 'mobile'
        },
        body: JSON.stringify(body)
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const get = async (baseUrl: string, route: string, token: string): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const PASSWORD = 'seminari7-test';
let emails = 0;
const nextEmail = () => `sexo${Date.now()}.${emails++}@example.com`;

let server: TestServer;

before(async () => {
    server = await startTestServer();
});

after(async () => {
    await server.close();
});

// Registra y entra: el registro no devuelve token, asi que el token para GET /users/me
// se pide en POST /auth/login con las mismas credenciales
const registerAndLogin = async (body: Json) => {
    const registered = await post(server.baseUrl, '/auth/register', body);
    const logged = await post(server.baseUrl, '/auth/login', { email: body.email, password: PASSWORD });

    return { registered, logged };
};

describe('POST /auth/register con el sexo declarado', () => {
    it('guarda el sexo "hombre" junto a la cuenta y se ve en GET /users/me', async () => {
        const email = nextEmail();
        const { registered, logged } = await registerAndLogin({ name: 'Ana', email, password: PASSWORD, sex: 'hombre' });

        assert.equal(registered.status, 201, `el registro tenia que crear el usuario: ${JSON.stringify(registered.body)}`);
        assert.equal(registered.body?.user?.sex, 'hombre');
        assert.equal(logged.status, 200, `el login de preparacion fallo: ${JSON.stringify(logged.body)}`);

        const me = await get(server.baseUrl, '/users/me', logged.body.token);

        assert.equal(me.status, 200, `GET /users/me fallo: ${JSON.stringify(me.body)}`);
        assert.equal(me.body?.user?.sex, 'hombre');
    });

    it('guarda el sexo "mujer" junto a la cuenta y se ve en GET /users/me', async () => {
        const email = nextEmail();
        const { registered, logged } = await registerAndLogin({ name: 'Laura', email, password: PASSWORD, sex: 'mujer' });

        assert.equal(registered.status, 201, `el registro tenia que crear el usuario: ${JSON.stringify(registered.body)}`);
        assert.equal(registered.body?.user?.sex, 'mujer');
        assert.equal(logged.status, 200, `el login de preparacion fallo: ${JSON.stringify(logged.body)}`);

        const me = await get(server.baseUrl, '/users/me', logged.body.token);

        assert.equal(me.status, 200, `GET /users/me fallo: ${JSON.stringify(me.body)}`);
        assert.equal(me.body?.user?.sex, 'mujer');
    });

    it('un valor que no existe responde 422 y no crea la cuenta', async () => {
        const email = nextEmail();
        const registered = await post(server.baseUrl, '/auth/register', { name: 'Ana', email, password: PASSWORD, sex: 'otro' });

        assert.equal(registered.status, 422, `un sexo invalido tenia que responder 422: ${JSON.stringify(registered.body)}`);
        // La cuenta no se ha creado: no hay documento con ese email y no se puede entrar
        assert.equal(await countRawDocuments(server.mongoUrl, 'users', { email }), 0, 'la cuenta no tenia que crearse');

        const logged = await post(server.baseUrl, '/auth/login', { email, password: PASSWORD });

        assert.equal(logged.status, 401, 'sin cuenta creada el login tenia que fallar');
    });

    it('sin responder el sexo la cuenta se crea igual y no se guarda nada para esa cuenta', async () => {
        const email = nextEmail();
        const { registered, logged } = await registerAndLogin({ name: 'Pau', email, password: PASSWORD });

        assert.equal(registered.status, 201, `el registro sin sexo tenia que crear el usuario: ${JSON.stringify(registered.body)}`);
        assert.equal(registered.body?.user?.sex, undefined, 'sin responder, no se guarda ningun sexo');
        assert.equal(logged.status, 200, `el login de preparacion fallo: ${JSON.stringify(logged.body)}`);

        const me = await get(server.baseUrl, '/users/me', logged.body.token);

        assert.equal(me.status, 200, `GET /users/me fallo: ${JSON.stringify(me.body)}`);
        assert.equal(me.body?.user?.sex, undefined, 'GET /users/me no tenia que enseñar ningun sexo');

        // Ni siquiera se guarda un valor por defecto en la base de datos: el campo no existe
        const raw = await readRawUser(server.mongoUrl, email);

        assert.ok(raw, 'la cuenta tenia que existir en la base de datos');
        assert.equal('sex' in raw, false, 'sin responder el sexo, el campo no debe existir en la cuenta');
    });
});