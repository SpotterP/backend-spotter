import { HydratedDocument } from 'mongoose';

import Exercise from '../models/Exercise';
import Workout, { IWorkoutModel } from '../models/Workout';
import WorkoutTemplate, { IWorkoutTemplateModel } from '../models/WorkoutTemplate';
import { escapeRegex } from '../utils/pagination';

// Las plantillas con sus ejercicios completos (nombre y categoria), ordenadas por nombre.
// Los ejercicios que ya no estan en el catalogo (borrados logicamente) no salen en la lista.
export const listTemplates = async () => {

    const templates = await WorkoutTemplate.find({ isDeleted: false }).sort({ name: 1 }).populate('exercises.exercise');

    return templates.map((template) => {

        const json = template.toJSON() as unknown as { exercises: { exercise: { isDeleted?: boolean } | null }[] };

        json.exercises = json.exercises.filter((item) => item.exercise && !item.exercise.isDeleted);

        return json;

    });

};

// Busca un nombre que el usuario no tenga ya entre sus rutinas activas: el de la plantilla, o ese mismo con
// " (2)", " (3)"... al final. Asi copiar una plantilla dos veces (o con el nombre de una rutina suya) no da error de nombre repetido.
// skip salta ese numero de nombres libres: se usa si otra peticion a la vez se ha quedado con el primero
const freeName = async (ownerId: string, base: string, skip = 0): Promise<string> => {

    const existing = await Workout.find({ owner: ownerId, isDeleted: false, name: new RegExp(`^${escapeRegex(base)}( \\(\\d+\\))?$`) }).select('name').lean();

    const taken = new Set(existing.map((workout) => workout.name));

    let skipped = 0;

    for (let number = 1; ; number++) {

        const candidate = number === 1 ? base : `${base} (${number})`;

        if (taken.has(candidate)) continue;

        if (skipped === skip) return candidate;

        skipped++;

    }

};

// Copia una plantilla a las rutinas del usuario: crea una rutina nueva que es suya, con el mismo nombre
// (o con " (2)" si ya tiene una asi), la misma descripcion y los mismos ejercicios, series y repeticiones.
// No tiene dias: el usuario se los pone donde quiera. La copia es independiente: cambiarla no toca la plantilla.
// Los ejercicios que ya no estan en el catalogo se saltan. Devuelve null si la plantilla no existe o esta borrada.
export const copyTemplate = async (templateId: string, ownerId: string): Promise<HydratedDocument<IWorkoutModel> | null> => {

    const template: HydratedDocument<IWorkoutTemplateModel> | null = await WorkoutTemplate.findOne({ _id: templateId, isDeleted: false });

    if (!template) {

        return null;

    }

    const active = new Set(
        (await Exercise.find({ _id: { $in: template.exercises.map((item) => item.exercise) }, isDeleted: false }).select('_id').lean()).map((exercise) => String(exercise._id))
    );

    const exercises = template.exercises
        .filter((item) => active.has(String(item.exercise)))
        .map(({ exercise, sets, reps }) => ({ exercise, sets, reps }));

    // Dos copias a la vez podrian elegir el mismo nombre: el indice unico lo impide (error 11000) y se vuelve a intentar con el siguiente
    for (let attempt = 0; attempt < 5; attempt++) {

        const name = await freeName(ownerId, template.name, attempt);

        try {

            const workout = await new Workout({ owner: ownerId, name, description: template.description, days: [], exercises }).save();

            return workout.populate('exercises.exercise');

        } catch (error) {

            if ((error as { code?: number }).code !== 11000) {

                throw error;

            }

        }

    }

    throw Object.assign(new Error('No se ha podido elegir un nombre libre para la copia'), { status: 409 });

};

export default { listTemplates, copyTemplate };
