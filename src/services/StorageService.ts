import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config/config';

// Habla con el servidor de ficheros de Spotter, que entiende el protocolo S3: el mismo SDK sirve
// para nuestro servidor, para MinIO o para Amazon S3, solo cambiando las variables de entorno.
// Aqui solo se suben, se borran objetos y se construyen direcciones publicas: las fotos y los GIFs
// de los ejercicios no se guardan en Mongo ni en el disco del contenedor de la API.

// El cliente se crea una vez, la primera vez que hace falta: en los tests el servidor de ficheros
// es un doble en memoria, y asi no se abre ninguna conexion hasta que se sube algo de verdad.
let client: S3Client | null = null;

const getClient = () => {

    if (!client) {

        client = new S3Client({
            region: config.storage.region,
            endpoint: config.storage.endpoint,
            // El servidor de ficheros usa direcciones con el bucket delante (/bucket/clave),
            // que es el estilo de MinIO, no el de subdominio de Amazon
            forcePathStyle: true,
            credentials: {
                accessKeyId: config.storage.key,
                secretAccessKey: config.storage.secret
            }
        });
    }

    return client;
};

// Direccion publica de un objeto: la que se guarda en el ejercicio y la que abren la app y la web
export const publicUrl = (key: string): string => {

    const base = config.storage.publicUrl.replace(/\/$/, '');

    return `${base}/${config.storage.bucket}/${key}`;
};

// Devuelve la clave del objeto a partir de su direccion publica: es el ultimo trozo de la ruta
export const keyFromUrl = (url: string): string => decodeURIComponent(url.split('/').pop() ?? '');

// Sube un archivo al servidor de ficheros y devuelve su direccion publica.
// El tipo (image/png, image/gif...) se guarda con el objeto para que se sirva bien.
export const uploadObject = async (key: string, body: Buffer, contentType: string): Promise<string> => {

    await getClient().send(new PutObjectCommand({
        Bucket: config.storage.bucket,
        Key: key,
        Body: body,
        ContentType: contentType
    }));

    return publicUrl(key);
};

// Borra un archivo del servidor de ficheros. Si ya no estaba, no es un error: el resultado que
// busca quien llama es el mismo, que ese archivo no esté.
export const deleteObject = async (key: string): Promise<void> => {

    await getClient().send(new DeleteObjectCommand({
        Bucket: config.storage.bucket,
        Key: key
    }));

};

// ---- Archivos privados (las fotos de los usuarios): sin direccion publica ----

export const uploadPrivate = async (key: string, body: Buffer, contentType: string): Promise<void> => {

    const put = () => getClient().send(new PutObjectCommand({
        Bucket: config.storage.privateBucket,
        Key: key,
        Body: body,
        ContentType: contentType
    }));

    try {
        await put();
    } catch (error) {

        if ((error as Error).name !== 'NoSuchBucket') {
            throw error;
        }

        // La primera foto de una instalacion: se crea el bucket, que nace privado
        await getClient().send(new CreateBucketCommand({ Bucket: config.storage.privateBucket }));
        await put();
    }
};

export const readPrivate = async (key: string): Promise<Buffer> => {

    const result = await getClient().send(new GetObjectCommand({ Bucket: config.storage.privateBucket, Key: key }));

    return Buffer.from(await result.Body!.transformToByteArray());
};

export const deletePrivate = async (key: string): Promise<void> => {

    await getClient().send(new DeleteObjectCommand({ Bucket: config.storage.privateBucket, Key: key }));

};

// Borra un archivo de un bucket concreto: lo usan los reintentos de borrados pendientes, que guardan
// en que bucket estaba cada archivo (el publico o el privado)
export const deleteFromBucket = async (bucket: string, objectName: string): Promise<void> => {

    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: objectName }));

};

export default { uploadObject, deleteObject, publicUrl, keyFromUrl, uploadPrivate, readPrivate, deletePrivate, deleteFromBucket };
