import { NextFunction, Request, Response } from 'express';
import ProgressPhotoService from '../services/ProgressPhotoService';

// Fotos de progreso del propio usuario (/users/me/progress-photos). La dueña sale siempre del token

const addPhoto = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const photo = await ProgressPhotoService.addPhoto(req.user!.id, req.file!);

        res.status(201).json({ photo });
    } catch (error) {
        next(error);
    }
};

const listPhotos = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const photos = await ProgressPhotoService.listPhotos(req.user!.id);

        res.status(200).json({ photos });
    } catch (error) {
        next(error);
    }
};

// Devuelve la imagen. "private": no la puede guardar una cache compartida
const readPhoto = async (req: Request<{ photoId: string }>, res: Response, next: NextFunction) => {
    try {
        const { body, contentType } = await ProgressPhotoService.readPhoto(req.user!.id, req.params.photoId);

        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.type(contentType).send(body);
    } catch (error) {
        next(error);
    }
};

// Borra una foto mia y su archivo
const removePhoto = async (req: Request<{ photoId: string }>, res: Response, next: NextFunction) => {
    try {
        await ProgressPhotoService.removePhoto(req.user!.id, req.params.photoId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

export default { addPhoto, listPhotos, readPhoto, removePhoto };
