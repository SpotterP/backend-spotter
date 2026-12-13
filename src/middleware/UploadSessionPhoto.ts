import multer from 'multer';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import stripMetadata from '../library/StripMetadata';

// Recibe la foto de un entrenamiento (campo `file`). Se guarda en memoria y de ahi al servidor de ficheros.
// Solo JPG y PNG, de hasta 10 MB. Antes de guardarla se le quitan la ubicacion y el resto de datos escondidos.

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const invalid = (message: string) => Object.assign(new Error(message), { status: 422 });

const ONLY_IMAGES = 'Solo se aceptan fotos JPG o PNG de hasta 10 MB';

// El tipo que dice el cliente no es de fiar: se miran los primeros bytes del archivo
const looksLike: Record<string, number[]> = {
    'image/jpeg': [0xff, 0xd8, 0xff],
    'image/png': [0x89, 0x50, 0x4e, 0x47]
};

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 }
});

// Envuelve a multer para que sus errores salgan con el formato de la API: 422 y un mensaje que se entienda
export const uploadSessionPhoto: RequestHandler = (req: Request, res: Response, next: NextFunction) => {

    uploader.single('file')(req, res, (error: unknown) => {

        if (error instanceof multer.MulterError) {

            next(invalid(error.code === 'LIMIT_FILE_SIZE' ? 'La foto no puede pasar de 10 MB' : 'No se pudo leer el archivo enviado'));

            return;
        }

        if (error) {

            next(error);

            return;
        }

        if (!req.file) {

            next(invalid('Falta la foto en el campo file'));

            return;
        }

        const start = looksLike[req.file.mimetype];

        if (!start || !start.every((byte, index) => req.file!.buffer[index] === byte)) {

            next(invalid(ONLY_IMAGES));

            return;
        }

        const clean = stripMetadata(req.file.buffer, req.file.mimetype);

        if (!clean) {

            next(invalid('No se pudo leer la foto: el archivo está dañado'));

            return;
        }

        req.file.buffer = clean;

        next();
    });
};

export default uploadSessionPhoto;
