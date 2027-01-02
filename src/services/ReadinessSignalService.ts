import mongoose from 'mongoose';
import ReadinessSignal, { IReadinessSignal } from '../models/ReadinessSignal';
import { assertUserExists } from '../utils/references';

// Datos para guardar las señales de un dia. La fecha y la fuente son opcionales y el dueño no viene
// en el cuerpo: lo pone el controlador a partir del token.
export type NewReadinessSignal = Partial<Pick<IReadinessSignal, 'sleepHours' | 'hrvMs' | 'mood' | 'source'>> & { date?: string };

// Cuantos dias recientes devuelve la lista
const RECENT_DAYS = 30;

// El dia de hoy en el mismo formato que guarda la API (AAAA-MM-DD)
const today = () => new Date().toISOString().slice(0, 10);

// Guarda las señales de un dia. Si ya habia para ese dia, se actualizan solo los datos que llegan
// (sin crear otro registro). Devuelve el registro y si se ha creado ahora (201) o ya existia (200).
export const saveSignals = async (data: NewReadinessSignal, ownerId: string) => {

    // El dueño tiene que existir; si no, 404
    await assertUserExists(ownerId);

    const { date = today(), ...values } = data;
    const owner = new mongoose.Types.ObjectId(ownerId);

    const result = await ReadinessSignal.findOneAndUpdate(
        { owner, date },
        { $set: values, $setOnInsert: { owner, date } },
        { upsert: true, returnDocument: 'after', runValidators: true, includeResultMetadata: true }
    );

    return { signal: result.value!, created: !result.lastErrorObject?.updatedExisting };

};

// Las señales de los ultimos dias del usuario, de la mas reciente a la mas antigua.
// Solo las suyas; si no tiene ninguna la lista va vacia (no es un 404).
export const listRecentSignals = (ownerId: string) =>
    ReadinessSignal.find({ owner: ownerId }).sort({ date: -1 }).limit(RECENT_DAYS);

export default { saveSignals, listRecentSignals };
