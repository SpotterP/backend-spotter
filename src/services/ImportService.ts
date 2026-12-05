import mongoose from 'mongoose';
import Exercise from '../models/Exercise';
import Workout, { DayOfWeek } from '../models/Workout';
import { assertUserExists } from '../utils/references';

// Una rutina tal y como llega en el archivo que dio GET /users/me/export. Solo se leen estos campos:
// el id, el dueño y el resto de lo que traiga el archivo se ignoran.
export interface ImportedRoutine {
    name: string;
    description?: string;
    days?: DayOfWeek[];
    exercises?: { exercise: string; sets: number; reps: number }[];
}

export interface ImportFile {
    routines: ImportedRoutine[];
}

// Lo que se devuelve al terminar: cuantas cosas nuevas se han guardado de cada tipo
export interface ImportResult {
    routines: number;
    sessions: number;
    bodyWeights: number;
}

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
    const exerciseIds = [...new Set(file.routines.flatMap((routine) => (routine.exercises ?? []).map((item) => item.exercise)))];

    if (exerciseIds.length > 0) {

        const found = await Exercise.countDocuments({ _id: { $in: exerciseIds } });

        if (found !== exerciseIds.length) {
            throw unprocessable('El archivo trae un ejercicio que no existe');
        }
    }

    // Los nombres que ya tiene, para no chocar con ellos (el indice unico del nombre es por usuario)
    const taken = new Set((await Workout.find({ owner, isDeleted: false }).select('name')).map((routine) => routine.name));

    let routines = 0;

    for (const routine of file.routines) {

        // Sin espacios en los extremos, como los guarda Mongoose: si no, "Pierna " no chocaria con "Pierna"
        // aqui y el indice unico lo rechazaria despues, con parte del archivo ya guardada
        const name = freeName(routine.name.trim(), taken);

        taken.add(name);

        await Workout.create({
            owner,
            name,
            description: routine.description,
            days: routine.days ?? [],
            exercises: (routine.exercises ?? []).map((item) => ({ exercise: item.exercise, sets: item.sets, reps: item.reps }))
        });

        routines++;
    }

    return { routines, sessions: 0, bodyWeights: 0 };

};

export default { importMyData };
