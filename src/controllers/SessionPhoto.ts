import { NextFunction, Request, Response } from 'express';
import SessionPhotoService from '../services/SessionPhotoService';

// Fotos de mis entrenamientos (/users/me/sessions/:sessionId/photos). El dueño sale siempre del token

type PhotoParams = { sessionId: string; photoId: string };

const addPhoto = async (req: Request<{ sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        const photo = await SessionPhotoService.addPhoto(req.user!.id, req.params.sessionId, req.file!, req.body.visibility);

        res.status(201).json({ photo });
    } catch (error) {
        next(error);
    }
};

const setVisibility = async (req: Request<PhotoParams>, res: Response, next: NextFunction) => {
    try {
        const photo = await SessionPhotoService.setVisibility(req.user!.id, req.params.sessionId, req.params.photoId, req.body.visibility);

        res.status(200).json({ photo });
    } catch (error) {
        next(error);
    }
};

const removePhoto = async (req: Request<PhotoParams>, res: Response, next: NextFunction) => {
    try {
        await SessionPhotoService.removePhoto(req.user!.id, req.params.sessionId, req.params.photoId);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

// Devuelve la imagen. "private": no la puede guardar una cache compartida
const readPhoto = async (req: Request<PhotoParams>, res: Response, next: NextFunction) => {
    try {
        const { body, contentType } = await SessionPhotoService.readPhoto(req.user!.id, req.params.sessionId, req.params.photoId);

        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.type(contentType).send(body);
    } catch (error) {
        next(error);
    }
};

export default { addPhoto, setVisibility, removePhoto, readPhoto };
