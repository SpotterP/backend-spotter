import { NextFunction, Request, Response } from 'express';
import ReadinessSignalService from '../services/ReadinessSignalService';

// Controladores de las señales de readiness del propio usuario (/users/me/readiness/signals).
// El dueño siempre es el usuario del token (req.user.id), nunca un dato que llegue en la peticion.

// Guarda las señales de un dia: 201 si es la primera vez de ese dia y 200 si se actualizan
const saveMySignals = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { signal, created } = await ReadinessSignalService.saveSignals(req.body, req.user!.id);

        res.status(created ? 201 : 200).json({ signal });
    } catch (error) {
        next(error);
    }
};

// Devuelve las señales recientes del usuario. Si no tiene ninguna, la lista va vacia
const listMySignals = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const signals = await ReadinessSignalService.listRecentSignals(req.user!.id);

        res.status(200).json({ signals });
    } catch (error) {
        next(error);
    }
};

export default { saveMySignals, listMySignals };
