import { NextFunction, Request, Response } from 'express';
import { MUSCLE_CATALOG } from '../data/muscles';

// Controlador del catálogo jerárquico de músculos.
// Sirve los grupos con sus partes y subpartes; no modifica ningún dato.
const listMuscles = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        res.status(200).json({ muscles: MUSCLE_CATALOG });
    } catch (error) {
        next(error);
    }
};

export default { listMuscles };
