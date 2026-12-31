import { HydratedDocument } from 'mongoose';

import Exercise from '../models/Exercise';
import { IWorkout } from '../models/Workout';
import WorkoutTemplate, { IWorkoutTemplateModel } from '../models/WorkoutTemplate';
import { createWorkoutCopy } from './WorkoutService';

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

// Copia una plantilla a las rutinas del usuario: crea una rutina nueva que es suya, con el mismo nombre
// (o con " (2)" si ya tiene una asi), la misma descripcion y los mismos ejercicios, series y repeticiones.
// No tiene dias: el usuario se los pone donde quiera. La copia es independiente: cambiarla no toca la plantilla.
// Los ejercicios que ya no estan en el catalogo se saltan. Devuelve null si la plantilla no existe o esta borrada.
export const copyTemplate = async (templateId: string, ownerId: string): Promise<HydratedDocument<IWorkout> | null> => {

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

    return createWorkoutCopy(ownerId, { name: template.name, description: template.description, exercises });

};

export default { listTemplates, copyTemplate };
