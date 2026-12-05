import { NextFunction, Request, Response } from 'express';
import FriendshipService from '../services/FriendshipService';

// Controladores de los amigos del propio usuario (/users/me/friends).
// El usuario siempre es el del token (req.user.id), nunca un dato que llegue en la peticion.

// Envia una solicitud de amistad por email
const sendRequest = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const friendship = await FriendshipService.sendRequest(req.body.email, req.user!.id);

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

export default { sendRequest, acceptRequest, listFriends, removeFriend };
