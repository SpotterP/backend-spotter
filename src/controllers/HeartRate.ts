import { NextFunction, Request, Response } from 'express';
import HeartRateService from '../services/HeartRateService';

// Pulsaciones del propio usuario (/users/me/heart-rate). El dueño es siempre el del token.

const createHeartRate = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const heartRate = await HeartRateService.createHeartRate(req.body, req.user!.id);

        res.status(201).json({ heartRate });
    } catch (error) {
        next(error);
    }
};

// Sin mediciones, la lista va vacia (no es un 404)
const listMyHeartRates = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const heartRates = await HeartRateService.listHeartRates(req.user!.id);

        res.status(200).json({ heartRates });
    } catch (error) {
        next(error);
    }
};

const deleteMyHeartRate = async (req: Request<{ heartRateId: string }>, res: Response, next: NextFunction) => {
    try {
        const heartRate = await HeartRateService.softDeleteHeartRate(req.user!.id, req.params.heartRateId);

        if (heartRate) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createHeartRate, listMyHeartRates, deleteMyHeartRate };
