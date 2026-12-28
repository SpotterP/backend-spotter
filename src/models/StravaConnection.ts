import mongoose, { Document, Schema } from 'mongoose';

// Definimos los datos que puede tener la conexion de un usuario con Strava.
// Los tokens viven SOLO en la base de datos: la API nunca los devuelve al cliente.
export interface IStravaConnection {

    // Usuario dueño de la conexion. Solo puede haber una por usuario
    user: mongoose.Types.ObjectId;

    // Token de acceso para hablar con la API de Strava. No sale nunca en las respuestas
    accessToken: string;

    // Token para renovar el access token cuando caduca. Tampoco sale nunca
    refreshToken: string;

    // Cuando caduca el access token, segun lo que dice Strava
    expiresAt: Date;

    // Id numerico del atleta de Strava
    athleteId: string;

    // Nombre del atleta ("Marta Robles"), para enseñarlo en el perfil
    athleteName: string;

}

// Esta interfaz junta los datos de la conexion con las propiedades de un documento de MongoDB
export interface IStravaConnectionModel extends IStravaConnection, Document {}

// Definimos el esquema que va a seguir la conexion en la base de datos
const StravaConnectionSchema: Schema = new Schema(

    {
        // Un usuario no puede tener dos conexiones: lo garantice el indice unico de abajo
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },

        // Los tokens son cosa del servidor: nunca se envian en ninguna respuesta (ver StravaService)
        accessToken: { type: String, required: true },

        refreshToken: { type: String, required: true },

        expiresAt: { type: Date, required: true },

        athleteId: { type: String, required: true },

        athleteName: { type: String, required: true, trim: true }
    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Creamos y exportamos el modelo StravaConnection a partir del esquema
export default mongoose.model<IStravaConnectionModel>('StravaConnection', StravaConnectionSchema);