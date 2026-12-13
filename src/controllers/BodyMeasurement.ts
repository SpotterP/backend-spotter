import { NextFunction, Request, Response } from 'express';
import BodyMeasurementService from '../services/BodyMeasurementService';

// Controladores de las medidas del propio usuario (/users/me/body-measurements).
// El dueño siempre es el usuario del token (req.user.id).

const createBodyMeasurement = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const bodyMeasurement = await BodyMeasurementService.createBodyMeasurement(req.body, req.user!.id);

        res.status(201).json({ bodyMeasurement });
    } catch (error) {
        next(error);
    }
};

const listMyBodyMeasurements = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const bodyMeasurements = await BodyMeasurementService.listBodyMeasurements(req.user!.id);

        res.status(200).json({ bodyMeasurements });
    } catch (error) {
        next(error);
    }
};

// Unas medidas de otro usuario se comportan como si no existieran: 404
const deleteMyBodyMeasurement = async (req: Request<{ bodyMeasurementId: string }>, res: Response, next: NextFunction) => {
    try {
        const bodyMeasurement = await BodyMeasurementService.softDeleteBodyMeasurement(req.user!.id, req.params.bodyMeasurementId);

        if (bodyMeasurement) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createBodyMeasurement, listMyBodyMeasurements, deleteMyBodyMeasurement };
