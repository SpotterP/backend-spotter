import { Types } from 'mongoose';
import Exercise from '../models/Exercise';
import WorkoutSession, { isWorkingSet } from '../models/WorkoutSession';

// Los pesos (en kg) que dan un logro en cada ejercicio. Son los mismos para todos los ejercicios
export const MILESTONES = [25, 50, 75, 100, 125, 150, 200];

type ExerciseRef = { _id: string; name: string };

// Un logro conseguido: el peso del hito y el dia (del entrenamiento) en que se logro por primera vez
export type Unlocked = { weight: number; date: Date };

// Los logros de un ejercicio: el mejor peso, los hitos conseguidos y el siguiente que falta (null si ya los tiene todos)
export type ExerciseAchievements = { exercise: ExerciseRef; bestWeight: number; unlocked: Unlocked[]; next: number | null };

// Un logro recien conseguido al guardar un entrenamiento
export type NewAchievement = { exercise: ExerciseRef; weight: number };

// Los nombres de los ejercicios que existen en el catalogo (los borrados se saltan), por id
const loadExercises = async (ids: string[]): Promise<Map<string, ExerciseRef>> => {

    const exercises = await Exercise.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select('name').lean();

    return new Map(exercises.map((exercise) => [String(exercise._id), { _id: String(exercise._id), name: exercise.name }]));

};

// El mayor peso de cada ejercicio dentro de una lista de ejercicios de un entrenamiento
const bestByExercise = (items: { exercise: unknown; sets: { weight: number; type?: string }[] }[]): Map<string, number> => {

    const best = new Map<string, number>();

    for (const item of items) {
        if (!item.exercise) continue;
        const id = String(item.exercise);
        // Los calentamientos no dan logros
        const top = item.sets.filter(isWorkingSet).reduce((max, set) => Math.max(max, set.weight), 0);
        best.set(id, Math.max(best.get(id) ?? 0, top));
    }

    return best;

};

// Los logros del usuario, calculados con sus entrenamientos (no se guardan aparte).
// Solo salen los ejercicios que ha hecho, ordenados por nombre. El dia de un hito es el del primer entrenamiento que lo alcanzo.
export const listAchievements = async (userId: string): Promise<ExerciseAchievements[]> => {

    const sessions = await WorkoutSession.find({ user: userId })
        .sort({ startedAt: 1, _id: 1 })
        .select('startedAt exercises.exercise exercises.sets.weight exercises.sets.type')
        .lean();

    const best = new Map<string, number>();
    const unlocked = new Map<string, Unlocked[]>();

    for (const session of sessions) {
        for (const [id, top] of bestByExercise(session.exercises)) {
            best.set(id, Math.max(best.get(id) ?? 0, top));

            const list = unlocked.get(id) ?? [];
            for (const weight of MILESTONES) {
                // Cada hito se apunta una sola vez: la primera vez que se alcanza
                if (top >= weight && !list.some((item) => item.weight === weight)) list.push({ weight, date: session.startedAt });
            }
            unlocked.set(id, list);
        }
    }

    const exercises = await loadExercises([...best.keys()]);

    return [...exercises.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((exercise) => ({
            exercise,
            bestWeight: best.get(exercise._id) ?? 0,
            unlocked: unlocked.get(exercise._id) ?? [],
            next: MILESTONES.find((weight) => weight > (best.get(exercise._id) ?? 0)) ?? null
        }));

};

// Los logros nuevos de un entrenamiento recien guardado: los hitos que alcanzan sus series y que el usuario
// no habia alcanzado en ninguno de sus otros entrenamientos. Si salta varios hitos de golpe, salen todos.
export const newAchievements = async (userId: string, session: { _id: Types.ObjectId; exercises: { exercise: unknown; sets: { weight: number; type?: string }[] }[] }): Promise<NewAchievement[]> => {

    const now = bestByExercise(session.exercises);
    if (now.size === 0) return [];

    const others = await WorkoutSession.find({ user: userId, _id: { $ne: session._id }, 'exercises.exercise': { $in: [...now.keys()] } })
        .select('exercises.exercise exercises.sets.weight exercises.sets.type')
        .lean();

    const before = new Map<string, number>();
    for (const other of others) {
        for (const [id, top] of bestByExercise(other.exercises)) before.set(id, Math.max(before.get(id) ?? 0, top));
    }

    const exercises = await loadExercises([...now.keys()]);
    const result: NewAchievement[] = [];

    for (const [id, top] of now) {
        const exercise = exercises.get(id);
        if (!exercise) continue;

        for (const weight of MILESTONES) {
            if (weight <= top && weight > (before.get(id) ?? 0)) result.push({ exercise, weight });
        }
    }

    return result;

};

export default { listAchievements, newAchievements };
