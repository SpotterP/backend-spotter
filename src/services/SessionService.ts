import mongoose, { HydratedDocument } from 'mongoose';
import { ExerciseCategory } from '../models/Exercise';
import User from '../models/User';
import WorkoutSession, { IWorkoutSession } from '../models/WorkoutSession';
import { sessionCalories } from '../utils/calories';
import { buildPageInfo, getSkip } from '../utils/pagination';
import { assertExercisesExist, assertWorkoutOfUser } from '../utils/references';

// Un ejercicio del entrenamiento tal y como llega en el body: el id del ejercicio (texto) y sus series
export type SessionExerciseInput = { exercise: string; sets: { reps: number; weight: number }[] };

// Datos necesarios para guardar un entrenamiento. El usuario no viene en el body: es el del token
export type NewSession = {
    workout?: string;
    startedAt: Date;
    finishedAt: Date;
    exercises?: SessionExerciseInput[];
    // Molestias por grupo. Las de nivel 0 no se guardan
    soreness?: { category: ExerciseCategory; level: number }[];
};

// Tipo de un documento de entrenamiento ya cargado por Mongoose
type SessionDocument = HydratedDocument<IWorkoutSession>;

// Guarda un entrenamiento terminado del usuario. La app lo envia entero al finalizar.
export const createSession = async (data: NewSession, userId: string): Promise<SessionDocument> => {

    // La rutina (si la hay) tiene que ser del usuario, y los ejercicios tienen que existir; si no, 404
    if (data.workout) {
        await assertWorkoutOfUser(data.workout, userId);
    }
    await assertExercisesExist((data.exercises ?? []).map(({ exercise }) => exercise));

    const session = new WorkoutSession({
        ...data,
        user: new mongoose.Types.ObjectId(userId),
        // Solo se guardan los grupos que duelen (nivel mayor que 0)
        soreness: (data.soreness ?? []).filter(({ level }) => level > 0),
        // Convertimos los ids de los ejercicios (texto) a ObjectId
        exercises: (data.exercises ?? []).map(({ exercise, sets }) => ({ exercise: new mongoose.Types.ObjectId(exercise), sets }))
    });

    return session.save();

};

// Lista los entrenamientos del usuario, del mas reciente al mas antiguo, con paginacion
export const listSessions = async (userId: string, page: number, limit: number) => {

    const filter = { user: userId };

    const [sessions, total] = await Promise.all([
        WorkoutSession.find(filter).sort({ startedAt: -1, _id: -1 }).skip(getSkip(page, limit)).limit(limit).populate('exercises.exercise'),
        WorkoutSession.countDocuments(filter)
    ]);

    return { sessions, pagination: buildPageInfo(page, limit, total) };

};

// Busca un entrenamiento por su ID, pero solo si es del usuario.
// Si es de otro usuario devuelve null y el controlador responde 404.
export const getSessionById = (userId: string, sessionId: string): Promise<SessionDocument | null> => {

    return WorkoutSession.findOne({ _id: sessionId, user: userId }).populate('exercises.exercise');

};

// Historial de una rutina: los entrenamientos del usuario que se hicieron con esa rutina,
// del mas reciente al mas antiguo. Si la rutina no es suya (o no existe) lanza 404.
export const listWorkoutHistory = async (userId: string, workoutId: string) => {

    await assertWorkoutOfUser(workoutId, userId);

    return WorkoutSession.find({ user: userId, workout: workoutId }).sort({ startedAt: -1, _id: -1 }).populate('exercises.exercise');

};

// Anade a cada entrenamiento sus calorias estimadas (caloriesBurned), y a cada ejercicio las suyas,
// con el peso del usuario. Si el usuario no ha puesto su peso, todas son null.
export const withCalories = async (userId: string, sessions: SessionDocument[]) => {

    const user = await User.findById(userId).select('weightKg');

    return sessions.map((session) => {

        const kcal = sessionCalories(session as unknown as Parameters<typeof sessionCalories>[0], user?.weightKg);
        const json = session.toJSON();

        return {
            ...json,
            caloriesBurned: kcal.total,
            exercises: json.exercises.map((item, index) => ({ ...item, caloriesBurned: kcal.exercises[index] }))
        };

    });

};

// Marca en cada serie si es un record personal (isRecord). Una serie es record si es la de mas peso
// de ese ejercicio en el entrenamiento y supera la mejor marca de los entrenamientos anteriores
// (la primera vez que se hace un ejercicio cuenta como record). Se compara siempre con lo anterior
// a ese entrenamiento, asi un entrenamiento antiguo conserva su record al leerlo mas tarde.
// Recibe los entrenamientos ya en JSON (con o sin el ejercicio cargado).
export const withRecords = async <T extends { _id: unknown; exercises: { exercise: unknown; sets: { weight: number }[] }[] }>(userId: string, sessions: T[]): Promise<T[]> => {

    // Todos los entrenamientos del usuario, del mas antiguo al mas reciente
    const all = await WorkoutSession.find({ user: userId }).sort({ startedAt: 1, _id: 1 }).select('startedAt exercises.exercise exercises.sets.weight').lean();

    // Para cada entrenamiento, las series que son record: "posicion del ejercicio:posicion de la serie"
    const records = new Map<string, Set<string>>();
    const best = new Map<string, number>();

    for (const session of all) {

        const marks = new Set<string>();
        // La serie mas pesada de cada ejercicio en este entrenamiento (la primera si hay empate)
        const top = new Map<string, { weight: number; mark: string }>();

        session.exercises.forEach((item, i) => {

            const id = String(item.exercise);

            item.sets.forEach((set, j) => {

                const current = top.get(id);

                if (set.weight > 0 && (!current || set.weight > current.weight)) {
                    top.set(id, { weight: set.weight, mark: `${i}:${j}` });
                }

            });

        });

        for (const [id, { weight, mark }] of top) {

            if (weight > (best.get(id) ?? 0)) {
                marks.add(mark);
                best.set(id, weight);
            }

        }

        records.set(String(session._id), marks);

    }

    return sessions.map((session) => {

        const marks = records.get(String(session._id)) ?? new Set<string>();

        return {
            ...session,
            exercises: session.exercises.map((item, i) => ({
                ...item,
                sets: item.sets.map((set, j) => ({ ...set, isRecord: marks.has(`${i}:${j}`) }))
            }))
        };

    });

};

export default { createSession, listSessions, getSessionById, listWorkoutHistory, withCalories, withRecords };
