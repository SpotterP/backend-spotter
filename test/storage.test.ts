import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { startS3Double, S3Double } from './helper/s3';

// Tests de la capa que habla con el servidor de ficheros (StorageService). Se prueba contra un doble
// en memoria que entiende lo justo de S3, así que la suite no necesita el contenedor de imágenes:
// subir guarda el archivo, la dirección pública lo devuelve y borrar lo quita.

// La configuracion se lee al importar el modulo, asi que las variables van antes del import dinamico
const setStorageEnv = (endpoint: string) => {
    // La configuracion entera se lee de una vez: los secretos de los tokens tambien son obligatorios
    process.env.JWT_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

    process.env.S3_ENDPOINT = endpoint;
    process.env.S3_PUBLIC_URL = endpoint;
    process.env.S3_BUCKET = 'exercise-media';
    process.env.S3_KEY = 'test-key';
    process.env.S3_SECRET = 'test-secret';
};

let double: S3Double;
let storage: typeof import('../src/services/StorageService');

before(async () => {
    double = await startS3Double();

    setStorageEnv(double.url);

    storage = await import('../src/services/StorageService');
});

after(async () => {
    await double.close();
});

describe('StorageService', () => {
    it('sube un archivo y la dirección pública lo devuelve', async () => {
        const contenido = Buffer.from('GIF89a esto es un gif de prueba');

        const url = await storage.uploadObject('sentadilla-bulgara.gif', contenido, 'image/gif');

        assert.ok(url.includes('/exercise-media/sentadilla-bulgara.gif'), `la dirección no lleva el bucket ni la clave: ${url}`);

        // La dirección que se devuelve tiene que servir el archivo tal cual
        const bajado = await fetch(url);

        assert.equal(bajado.status, 200, `la dirección pública no devuelve el archivo: ${bajado.status}`);
        assert.equal(Buffer.from(await bajado.arrayBuffer()).toString(), contenido.toString());
        assert.equal(double.contentType('sentadilla-bulgara.gif'), 'image/gif');
    });

    it('borra un archivo y deja de estar', async () => {
        await storage.uploadObject('remo-barra.png', Buffer.from('png de prueba'), 'image/png');

        assert.ok(double.keys().includes('remo-barra.png'), 'el archivo no se subió');

        await storage.deleteObject('remo-barra.png');

        assert.ok(!double.keys().includes('remo-barra.png'), 'el archivo sigue en el servidor de ficheros');
    });

    it('la dirección pública se construye con el bucket y sin dobles barras', () => {
        assert.equal(storage.publicUrl('press-banca.webp'), `${double.url}/exercise-media/press-banca.webp`);
    });
});
