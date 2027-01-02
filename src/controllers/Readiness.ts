import { NextFunction, Request, Response } from 'express';
import ReadinessService from '../services/ReadinessService';

// Controlador de la readiness del propio usuario (/users/me/readiness/today).
// Los datos siempre son los del usuario del token (req.user.id).

// Devuelve la readiness de hoy (o del dia de ?date): nivel, recomendacion y los motivos
const getMyReadiness = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const readiness = await ReadinessService.getReadiness(req.user!.id, res.locals.query.date);

        res.status(200).json({ readiness });
    } catch (error) {
        next(error);
    }
};

export default { getMyReadiness };
