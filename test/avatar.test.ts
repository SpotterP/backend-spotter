import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startTestServer, TestServer } from './helper/server';
import { startS3Double, S3Double } from './helper/s3';
import { jpeg, png, pngChunk, PNG_START } from './helper/images';

// Tests de la foto de perfil (`avatarUrl`) por HTTP contra la API de verdad, con un servidor de ficheros de mentira.

type Json = Record<string, any>;

interface Reply {
    status: number;
    body: any;
}

const call = async (baseUrl: string, method: string, route: string, token?: string, body?: Json): Promise<Reply> => {
    const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

let server: TestServer;
let double: S3Double;
let marta: string;

const registrar = async (name: string, email: string) => {
    await call(server.baseUrl, 'POST', '/auth/register', undefined, { name, email, password: 'seminari7-test' });
    const login = await call(server.baseUrl, 'POST', '/auth/login', undefined, { email, password: 'seminari7-test' });

    return login.body!.token as string;
};

before(async () => {
    double = await startS3Double();
    server = await startTestServer({ S3_ENDPOINT: double.url, S3_PUBLIC_URL: double.url });
    marta = await registrar('Marta', 'marta@example.com');
});

after(async () => {
    await server?.close();
    await double?.close();
});

describe('avatarUrl en el perfil', () => {
    it('sin foto, GET /users/me trae avatarUrl en null', async () => {
        const reply = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(reply.status, 200);
        assert.equal(reply.body.user.avatarUrl, null, `un usuario sin foto debería traer avatarUrl null: ${JSON.stringify(reply.body)}`);
    });

    it('la dirección de la foto no se puede escribir a mano en PUT /users/me', async () => {
        const reply = await call(server.baseUrl, 'PUT', '/users/me', marta, { avatarUrl: 'http://malo.example.com/foto.jpg' });

        assert.equal(reply.status, 422, `avatarUrl no debería aceptarse en el perfil: ${JSON.stringify(reply.body)}`);

        const after = await call(server.baseUrl, 'GET', '/users/me', marta);

        assert.equal(after.body.user.avatarUrl, null);
    });
});

// Sube un archivo como lo haria la app: un formulario con el campo `file`. Sin `bytes` manda el formulario vacio
const putAvatar = async (token: string | undefined, bytes?: Buffer, filename = 'foto.jpg', type = 'image/jpeg'): Promise<Reply> => {
    const form = new FormData();

    if (bytes) {
        form.append('file', new Blob([new Uint8Array(bytes)], { type }), filename);
    }

    const response = await fetch(`${server.baseUrl}/users/me/avatar`, {
        method: 'PUT',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

// La clave del objeto a partir de su direccion publica: el ultimo trozo
const keyOf = (url: string) => decodeURIComponent(url.split('/').pop() ?? '');

const MB = 1024 * 1024;

describe('PUT /users/me/avatar', () => {
    it('Marta sube un JPG de 1 MB: queda en el servidor de ficheros y en su perfil', async () => {
        const token = await registrar('Marta Foto', 'marta.foto@example.com');
        const reply = await putAvatar(token, jpeg(1 * MB));

        assert.equal(reply.status, 200, `la subida falló: ${JSON.stringify(reply.body)}`);

        const url: string = reply.body.user.avatarUrl;

        assert.ok(url.startsWith(double.url), `avatarUrl debería apuntar al servidor de ficheros: ${url}`);
        assert.equal(double.object(keyOf(url))?.length, 1 * MB, 'el servidor de ficheros no tiene la foto entera');
        assert.equal(double.contentType(keyOf(url)), 'image/jpeg');

        const profile = await call(server.baseUrl, 'GET', '/users/me', token);

        assert.equal(profile.body.user.avatarUrl, url, 'GET /users/me debería traer la misma dirección');
    });

    it('un PDF responde 422 y no guarda nada', async () => {
        const token = await registrar('Marta Pdf', 'marta.pdf@example.com');
        const before = double.keys().length;
        const reply = await putAvatar(token, Buffer.from('%PDF-1.4'), 'cv.pdf', 'application/pdf');

        assert.equal(reply.status, 422, `un PDF no debería aceptarse: ${JSON.stringify(reply.body)}`);
        assert.equal(double.keys().length, before, 'no debería haberse subido nada');

        const profile = await call(server.baseUrl, 'GET', '/users/me', token);

        assert.equal(profile.body.user.avatarUrl, null);
    });

    it('un GIF tampoco vale para una foto de perfil: 422', async () => {
        const token = await registrar('Marta Gif', 'marta.gif@example.com');
        const reply = await putAvatar(token, Buffer.from('GIF89a'), 'animada.gif', 'image/gif');

        assert.equal(reply.status, 422, `un GIF no debería aceptarse: ${JSON.stringify(reply.body)}`);
    });

    it('una imagen de 10 MB es demasiado grande: 422 y no guarda nada', async () => {
        const token = await registrar('Marta Grande', 'marta.grande@example.com');
        const before = double.keys().length;
        const reply = await putAvatar(token, Buffer.alloc(10 * MB, 1));

        assert.equal(reply.status, 422, `10 MB no debería aceptarse: ${JSON.stringify(reply.body)}`);
        assert.equal(double.keys().length, before, 'no debería haberse subido nada');
    });

    it('un formulario sin archivo responde 422', async () => {
        const token = await registrar('Marta Vacia', 'marta.vacia@example.com');
        const reply = await putAvatar(token);

        assert.equal(reply.status, 422, `sin archivo debería responder 422: ${JSON.stringify(reply.body)}`);
    });

    it('sin sesión responde 401', async () => {
        const reply = await putAvatar(undefined, Buffer.alloc(1024, 1));

        assert.equal(reply.status, 401);
    });

    it('subir otra foto sustituye la anterior y la borra del servidor de ficheros', async () => {
        const token = await registrar('Marta Cambia', 'marta.cambia@example.com');
        const first = await putAvatar(token, jpeg(), 'a.jpg', 'image/jpeg');
        const second = await putAvatar(token, png(2048), 'b.png', 'image/png');

        assert.equal(second.status, 200, `el cambio falló: ${JSON.stringify(second.body)}`);

        const oldUrl: string = first.body.user.avatarUrl;
        const newUrl: string = second.body.user.avatarUrl;

        assert.notEqual(newUrl, oldUrl);
        assert.equal(double.object(keyOf(oldUrl)), undefined, 'la foto anterior debería haberse borrado');
        assert.equal(double.object(keyOf(newUrl))?.length, 2048);
    });

    it('la foto de una persona no cambia la de otra', async () => {
        const una = await registrar('Una', 'una@example.com');
        const otra = await registrar('Otra', 'otra@example.com');

        await putAvatar(una, jpeg());

        const profile = await call(server.baseUrl, 'GET', '/users/me', otra);

        assert.equal(profile.body.user.avatarUrl, null);
    });
});

// Un bloque de WebP: nombre, longitud y datos (con relleno si es impar)
const webpChunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);

    length.writeUInt32LE(data.length);

    return Buffer.concat([Buffer.from(type, 'latin1'), length, data, Buffer.alloc(data.length % 2)]);
};

const webp = (...chunks: Buffer[]) => {
    const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);

    return webpChunk('RIFF', body);
};

describe('La foto de perfil sin datos escondidos', () => {
    const saved = (reply: Reply) => double.object(keyOf(reply.body.user.avatarUrl))!;

    it('quita la ubicación de un JPG y de un PNG', async () => {
        const token = await registrar('Marta Casa', 'marta.casa@example.com');
        const clean = jpeg();
        const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x0b]), Buffer.from('GPS 41.27', 'latin1')]);
        const first = await putAvatar(token, Buffer.concat([clean.subarray(0, 2), exif, clean.subarray(2)]));

        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.deepEqual(saved(first), clean);

        const second = await putAvatar(token, Buffer.concat([PNG_START, pngChunk('tEXt', Buffer.from('GPS')), png().subarray(8)]), 'a.png', 'image/png');

        assert.deepEqual(saved(second), png());
    });

    it('quita el EXIF y el XMP de un WebP, y apaga el aviso de la cabecera', async () => {
        const token = await registrar('Marta Webp', 'marta.webp@example.com');
        const header = (flags: number) => webpChunk('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        const image = webpChunk('VP8 ', Buffer.from([1, 2, 3]));
        const dirty = webp(header(0x0c), image, webpChunk('EXIF', Buffer.from('GPS 41')), webpChunk('XMP ', Buffer.from('GPS')));
        const reply = await putAvatar(token, dirty, 'a.webp', 'image/webp');

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.deepEqual(saved(reply), webp(header(0), image));
    });

    it('un PNG con nombre de JPG se guarda como PNG', async () => {
        const token = await registrar('Marta Nombre', 'marta.nombre@example.com');
        const reply = await putAvatar(token, png(), 'foto.jpg', 'image/jpeg');

        assert.equal(reply.status, 200, JSON.stringify(reply.body));
        assert.equal(double.contentType(keyOf(reply.body.user.avatarUrl)), 'image/png');
        assert.ok(reply.body.user.avatarUrl.endsWith('.png'));
    });

    it('un archivo roto responde 422 y deja la foto de antes', async () => {
        const token = await registrar('Marta Rota', 'marta.rota@example.com');
        const first = await putAvatar(token, jpeg());

        for (const broken of [Buffer.from('esto no es una imagen'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), webp()]) {
            assert.equal((await putAvatar(token, broken)).status, 422);
        }

        const profile = await call(server.baseUrl, 'GET', '/users/me', token);

        assert.equal(profile.body.user.avatarUrl, first.body.user.avatarUrl);
    });
});

describe('DELETE /users/me/avatar', () => {
    it('quita la foto: 204, el perfil vuelve a null y el archivo se borra', async () => {
        const token = await registrar('Marta Quita', 'marta.quita@example.com');
        const uploaded = await putAvatar(token, jpeg());
        const url: string = uploaded.body.user.avatarUrl;

        const reply = await call(server.baseUrl, 'DELETE', '/users/me/avatar', token);

        assert.equal(reply.status, 204, `quitar la foto debería responder 204: ${JSON.stringify(reply.body)}`);
        assert.equal(double.object(keyOf(url)), undefined, 'el archivo debería haberse borrado del servidor de ficheros');

        const profile = await call(server.baseUrl, 'GET', '/users/me', token);

        assert.equal(profile.body.user.avatarUrl, null);
    });

    it('sin foto también responde 204', async () => {
        const token = await registrar('Marta Nada', 'marta.nada@example.com');
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/avatar', token);

        assert.equal(reply.status, 204);
    });

    it('sin sesión responde 401', async () => {
        const reply = await call(server.baseUrl, 'DELETE', '/users/me/avatar');

        assert.equal(reply.status, 401);
    });
});
