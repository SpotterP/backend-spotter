import mongoose from 'mongoose';
import BodyMeasurement from '../models/BodyMeasurement';
import BodyWeight from '../models/BodyWeight';
import ReadinessSignal from '../models/ReadinessSignal';
import HeartRate from '../models/HeartRate';
import User from '../models/User';
import Workout from '../models/Workout';
import WorkoutSession from '../models/WorkoutSession';
import Supplement from '../models/Supplement';
import ProgressPhotoService from './ProgressPhotoService';

// Junta todo lo que la app sabe del usuario para que se lo pueda llevar en un archivo.
// Solo lo suyo: el dueño sale del token. Nunca la contraseña ni los tokens.
export const exportMyData = async (userId: string) => {

    const owner = new mongoose.Types.ObjectId(userId);

    const [profile, routines, sessions, bodyWeights, bodyMeasurements, progressPhotos, heartRates, readinessSignals, supplements] = await Promise.all([
        // El perfil, sin los campos que no son suyos: contraseña, versión de los tokens
        // y el hash de recuperación quedan fuera del archivo
        User.findById(owner).select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpires'),

        // Sus rutinas activas
        Workout.find({ owner, isDeleted: false }).sort({ name: 1 }),

        // Sus entrenamientos, con el nombre de cada ejercicio para que el archivo se entienda solo
        WorkoutSession.find({ user: owner }).sort({ startedAt: -1 }).populate('exercises.exercise', 'name'),

        // Sus pesos, del mas reciente al mas viejo
        BodyWeight.find({ owner, isDeleted: false }).sort({ date: -1 }),

        // Sus medidas, de la mas reciente a la mas vieja
        BodyMeasurement.find({ owner, isDeleted: false }).sort({ date: -1 }),

        // Sus fotos de progreso, de la mas reciente a la mas vieja: solo sus datos (id, dia, tipo y fecha),
        // sin la imagen ni la clave del archivo, igual que en la lista de GET /users/me/progress-photos
        ProgressPhotoService.listPhotos(userId),

        // Sus pulsaciones, de la mas reciente a la mas antigua
        HeartRate.find({ owner, isDeleted: false }).sort({ date: -1, createdAt: -1 }),

        // Sus señales de sueño, HRV y animo, de la mas reciente a la mas antigua
        ReadinessSignal.find({ owner }).sort({ date: -1 }),

        // Sus suplementos activos, por orden alfabetico
        Supplement.find({ owner, isDeleted: false }).sort({ name: 1 })
    ]);

    return { profile, routines, sessions, bodyWeights, bodyMeasurements, progressPhotos, heartRates, readinessSignals, supplements };

};

// Una celda del CSV: si el texto lleva coma, comillas o salto de linea va entre comillas dobles,
// y las comillas de dentro se duplican. Sin esto, un ejercicio como "Sentadilla, bulgara" partiria la fila
const csvCell = (value: string | number | undefined | null) => {

    const text = value === undefined || value === null ? '' : String(value);

    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

};

// Las series de un entrenamiento tal y como las necesita el CSV: el nombre del ejercicio ya cargado
// por el populate y las repeticiones y el peso de cada serie
type CsvExerciseBlock = { exercise?: { name?: string } | null; sets?: { reps: number; weight: number }[] };

// Los entrenamientos como CSV: una fila por serie, con la fecha del entrenamiento, el nombre del
// ejercicio, las repeticiones y el peso. La cabecera va en la primera fila para abrirlo en una hoja
// de calculo sin tocar nada.
export const sessionsToCsv = (sessions: { startedAt: Date; exercises?: unknown }[]) => {

    const rows = ['fecha,ejercicio,repeticiones,peso'];

    for (const session of sessions) {

        const date = new Date(session.startedAt).toISOString().slice(0, 10);

        for (const block of (session.exercises ?? []) as CsvExerciseBlock[]) {

            // El nombre sale del populate; si el ejercicio ya no existe, la celda va vacia y la serie no se pierde
            const name = block.exercise?.name ?? '';

            for (const set of block.sets ?? []) {

                rows.push([csvCell(date), csvCell(name), csvCell(set.reps), csvCell(set.weight)].join(','));
            }
        }
    }

    return rows.join('\n');

};

export default { exportMyData, sessionsToCsv };
