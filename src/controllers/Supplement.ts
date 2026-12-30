import { NextFunction, Request, Response } from 'express';
import SupplementService from '../services/SupplementService';

// Controladores de los suplementos del propio usuario (/users/me/supplements).
// El dueño siempre es el usuario del token (req.user.id), nunca un dato que llegue en la peticion.

// Apunta un suplemento del usuario
const createSupplement = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const supplement = await SupplementService.createSupplement(req.body, req.user!.id);

        // 201: se ha creado un suplemento nuevo
        res.status(201).json({ supplement });
    } catch (error) {
        next(error);
    }
};

// Devuelve los suplementos del usuario por orden alfabetico.
// Si no ha apuntado ninguno, la lista va vacia: no es un 404.
const listMySupplements = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const supplements = await SupplementService.listSupplements(req.user!.id);

        res.status(200).json({ supplements });
    } catch (error) {
        next(error);
    }
};

// Cambia los datos de un suplemento. Si es de otro, esta borrado o no existe, 404:
// un suplemento de otro usuario se comporta como si no existiera.
const updateMySupplement = async (req: Request<{ supplementId: string }>, res: Response, next: NextFunction) => {
    try {
        const supplement = await SupplementService.updateSupplement(req.user!.id, req.params.supplementId, req.body);

        if (supplement) {
            res.status(200).json({ supplement });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Borra un suplemento del usuario (borrado logico). Si es de otro, ya estaba borrado o no existe, 404
const deleteMySupplement = async (req: Request<{ supplementId: string }>, res: Response, next: NextFunction) => {
    try {
        const supplement = await SupplementService.softDeleteSupplement(req.user!.id, req.params.supplementId);

        if (supplement) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createSupplement, listMySupplements, updateMySupplement, deleteMySupplement };
