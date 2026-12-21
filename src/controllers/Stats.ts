import { NextFunction, Request, Response } from 'express';
import StatsService from '../services/StatsService';

// Devuelve cuantos usuarios hay conectados ahora
const readOnline = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const online = await StatsService.getOnlineUsers();

        res.status(200).json({ online });
    } catch (error) {
        next(error);
    }
};

export default { readOnline };
