import { NextFunction, Request, Response } from 'express';
import ExerciseService from '../services/ExerciseService';
import ProgressService from '../services/ProgressService';

// Controlador del progreso del propio usuario (GET /users/me/progress).
// El usuario siempre es el del token (req.user.id).
const readProgress = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const progress = await ProgressService.getProgress(req.user!.id);

        res.status(200).json({ progress });
    } catch (error) {
        next(error);
    }
};

// Estadisticas de un ejercicio del propio usuario (GET /users/me/progress/exercises/:exerciseId).
// El ejercicio tiene que existir en el catalogo (404 si no, o si esta borrado). Si existe pero el usuario
// nunca lo ha hecho, responde 200 con todo a 0 y la lista de puntos vacia
const readExerciseStats = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        // Esta ruta es solo para USER, asi que ve solo los ejercicios activos (isAdmin: false)
        const exercise = await ExerciseService.getExerciseById(req.params.exerciseId, false, req.user!.id);

        if (!exercise) {
            return res.status(404).json({ message: 'not found' });
        }

        const stats = await ProgressService.getExerciseStats(req.user!.id, exercise);

        res.status(200).json({ stats });
    } catch (error) {
        next(error);
    }
};

// Musculos trabajados en un periodo (GET /users/me/progress/muscles?from=&to=).
// El periodo ya viene validado en res.locals.query (el cliente lo manda en su hora local)
const readMuscles = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { from, to } = res.locals.query as { from: Date; to: Date };
        const muscles = await ProgressService.getPeriodMuscles(req.user!.id, from, to);

        res.status(200).json({ muscles });
    } catch (error) {
        next(error);
    }
};

// Racha, records y volumen por semana del propio usuario (GET /users/me/progress/summary)
const readSummary = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const summary = await ProgressService.getSummary(req.user!.id);

        res.status(200).json({ summary });
    } catch (error) {
        next(error);
    }
};

const readMuscleRanks = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const ranks = await ProgressService.getMuscleRanks(req.user!.id);
        res.status(200).json({ ranks });
    } catch (error) {
        next(error);
    }
};

export default { readProgress, readExerciseStats, readMuscles, readSummary, readMuscleRanks };
