import mongoose, { Document, Schema } from 'mongoose';

// Categorias que puede tener un ejercicio.
export const EXERCISE_CATEGORIES = ['CHEST', 'BACK', 'LEGS', 'SHOULDERS', 'ARMS', 'CORE', 'CARDIO'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

// Que puede ser el archivo del ejercicio: una imagen fija o un GIF animado.
// Es solo la etiqueta que enseñan los clientes: el archivo se sirve igual.
export const MEDIA_TYPES = ['IMAGE', 'GIF'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

// De donde viene el ejercicio: creado a mano (backoffice, seed) o traido por el importador del catalogo.
export const EXERCISE_SOURCES = ['manual', 'gymgifsdb'] as const;
export type ExerciseSource = (typeof EXERCISE_SOURCES)[number];

// Definimos los datos que puede tener un ejercicio.
export interface IExercise {

    // Nombre en español: es el nombre de siempre y no se puede repetir en el catalogo ni en la misma cuenta
    name: string;

    // Nombre en ingles. null si no se ha traducido
    nameEn: string | null;

    // Nombre en catalan. null si no se ha traducido: los clientes muestran entonces el español
    nameCa: string | null;

    // Origen del ejercicio: 'manual' o el catalogo del que lo trajo el importador
    source: ExerciseSource;

    // Identificador del ejercicio en el catalogo de origen (ej. 'biceps/barbell-curl'). null en los manuales.
    // El importador lo usa para actualizar el ejercicio sin duplicarlo.
    externalId: string | null;

    // Musculo y equipo que trae el catalogo. null si no se conocen.
    muscle: string | null;
    equipment: string | null;

    // Como se hace el ejercicio, paso a paso, en español y en ingles
    instructions: string[];
    instructionsEn: string[];

    // Los pasos en catalan: los traduce el importador (IA del backend) o los corrige a mano src/data/catalan-overrides.ts.
    // La API no los acepta. Vacio si no se han traducido
    instructionsCa: string[];

    // true cuando un ADMIN subio, cambio o quito la imagen a mano: el importador no la vuelve a tocar
    mediaCustom: boolean;

    category: ExerciseCategory;

    // Cuanto cuesta el ejercicio (MET): sirve para calcular las calorias. Opcional: sin el, se usa un valor medio.
    met?: number;

    // Direccion publica de la foto o el GIF del ejercicio. null si no tiene imagen.
    // El archivo no vive aqui: vive en el servidor de ficheros, y en el ejercicio solo se guarda la direccion.
    mediaUrl: string | null;

    // Etiqueta de lo que es el archivo: IMAGE o GIF. null si no tiene imagen.
    mediaType: MediaType | null;

    // Marca si el ejercicio esta borrado. Los ejercicios borrados no se eliminan fisicamente de la base de datos
    isDeleted: boolean;

    // null para catálogo compartido; ObjectId para un ejercicio privado
    owner?: mongoose.Types.ObjectId | null;

    deletedAt?: Date;

}

// Esta interfaz junta los datos del ejercicio con las propiedades de un documento de MongoDB
export interface IExerciseModel extends IExercise, Document {}

// Definimos el esquema que van a seguir los ejercicios en la base de datos
const ExerciseSchema: Schema = new Schema(

    {
        // El nombre es obligatorio y quitamos los espacios del principio y del final
        name: { type: String, required: true, trim: true },

        nameEn: { type: String, trim: true, default: null },

        nameCa: { type: String, trim: true, default: null },

        source: { type: String, enum: EXERCISE_SOURCES, default: 'manual' },

        externalId: { type: String, default: null },

        muscle: { type: String, default: null },

        equipment: { type: String, default: null },

        instructions: { type: [String], default: [] },

        instructionsEn: { type: [String], default: [] },

        instructionsCa: { type: [String], default: [] },

        mediaCustom: { type: Boolean, default: false },

        // La categoria es obligatoria y solo puede ser una de las definidas arriba
        category: { type: String, enum: EXERCISE_CATEGORIES, required: true },

        // MET del ejercicio (entre 1 y 15), opcional
        met: { type: Number, min: 1, max: 15 },

        // La direccion de la foto o el GIF. Por defecto null: un ejercicio sin imagen
        mediaUrl: { type: String, default: null },

        // Que es el archivo: una imagen fija o un GIF animado
        mediaType: { type: String, enum: MEDIA_TYPES, default: null },

        isDeleted: { type: Boolean, default: false },

        owner: { type: Schema.Types.ObjectId, ref: 'User', default: null },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false

    }

);

// Indice unico parcial del nombre y su dueño: el nombre no se repite en el catalogo (owner null) ni dentro
// de una misma cuenta, pero dos personas si pueden usar el mismo. Solo cuentan los ejercicios no borrados.
// Asi un ejercicio borrado logicamente libera su nombre para que otro ejercicio nuevo lo pueda usar.
// Es importante definirlo con schema.index(): Mongoose ignora partialFilterExpression
// cuando se pone como opcion del campo.
ExerciseSchema.index({ name: 1, owner: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

// Indice unico parcial del externalId: solo entre los activos que lo tienen (los manuales llevan null).
// Evita que el importador duplique un ejercicio del catalogo.
ExerciseSchema.index({ externalId: 1 }, { unique: true, partialFilterExpression: { isDeleted: false, externalId: { $type: 'string' } } });

// Creamos y exportamos el modelo Exercise a partir del esquema
export default mongoose.model<IExerciseModel>('Exercise', ExerciseSchema);
