import multer from 'multer';
import { NextFunction, Request, RequestHandler, Response } from 'express';

// Recibe el archivo de la imagen de un ejercicio. Se guarda en memoria y no en el disco del
// contenedor: en cuanto se sube al servidor de ficheros, el buffer se tira.
// Los formatos y el tamaño son los que acepta el issue: JPEG, PNG, GIF y WebP de hasta 5 MB.

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

export const ALLOWED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_MEDIA_BYTES, files: 1 },
    fileFilter: (_req, file, callback) => {

        if ((ALLOWED_MEDIA_TYPES as readonly string[]).includes(file.mimetype)) {

            callback(null, true);

            return;
        }

        // 422: el archivo no vale, y el mensaje dice qué se acepta
        callback(Object.assign(new Error('Solo se aceptan imágenes JPEG, PNG, GIF o WebP de hasta 5 MB'), { status: 422 }));
    }
});

// Envuelve a multer para que sus errores salgan con el formato de la API: 422 y un mensaje que se
// entienda, en vez del error interno de la libreria
export const uploadExerciseMedia: RequestHandler = (req: Request, res: Response, next: NextFunction) => {

    uploader.single('file')(req, res, (error: unknown) => {

        if (error instanceof multer.MulterError) {

            const message = error.code === 'LIMIT_FILE_SIZE'
                ? 'La imagen no puede pasar de 5 MB'
                : 'No se pudo leer el archivo enviado';

            next(Object.assign(new Error(message), { status: 422 }));

            return;
        }

        if (error) {

            next(error);

            return;
        }

        if (!req.file) {

            next(Object.assign(new Error('Falta el archivo de la imagen en el campo file'), { status: 422 }));

            return;
        }

        next();
    });
};

export default uploadExerciseMedia;
