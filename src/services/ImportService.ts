import mongoose from 'mongoose';
import BodyMeasurement, { MEASURES, Measure } from '../models/BodyMeasurement';
import BodyWeight from '../models/BodyWeight';
import Exercise, { ExerciseCategory } from '../models/Exercise';
import User from '../models/User';
import Workout, { DayOfWeek } from '../models/Workout';
import WorkoutSession, { ISessionCoordinates, SetType } from '../models/WorkoutSession';
import { assertUserExists } from '../utils/references';
import { cleanCoordinates } from './SessionService';

// Una rutina tal y como llega en el archivo que dio GET /users/me/export. Solo se leen estos campos:
// el id, el dueño y el resto de lo que traiga el archivo se ignoran.
export interface ImportedRoutine {
    _id?: string;
    name: string;
    description?: string;
    days?: DayOfWeek[];
    exercises?: { exercise: string; sets: number; reps: number; supersetGroup?: number }[];
}

// Un entrenamiento del archivo: el ejercicio llega como id o como { _id, name } (asi lo da el export)
export interface ImportedSession {
    workout?: string;
    startedAt: string | Date;
    finishedAt: string | Date;
    note?: string;
    rating?: number;
    location?: string;
    coordinates?: ISessionCoordinates;
    soreness?: { category: ExerciseCategory; level: number }[];
    exercises?: { exercise: string | { _id: string }; sets?: { reps: number; weight: number; rpe?: number; note?: string; type?: SetType; muscleSubpart?: string }[]; supersetGroup?: number; height?: number }[];
}

export interface ImportedProfile {
    weeklyGoal?: number;
}

export interface ImportedBodyWeight {
    weightKg: number;
    date: string;
}

export type ImportedBodyMeasurement = Partial<Record<Measure, number>> & { date: string };

export interface ImportFile {
    profile?: ImportedProfile;
    routines: ImportedRoutine[];
    sessions?: ImportedSession[];
    bodyWeights?: ImportedBodyWeight[];
    bodyMeasurements?: ImportedBodyMeasurement[];
}

// Lo que se devuelve al terminar: cuantas cosas nuevas se han guardado de cada tipo
export interface ImportResult {
    routines: number;
    sessions: number;
    bodyWeights: number;
    bodyMeasurements: number;
}

// El id de un ejercicio del entrenamiento, venga como texto o como objeto con _id
const exerciseIdOf = (exercise: string | { _id: string }) => (typeof exercise === 'string' ? exercise : exercise._id);

const unprocessable = (message: string) => Object.assign(new Error(message), { status: 422 });

// Un nombre libre entre los que el usuario ya tiene: si "Pierna" esta cogido, "Pierna (2)", "Pierna (3)"...
const freeName = (name: string, taken: Set<string>) => {

    if (!taken.has(name)) {
        return name;
    }

    let copy = 2;

    while (taken.has(`${name} (${copy})`)) {
        copy++;
    }

    return `${name} (${copy})`;

};

