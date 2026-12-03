import mongoose, { Document, Schema } from 'mongoose';

// Un peso corporal que el usuario ha apuntado: cuantos kilos y que dia.
export interface IBodyWeight {

    // Usuario dueño del registro
    owner: mongoose.Types.ObjectId;

    // Peso en kg
    weightKg: number;

    // Dia del pesaje (AAAA-MM-DD). Lo manda la app con su fecha local, igual que las comidas:
    // un pesaje a las 23:30 cuenta para ese dia aunque en UTC ya sea el siguiente.
    date: string;

    // Marca si el registro esta borrado. Los registros borrados no se eliminan fisicamente de la base de datos
    isDeleted: boolean;

    deletedAt?: Date;

}

// Esta interfaz junta los datos del peso con las propiedades de un documento de MongoDB
export interface IBodyWeightModel extends IBodyWeight, Document {}

// Definimos el esquema que van a seguir los pesos en la base de datos
const BodyWeightSchema: Schema = new Schema(

    {

        // El dueño es obligatorio y es una referencia al modelo User
        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        // El peso es obligatorio. El rango bueno lo valida Joi (mayor que 0 y hasta 500 kg);
        // aqui solo se repite el maximo para que la base tampoco acepte un peso imposible
        weightKg: { type: Number, required: true, min: 0, max: 500 },

        date: { type: String, required: true },

        isDeleted: { type: Boolean, default: false },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Los pesos se piden siempre por usuario y del mas reciente al mas viejo
BodyWeightSchema.index({ owner: 1, date: -1 });

// Creamos y exportamos el modelo BodyWeight a partir del esquema
export default mongoose.model<IBodyWeightModel>('BodyWeight', BodyWeightSchema);
