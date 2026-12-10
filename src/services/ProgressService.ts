import { Types } from 'mongoose';

import { EXERCISE_CATEGORIES } from '../models/Exercise';
import User from '../models/User';
import BodyWeight from '../models/BodyWeight';
import WorkoutSession, { isWorkingSet } from '../models/WorkoutSession';

// Resultado del progreso: lo que devuelve GET /users/me/progress
export type Progress = {
    totalSessions: number;
    trainedDays: string[];
    exercises: { exercise: { _id: string; name: string }; timesDone: number }[];
};

// Calcula el progreso del usuario a partir de sus entrenamientos.
// Solo se piden los entrenamientos del usuario (filtro por user), asi nunca se cuentan los de otros.
export const getProgress = async (userId: string): Promise<Progress> => {

    // Los ejercicios vienen completos (populate) para poder devolver su nombre
    const sessions = await WorkoutSession.find({ user: userId }).populate('exercises.exercise');

    // Dias entrenados: la fecha de cada entrenamiento sin la hora (AAAA-MM-DD).
    // Un Set no guarda repetidos, asi un dia con varios entrenamientos solo cuenta una vez.
    const days = new Set<string>();

    // Ejercicios hechos: por cada ejercicio, su nombre y en cuantos entrenamientos ha salido
    const counts = new Map<string, { exercise: { _id: string; name: string }; timesDone: number }>();

    for (const session of sessions) {

        days.add(session.startedAt.toISOString().slice(0, 10));

        for (const item of session.exercises) {

            // Los ejercicios borrados del catalogo (borrado logico) no se muestran
            const exercise = item.exercise as unknown as { _id: string; name: string; isDeleted: boolean } | null;
            if (!exercise || exercise.isDeleted) continue;

            const id = String(exercise._id);
            const entry = counts.get(id) ?? { exercise: { _id: id, name: exercise.name }, timesDone: 0 };
            entry.timesDone += 1;
            counts.set(id, entry);

        }

    }

    return {
        totalSessions: sessions.length,
        // Los dias van ordenados del mas antiguo al mas reciente
        trainedDays: [...days].sort(),
        // Los ejercicios van de los mas hechos a los menos
        exercises: [...counts.values()].sort((a, b) => b.timesDone - a.timesDone)
    };

};

// Una serie con su peso y repeticiones, y el dia del entrenamiento en que se hizo
type BestSet = { reps: number; weight: number; date: Date };

// Estadisticas de un ejercicio: lo que devuelve GET /users/me/progress/exercises/:exerciseId
export type ExerciseStats = {
    exercise: { _id: string; name: string; category: string };
    // El peso mas alto que ha levantado, 0 si no lo ha hecho nunca
    maxWeight: number;
    // La serie con mas peso (si hay empate, la de mas repeticiones y, si siguen empatadas, la mas antigua). null si no lo ha hecho nunca
    bestSet: BestSet | null;
    // Lo que se estima que levantaria a una repeticion (el mas alto de sus series), 0 si no se puede estimar
    estimatedOneRepMax: number;
    // Suma de repeticiones x peso de todas sus series
    totalVolume: number;
    totalSets: number;
    // En cuantos entrenamientos lo ha hecho
    sessions: number;
    // Un punto por entrenamiento, del mas antiguo al mas reciente
    points: { date: Date; sets: number; maxWeight: number; volume: number; estimatedOneRepMax: number }[];
};

// Quita el ruido de los decimales al sumar (por ejemplo 2.5 x 3 sumado muchas veces)
const round = (value: number) => Math.round(value * 100) / 100;

// 1RM estimado de una serie con la formula de Epley: peso x (1 + repeticiones / 30), con un decimal.
// Con una repeticion es el propio peso. Con mas de 12 la formula no es fiable y no se estima (0).
const oneRepMax = (set: { reps: number; weight: number }) => {
    if (set.reps > 12) return 0;
    if (set.reps === 1) return set.weight;
    return Math.round(set.weight * (1 + set.reps / 30) * 10) / 10;
};

