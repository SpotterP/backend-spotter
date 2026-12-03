import mongoose, { HydratedDocument } from 'mongoose';
import BodyWeight, { IBodyWeight } from '../models/BodyWeight';
import { assertUserExists } from '../utils/references';

// Datos necesarios para apuntar un peso. La fecha es opcional y el dueño no viene en el cuerpo:
// lo pone el controlador a partir del token.
export type NewBodyWeight = Pick<IBodyWeight, 'weightKg'> & { date?: string };

// Tipo de un documento de peso ya cargado por Mongoose
type BodyWeightDocument = HydratedDocument<IBodyWeight>;

// El dia de hoy en el mismo formato que guarda la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

// Funcion que se encarga de guardar un peso del usuario en la base de datos.
// Si no manda fecha se usa la de hoy: el dia del pesaje lo elige la app con su fecha local.
export const createBodyWeight = async (data: NewBodyWeight, ownerId: string): Promise<BodyWeightDocument> => {

    // El dueño tiene que existir; si no, 404
    await assertUserExists(ownerId);

    const bodyWeight = new BodyWeight({
        owner: new mongoose.Types.ObjectId(ownerId),
        weightKg: data.weightKg,
        date: data.date ?? today()
    });

    return bodyWeight.save();

};

// Funcion que devuelve los pesos del usuario del mas reciente al mas viejo, listos para la grafica.
// Solo los suyos y sin los borrados logicamente; si no tiene ninguno, la lista va vacia (no es un 404).
export const listBodyWeights = (ownerId: string): Promise<BodyWeightDocument[]> =>
    BodyWeight.find({ owner: ownerId, isDeleted: false }).sort({ date: -1, createdAt: -1 });

// Borrado logico de un peso: el registro sigue en la base, marcado como borrado, para no perder
// el historial si hubo que deshacer. Devuelve null si no existe, ya estaba borrado o es de otro usuario
// (el controlador responde 404 en los tres casos, para no confirmar que existe).
export const softDeleteBodyWeight = (ownerId: string, bodyWeightId: string): Promise<BodyWeightDocument | null> =>
    BodyWeight.findOneAndUpdate(
        { _id: bodyWeightId, owner: ownerId, isDeleted: false },
        { isDeleted: true, deletedAt: new Date() },
        { new: true }
    );

export default { createBodyWeight, listBodyWeights, softDeleteBodyWeight };
