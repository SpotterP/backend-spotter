import mongoose from 'mongoose';
import HeartRate, { IHeartRate } from '../models/HeartRate';
import { assertUserExists } from '../utils/references';

// La fecha es opcional y el dueño no viene en el cuerpo: sale del token
export type NewHeartRate = Pick<IHeartRate, 'bpm'> & { date?: string };

// El dia de hoy (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

// Guarda una medicion del usuario
export const createHeartRate = async (data: NewHeartRate, ownerId: string) => {

    await assertUserExists(ownerId);

    return new HeartRate({
        owner: new mongoose.Types.ObjectId(ownerId),
        bpm: data.bpm,
        date: data.date ?? today()
    }).save();

};

// Sus mediciones, de la mas reciente a la mas antigua, sin las borradas
export const listHeartRates = (ownerId: string) =>
    HeartRate.find({ owner: ownerId, isDeleted: false }).sort({ date: -1, createdAt: -1 });

// Borrado logico. null si no existe, ya estaba borrada o es de otro usuario
export const softDeleteHeartRate = (ownerId: string, heartRateId: string) =>
    HeartRate.findOneAndUpdate(
        { _id: heartRateId, owner: ownerId, isDeleted: false },
        { isDeleted: true, deletedAt: new Date() },
        { new: true }
    );

export default { createHeartRate, listHeartRates, softDeleteHeartRate };
