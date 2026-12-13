import mongoose, { Document, Schema } from 'mongoose';

// Valores que se aceptan, en pulsaciones por minuto
export const MIN_BPM = 30;
export const MAX_BPM = 220;

// Una medicion de pulsaciones del usuario: cuantas y que dia
export interface IHeartRate {

    // Usuario dueño del registro
    owner: mongoose.Types.ObjectId;

    // Pulsaciones por minuto
    bpm: number;

    // Dia de la medicion (AAAA-MM-DD), con la fecha local de quien mide
    date: string;

    // Borrado logico
    isDeleted: boolean;

    deletedAt?: Date;

}

export interface IHeartRateModel extends IHeartRate, Document {}

const HeartRateSchema: Schema = new Schema(
    {
        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        bpm: { type: Number, required: true, min: MIN_BPM, max: MAX_BPM },
        date: { type: String, required: true },
        isDeleted: { type: Boolean, default: false },
        deletedAt: { type: Date, default: null }
    },
    {
        // createdAt ordena las mediciones del mismo dia y le dice la hora al cliente
        timestamps: true,
        versionKey: false
    }
);

// Se piden siempre por usuario y de la mas reciente a la mas antigua
HeartRateSchema.index({ owner: 1, date: -1 });

export default mongoose.model<IHeartRateModel>('HeartRate', HeartRateSchema);
