import mongoose, { Document, Schema } from 'mongoose';
import { MUSCLE_SUBPART_IDS } from '../data/muscles';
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

    // Subparte muscular opcional sobre la que se anotó esta serie (id del catálogo de músculos)
    muscleSubpart?: string;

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

// Una cancion que sono durante el entrenamiento (de la app de musica conectada)
export interface ISessionTrack {

    title: string;

    artist: string;

    playedAt: Date;

}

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

// Ubicacion real del entrenamiento, lista para dibujarla en un mapa
export interface ISessionCoordinates {

    // Entre -90 y 90
    latitude: number;

    // Entre -180 y 180
    longitude: number;

    // Direccion real opcional
    address?: string;

    // Id de lugar opcional (el del servicio de mapas)
    placeId?: string;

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

    // Donde se entreno (gimnasio, parque de calistenia, calle, ruta de running...). Opcional
    location?: string;

    // Ubicacion real (coordenadas) del sitio donde se entreno. Opcional: los antiguos no la tienen
    coordinates?: ISessionCoordinates;

    // Los grupos que le dolian al terminar. Solo salen los que tienen molestia: sin molestias va vacio
    soreness: ISoreness[];

    // Codigo del enlace publico del entrenamiento. Solo existe mientras el usuario lo comparte
    shareToken?: string;

    // Hasta 5 fotos. Los entrenamientos antiguos se leen con la lista vacia
    photos: ISessionPhoto[];

    // Canciones que sonaron durante el entrenamiento. Los antiguos se leen con la lista vacia.
    // Se guardan al pedirlas con POST /users/me/sessions/:sessionId/music
    tracks: ISessionTrack[];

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

        // Donde se entreno: texto libre opcional sin limitarse a gimnasios
        location: { type: String, trim: true, maxlength: 120 },

        // Ubicacion real opcional, sin valor por defecto. _id: false porque no necesita id propio
        coordinates: {
            type: new Schema(
                {
                    latitude: { type: Number, required: true, min: -90, max: 90 },
                    longitude: { type: Number, required: true, min: -180, max: 180 },
                    address: { type: String, trim: true, maxlength: 200 },
                    placeId: { type: String, trim: true, maxlength: 120 }
                },
                { _id: false }
            ),
            default: undefined
        },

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

        // Canciones del entrenamiento. _id: false porque no necesitan id propio
        tracks: [
            {
                _id: false,
                title: { type: String, required: true },
                artist: { type: String, required: true, trim: true },
                playedAt: { type: Date, required: true }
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
                        rpe: { type: Number, min: 1, max: 10, validate: Number.isInteger },
                        note: { type: String, trim: true, maxlength: 200 },
                        type: { type: String, enum: SET_TYPES, default: 'NORMAL' },
                        muscleSubpart: { type: String, enum: MUSCLE_SUBPART_IDS }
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

// Creamos y exportamos el modelo WorkoutSession a partir del esquema
export default mongoose.model<IWorkoutSessionModel>('WorkoutSession', WorkoutSessionSchema);