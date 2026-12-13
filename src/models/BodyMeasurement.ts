import mongoose, { Document, Schema } from 'mongoose';

// Las medidas que se pueden apuntar, todas en cm
export const MEASURES = ['chestCm', 'waistCm', 'hipsCm', 'armCm', 'thighCm'] as const;

export type Measure = (typeof MEASURES)[number];

// Unas medidas corporales que el usuario ha apuntado un dia. No hace falta rellenarlas todas
export interface IBodyMeasurement extends Partial<Record<Measure, number>> {

    // Usuario dueño del registro
    owner: mongoose.Types.ObjectId;

    // Dia de las medidas (AAAA-MM-DD), con la fecha local de quien las apunta, igual que el peso
    date: string;

    // Los registros borrados no se eliminan fisicamente de la base de datos
    isDeleted: boolean;

    deletedAt?: Date;

}

export interface IBodyMeasurementModel extends IBodyMeasurement, Document {}

// El rango lo valida Joi (de 10 a 300 cm); se repite aqui para que la base tampoco acepte otra cosa
const measure = { type: Number, min: 10, max: 300 };

const BodyMeasurementSchema: Schema = new Schema(

    {

        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        chestCm: measure,
        waistCm: measure,
        hipsCm: measure,
        armCm: measure,
        thighCm: measure,

        date: { type: String, required: true },

        isDeleted: { type: Boolean, default: false },

        deletedAt: { type: Date, default: null }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Se piden siempre por usuario y de la mas reciente a la mas vieja
BodyMeasurementSchema.index({ owner: 1, date: -1 });

export default mongoose.model<IBodyMeasurementModel>('BodyMeasurement', BodyMeasurementSchema);
