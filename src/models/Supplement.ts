import mongoose, { Document, Schema } from 'mongoose';

// Un suplemento que el usuario toma, con la hora a la que quiere que se le recuerde.
// Es una lista propia de cada persona: lo que toma Marta no lo ve nadie mas.
export interface ISupplement {

    // Usuario dueño del suplemento
    owner: mongoose.Types.ObjectId;

    // Nombre del suplemento (por ejemplo "Creatina")
    name: string;

    // Opcional: cuanto toma en cada toma ("5 g", "1 capsula")
    dose?: string;

    // Opcional: hora del recordatorio en formato HH:MM (24 h). Sin ella, el suplemento no recuerda nada
    reminderTime?: string;

    // Opcional: una nota libre (por ejemplo "en ayunas")
    notes?: string;

    // Marca si el suplemento esta borrado. Los borrados no se eliminan fisicamente de la base de datos
    isDeleted: boolean;

    deletedAt?: Date;

}

// Esta interfaz junta los datos del suplemento con las propiedades de un documento de MongoDB
export interface ISupplementModel extends ISupplement, Document {}

// Definimos el esquema que van a seguir los suplementos en la base de datos
const SupplementSchema: Schema = new Schema(

    {

        // El dueño es obligatorio y es una referencia al modelo User
        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        // El nombre es obligatorio y quitamos los espacios del principio y del final
        name: { type: String, required: true, trim: true, maxlength: 80 },

        // La dosis es opcional y es texto libre: "5 g" y "1 capsula" valen igual
        dose: { type: String, trim: true, maxlength: 80 },

        // La hora del recordatorio es opcional. El formato bueno lo valida Joi; aqui solo se repite
        reminderTime: { type: String, trim: true },

        notes: { type: String, trim: true, maxlength: 300 },

        isDeleted: { type: Boolean, default: false },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Los suplementos se piden siempre por usuario y por orden alfabetico
SupplementSchema.index({ owner: 1, name: 1 });

// Creamos y exportamos el modelo Supplement a partir del esquema
export default mongoose.model<ISupplementModel>('Supplement', SupplementSchema);
