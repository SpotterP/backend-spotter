import mongoose, { Document, Schema } from 'mongoose';
import { EXERCISE_CATEGORIES, ExerciseCategory } from './Exercise';

// Tipos de serie: normal (por defecto), calentamiento, al fallo y dropset
export const SET_TYPES = ['NORMAL', 'WARMUP', 'FAILURE', 'DROPSET'] as const;

export type SetType = (typeof SET_TYPES)[number];

// Una serie que ha hecho el usuario: cuantas repeticiones y con cuanto peso (en kg)
export interface ISessionSet {

    reps: number;

    weight: number;

    // Los entrenamientos antiguos no lo tienen y se leen como normales
    type?: SetType;

}

// El calentamiento no cuenta para records, logros, volumen ni mejores pesos
export const isWorkingSet = (set: { type?: string }) => set.type !== 'WARMUP';

// Un ejercicio del entrenamiento con las series que se han hecho
export interface ISessionExercise {

    exercise: mongoose.Types.ObjectId;

    sets: ISessionSet[];

    // Opcional: los ejercicios con el mismo numero se hicieron en superserie
    supersetGroup?: number;

}

// Una molestia muscular: el grupo (una categoria de ejercicio) y cuanto duele, de 1 (poco) a 5 (mucho)
export interface ISoreness {

    category: ExerciseCategory;

    level: number;

}

// Definimos los datos que puede tener un entrenamiento realizado
export interface IWorkoutSession {

    // Usuario que ha hecho el entrenamiento
    user: mongoose.Types.ObjectId;

    // Rutina que se ha hecho. Es opcional: si el usuario empezo un entrenamiento vacio no hay rutina
    workout?: mongoose.Types.ObjectId;

    startedAt: Date;

    finishedAt: Date;

    exercises: ISessionExercise[];

    // Como se sintio el usuario al terminar: una nota y una valoracion de 1 a 5. Las dos son opcionales
    note?: string;

    rating?: number;

    // Los grupos que le dolian al terminar. Solo salen los que tienen molestia: sin molestias va vacio
    soreness: ISoreness[];

}

// Esta interfaz junta los datos del entrenamiento con las propiedades de un documento de MongoDB
export interface IWorkoutSessionModel extends IWorkoutSession, Document {}

// Definimos el esquema que van a seguir los entrenamientos en la base de datos
const WorkoutSessionSchema: Schema = new Schema(

    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        // Sin required: puede quedar vacio
        workout: { type: Schema.Types.ObjectId, ref: 'Workout' },

        startedAt: { type: Date, required: true },

        finishedAt: { type: Date, required: true },

        // Sin required: los entrenamientos antiguos no las tienen
        note: { type: String, trim: true, maxlength: 500 },

        rating: { type: Number, min: 1, max: 5 },

        // Los entrenamientos antiguos no lo tienen y se leen como una lista vacia. _id: false porque no necesita id propio
        soreness: [
            {
                _id: false,
                category: { type: String, enum: EXERCISE_CATEGORIES, required: true },
                level: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger }
            }
        ],

        // Cada ejercicio lleva sus series. _id: false porque no necesitan id propio
        exercises: [
            {
                _id: false,
                exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true },
                sets: [
                    {
                        _id: false,
                        reps: { type: Number, required: true, min: 1 },
                        weight: { type: Number, required: true, min: 0 },
                        type: { type: String, enum: SET_TYPES, default: 'NORMAL' }
                    }
                ],
                supersetGroup: { type: Number, min: 1 }
            }
        ]

    },

    {
        timestamps: true,

        versionKey: false

    }

);

// Creamos y exportamos el modelo WorkoutSession a partir del esquema
export default mongoose.model<IWorkoutSessionModel>('WorkoutSession', WorkoutSessionSchema);