// Guarda a nombre del usuario lo que trae el archivo. El dueño sale siempre del token, nunca del archivo.
// Primero se comprueba todo y solo despues se guarda, para que un archivo que no vale no importe nada.
export const importMyData = async (file: ImportFile, userId: string): Promise<ImportResult> => {

    await assertUserExists(userId);

    const owner = new mongoose.Types.ObjectId(userId);

    // Todos los ejercicios que nombra el archivo tienen que existir en el catalogo
    const sessions = file.sessions ?? [];
    const bodyWeights = file.bodyWeights ?? [];

    const exerciseIds = [
        ...new Set([
            ...file.routines.flatMap((routine) => (routine.exercises ?? []).map((item) => item.exercise)),
            ...sessions.flatMap((session) => (session.exercises ?? []).map((item) => exerciseIdOf(item.exercise)))
        ])
    ];

    if (exerciseIds.length > 0) {

        const found = await Exercise.countDocuments({ _id: { $in: exerciseIds } });

        if (found !== exerciseIds.length) {
            throw unprocessable('El archivo trae un ejercicio que no existe');
        }
    }

    // El objetivo semanal del archivo pasa al perfil. Lo demas del perfil no se importa
    if (file.profile?.weeklyGoal) {
        await User.updateOne({ _id: owner }, { weeklyGoal: file.profile.weeklyGoal });
    }

    // Los nombres que ya tiene, para no chocar con ellos (el indice unico del nombre es por usuario)
    const taken = new Set((await Workout.find({ owner, isDeleted: false }).select('name')).map((routine) => routine.name));

    let routines = 0;

    // El id que tenia cada rutina en el archivo y el de la rutina nueva, para ligar los entrenamientos a ella
    const newRoutineIds = new Map<string, mongoose.Types.ObjectId>();

    for (const routine of file.routines) {

        // Sin espacios en los extremos, como los guarda Mongoose: si no, "Pierna " no chocaria con "Pierna"
        // aqui y el indice unico lo rechazaria despues, con parte del archivo ya guardada
        const name = freeName(routine.name.trim(), taken);

        taken.add(name);

        const created = await Workout.create({
            owner,
            name,
            description: routine.description,
            days: routine.days ?? [],
            exercises: (routine.exercises ?? []).map((item) => ({ exercise: item.exercise, sets: item.sets, reps: item.reps, supersetGroup: item.supersetGroup }))
        });

        if (routine._id) {
            newRoutineIds.set(String(routine._id), created._id as mongoose.Types.ObjectId);
        }

        routines++;
    }

    // Un entrenamiento ya guardado es el que empezo y acabo en las mismas fechas: no se repite
    let importedSessions = 0;

    for (const session of sessions) {

        const startedAt = new Date(session.startedAt);
        const finishedAt = new Date(session.finishedAt);

        if (await WorkoutSession.exists({ user: owner, startedAt, finishedAt })) {
            continue;
        }

        await WorkoutSession.create({
            user: owner,
            workout: session.workout ? newRoutineIds.get(String(session.workout)) : undefined,
            startedAt,
            finishedAt,
            note: session.note,
            rating: session.rating,
            location: session.location?.trim() || undefined,
            coordinates: cleanCoordinates(session.coordinates),
            soreness: session.soreness ?? [],
            exercises: (session.exercises ?? []).map((item) => ({
                exercise: exerciseIdOf(item.exercise),
                sets: (item.sets ?? []).map((set) => ({ reps: set.reps, weight: set.weight, rpe: set.rpe, note: set.note, type: set.type, muscleSubpart: set.muscleSubpart })),
                supersetGroup: item.supersetGroup,
                // La altura de la maquina viaja en el archivo del export: si se importa el archivo, se queda
                height: item.height
            }))
        });

        importedSessions++;
    }

    // Un peso ya guardado es el del mismo dia con los mismos kilos: no se repite
    let importedWeights = 0;

    for (const bodyWeight of bodyWeights) {

        if (await BodyWeight.exists({ owner, date: bodyWeight.date, weightKg: bodyWeight.weightKg, isDeleted: false })) {
            continue;
        }

        await BodyWeight.create({ owner, weightKg: bodyWeight.weightKg, date: bodyWeight.date });

        importedWeights++;
    }

    // Unas medidas ya guardadas son las del mismo dia con los mismos centimetros: no se repiten
    let importedMeasurements = 0;

    for (const measurement of file.bodyMeasurements ?? []) {

        // Solo las medidas y el dia: el id y el dueño del archivo se ignoran. null busca "no la tiene"
        const values = Object.fromEntries(MEASURES.map((name) => [name, measurement[name] ?? null]));

        if (await BodyMeasurement.exists({ owner, date: measurement.date, isDeleted: false, ...values })) {
            continue;
        }

        const filled = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));

        await BodyMeasurement.create({ owner, date: measurement.date, ...filled });

        importedMeasurements++;
    }

    return { routines, sessions: importedSessions, bodyWeights: importedWeights, bodyMeasurements: importedMeasurements };

};

export default { importMyData };
