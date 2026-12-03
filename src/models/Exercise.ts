import mongoose, { Document, Schema } from 'mongoose';

// Categorias que puede tener un ejercicio.
export const EXERCISE_CATEGORIES = ['CHEST', 'BACK', 'LEGS', 'SHOULDERS', 'ARMS', 'CORE', 'CARDIO'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

// Que puede ser el archivo del ejercicio: una imagen fija o un GIF animado.
// Es solo la etiqueta que enseñan los clientes: el archivo se sirve igual.
export const MEDIA_TYPES = ['IMAGE', 'GIF'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

// Definimos los datos que puede tener un ejercicio.
export interface IExercise {

    name: string;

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

    deletedAt?: Date;

}

// Esta interfaz junta los datos del ejercicio con las propiedades de un documento de MongoDB
export interface IExerciseModel extends IExercise, Document {}

// Definimos el esquema que van a seguir los ejercicios en la base de datos
const ExerciseSchema: Schema = new Schema(

    {
        // El nombre es obligatorio y quitamos los espacios del principio y del final
        name: { type: String, required: true, trim: true },

        // La categoria es obligatoria y solo puede ser una de las definidas arriba
        category: { type: String, enum: EXERCISE_CATEGORIES, required: true },

        // MET del ejercicio (entre 1 y 15), opcional
        met: { type: Number, min: 1, max: 15 },

        // La direccion de la foto o el GIF. Por defecto null: un ejercicio sin imagen
        mediaUrl: { type: String, default: null },

        // Que es el archivo: una imagen fija o un GIF animado
        mediaType: { type: String, enum: MEDIA_TYPES, default: null },

        isDeleted: { type: Boolean, default: false },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false

    }

);

// Indice unico parcial del nombre: solo tiene que ser unico entre los ejercicios no borrados.
// Asi un ejercicio borrado logicamente libera su nombre para que otro ejercicio nuevo lo pueda usar.
// Es importante definirlo con schema.index(): Mongoose ignora partialFilterExpression
// cuando se pone como opcion del campo.
ExerciseSchema.index({ name: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

// Creamos y exportamos el modelo Exercise a partir del esquema
export default mongoose.model<IExerciseModel>('Exercise', ExerciseSchema);
