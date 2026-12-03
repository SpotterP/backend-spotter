import http from 'node:http';

// Doble del servidor de ficheros para los tests: habla lo mínimo del protocolo S3 que usa la API
// (PUT, GET, HEAD y DELETE por /<bucket>/<key>) y guarda los objetos en memoria. Así la suite no
// depende de que el contenedor de imágenes esté levantado en la máquina que corre los tests.

export interface S3Double {
    url: string;
    // El contenido guardado de un objeto, o undefined si no está
    object: (key: string) => Buffer | undefined;
    // El tipo con el que se subió
    contentType: (key: string) => string | undefined;
    // Las claves que hay ahora mismo
    keys: () => string[];
    close: () => Promise<void>;
}

export const startS3Double = async (): Promise<S3Double> => {
    const objects = new Map<string, { body: Buffer; contentType: string }>();

    const server = http.createServer((req, res) => {
        // La ruta es /<bucket>/<key>: el SDK usa direcciones con el bucket delante (forcePathStyle)
        const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
        const key = decodeURIComponent(pathname).replace(/^\/[^/]+\//, '');

        if (req.method === 'PUT') {
            const chunks: Buffer[] = [];

            req.on('data', (chunk: Buffer) => chunks.push(chunk));
            req.on('end', () => {
                objects.set(key, { body: Buffer.concat(chunks), contentType: String(req.headers['content-type'] ?? '') });

                res.writeHead(200, { ETag: `"${key}"` }).end();
            });

            return;
        }

        if (req.method === 'GET' || req.method === 'HEAD') {
            const found = objects.get(key);

            if (!found) {
                res.writeHead(404).end();

                return;
            }

            res.writeHead(200, { 'Content-Type': found.contentType, 'Content-Length': String(found.body.length) });
            res.end(req.method === 'HEAD' ? undefined : found.body);

            return;
        }

        if (req.method === 'DELETE') {
            objects.delete(key);
            res.writeHead(204).end();

            return;
        }

        res.writeHead(405).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    return {
        url: `http://127.0.0.1:${port}`,
        object: (key) => objects.get(key)?.body,
        contentType: (key) => objects.get(key)?.contentType,
        keys: () => [...objects.keys()],
        close: () => new Promise<void>((resolve) => server.close(() => resolve()))
    };
};
