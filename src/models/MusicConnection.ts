import mongoose, { Document, Schema } from 'mongoose';

// Proveedores de música que se pueden conectar. De momento solo Spotify; el proveedor queda
// aislado en el servicio para poder añadir otro sin cambiar la app.
export const MUSIC_PROVIDERS = ['spotify'] as const;

export type MusicProvider = (typeof MUSIC_PROVIDERS)[number];

// Definimos los datos que puede tener la conexion de un usuario con una app de musica.
// Los tokens viven SOLO en la base de datos: la API nunca los devuelve al cliente.
export interface IMusicConnection {

    // Usuario dueño de la conexion. Solo puede haber una por usuario
    userId: mongoose.Types.ObjectId;

    // App de musica conectada (de momento 'spotify')
    provider: MusicProvider;

    // Id de la cuenta en la app de musica
    accountId: string;

    // Nombre de la cuenta ("Marta"), para enseñarla en el perfil
    accountName: string;

    // Token de acceso para hablar con la API de musica. No sale nunca en las respuestas
    accessToken: string;

    // Token para renovar el access token cuando caduca. Tampoco sale nunca
    refreshToken: string;

    // Cuando caduca el access token, segun lo que dice la app de musica
    expiresAt: Date;

    // Playlist elegida para el entreno. Es opcional: hasta que se elige no existe
    playlistId?: string | null;

    playlistName?: string | null;

    // Cuando se conecto la cuenta por ultima vez
    connectedAt: Date;

}

// Esta interfaz junta los datos de la conexion con las propiedades de un documento de MongoDB
export interface IMusicConnectionModel extends IMusicConnection, Document {}

// Definimos el esquema que va a seguir la conexion en la base de datos.
// La coleccion se llama 'musicconnections'.
const MusicConnectionSchema: Schema = new Schema(

    {
        // Un usuario no puede tener dos conexiones: lo garantiza el indice unico de abajo
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },

        provider: { type: String, enum: MUSIC_PROVIDERS, default: 'spotify' },

        accountId: { type: String, required: true },

        accountName: { type: String, required: true, trim: true },

        // Los tokens son cosa del servidor: nunca se envian en ninguna respuesta (ver MusicService)
        accessToken: { type: String, required: true },

        refreshToken: { type: String, required: true },

        expiresAt: { type: Date, required: true },

        // Playlist del entreno elegida para el usuario. Sin requerir: se elige despues de conectar
        playlistId: { type: String, trim: true, default: null },

        playlistName: { type: String, trim: true, default: null },

        connectedAt: { type: Date, required: true }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// Creamos y exportamos el modelo MusicConnection a partir del esquema
export default mongoose.model<IMusicConnectionModel>('MusicConnection', MusicConnectionSchema);
