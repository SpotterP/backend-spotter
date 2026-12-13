import { config } from '../config/config';
import Logging from '../library/Logging';
import PendingFileDeletion from '../models/PendingFileDeletion';
import { deleteFromBucket } from './StorageService';

// Borrados pendientes del servidor de ficheros. Cuando no se puede borrar un archivo (por ejemplo, al
// borrar una cuenta con el servidor caido) se apunta aqui en vez de quedar huerfano, y se reintenta
// al arrancar la API y cada PENDING_DELETION_RETRY_SECONDS (una hora por defecto).

// Apunta un archivo que no se ha podido borrar. Nunca lanza: quien llama (el borrado de la cuenta)
// tiene que terminar igual, asi que si tampoco se puede apuntar, solo queda el registro.
export const enqueue = async (bucket: string, objectName: string, error: unknown): Promise<void> => {

    try {

        await PendingFileDeletion.updateOne(
            { bucket, objectName },
            { $set: { lastError: String(error) }, $setOnInsert: { attempts: 0 } },
            { upsert: true }
        );

        Logging.warning(`No se pudo borrar ${bucket}/${objectName}: queda pendiente para reintentarlo (${error})`);

    } catch (queueError) {

        Logging.error(`No se pudo borrar ${bucket}/${objectName} (${error}) ni apuntarlo como pendiente: ${queueError}`);

    }
};

// Si un archivo ya no esta, cuenta como borrado. S3 ya responde bien al borrar algo que no existe,
// pero otro servidor podria contestar con estos errores
const alreadyGone = (error: unknown) => ['NoSuchKey', 'NotFound', 'NoSuchBucket'].includes((error as Error)?.name);

// Evita que dos pasadas se pisen si una tarda mas que el intervalo
let running = false;

// Reintenta cada pendiente: si se borra (o ya no estaba) sale de la cola; si falla, suma un intento.
// Devuelve cuantos se han borrado.
export const retryPending = async (): Promise<number> => {

    if (running) {
        return 0;
    }

    running = true;

    let done = 0;

    try {

        const items = await PendingFileDeletion.find().sort({ createdAt: 1 });

        for (const item of items) {

            try {

                await deleteFromBucket(item.bucket, item.objectName);

            } catch (error) {

                if (!alreadyGone(error)) {

                    await PendingFileDeletion.updateOne({ _id: item._id }, { $inc: { attempts: 1 }, $set: { lastError: String(error) } });

                    continue;
                }
            }

            await PendingFileDeletion.deleteOne({ _id: item._id });

            done++;
        }

        if (done > 0) {
            Logging.info(`Borrados pendientes completados: ${done}`);
        }

    } catch (error) {

        Logging.error(`No se pudieron reintentar los borrados pendientes: ${error}`);

    } finally {

        running = false;

    }

    return done;
};

// Una pasada ahora y luego una cada intervalo. unref() para que el temporizador no mantenga vivo el proceso.
// Con el intervalo a 0 solo se hace la pasada del arranque.
export const startPendingDeletionRetries = (): void => {

    void retryPending();

    const seconds = config.storage.pendingDeletionRetrySeconds;

    if (seconds > 0) {
        setInterval(() => void retryPending(), seconds * 1000).unref();
    }
};

export default { enqueue, retryPending, startPendingDeletionRetries };
