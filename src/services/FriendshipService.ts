import mongoose, { HydratedDocument } from 'mongoose';
import Friendship, { IFriendship } from '../models/Friendship';
import User from '../models/User';

// Tipo de un documento de amistad ya cargado por Mongoose
type FriendshipDocument = HydratedDocument<IFriendship>;

// Lo que se lee de cada persona
type Person = { _id: mongoose.Types.ObjectId; name: string; username?: string };

// Errores con status: el ErrorHandler los convierte en la respuesta
const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });
const notFound = () => Object.assign(new Error('Usuario no encontrado'), { status: 404 });
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });

// Envia una solicitud de amistad a la persona que tiene ese nombre de usuario (o ese email).
// Si no existe, 404. Si es el suyo, 400 con un mensaje claro. Si ya hay solicitud o ya son amigos, 409.
export const sendRequest = async ({ username, email }: { username?: string; email?: string }, requesterId: string): Promise<FriendshipDocument> => {

    // La @ del principio no forma parte del nombre
    const search = username ? { username: username.trim().replace(/^@/, '').toLowerCase() } : { email: email!.toLowerCase().trim() };
    const recipient = await User.findOne({ ...search, isDeleted: false });

    if (!recipient) {
        throw notFound();
    }

    if (recipient.id === requesterId) {
        throw badRequest('No puedes pedir amistad a ti misma');
    }

    // Miramos las dos direcciones: que yo ya la enviara o que ella ya me la enviara a mi
    const existing = await Friendship.exists({
        $or: [
            { requester: requesterId, recipient: recipient._id },
            { requester: recipient._id, recipient: requesterId }
        ]
    });

    if (existing) {
        throw conflict('Ya existe una solicitud o una amistad con esa persona');
    }

    return Friendship.create({ requester: requesterId, recipient: recipient._id });

};

// Acepta una solicitud. Solo puede aceptarla quien la recibe y mientras este pendiente;
// en cualquier otro caso devuelve null y el controlador responde 404.
export const acceptRequest = (requestId: string, userId: string): Promise<FriendshipDocument | null> =>
    Friendship.findOneAndUpdate(
        { _id: requestId, recipient: userId, status: 'PENDING' },
        { status: 'ACCEPTED' },
        { new: true }
    );

// Cancela o rechaza una solicitud pendiente: la puede borrar quien la envio (cancelar) o quien la recibio (rechazar).
// Si no existe, es de otras personas o ya fue aceptada, devuelve null y el controlador responde 404.
export const deleteRequest = (requestId: string, userId: string): Promise<FriendshipDocument | null> =>
    Friendship.findOneAndDelete({
        _id: requestId,
        status: 'PENDING',
        $or: [{ requester: userId }, { recipient: userId }]
    });

// Devuelve mis amigos y mis solicitudes pendientes (las que me han enviado y las que he enviado).
// De cada persona solo se enseña el id, el nombre y el nombre de usuario, nunca el email.
export const listFriends = async (userId: string) => {

    const me = new mongoose.Types.ObjectId(userId);

    const friendships = await Friendship.find({ $or: [{ requester: me }, { recipient: me }] })
        .sort({ createdAt: -1 })
        .populate({ path: 'requester recipient', select: 'name username' });

    const friends: unknown[] = [];
    const requests: unknown[] = [];
    const sent: unknown[] = [];

    for (const friendship of friendships) {

        const requester = friendship.requester as unknown as Person | null;
        const recipient = friendship.recipient as unknown as Person | null;

        // Si alguno de los dos se ha borrado de la base, lo saltamos
        if (!requester || !recipient) {
            continue;
        }

        const iAmRequester = requester._id.equals(me);
        const other = iAmRequester ? recipient : requester;

        if (friendship.status === 'ACCEPTED') {
            friends.push({ _id: other._id, name: other.name, username: other.username });
        } else if (iAmRequester) {
            sent.push({ _id: friendship._id, user: { _id: other._id, name: other.name, username: other.username } });
        } else {
            requests.push({ _id: friendship._id, user: { _id: other._id, name: other.name, username: other.username } });
        }
    }

    return { friends, requests, sent };

};

// Quita a una amiga: se borra la amistad en las dos direcciones a la vez.
// Devuelve null si no eran amigas (el controlador responde 404).
export const removeFriend = (userId: string, friendId: string): Promise<FriendshipDocument | null> =>
    Friendship.findOneAndDelete({
        status: 'ACCEPTED',
        $or: [
            { requester: userId, recipient: friendId },
            { requester: friendId, recipient: userId }
        ]
    });

// Devuelve a la amiga (su id y su nombre) si son amigas de verdad, y null si no.
// Una solicitud pendiente no cuenta, y tampoco una amiga cuya cuenta se ha borrado.
export const findFriend = async (userId: string, friendId: string): Promise<{ _id: mongoose.Types.ObjectId; name: string } | null> => {

    const friendship = await Friendship.exists({
        status: 'ACCEPTED',
        $or: [
            { requester: userId, recipient: friendId },
            { requester: friendId, recipient: userId }
        ]
    });

    if (!friendship) {
        return null;
    }

    return User.findOne({ _id: friendId, isDeleted: false }).select('name').lean();

};

export default { sendRequest, acceptRequest, deleteRequest, listFriends, removeFriend, findFriend };
