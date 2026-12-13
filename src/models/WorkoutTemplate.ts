import mongoose, { Document, Schema } from 'mongoose';

import { IWorkoutExercise } from './Workout';

// Una plantilla de rutina: una rutina ya hecha (full body, empuje...) que cualquier usuario puede copiar
// a sus rutinas. No tiene dueño ni dias: al copiarla se crea una rutina normal, del usuario, que es suya
// y la puede cambiar sin tocar la plantilla.
export interface IWorkoutTemplate {

    name: string;

    description?: string;

    // Ejercicios con sus series y repeticiones. El orden del array es el orden de la rutina
    exercises: IWorkoutExercise[];

    // Igual que en el resto de modelos: el borrado es logico
    isDeleted: boolean;

    deletedAt?: Date;

}

export interface IWorkoutTemplateModel extends IWorkoutTemplate, Document {}

const WorkoutTemplateSchema: Schema = new Schema(

    {
        name: { type: String, required: true, trim: true },

        description: { type: String, trim: true },

        exercises: [
            {
                _id: false,
                exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true },
                sets: { type: Number, required: true, min: 1 },
                reps: { type: Number, required: true, min: 1 }
            }
        ],

        isDeleted: { type: Boolean, default: false },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false

    }

);

// El nombre de una plantilla no se repite entre las que no estan borradas
WorkoutTemplateSchema.index({ name: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

export default mongoose.model<IWorkoutTemplateModel>('WorkoutTemplate', WorkoutTemplateSchema);
