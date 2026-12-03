import { NextFunction, Request, Response } from 'express';
import BodyWeightService from '../services/BodyWeightService';

// Controladores del peso corporal del propio usuario (/users/me/body-weights).
// El dueño siempre es el usuario del token (req.user.id), nunca un dato que llegue en la peticion.

// Apunta un peso del usuario
const createBodyWeight = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const bodyWeight = await BodyWeightService.createBodyWeight(req.body, req.user!.id);

        // 201: se ha creado un registro nuevo
        res.status(201).json({ bodyWeight });
    } catch (error) {
        next(error);
    }
};

// Devuelve el historial de peso del usuario, del mas reciente al mas viejo.
// Si no ha apuntado ninguno, la lista va vacia: no es un 404.
const listMyBodyWeights = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const bodyWeights = await BodyWeightService.listBodyWeights(req.user!.id);

        res.status(200).json({ bodyWeights });
    } catch (error) {
        next(error);
    }
};

export default { createBodyWeight, listMyBodyWeights };
