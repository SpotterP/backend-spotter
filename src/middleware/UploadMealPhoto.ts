import multer from 'multer';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config/config';

// Recibe la foto de una comida (campo `photo`). Se queda en memoria y no se guarda en ningun sitio:
// solo se manda a la IA para reconocer los alimentos. Solo imagenes y hasta MEAL_PHOTO_MAX_BYTES.

const MAX_PHOTO_BYTES = config.helmcode.maxPhotoBytes;

// Tipos de imagen que puede mandar un navegador. image/jpg se acepta porque algunos clientes lo usan.
const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

const invalid = (message: string) => Object.assign(new Error(message), { status: 422 });

const maxMegabytes = Math.round(MAX_PHOTO_BYTES / (1024 * 1024));

const ONLY_IMAGES = `Solo se aceptan fotos JPG, PNG o WEBP de hasta ${maxMegabytes} MB`;

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
    fileFilter: (_req, file, callback) => {
        // El tipo puede venir con parametros; se mira solo la parte principal
        const type = file.mimetype.split(';')[0].trim().toLowerCase();

        if (!ALLOWED_PHOTO_TYPES.has(type)) {
            callback(invalid(ONLY_IMAGES));
            return;
        }

        callback(null, true);
    }
});

// Envuelve a multer para que sus errores salgan con el formato de la API: 422 y un mensaje que se entienda
export const uploadMealPhoto: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    uploader.single('photo')(req, res, (error: unknown) => {
        if (error instanceof multer.MulterError) {
            next(invalid(error.code === 'LIMIT_FILE_SIZE' ? `La foto no puede pasar de ${maxMegabytes} MB` : 'No se pudo leer la foto enviada'));
            return;
        }

        if (error) {
            next(error);
            return;
        }

        if (!req.file) {
            next(invalid('Falta la foto en el campo photo'));
            return;
        }

        next();
    });
};

export default uploadMealPhoto;
