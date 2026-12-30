import { randomBytes } from 'node:crypto';
import mongoose, { HydratedDocument } from 'mongoose';
import { ExerciseCategory } from '../models/Exercise';
import User from '../models/User';
import WorkoutSession, { isWorkingSet, IWorkoutSession, SetType } from '../models/WorkoutSession';
import { sessionCalories } from '../utils/calories';
import { buildPageInfo, getSkip } from '../utils/pagination';
import { assertExercisesExist, assertWorkoutOfUser } from '../utils/references';
import StravaService from './StravaService';

// Un ejercicio del entrenamiento tal y como llega en el body: el id del ejercicio (texto) y sus series
export type SessionExerciseInput = { exercise: string; sets: { reps: number; weight: number; rpe?: number; note?: string; type?: SetType }[]; supersetGroup?: number; height?: number };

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
// Con Strava conectado (tarjeta #173), se manda tambien como actividad de fuerza:
// si Strava falla o tarda, el entrenamiento se guarda igual y queda 'pending' para
// reintentarlo despues, sin duplicar nunca una actividad.
export const createSession = async (data: NewSession, userId: string): Promise<SessionDocument> => {

    // La rutina (si la hay) tiene que ser del usuario, y los ejercicios tienen que existir; si no, 404
    if (data.workout) {
        await assertWorkoutOfUser(data.workout, userId);
    }
    await assertExercisesExist((data.exercises ?? []).map(({ exercise }) => exercise), userId);

    const session = new WorkoutSession({
        ...data,
        user: new mongoose.Types.ObjectId(userId),
        // Solo nace 'pending' si Strava esta conectado ahora: lo guardado sin conexion nunca se manda
        stravaSyncStatus: await StravaService.initialSyncStatus(userId),
        // Solo se guardan los grupos que duelen (nivel mayor que 0)
        soreness: (data.soreness ?? []).filter(({ level }) => level > 0),
        // Convertimos los ids de los ejercicios (texto) a ObjectId. La altura de la maquina, si viene, viaja tal cual
        exercises: (data.exercises ?? []).map(({ exercise, sets, supersetGroup, height }) => ({ exercise: new mongoose.Types.ObjectId(exercise), sets, supersetGroup, height }))
    });

    const saved = await session.save();

    // Enviamos el entrenamiento a Strava: reintenta los pendientes anteriores y manda este.
    // Nunca lanza y tiene su tiempo maximo: si Strava falla o tarda, el entreno ya esta guardado
    await StravaService.retryPendingAndSync(userId, saved).catch(() => undefined);

    // Re-query para traer el estado de sincronizacion actualizado (synced/pending)
    return (await WorkoutSession.findById(saved._id)) ?? saved;

};

// Lista los entrenamientos del usuario, del mas reciente al mas antiguo, con paginacion
export const listSessions = async (userId: string, page: number, limit: number) => {

    const filter = { user: userId };

    const [sessions, total] = await Promise.all([
        WorkoutSession.find(filter).sort({ startedAt: -1, _id: -1 }).skip(getSkip(page, limit)).limit(limit).select('+shareToken').populate('exercises.exercise'),
        WorkoutSession.countDocuments(filter)
    ]);

    return { sessions, pagination: buildPageInfo(page, limit, total) };

};

// Los dias (AAAA-MM-DD, en UTC) de un mes en los que el usuario entreno, sin repetir y de menor a mayor.
// month es AAAA-MM. Un dia con varios entrenamientos sale una sola vez.
export const listTrainedDays = async (userId: string, month: string): Promise<string[]> => {

    const [year, monthNumber] = month.split('-').map(Number);
    const from = new Date(Date.UTC(year, monthNumber - 1, 1));
    const to = new Date(Date.UTC(year, monthNumber, 1));

    const sessions = await WorkoutSession.find({ user: userId, startedAt: { $gte: from, $lt: to } }).select('startedAt').lean();
    const days = new Set(sessions.map((session) => session.startedAt.toISOString().slice(0, 10)));

    return [...days].sort();

};

// Busca un entrenamiento por su ID, pero solo si es del usuario.
// Si es de otro usuario devuelve null y el controlador responde 404.
export const getSessionById = (userId: string, sessionId: string): Promise<SessionDocument | null> => {

    // +shareToken solo para saber si esta compartido: withCalories lo convierte en 'shared' y lo quita
    return WorkoutSession.findOne({ _id: sessionId, user: userId }).select('+shareToken').populate('exercises.exercise');

};

// Comparte un entrenamiento del usuario y devuelve su codigo (largo y aleatorio: 32 bytes en base64url).
// Si ya estaba compartido devuelve el mismo codigo. Si no es suyo o no existe devuelve null (el controlador responde 404).
export const shareSession = async (userId: string, sessionId: string): Promise<string | null> => {

    const session = await WorkoutSession.findOne({ _id: sessionId, user: userId }).select('+shareToken');

    if (!session) {
        return null;
    }

    if (!session.shareToken) {
        // La condicion evita que dos peticiones a la vez generen dos codigos distintos
        const token = randomBytes(32).toString('base64url');
        const updated = await WorkoutSession.findOneAndUpdate(
            { _id: sessionId, user: userId, shareToken: { $exists: false } },
            { $set: { shareToken: token } },
            { new: true }
        ).select('+shareToken');

        return updated?.shareToken ?? (await WorkoutSession.findById(sessionId).select('+shareToken'))?.shareToken ?? null;
    }

    return session.shareToken;

};

// Deja de compartir un entrenamiento del usuario. Devuelve false si no es suyo o no existe.
// Si no estaba compartido tambien vale: el resultado es el mismo.
export const unshareSession = async (userId: string, sessionId: string): Promise<boolean> => {

    const result = await WorkoutSession.updateOne({ _id: sessionId, user: userId }, { $unset: { shareToken: '' } });

    return result.matchedCount > 0;

};

