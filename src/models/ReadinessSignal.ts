import mongoose, { Document, Schema } from 'mongoose';

// De donde viene el dato: Health Connect (Android), Apple Salud o lo que escribe la persona a mano
export const READINESS_SOURCES = ['HEALTH_CONNECT', 'APPLE_HEALTH', 'MANUAL'] as const;
export type ReadinessSource = (typeof READINESS_SOURCES)[number];

// Las señales de un dia que el usuario comparte con Spotter para la readiness:
// horas de sueño, HRV y animo. Es un agregado diario, no el historial de salud.
export interface IReadinessSignal {

    // Usuario dueño del registro
    owner: mongoose.Types.ObjectId;

    // Dia de las señales (AAAA-MM-DD), con la fecha local de la persona. Solo hay un registro por dia
    date: string;

    // Horas dormidas (de 0 a 24). Es opcional: solo se guarda lo que la persona comparte
    sleepHours?: number;

    // HRV en milisegundos (0 o mas). Opcional
    hrvMs?: number;

    // Animo de 1 (muy bajo) a 5 (muy bueno). Opcional
    mood?: number;

    // Fuente de los datos
    source: ReadinessSource;

}

export interface IReadinessSignalModel extends IReadinessSignal, Document {}

const ReadinessSignalSchema: Schema = new Schema(
    {
        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        date: { type: String, required: true },
        sleepHours: { type: Number, min: 0, max: 24 },
        hrvMs: { type: Number, min: 0, max: 500 },
        mood: { type: Number, min: 1, max: 5, validate: Number.isInteger },
        source: { type: String, enum: READINESS_SOURCES, default: 'MANUAL' }
    },
    {
        timestamps: true,
        versionKey: false
    }
);

// Un solo registro por usuario y dia: volver a guardar el mismo dia lo actualiza
ReadinessSignalSchema.index({ owner: 1, date: 1 }, { unique: true });

export default mongoose.model<IReadinessSignalModel>('ReadinessSignal', ReadinessSignalSchema);
