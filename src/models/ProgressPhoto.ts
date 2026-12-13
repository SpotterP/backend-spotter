import mongoose, { Document, Schema } from 'mongoose';

// Una foto de progreso del usuario: el archivo va al bucket PRIVADO del servidor de ficheros
// y aqui solo se guarda su clave, su tipo y el dia en que se subio.
export interface IProgressPhoto {

    // Usuario dueño de la foto
    owner: mongoose.Types.ObjectId;

    // Clave del archivo en el bucket privado. No sale nunca en las respuestas
    key: string;

    // image/jpeg o image/png
    contentType: string;

    // Dia de la foto (AAAA-MM-DD, en UTC): el dia en que se subio
    date: string;

}

// Esta interfaz junta los datos de la foto con las propiedades de un documento de MongoDB
export interface IProgressPhotoModel extends IProgressPhoto, Document {}

const ProgressPhotoSchema: Schema = new Schema(

    {

        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        // select: false para que la clave del archivo no salga en ninguna respuesta
        key: { type: String, required: true, select: false },

        contentType: { type: String, required: true },

        date: { type: String, required: true }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Las fotos se piden siempre por usuario y de la mas reciente a la mas antigua
ProgressPhotoSchema.index({ owner: 1, createdAt: -1 });

export default mongoose.model<IProgressPhotoModel>('ProgressPhoto', ProgressPhotoSchema);
