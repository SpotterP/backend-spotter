import mongoose, { HydratedDocument } from 'mongoose';
import Supplement, { ISupplement } from '../models/Supplement';
import { assertUserExists } from '../utils/references';

// Datos necesarios para apuntar un suplemento. El dueño no viene en el cuerpo:
// lo pone el controlador a partir del token.
export type NewSupplement = Pick<ISupplement, 'name'> & { dose?: string; reminderTime?: string; notes?: string };

// Datos que se pueden cambiar de un suplemento ya guardado
export type UpdateSupplementInput = NewSupplement;

// Tipo de un documento de suplemento ya cargado por Mongoose
type SupplementDocument = HydratedDocument<ISupplement>;

// Un campo de texto vacio (o con solo espacios) es lo mismo que no enviarlo: la app manda "" cuando deja
// un campo en blanco. Se limpia aqui porque el middleware de Joi valida pero no guarda lo que convierte,
// asi que al servicio llega el texto tal cual lo escribio el cliente
const blankAsAbsent = (value?: string) => (value === undefined || value.trim() === '' ? undefined : value);

// Funcion que se encarga de guardar un suplemento del usuario en la base de datos.
export const createSupplement = async (data: NewSupplement, ownerId: string): Promise<SupplementDocument> => {

    // El dueño tiene que existir; si no, 404
    await assertUserExists(ownerId);

    const supplement = new Supplement({
        owner: new mongoose.Types.ObjectId(ownerId),
        name: data.name,
        dose: blankAsAbsent(data.dose),
        reminderTime: blankAsAbsent(data.reminderTime),
        notes: blankAsAbsent(data.notes)
    });

    return supplement.save();

};

// Funcion que devuelve los suplementos del usuario por orden alfabetico.
// Solo los suyos y sin los borrados logicamente; si no tiene ninguno, la lista va vacia (no es un 404).
export const listSupplements = (ownerId: string): Promise<SupplementDocument[]> =>
    Supplement.find({ owner: ownerId, isDeleted: false }).sort({ name: 1, createdAt: 1 });

// Funcion que actualiza un suplemento del usuario. El nombre es obligatorio tambien al actualizar:
// la peticion reemplaza los datos del suplemento, igual que en el resto de la API, asi que lo que no
// se envia se borra (con $unset, porque mongoose ignora los undefined de un $set).
// Devuelve null si no existe, esta borrado o es de otro usuario (el controlador responde 404 en los tres casos).
export const updateSupplement = (ownerId: string, supplementId: string, data: UpdateSupplementInput): Promise<SupplementDocument | null> => {

    const update: Record<string, unknown> = { name: data.name };
    const remove: Record<string, ''> = {};

    for (const field of ['dose', 'reminderTime', 'notes'] as const) {

        const value = blankAsAbsent(data[field]);

        if (value === undefined) {
            remove[field] = '';
        } else {
            update[field] = value;
        }
    }

    if (Object.keys(remove).length > 0) {
        update.$unset = remove;
    }

    return Supplement.findOneAndUpdate(
        { _id: supplementId, owner: ownerId, isDeleted: false },
        update,
        { new: true, runValidators: true }
    );

};

// Borrado logico de un suplemento: el registro sigue en la base, marcado como borrado, para no perder
// el historial. Devuelve null si no existe, ya estaba borrado o es de otro usuario
// (el controlador responde 404 en los tres casos, para no confirmar que existe).
export const softDeleteSupplement = (ownerId: string, supplementId: string): Promise<SupplementDocument | null> =>
    Supplement.findOneAndUpdate(
        { _id: supplementId, owner: ownerId, isDeleted: false },
        { isDeleted: true, deletedAt: new Date() },
        { new: true }
    );

export default { createSupplement, listSupplements, updateSupplement, softDeleteSupplement };
