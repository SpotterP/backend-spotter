import mongoose, { HydratedDocument } from 'mongoose';
import BodyMeasurement, { IBodyMeasurement, Measure } from '../models/BodyMeasurement';
import { assertUserExists } from '../utils/references';

// Las medidas que llegan en el cuerpo. La fecha es opcional y el dueño sale del token
export type NewBodyMeasurement = Partial<Record<Measure, number>> & { date?: string };

type BodyMeasurementDocument = HydratedDocument<IBodyMeasurement>;

// El dia de hoy en el mismo formato que guarda la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

// Guarda unas medidas del usuario. Joi ya ha comprobado que viene al menos una
export const createBodyMeasurement = async (data: NewBodyMeasurement, ownerId: string): Promise<BodyMeasurementDocument> => {

    // El dueño tiene que existir; si no, 404
    await assertUserExists(ownerId);

    return BodyMeasurement.create({
        ...data,
        owner: new mongoose.Types.ObjectId(ownerId),
        date: data.date ?? today()
    });

};

// Las medidas del usuario, de la mas reciente a la mas vieja. Si no tiene, la lista va vacia
export const listBodyMeasurements = (ownerId: string): Promise<BodyMeasurementDocument[]> =>
    BodyMeasurement.find({ owner: ownerId, isDeleted: false }).sort({ date: -1, createdAt: -1 });

// Borrado logico. Devuelve null si no existe, ya estaba borrado o es de otro usuario (404 en los tres casos)
export const softDeleteBodyMeasurement = (ownerId: string, bodyMeasurementId: string): Promise<BodyMeasurementDocument | null> =>
    BodyMeasurement.findOneAndUpdate(
        { _id: bodyMeasurementId, owner: ownerId, isDeleted: false },
        { isDeleted: true, deletedAt: new Date() },
        { new: true }
    );

export default { createBodyMeasurement, listBodyMeasurements, softDeleteBodyMeasurement };
