import mongoose from 'mongoose';
import { config } from '../config/config';
import Logging from '../library/Logging';
import WorkoutSession, { MAX_SESSION_PHOTOS, PhotoVisibility } from '../models/WorkoutSession';
import StorageService from './StorageService';

// Las fotos de un entrenamiento. El archivo va a un bucket PRIVADO del servidor de ficheros:
// no tiene direccion publica y solo se lee a traves de la API: su dueño y, si es FRIENDS, sus amigas (FriendSessionService).

const notFound = () => Object.assign(new Error('not found'), { status: 404 });

const tooMany = () => Object.assign(new Error(`Un entrenamiento admite como mucho ${MAX_SESSION_PHOTOS} fotos`), { status: 409 });

// El entrenamiento, solo si es del usuario: si no, 404
const ownSession = async (userId: string, sessionId: string) => {

    const session = await WorkoutSession.findOne({ _id: sessionId, user: userId });

    if (!session) {
        throw notFound();
    }

    return session;
};

const ownPhoto = async (userId: string, sessionId: string, photoId: string) => {

    const session = await ownSession(userId, sessionId);
    const photo = session.photos.find((item) => String(item._id) === photoId);

    if (!photo) {
        throw notFound();
    }

    return { session, photo };
};

export const addPhoto = async (userId: string, sessionId: string, file: { buffer: Buffer; mimetype: string }, visibility: PhotoVisibility = 'ONLY_ME') => {

    const session = await ownSession(userId, sessionId);

    if (session.photos.length >= MAX_SESSION_PHOTOS) {
        throw tooMany();
    }

    const photoId = new mongoose.Types.ObjectId();
    const key = `session-${sessionId}-${photoId}.${file.mimetype === 'image/png' ? 'png' : 'jpg'}`;

    await StorageService.uploadPrivate(key, file.buffer, file.mimetype);

    // La condicion sobre la sexta posicion evita pasar de 5 aunque lleguen dos subidas a la vez
    const updated = await WorkoutSession.findOneAndUpdate(
        { _id: sessionId, user: userId, [`photos.${MAX_SESSION_PHOTOS - 1}`]: { $exists: false } },
        { $push: { photos: { _id: photoId, key, contentType: file.mimetype, visibility, createdAt: new Date() } } },
        { new: true }
    );

    if (!updated) {

        await StorageService.deletePrivate(key);

        throw tooMany();
    }

    return updated.photos.find((item) => String(item._id) === String(photoId))!;
};

export const setVisibility = async (userId: string, sessionId: string, photoId: string, visibility: PhotoVisibility) => {

    const { session, photo } = await ownPhoto(userId, sessionId, photoId);

    photo.visibility = visibility;

    await session.save();

    return photo;
};

export const removePhoto = async (userId: string, sessionId: string, photoId: string) => {

    const { photo } = await ownPhoto(userId, sessionId, photoId);

    // Primero el archivo: si el servidor de ficheros falla, la foto sigue en la lista y se puede reintentar
    await StorageService.deletePrivate(photo.key);
    await WorkoutSession.updateOne({ _id: sessionId, user: userId }, { $pull: { photos: { _id: photo._id } } });
};

export const readPhoto = async (userId: string, sessionId: string, photoId: string) => {

    const { photo } = await ownPhoto(userId, sessionId, photoId);

    return { body: await StorageService.readPrivate(photo.key), contentType: photo.contentType };
};

// Borra del servidor de ficheros todas las fotos de un usuario (al borrar la cuenta).
// Si alguna falla se apunta en el registro y se sigue: la cuenta se borra igual
export const deleteAllPhotos = async (userId: string) => {

    const sessions = await WorkoutSession.find({ user: userId, 'photos.0': { $exists: true } }).select('photos');

    for (const photo of sessions.flatMap((session) => session.photos)) {

        try {
            await StorageService.deletePrivate(photo.key);
        } catch (error) {
            Logging.error(`No se pudo borrar una foto de ${config.storage.privateBucket} de la cuenta ${userId}: ${error}`);
        }
    }
};

export default { addPhoto, setVisibility, removePhoto, readPhoto, deleteAllPhotos };
