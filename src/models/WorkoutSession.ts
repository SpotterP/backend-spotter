import mongoose, { Document, Schema } from 'mongoose';
import { EXERCISE_CATEGORIES, ExerciseCategory } from './Exercise';

// Tipos de serie: normal (por defecto), calentamiento, al fallo y dropset
export const SET_TYPES = ['NORMAL', 'WARMUP', 'FAILURE', 'DROPSET'] as const;

export type SetType = (typeof SET_TYPES)[number];

// Una serie que ha hecho el usuario: cuantas repeticiones y con cuanto peso (en kg)
export interface ISessionSet {

    reps: number;

    weight: number;

    // RPE opcional (1-10): el esfuerzo que sintió la persona en esta serie
    rpe?: number;

    // Nota de texto opcional de esta serie; no se guarda audio
    note?: string;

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

    // Opcional: la altura a la que se dejo la maquina de este ejercicio (el numero que marca la maquina,
    // sin unidad, porque cada una tiene la suya). Los entrenamientos antiguos no la tienen
    height?: number;

}

// Una molestia muscular: el grupo (una categoria de ejercicio) y cuanto duele, de 1 (poco) a 5 (mucho)
export interface ISoreness {

    category: ExerciseCategory;

    level: number;

}

// Quien puede ver una foto: solo su dueño (por defecto) o tambien sus amigas
export const PHOTO_VISIBILITIES = ['ONLY_ME', 'FRIENDS'] as const;

export type PhotoVisibility = (typeof PHOTO_VISIBILITIES)[number];

export const MAX_SESSION_PHOTOS = 5;

// Una foto del entrenamiento. El archivo esta en el servidor de ficheros, con el nombre `key`
export interface ISessionPhoto {

    _id: mongoose.Types.ObjectId;

    key: string;

    contentType: string;

    visibility: PhotoVisibility;

    createdAt: Date;

}

// El nombre del archivo es cosa del servidor: nunca sale en las respuestas
const hideKey = (_doc: unknown, ret: Record<string, unknown>) => {
    delete ret.key;
    return ret;
};

const PhotoSchema = new Schema(
    {
        key: { type: String, required: true },
        contentType: { type: String, required: true },
        visibility: { type: String, enum: PHOTO_VISIBILITIES, default: 'ONLY_ME' },
        createdAt: { type: Date, default: Date.now }
    },
    { toJSON: { transform: hideKey }, toObject: { transform: hideKey } }
);

// Estado de la sincronizacion de un entrenamiento con Strava:
// 'not_applicable' si se guardo sin Strava conectado: nunca se manda, tampoco al conectar despues
// 'pending' si se guardo con Strava conectado y aun no se ha mandado (o fallo y se reintenta)
// 'syncing' mientras una peticion lo esta mandando (lo reclama en exclusiva)
// 'synced' si la actividad de Strava esta creada
export const STRAVA_SYNC_STATUSES = ['not_applicable', 'pending', 'syncing', 'synced'] as const;

export type StravaSyncStatus = (typeof STRAVA_SYNC_STATUSES)[number];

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

    // Hasta 5 fotos. Los entrenamientos antiguos se leen con la lista vacia
    photos: ISessionPhoto[];

    // Estado de la sincronizacion con Strava. Los entrenamientos anteriores a la integracion
    // no lo tienen y se leen como 'pending'
    stravaSyncStatus?: StravaSyncStatus;

    // Id de la actividad de Strava. Solo existe cuando la sincronizacion ha salido bien:
    // con ese id nunca se vuelve a mandar el mismo entrenamiento
    stravaActivityId?: string;

    // Cuando empezo el ultimo envio a Strava del que no sabemos el resultado
    stravaAttemptAt?: Date;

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

        photos: [PhotoSchema],

        // Sincronizacion con Strava (ver STRAVA_SYNC_STATUSES). Por defecto 'not_applicable': solo
        // pasa a 'pending' si el entrenamiento se guarda con Strava conectado (ver StravaService)
        stravaSyncStatus: { type: String, enum: STRAVA_SYNC_STATUSES, default: 'not_applicable' },

        // Id de la actividad de Strava que se creo para este entrenamiento. Solo existe si la
        // sincronizacion salio bien
        stravaActivityId: { type: String, trim: true },

        // Cuando empezo el ultimo envio sin confirmar. Si Strava lo rechaza, se quita. Es interno: no sale en la API
        stravaAttemptAt: { type: Date, select: false },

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
                        rpe: { type: Number, min: 1, max: 10, validate: Number.isInteger },
                        note: { type: String, trim: true, maxlength: 200 },
                        type: { type: String, enum: SET_TYPES, default: 'NORMAL' }
                    }
                ],
                supersetGroup: { type: Number, min: 1 },
                // La altura de la maquina es opcional. El rango bueno lo valida Joi; aqui solo se repite
                // para que la base tampoco acepte un numero imposible
                height: { type: Number, min: 0, max: 500 }
            }
        ]

    },

    {
        timestamps: true,

        versionKey: false

    }

);

// Los reintentos de la sincronizacion buscan los entrenamientos pendientes de un usuario
WorkoutSessionSchema.index({ user: 1, stravaSyncStatus: 1 });

// Creamos y exportamos el modelo WorkoutSession a partir del esquema
export default mongoose.model<IWorkoutSessionModel>('WorkoutSession', WorkoutSessionSchema);