// Un entrenamiento compartido, tal como lo ve quien abre el enlace. Devuelve null si el codigo no existe,
// si se dejo de compartir o si su dueño esta borrado (el controlador responde 404).
// Se construye campo a campo: solo sale lo que se quiere ensenar (nada del email ni del perfil, ni la nota).
export const getSharedSession = async (token: string) => {

    const session = await WorkoutSession.findOne({ shareToken: token })
        .select('+shareToken')
        .populate<{ user: { name: string; isDeleted: boolean } | null }>('user', 'name isDeleted')
        .populate<{ exercises: { exercise: { name: string; nameEn: string | null; nameCa: string | null; category: string; mediaUrl: string | null; mediaType: string | null } | null; sets: { reps: number; weight: number }[] }[] }>(
            'exercises.exercise',
            'name nameEn nameCa category mediaUrl mediaType'
        );

    if (!session || !session.user || session.user.isDeleted) {
        return null;
    }

    return {
        startedAt: session.startedAt,
        finishedAt: session.finishedAt,
        user: { name: session.user.name },
        exercises: session.exercises.map((item) => ({
            exercise: item.exercise,
            sets: item.sets.map((set) => ({ reps: set.reps, weight: set.weight }))
        }))
    };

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

    // El estado de sincronizacion con Strava se lee de la base, no del documento en memoria:
    // el reintento de otro guardado puede haber cambiado el estado despues de leer el entrenamiento
    const syncStates = await WorkoutSession.find({ user: userId }, { stravaSyncStatus: 1, stravaActivityId: 1 }).lean();
    const syncById = new Map(syncStates.map((item) => [String(item._id), item]));

    return sessions.map((session) => {

        const kcal = sessionCalories(session as unknown as Parameters<typeof sessionCalories>[0], user?.weightKg);
        const { shareToken, ...json } = session.toJSON() as typeof session & { shareToken?: string };
        const sync = syncById.get(String(session._id));

        return {
            ...json,
            // Si esta compartido, sin ensenar nunca el codigo
            shared: Boolean(shareToken),
            caloriesBurned: kcal.total,
            // Sincronizacion con Strava tal y como esta en la base
            stravaSyncStatus: sync?.stravaSyncStatus ?? json.stravaSyncStatus,
            stravaActivityId: sync?.stravaActivityId ?? json.stravaActivityId,
            exercises: json.exercises.map((item, index) => ({ ...item, caloriesBurned: kcal.exercises[index] }))
        };

    });

};

// Marca en cada serie si es un record personal (isRecord). Una serie es record si ninguna serie
// anterior de la misma persona, en ese ejercicio, tiene a la vez igual o mas peso e iguales o mas
// repeticiones: vale batir el peso o batir las repeticiones. La primera vez que se hace un ejercicio
// cuenta como record. En un mismo entrenamiento, una serie que otra del mismo ejercicio supera en peso
// y en repeticiones no es record (si son iguales, solo la primera). Se compara siempre con lo anterior
// a ese entrenamiento, asi un entrenamiento antiguo conserva su record al leerlo mas tarde.
// Las series de calentamiento nunca son record ni cuentan para batir a las siguientes.
// Recibe los entrenamientos ya en JSON (con o sin el ejercicio cargado).
export const withRecords = async <T extends { _id: unknown; exercises: { exercise: unknown; sets: { reps: number; weight: number; type?: string }[] }[] }>(userId: string, sessions: T[]): Promise<T[]> => {

    // Todos los entrenamientos del usuario, del mas antiguo al mas reciente
    const all = await WorkoutSession.find({ user: userId }).sort({ startedAt: 1, _id: 1 }).select('startedAt exercises.exercise exercises.sets.weight exercises.sets.reps exercises.sets.type').lean();

    type Point = { weight: number; reps: number };

    // Para cada entrenamiento, las series que son record: "posicion del ejercicio:posicion de la serie"
    const records = new Map<string, Set<string>>();
    // Las series que ya ha hecho antes, por ejercicio
    const before = new Map<string, Point[]>();

    // a supera o iguala a b en peso y en repeticiones
    const covers = (a: Point, b: Point) => a.weight >= b.weight && a.reps >= b.reps;

    for (const session of all) {

        const marks = new Set<string>();
        // Las series de cada ejercicio en este entrenamiento, con su posicion
        const today = new Map<string, (Point & { mark: string })[]>();

        session.exercises.forEach((item, i) => {

            const id = String(item.exercise);
            const list = today.get(id) ?? [];

            item.sets.forEach((set, j) => {

                if (set.reps > 0 && isWorkingSet(set)) {
                    list.push({ weight: set.weight, reps: set.reps, mark: `${i}:${j}` });
                }

            });

            today.set(id, list);

        });

        for (const [id, list] of today) {

            const previous = before.get(id) ?? [];

            // Candidatas: las que ninguna serie de los entrenamientos anteriores iguala o supera
            const candidates = list.filter((set) => !previous.some((old) => covers(old, set)));

            // De ellas, las que no supera otra serie de hoy (si son iguales, gana la primera)
            for (const set of candidates) {

                const beaten = candidates.some((other) => other !== set && covers(other, set) && (!covers(set, other) || candidates.indexOf(other) < candidates.indexOf(set)));

                if (!beaten) {
                    marks.add(set.mark);
                }

            }

            before.set(id, [...previous, ...list]);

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

export default { createSession, listSessions, listTrainedDays, getSessionById, shareSession, unshareSession, getSharedSession, listWorkoutHistory, withCalories, withRecords };
