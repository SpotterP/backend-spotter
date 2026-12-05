# Servidor de ficheros de Spotter

Servidor propio para guardar las fotos y los GIFs de los ejercicios. Funciona como **MinIO**: habla el protocolo **S3**, así que la API
lo usa con el SDK oficial de AWS (`@aws-sdk/client-s3`) igual que usaría MinIO o Amazon S3. Corre en un solo contenedor de Docker, con
un volumen para los datos, y no depende de ningún servicio de fuera.

No es MinIO ni un fork: está hecho por nosotros, a partir de la especificación pública de S3 y de cómo se comporta MinIO (mismas rutas de
salud, mismas variables `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`, mismos códigos de error). No lleva código de MinIO.

## Qué hace

- **Firma AWS SigV4**: en la cabecera `Authorization` y en URLs prefirmadas. También subidas en trozos (`aws-chunked`), firmadas o no,
  con su checksum en el trailer: es lo que mandan el SDK con streams y `mc`.
- **Objetos**: subir (`PutObject`), descargar (`GetObject`, con `Range` y caché `ETag` / `If-None-Match`), consultar (`HeadObject`),
  copiar (`CopyObject`), borrar uno (`DeleteObject`) o varios (`DeleteObjects`).
- **Buckets**: crear, comprobar, borrar (si está vacío) y listar sus objetos (`ListObjects` v1 y v2, con prefijo, delimitador y páginas).
- **Lectura pública por dirección**: en los buckets de `STORAGE_PUBLIC_BUCKETS` cualquiera puede ver un objeto si sabe su dirección
  (como `mc anonymous set download`). **Listar, subir y borrar siempre piden credenciales**: sin ellas la respuesta es 403.
- **Buckets al arrancar**: los de `STORAGE_BUCKETS` se crean solos la primera vez. No hay que crearlos a mano.
- **Salud**: `GET /minio/health/live` (está vivo) y `GET /minio/health/ready` (puede escribir en el disco), como MinIO.
- **Si falta el usuario o la contraseña, no arranca** y dice qué variable falta.

Lo que **no** hace (responde `501 NotImplemented`): subidas por partes (multipart), versiones, políticas de bucket, etiquetas, ACL y el
estilo de dirección por subdominio (`bucket.servidor`). La API no lo necesita: las imágenes son de 5 MB como mucho y van en una sola
petición.

## Cómo guarda los datos

```
/data/buckets/<bucket>/bucket.json             fecha de creación
/data/buckets/<bucket>/meta/<ab>/<hash>.json   metadatos (nombre, tipo, tamaño, ETag, fecha)
/data/buckets/<bucket>/data/<ab>/<hash>.<id>   contenido
```

El fichero se llama por el SHA-256 del nombre del objeto: un nombre como `../../etc/passwd` nunca sale de `/data`, y los nombres con `..`
se rechazan como en MinIO. Todo se escribe primero en `/data/.spotter/tmp` y después se mueve, así que un corte a medias no deja objetos
rotos. Para listar se leen todos los metadatos del bucket: va bien con cientos o pocos miles de imágenes, que es nuestro caso.

## Variables

Están explicadas en [.env.example](.env.example). Las importantes:

| Variable | Para qué | Por defecto |
|---|---|---|
| `STORAGE_ROOT_USER` | Usuario (= access key S3) | obligatoria |
| `STORAGE_ROOT_PASSWORD` | Contraseña (= secret key S3), 8 caracteres o más | obligatoria |
| `STORAGE_BUCKETS` | Buckets que se crean al arrancar | `exercise-media` |
| `STORAGE_PUBLIC_BUCKETS` | Buckets de lectura pública por dirección | `exercise-media` |
| `STORAGE_MAX_OBJECT_SIZE_MB` | Tamaño máximo de un objeto | `50` |
| `STORAGE_PORT` | Puerto | `9000` |

## Arrancarlo

En local, sin Docker:

```bash
cd storage
npm install
STORAGE_ROOT_USER=spotter STORAGE_ROOT_PASSWORD=contrasena-larga STORAGE_DATA_DIR=./data npm run dev
```

Con Docker (solo el servidor de ficheros):

```bash
cd storage
cp .env.example .env        # y cambia la contraseña
docker compose up -d --build
curl http://localhost:9000/minio/health/live
```

Comprobar antes de subir cambios: `npm run lint`, `npx tsc --noEmit` y `npm test` (las pruebas usan el SDK oficial de AWS contra el
servidor de verdad).

## Cómo lo usa la API

La API se conecta con el SDK de AWS. Las variables de la API apuntan a este servidor:

```
S3_ENDPOINT=http://storage:9000            # dirección interna, dentro de la red de Docker
S3_PUBLIC_URL=https://<dominio público>                  # SIN el bucket: la API añade /exercise-media/ y el nombre del archivo
S3_BUCKET=exercise-media
S3_KEY=<STORAGE_ROOT_USER>
S3_SECRET=<STORAGE_ROOT_PASSWORD>
```

La dirección que se guarda en el ejercicio y que abren la app y la web es `S3_PUBLIC_URL` + `/` + `S3_BUCKET` + `/` + el nombre del archivo
(por ejemplo `https://dominio/exercise-media/exercise-<id>-<fecha>.png`). Si se pone el nombre del bucket también en `S3_PUBLIC_URL`, sale
repetido (`/exercise-media/exercise-media/...`) y la imagen da 404.

```ts
const s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true, // obligatorio: el bucket va en la ruta, no en el subdominio
    credentials: { accessKeyId: process.env.S3_KEY!, secretAccessKey: process.env.S3_SECRET! }
});
```

## Meterlo en el compose del VPS

Se añade el servicio junto a los que ya hay, sin tocarlos, y la API espera a que esté sano:

```yaml
services:
  storage:
    image: ${STORAGE_IMAGE:-spotter-storage:local}
    build: ./backend-spotter/storage
    restart: unless-stopped
    environment:
      STORAGE_ROOT_USER: ${STORAGE_ROOT_USER:?Falta STORAGE_ROOT_USER}
      STORAGE_ROOT_PASSWORD: ${STORAGE_ROOT_PASSWORD:?Falta STORAGE_ROOT_PASSWORD}
      STORAGE_BUCKETS: exercise-media
      STORAGE_PUBLIC_BUCKETS: exercise-media
    volumes:
      - storage-data:/data
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9000/minio/health/live"]
      interval: 10s
      timeout: 3s
      retries: 3

  backend:
    # ... lo que ya tiene, más:
    depends_on:
      storage:
        condition: service_healthy

volumes:
  storage-data:
```

Para que las imágenes se vean desde fuera, el proxy que ya sirve la aplicación reenvía una ruta o un subdominio a `storage:9000`. No hace
falta abrir el puerto 9000 a internet.

## Copia de seguridad

Los datos están en el volumen. Copia en un `.tar.gz` (en el directorio actual) y cómo restaurarla:

```bash
# Copia
docker run --rm -v spotter-storage-data:/data:ro -v "$(pwd)":/backup alpine:3.20 tar czf /backup/storage-$(date +%F).tar.gz -C /data .

# Restaurar (con el servidor parado, en un volumen vacío)
docker run --rm -v spotter-storage-data:/data -v "$(pwd)":/backup alpine:3.20 tar xzf /backup/storage-AAAA-MM-DD.tar.gz -C /data
```

En Git Bash de Windows, delante del comando hay que poner `MSYS_NO_PATHCONV=1` para que no cambie las rutas `/data` y `/backup`.
