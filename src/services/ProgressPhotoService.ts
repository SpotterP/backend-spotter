import mongoose from 'mongoose';
import { config } from '../config/config';
import Logging from '../library/Logging';
import ProgressPhoto from '../models/ProgressPhoto';
import StorageService from './StorageService';

// Las fotos de progreso del usuario. El archivo va a un bucket PRIVADO del servidor de ficheros:
// no tiene direccion publica y solo se lee a traves de la API, con la sesion de su dueña.

const notFound = () => Object.assign(new Error('not found'), { status: 404 });

// Lo que se devuelve de una foto: nunca la clave del archivo
const toJson = (photo: { _id: unknown; contentType: string; date: string; createdAt?: Date }) => ({
    _id: photo._id,
    contentType: photo.contentType,
    date: photo.date,
    createdAt: photo.createdAt
});

// Guarda una foto ya validada (JPG o PNG, sin datos escondidos). Primero el archivo: si el servidor
// de ficheros falla, no queda un registro que apunte a nada
export const addPhoto = async (userId: string, file: { buffer: Buffer; mimetype: string }) => {

    const _id = new mongoose.Types.ObjectId();
    const key = `progress-${userId}-${_id}.${file.mimetype === 'image/png' ? 'png' : 'jpg'}`;

    await StorageService.uploadPrivate(key, file.buffer, file.mimetype);

    try {
        const photo = await ProgressPhoto.create({ _id, owner: userId, key, contentType: file.mimetype, date: new Date().toISOString().slice(0, 10) });

        return toJson(photo);
    } catch (error) {

        // Sin registro el archivo no lo veria nadie: se borra
        await StorageService.deletePrivate(key);

        throw error;
    }
};

// Mis fotos, de la mas reciente a la mas antigua. Si no hay ninguna, la lista va vacia
export const listPhotos = async (userId: string) => {

    const photos = await ProgressPhoto.find({ owner: userId }).sort({ createdAt: -1, _id: -1 }).lean();

    return photos.map(toJson);
};

// La imagen de una foto mia. Si es de otra persona o no existe, 404
export const readPhoto = async (userId: string, photoId: string) => {

    const photo = await ProgressPhoto.findOne({ _id: photoId, owner: userId }).select('+key');

    if (!photo) {
        throw notFound();
    }

    return { body: await StorageService.readPrivate(photo.key), contentType: photo.contentType };
};

// Borra una foto mia: el registro y su archivo del bucket privado. Si es de otra persona o no existe, 404
export const removePhoto = async (userId: string, photoId: string) => {

    const photo = await ProgressPhoto.findOne({ _id: photoId, owner: userId }).select('+key');

    if (!photo) {
        throw notFound();
    }

    // Primero el archivo: si el servidor de ficheros falla, la foto sigue en la lista y se puede reintentar
    await StorageService.deletePrivate(photo.key);
    await ProgressPhoto.deleteOne({ _id: photo._id, owner: userId });
};

// Borra todas las fotos de un usuario, los registros y sus archivos (al borrar la cuenta).
// Si algun archivo falla se apunta en el registro y se sigue: la cuenta se borra igual
export const deleteAllPhotos = async (userId: string) => {

    const photos = await ProgressPhoto.find({ owner: userId }).select('+key');

    for (const photo of photos) {

        try {
            await StorageService.deletePrivate(photo.key);
        } catch (error) {
            Logging.error(`No se pudo borrar una foto de progreso de ${config.storage.privateBucket} de la cuenta ${userId}: ${error}`);
        }
    }

    await ProgressPhoto.deleteMany({ owner: userId });
};

export default { addPhoto, listPhotos, readPhoto, removePhoto, deleteAllPhotos };
