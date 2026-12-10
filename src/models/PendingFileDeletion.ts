import mongoose, { Document, Schema } from 'mongoose';

// Un archivo que se tenia que borrar del servidor de ficheros y no se pudo (por ejemplo, al borrar una
// cuenta con el servidor caido). Se queda aqui hasta que un reintento lo borra: asi no queda huerfano.
export interface IPendingFileDeletion {

    // Bucket donde esta el archivo: el publico (fotos de perfil) o el privado (fotos de los usuarios)
    bucket: string;

    // Nombre del archivo dentro del bucket
    objectName: string;

    // Cuantos reintentos han fallado ya
    attempts: number;

    // El ultimo error, para saber por que sigue pendiente
    lastError?: string;

    createdAt?: Date;

}

export interface IPendingFileDeletionModel extends IPendingFileDeletion, Document {}

const PendingFileDeletionSchema: Schema = new Schema(

    {

        bucket: { type: String, required: true },

        objectName: { type: String, required: true },

        attempts: { type: Number, default: 0 },

        lastError: { type: String }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Un archivo se apunta una sola vez aunque falle varias veces
PendingFileDeletionSchema.index({ bucket: 1, objectName: 1 }, { unique: true });

export default mongoose.model<IPendingFileDeletionModel>('PendingFileDeletion', PendingFileDeletionSchema);