const MUSCLE_RANKS = [
    { name: 'Principiante', minimum: 0 },
    { name: 'Bronce', minimum: 0.5 },
    { name: 'Plata', minimum: 0.75 },
    { name: 'Oro', minimum: 1 },
    { name: 'Platino', minimum: 1.5 },
    { name: 'Diamante', minimum: 2 }
];

export type MuscleRank = {
    category: string;
    status: 'ready' | 'missing_body_weight' | 'missing_valid_sets';
    bodyWeightKg: number | null;
    relativeStrength: number | null;
    rank: string | null;
    nextRank: { name: string; minimum: number } | null;
    exercises: { _id: string; name: string; estimatedOneRepMax: number; workingSets: number; relativeStrength: number }[];
};

// Calcula un índice sencillo de fuerza relativa. Los niveles son locales y no comparan
// a la persona con una población: solo describen el 1RM estimado frente a su propio peso.
export const getMuscleRanks = async (userId: string): Promise<{ bodyWeightKg: number | null; muscles: MuscleRank[] }> => {
    const [bodyWeight, sessions] = await Promise.all([
        BodyWeight.findOne({ owner: userId, isDeleted: false }).sort({ date: -1, createdAt: -1 }),
        WorkoutSession.find({ user: userId }).populate('exercises.exercise')
    ]);
    const weightKg = bodyWeight?.weightKg ?? null;
    const exerciseStats = new Map<string, { exercise: { _id: string; name: string; category: string }; estimatedOneRepMax: number; workingSets: number }>();

    for (const session of sessions) {
        for (const item of session.exercises) {
            const exercise = item.exercise as unknown as { _id: string; name: string; category: string; isDeleted: boolean } | null;
            if (!exercise || exercise.isDeleted) continue;
            const sets = item.sets.filter(isWorkingSet);
            const validSets = sets.filter((set) => set.reps <= 12 && set.weight > 0);
            if (validSets.length === 0) continue;
            const id = String(exercise._id);
            const stats = exerciseStats.get(id) ?? { exercise, estimatedOneRepMax: 0, workingSets: 0 };
            stats.estimatedOneRepMax = Math.max(stats.estimatedOneRepMax, ...validSets.map(oneRepMax));
            stats.workingSets += validSets.length;
            exerciseStats.set(id, stats);
        }
    }

    const muscles = EXERCISE_CATEGORIES.map((category): MuscleRank => {
        const exercises = [...exerciseStats.values()].filter((item) => item.exercise.category === category);
        if (weightKg === null) {
            return { category, status: 'missing_body_weight', bodyWeightKg: null, relativeStrength: null, rank: null, nextRank: null, exercises: [] };
        }
        if (exercises.length === 0) {
            return { category, status: 'missing_valid_sets', bodyWeightKg: weightKg, relativeStrength: null, rank: null, nextRank: null, exercises: [] };
        }
        const rankedExercises = exercises.map(({ exercise, estimatedOneRepMax, workingSets }) => ({
            _id: String(exercise._id), name: exercise.name, estimatedOneRepMax,
            workingSets, relativeStrength: estimatedOneRepMax / weightKg
        }));
        const totalSets = rankedExercises.reduce((sum, item) => sum + item.workingSets, 0);
        const relativeStrength = round(rankedExercises.reduce((sum, item) => sum + item.relativeStrength * item.workingSets, 0) / totalSets);
        const current = [...MUSCLE_RANKS].reverse().find((level) => relativeStrength >= level.minimum)!;
        const currentIndex = MUSCLE_RANKS.findIndex((level) => level.name === current.name);
        const next = MUSCLE_RANKS[currentIndex + 1];
        return { category, status: 'ready', bodyWeightKg: weightKg, relativeStrength, rank: current.name, nextRank: next ? { name: next.name, minimum: next.minimum } : null, exercises: rankedExercises };
    });

    return { bodyWeightKg: weightKg, muscles };
};

