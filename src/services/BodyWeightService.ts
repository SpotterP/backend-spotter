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

export default { createBodyWeight };
