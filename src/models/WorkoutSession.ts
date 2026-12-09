import mongoose, { Document, Schema } from 'mongoose';
import { EXERCISE_CATEGORIES, ExerciseCategory } from './Exercise';

// Una serie que ha hecho el usuario: cuantas repeticiones y con cuanto peso (en kg)
export interface ISessionSet {

    reps: number;

    weight: number;

}

// Un ejercicio del entrenamiento con las series que se han hecho
export interface ISessionExercise {

    exercise: mongoose.Types.ObjectId;

    sets: ISessionSet[];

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

    // Codigo del enlace publico del entrenamiento. Solo existe mientras el usuario lo comparte
    shareToken?: string;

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

        // Sin required: solo lo tienen los entrenamientos compartidos. select: false para que no salga en
        // las lecturas normales, ni en la exportacion. sparse porque la mayoria no lo tiene
        shareToken: { type: String, unique: true, sparse: true, select: false },

        // Cada ejercicio lleva sus series. _id: false porque no necesitan id propio
        exercises: [
            {
                _id: false,
                exercise: { type: Schema.Types.ObjectId, ref: 'Exercise', required: true },
                sets: [
                    {
                        _id: false,
                        reps: { type: Number, required: true, min: 1 },
                        weight: { type: Number, required: true, min: 0 }
                    }
                ]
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