// Calcula las estadisticas de un ejercicio a partir de los entrenamientos del usuario.
// Solo se piden los entrenamientos del usuario que llevan ese ejercicio, asi nunca se cuentan los de otros.
// Un entrenamiento donde el ejercicio salio sin ninguna serie no cuenta: no se hizo nada.
export const getExerciseStats = async (userId: string, exercise: { _id: Types.ObjectId; name: string; category: string }): Promise<ExerciseStats> => {

    // Del mas antiguo al mas reciente; el _id desempata dos entrenamientos con la misma fecha
    const sessions = await WorkoutSession.find({ user: userId, 'exercises.exercise': exercise._id }).sort({ startedAt: 1, _id: 1 });

    const points: ExerciseStats['points'] = [];
    let bestSet: BestSet | null = null;
    let totalVolume = 0;
    let totalSets = 0;

    for (const session of sessions) {

        // Un mismo ejercicio puede salir mas de una vez en un entrenamiento: se juntan sus series
        const sets = session.exercises
            .filter((item) => String(item.exercise) === String(exercise._id))
            .flatMap((item) => item.sets)
            // El calentamiento no cuenta: ni peso maximo, ni volumen, ni mejor serie
            .filter(isWorkingSet);

        if (sets.length === 0) continue;

        const volume = sets.reduce((sum, set) => sum + set.reps * set.weight, 0);

        points.push({
            date: session.startedAt,
            sets: sets.length,
            maxWeight: Math.max(...sets.map((set) => set.weight)),
            volume: round(volume),
            estimatedOneRepMax: Math.max(...sets.map(oneRepMax))
        });

        totalVolume += volume;
        totalSets += sets.length;

        for (const set of sets) {

            // Mas peso gana; con el mismo peso, mas repeticiones. Con todo igual se queda la mas antigua
            if (!bestSet || set.weight > bestSet.weight || (set.weight === bestSet.weight && set.reps > bestSet.reps)) {
                bestSet = { reps: set.reps, weight: set.weight, date: session.startedAt };
            }

        }

    }

    return {
        exercise: { _id: String(exercise._id), name: exercise.name, category: exercise.category },
        maxWeight: bestSet?.weight ?? 0,
        bestSet,
        estimatedOneRepMax: Math.max(0, ...points.map((point) => point.estimatedOneRepMax)),
        totalVolume: round(totalVolume),
        totalSets,
        sessions: points.length,
        points
    };

};

// Un grupo muscular trabajado en un periodo: lo que devuelve GET /users/me/progress/muscles
export type MuscleGroup = {
    category: string;
    sets: number;
    volume: number;
    lastDate: Date;
    exercises: { _id: string; name: string; sets: number }[];
};

export type PeriodMuscles = {
    from: Date;
    to: Date;
    totalSessions: number;
    groups: MuscleGroup[];
};

// Agrupa por categoria (grupo muscular) lo que el usuario entreno entre from (incluido) y to (excluido).
// Solo se piden los entrenamientos del usuario, asi nunca se cuentan los de otros.
// Un grupo con varios ejercicios sale una sola vez, con las series sumadas.
export const getPeriodMuscles = async (userId: string, from: Date, to: Date): Promise<PeriodMuscles> => {

    const sessions = await WorkoutSession.find({ user: userId, startedAt: { $gte: from, $lt: to } })
        .sort({ startedAt: 1, _id: 1 })
        .populate('exercises.exercise');

    const groups = new Map<string, MuscleGroup>();

    for (const session of sessions) {

        for (const item of session.exercises) {

            // Los ejercicios borrados del catalogo no cuentan, ni los que salieron sin ninguna serie
            const exercise = item.exercise as unknown as { _id: string; name: string; category: string; isDeleted: boolean } | null;
            if (!exercise || exercise.isDeleted || item.sets.length === 0) continue;

            const group = groups.get(exercise.category) ?? { category: exercise.category, sets: 0, volume: 0, lastDate: session.startedAt, exercises: [] };

            group.sets += item.sets.length;
            group.volume += item.sets.filter(isWorkingSet).reduce((sum, set) => sum + set.reps * set.weight, 0);
            // Los entrenamientos van del mas antiguo al mas reciente: el ultimo manda
            group.lastDate = session.startedAt;

            const id = String(exercise._id);
            const entry = group.exercises.find((e) => e._id === id);
            if (entry) {
                entry.sets += item.sets.length;
            } else {
                group.exercises.push({ _id: id, name: exercise.name, sets: item.sets.length });
            }

            groups.set(exercise.category, group);

        }

    }

    return {
        from,
        to,
        totalSessions: sessions.length,
        // De los mas trabajados a los menos
        groups: [...groups.values()].map((g) => ({ ...g, volume: round(g.volume) })).sort((a, b) => b.sets - a.sets)
    };

};

