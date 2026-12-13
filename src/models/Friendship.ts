import mongoose, { Document, Schema } from 'mongoose';

// Una amistad entre dos usuarios. Empieza como solicitud pendiente y,
// cuando la otra persona la acepta, pasa a ser amistad.
export interface IFriendship {

    // Quien envia la solicitud
    requester: mongoose.Types.ObjectId;

    // Quien la recibe y puede aceptarla
    recipient: mongoose.Types.ObjectId;

    // PENDING: esperando respuesta. ACCEPTED: ya son amigos
    status: 'PENDING' | 'ACCEPTED';

}

// Esta interfaz junta los datos de la amistad con las propiedades de un documento de MongoDB
export interface IFriendshipModel extends IFriendship, Document {}

// Definimos el esquema que van a seguir las amistades en la base de datos
const FriendshipSchema: Schema = new Schema(

    {

        requester: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        status: { type: String, enum: ['PENDING', 'ACCEPTED'], default: 'PENDING' }

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// No puede haber dos solicitudes iguales del mismo usuario al mismo.
// El caso contrario (A->B y B->A) lo comprueba el servicio.
FriendshipSchema.index({ requester: 1, recipient: 1 }, { unique: true });

// Las amistades se buscan por quien las recibe
FriendshipSchema.index({ recipient: 1 });

// Creamos y exportamos el modelo Friendship a partir del esquema
export default mongoose.model<IFriendshipModel>('Friendship', FriendshipSchema);
