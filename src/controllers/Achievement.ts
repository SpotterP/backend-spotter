import { NextFunction, Request, Response } from 'express';
import AchievementService from '../services/AchievementService';

// Controlador de los logros del propio usuario (/users/me/achievements). El usuario es el del token.

// Los logros por ejercicio: los hitos conseguidos con su fecha y el siguiente pendiente
const listAchievements = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const achievements = await AchievementService.listAchievements(req.user!.id);

        res.status(200).json({ achievements });
    } catch (error) {
        next(error);
    }
};

export default { listAchievements };
