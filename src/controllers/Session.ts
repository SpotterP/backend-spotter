import { NextFunction, Request, Response } from 'express';
import AchievementService from '../services/AchievementService';
import music from './Music';
import SessionService from '../services/SessionService';
import { emitToUser } from '../socket';

// Controladores de los entrenamientos del propio usuario (/users/me/sessions).
// El usuario siempre es el del token (req.user.id).

// Guarda un entrenamiento terminado
const createSession = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const session = await SessionService.createSession(req.body, req.user!.id);

        // Cada serie lleva isRecord: si bate la mejor marca que tenia el usuario en ese ejercicio
        const [withRecords] = await SessionService.withRecords(req.user!.id, [session.toJSON()]);

        // Los logros (pesos clave) que este entrenamiento acaba de conseguir
        const newAchievements = await AchievementService.newAchievements(req.user!.id, session);

        // Avisamos en tiempo real a las conexiones abiertas de este usuario (Socket.IO)
        emitToUser(req.user!.id, 'session:created', withRecords);

        // 201: se ha creado un recurso nuevo
        res.status(201).json({ session: withRecords, newAchievements });
    } catch (error) {
        next(error);
    }
};

// Lista los entrenamientos del usuario con paginacion
const listSessions = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // ValidateQuery ya ha comprobado y convertido page y limit
        const { page, limit } = res.locals.query;

        const result = await SessionService.listSessions(req.user!.id, page, limit);

        // Cada entrenamiento lleva sus calorias estimadas
        const sessions = await SessionService.withRecords(req.user!.id, await SessionService.withCalories(req.user!.id, result.sessions));

        res.status(200).json({ sessions, pagination: result.pagination });
    } catch (error) {
        next(error);
    }
};

// Los dias de un mes en los que el usuario ha entrenado (para marcarlos en el calendario)
const listDays = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const days = await SessionService.listTrainedDays(req.user!.id, res.locals.query.month);

        res.status(200).json({ days });
    } catch (error) {
        next(error);
    }
};

// Devuelve un entrenamiento con sus ejercicios. Si es de otro usuario o no existe, 404
const readSession = async (req: Request<{ sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        const session = await SessionService.getSessionById(req.user!.id, req.params.sessionId);

        if (session) {
            const [withCalories] = await SessionService.withCalories(req.user!.id, [session]);
            const [withRecords] = await SessionService.withRecords(req.user!.id, [withCalories]);

            res.status(200).json({ session: withRecords });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Comparte un entrenamiento: devuelve el codigo y el enlace. Si no es del usuario o no existe, 404
const shareSession = async (req: Request<{ sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        const token = await SessionService.shareSession(req.user!.id, req.params.sessionId);

        if (token) {
            res.status(201).json({ token, url: `/shared/sessions/${token}` });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Deja de compartir un entrenamiento. 204 aunque no estuviera compartido; 404 si no es del usuario o no existe
const unshareSession = async (req: Request<{ sessionId: string }>, res: Response, next: NextFunction) => {
    try {
        const found = await SessionService.unshareSession(req.user!.id, req.params.sessionId);

        if (found) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createSession, listSessions, listDays, readSession, shareSession, unshareSession, attachSessionTracks: music.attachSessionTracks };
