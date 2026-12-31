import WorkoutSession, { IWorkoutSessionModel } from '../models/WorkoutSession';
import { buildPageInfo, getSkip } from '../utils/pagination';
import FriendshipService from './FriendshipService';
import StorageService from './StorageService';

// Los entrenamientos de una amiga, de solo lectura. Si no son amigas (o la solicitud esta pendiente) es un 404,
// sin decir si ese usuario o ese entrenamiento existen.

const notFound = () => Object.assign(new Error('not found'), { status: 404 });

export const assertFriend = async (userId: string, friendId: string) => {

    const friend = await FriendshipService.findFriend(userId, friendId);

    if (!friend) {
        throw notFound();
    }

    return { _id: friend._id, name: friend.name };
};

// Lo que una amiga puede ver. Se escoge campo a campo: la nota, la valoracion, las agujetas
// y las fotos "solo para mi" no salen nunca, y lo que se añada despues al entrenamiento tampoco
const forFriend = (session: IWorkoutSessionModel) => {

    const json = session.toJSON();
    const workout = json.workout as unknown as { name?: string } | null | undefined;

    return {
        _id: json._id,
        startedAt: json.startedAt,
        finishedAt: json.finishedAt,
        workoutName: workout?.name ?? null,
        exercises: json.exercises,
        // Las canciones del entreno se ven igual que el resto del entrenamiento compartido
        tracks: json.tracks ?? [],
        photos: (json.photos as { visibility: string }[]).filter((photo) => photo.visibility === 'FRIENDS')
    };
};

const POPULATE = [{ path: 'exercises.exercise' }, { path: 'workout', select: 'name' }];

export const listSessions = async (userId: string, friendId: string, page: number, limit: number) => {

    const friend = await assertFriend(userId, friendId);
    const filter = { user: friendId };

    const [sessions, total] = await Promise.all([
        WorkoutSession.find(filter).sort({ startedAt: -1, _id: -1 }).skip(getSkip(page, limit)).limit(limit).populate(POPULATE),
        WorkoutSession.countDocuments(filter)
    ]);

    return { friend, sessions: sessions.map(forFriend), pagination: buildPageInfo(page, limit, total) };
};

// El entrenamiento, solo si es de la amiga
const friendSession = async (userId: string, friendId: string, sessionId: string) => {

    const friend = await assertFriend(userId, friendId);
    const session = await WorkoutSession.findOne({ _id: sessionId, user: friendId }).populate(POPULATE);

    if (!session) {
        throw notFound();
    }

    return { friend, session };
};

export const getSession = async (userId: string, friendId: string, sessionId: string) => {

    const { friend, session } = await friendSession(userId, friendId, sessionId);

    return { friend, session: forFriend(session) };
};

// La imagen, solo si la foto esta compartida con las amigas
export const readPhoto = async (userId: string, friendId: string, sessionId: string, photoId: string) => {

    const { session } = await friendSession(userId, friendId, sessionId);
    const photo = session.photos.find((item) => String(item._id) === photoId && item.visibility === 'FRIENDS');

    if (!photo) {
        throw notFound();
    }

    return { body: await StorageService.readPrivate(photo.key), contentType: photo.contentType };
};

export default { listSessions, getSession, readPhoto };