// Resumen del progreso: lo que devuelve GET /users/me/progress/summary
export type ProgressSummary = {
    // Dias seguidos con al menos un entrenamiento (los clientes nuevos ensenan weeklyStreak)
    streak: number;
    // Semanas seguidas en las que ha cumplido su objetivo de entrenos
    weeklyStreak: number;
    // Entrenos de la semana en curso y el objetivo semanal del usuario
    weekSessions: number;
    weeklyGoal: number;
    // El mejor peso de cada ejercicio, con la fecha en que lo levanto
    records: { exercise: { _id: string; name: string }; weight: number; date: Date }[];
    // Lo levantado cada semana (lunes a domingo, en UTC), de la mas antigua a la mas reciente
    weeks: { weekStart: string; volume: number; durationMinutes: number; repetitions: number }[];
};

const DAY = 24 * 60 * 60 * 1000;

// El dia (AAAA-MM-DD, en UTC) del lunes de la semana de una fecha
const mondayOf = (date: Date) => {
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    // getUTCDay: 0 es domingo, asi que el domingo retrocede 6 dias y el resto (dia - 1)
    day.setTime(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
    return day.toISOString().slice(0, 10);
};

// Cuenta los dias seguidos con entrenamiento hasta hoy. Si hoy todavia no ha entrenado,
// la racha sigue viva si entreno ayer (se pierde cuando pasa un dia entero sin entrenar).
const countStreak = (trainedDays: Set<string>, today: Date) => {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    if (!trainedDays.has(day.toISOString().slice(0, 10))) day.setTime(day.getTime() - DAY);

    let streak = 0;
    while (trainedDays.has(day.toISOString().slice(0, 10))) {
        streak += 1;
        day.setTime(day.getTime() - DAY);
    }

    return streak;
};

// Cuenta las semanas seguidas (lunes a domingo) con al menos "goal" entrenamientos.
// La semana en curso cuenta si ya ha cumplido el objetivo, pero no rompe la racha mientras no acabe.
const countWeeklyStreak = (sessionsByWeek: Map<string, number>, goal: number, today: Date) => {

    const week = new Date(mondayOf(today));
    let streak = 0;

    if ((sessionsByWeek.get(week.toISOString().slice(0, 10)) ?? 0) >= goal) streak += 1;

    week.setTime(week.getTime() - 7 * DAY);

    while ((sessionsByWeek.get(week.toISOString().slice(0, 10)) ?? 0) >= goal) {
        streak += 1;
        week.setTime(week.getTime() - 7 * DAY);
    }

    return streak;

};

// Racha, records por ejercicio y volumen por semana del usuario.
// Solo se piden los entrenamientos del usuario, asi nunca se cuentan los de otros.
export const getSummary = async (userId: string, today: Date = new Date()): Promise<ProgressSummary> => {

    const sessions = await WorkoutSession.find({ user: userId }).sort({ startedAt: 1, _id: 1 }).populate('exercises.exercise');

    // El objetivo semanal del usuario (3 si no lo ha cambiado)
    const user = await User.findById(userId).select('weeklyGoal');
    const weeklyGoal = user?.weeklyGoal ?? 3;

    const days = new Set<string>();
    const weeks = new Map<string, { volume: number; durationMinutes: number; repetitions: number }>();
    // Cuantos entrenamientos ha hecho cada semana
    const sessionsByWeek = new Map<string, number>();
    const records = new Map<string, ProgressSummary['records'][number]>();

    for (const session of sessions) {

        days.add(session.startedAt.toISOString().slice(0, 10));

        const week = mondayOf(session.startedAt);
        sessionsByWeek.set(week, (sessionsByWeek.get(week) ?? 0) + 1);
        const totals = weeks.get(week) ?? { volume: 0, durationMinutes: 0, repetitions: 0 };
        totals.durationMinutes += Math.max(0, session.finishedAt.getTime() - session.startedAt.getTime()) / 60000;

        for (const item of session.exercises) {

            // El volumen cuenta todas las series, tambien las de ejercicios que luego se borraron del catalogo
            const working = item.sets.filter(isWorkingSet);
            totals.volume += working.reduce((sum, set) => sum + set.reps * set.weight, 0);
            totals.repetitions += working.reduce((sum, set) => sum + set.reps, 0);

            // Los ejercicios borrados del catalogo no salen en los records
            const exercise = item.exercise as unknown as { _id: string; name: string; isDeleted: boolean } | null;
            if (!exercise || exercise.isDeleted || working.length === 0) continue;

            const id = String(exercise._id);
            const weight = Math.max(...working.map((set) => set.weight));
            const record = records.get(id);

            // Los entrenamientos van del mas antiguo al mas reciente: con el mismo peso se queda el primero
            if (!record || weight > record.weight) {
                records.set(id, { exercise: { _id: id, name: exercise.name }, weight, date: session.startedAt });
            }

        }

        weeks.set(week, totals);

    }

    return {
        streak: countStreak(days, today),
        weeklyStreak: countWeeklyStreak(sessionsByWeek, weeklyGoal, today),
        weekSessions: sessionsByWeek.get(mondayOf(today)) ?? 0,
        weeklyGoal,
        // Del peso mas alto al mas bajo
        records: [...records.values()].sort((a, b) => b.weight - a.weight),
        weeks: sessions.length === 0 ? [] : (() => {
            const firstWeek = new Date(`${mondayOf(sessions[0].startedAt)}T00:00:00.000Z`);
            const lastSessionWeek = mondayOf(sessions[sessions.length - 1].startedAt);
            const lastWeek = mondayOf(today) > lastSessionWeek ? mondayOf(today) : lastSessionWeek;
            const completeWeeks: ProgressSummary['weeks'] = [];

            for (let week = firstWeek; week.toISOString().slice(0, 10) <= lastWeek; week = new Date(week.getTime() + 7 * DAY)) {
                const weekStart = week.toISOString().slice(0, 10);
                const totals = weeks.get(weekStart) ?? { volume: 0, durationMinutes: 0, repetitions: 0 };
                completeWeeks.push({
                    weekStart,
                    volume: round(totals.volume),
                    durationMinutes: Math.round(totals.durationMinutes * 10) / 10,
                    repetitions: totals.repetitions
                });
            }

            return completeWeeks;
        })()
    };

};

// Comparacion por musculo entre el usuario y una amiga: lo que devuelve GET /users/me/friends/:friendId/compare
export type MuscleComparison = {
    days: number;
    // Todos los musculos salen siempre, con 0 si esa persona no los ha entrenado
    muscles: { category: string; me: number; friend: number }[];
};

// Compara el volumen (repeticiones x peso) de cada musculo del usuario y de su amiga en los ultimos dias.
// Solo se devuelven totales por musculo: nunca los entrenamientos ni el peso de la amiga.
export const compareMuscles = async (userId: string, friendId: string, days: number): Promise<MuscleComparison> => {

    const to = new Date();
    const from = new Date(to.getTime() - days * DAY);

    // El "to" no se incluye, asi que se suma 1 ms para que cuente un entrenamiento de justo ahora
    const end = new Date(to.getTime() + 1);

    const mine = await getPeriodMuscles(userId, from, end);
    const theirs = await getPeriodMuscles(friendId, from, end);

    // El volumen de un musculo, o 0 si no lo ha entrenado
    const volumeOf = (period: PeriodMuscles, category: string) => period.groups.find((g) => g.category === category)?.volume ?? 0;

    return {
        days,
        muscles: EXERCISE_CATEGORIES.map((category) => ({
            category,
            me: volumeOf(mine, category),
            friend: volumeOf(theirs, category)
        }))
    };

};

export default { getProgress, getExerciseStats, getPeriodMuscles, getSummary, compareMuscles, getMuscleRanks };
