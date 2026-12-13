import { NextFunction, Request, Response } from 'express';
import SessionService from '../services/SessionService';

// Controladores de la ruta publica /shared: no hay usuario (req.user), cualquiera con el enlace puede leer.

// Devuelve un entrenamiento compartido. Si el codigo no existe o ya no se comparte, 404
const readSharedSession = async (req: Request<{ token: string }>, res: Response, next: NextFunction) => {
    try {
        const session = await SessionService.getSharedSession(req.params.token);

        if (session) {
            res.status(200).json({ session });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { readSharedSession };
