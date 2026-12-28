import { NextFunction, Request, Response } from 'express';
import FriendshipService from '../services/FriendshipService';
import ProgressService from '../services/ProgressService';
import FriendSessionService from '../services/FriendSessionService';
import FriendWorkoutService from '../services/FriendWorkoutService';

// Controladores de los amigos del propio usuario (/users/me/friends).
// El usuario siempre es el del token (req.user.id), nunca un dato que llegue en la peticion.

// Envia una solicitud de amistad por nombre de usuario (o email)
const sendRequest = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const friendship = await FriendshipService.sendRequest(req.body, req.user!.id);

        // 201: se ha creado una solicitud nueva, que queda pendiente
        res.status(201).json({ friendship });
    } catch (error) {
        next(error);
    }
};

// Acepta una solicitud que me han enviado. Si no existe, no es mia o ya no esta pendiente, 404.
const acceptRequest = async (req: Request<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const friendship = await FriendshipService.acceptRequest(req.params.requestId, req.user!.id);

        if (friendship) {
            res.status(200).json({ friendship });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Cancela o rechaza una solicitud pendiente. Si no existe, no es mia o ya fue aceptada, 404.
const deleteRequest = async (req: Request<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const friendship = await FriendshipService.deleteRequest(req.params.requestId, req.user!.id);

        if (friendship) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Devuelve mis amigos y mis solicitudes pendientes. Si no hay ninguna, las listas van vacias.
const listFriends = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await FriendshipService.listFriends(req.user!.id);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

// Quita a una amiga. Si no eran amigas, 404.
const removeFriend = async (req: Request<{ friendId: string }>, res: Response, next: NextFunction) => {
    try {
        const friendship = await FriendshipService.removeFriend(req.user!.id, req.params.friendId);

        if (friendship) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Compara mis musculos con los de una amiga (GET /users/me/friends/:friendId/compare?days=30).
// Los dias ya vienen validados en res.locals.query. Si no son amigas, 404 sin decir si ese usuario existe.
const compareWithFriend = async (req: Request<{ friendId: string }>, res: Response, next: NextFunction) => {
    try {
        const { days } = res.locals.query as { days: number };
        const friend = await FriendshipService.findFriend(req.user!.id, req.params.friendId);

        if (!friend) {
            return res.status(404).json({ message: 'not found' });
        }

        const comparison = await ProgressService.compareMuscles(req.user!.id, req.params.friendId, days);

        res.status(200).json({ comparison: { friend: { _id: friend._id, name: friend.name }, ...comparison } });
    } catch (error) {
        next(error);
    }
};

// Los entrenamientos de una amiga, del mas reciente al mas antiguo. La pagina y el limite vienen validados
const listFriendSessions = async (req: Request<{ friendId: string }>, res: Response, next: NextFunction) => {
    try {
        const { page, limit } = res.locals.query as { page: number; limit: number };

        res.status(200).json(await FriendSessionService.listSessions(req.user!.id, req.params.friendId, page, limit));
    } catch (error) {
        next(error);
    }
};

const getFriendSession = async (req: Request<{ friendId: string; sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await FriendSessionService.getSession(req.user!.id, req.params.friendId, req.params.sessionId));
    } catch (error) {
        next(error);
    }
};

// La imagen de una amiga no se guarda en cache: si deja de compartirla, deja de verse
const readFriendPhoto = async (req: Request<{ friendId: string; sessionId: string; photoId: string }>, res: Response, next: NextFunction) => {
    try {
        const { friendId, sessionId, photoId } = req.params;
        const { body, contentType } = await FriendSessionService.readPhoto(req.user!.id, friendId, sessionId, photoId);

        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.type(contentType).send(body);
    } catch (error) {
        next(error);
    }
};

const listFriendWorkouts = async (req: Request<{ friendId: string }>, res: Response, next: NextFunction) => {
    try {
        res.status(200).json(await FriendWorkoutService.listWorkouts(req.user!.id, req.params.friendId));
    } catch (error) {
        next(error);
    }
};

const copyFriendWorkout = async (req: Request<{ friendId: string; workoutId: string }>, res: Response, next: NextFunction) => {
    try {
        const workout = await FriendWorkoutService.copyWorkout(req.user!.id, req.params.friendId, req.params.workoutId);

        res.status(201).json({ workout });
    } catch (error) {
        next(error);
    }
};

export default { sendRequest, acceptRequest, deleteRequest, listFriends, removeFriend, compareWithFriend, listFriendSessions, getFriendSession, readFriendPhoto, listFriendWorkouts, copyFriendWorkout };
