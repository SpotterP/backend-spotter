import multer from 'multer';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config/config';

// Recibe el audio de una comida (campo `audio`). Se queda en memoria y no se guarda en ningun sitio:
// solo se manda a Whisper para pasarlo a texto. Solo tipos de audio y hasta MEAL_AUDIO_MAX_BYTES.

const MAX_AUDIO_BYTES = config.helmcode.maxAudioBytes;

// Tipos que puede mandar un navegador al grabar. Se acepta video/webm por si el navegador lo etiqueta asi.
const ALLOWED_AUDIO_TYPES = new Set([
    'audio/webm',
    'audio/ogg',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/x-m4a',
    'video/webm'
]);

const invalid = (message: string) => Object.assign(new Error(message), { status: 422 });

const maxMegabytes = Math.round(MAX_AUDIO_BYTES / (1024 * 1024));

const ONLY_AUDIO = `Solo se aceptan audios de hasta ${maxMegabytes} MB`;

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_AUDIO_BYTES, files: 1 }
});

// Envuelve a multer para que sus errores salgan con el formato de la API: 422 y un mensaje que se entienda
export const uploadMealAudio: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    uploader.single('audio')(req, res, (error: unknown) => {
        if (error instanceof multer.MulterError) {
            next(invalid(error.code === 'LIMIT_FILE_SIZE' ? `El audio no puede pasar de ${maxMegabytes} MB` : 'No se pudo leer el audio enviado'));
            return;
        }

        if (error) {
            next(error);
            return;
        }

        if (!req.file) {
            next(invalid('Falta el audio en el campo audio'));
            return;
        }

        // El tipo puede venir con parametros (por ejemplo "audio/webm;codecs=opus")
        const type = req.file.mimetype.split(';')[0].trim().toLowerCase();
        if (!ALLOWED_AUDIO_TYPES.has(type)) {
            next(invalid(ONLY_AUDIO));
            return;
        }

        next();
    });
};

export default uploadMealAudio;
