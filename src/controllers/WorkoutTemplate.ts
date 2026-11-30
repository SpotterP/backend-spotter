import { NextFunction, Request, Response } from 'express';

import WorkoutTemplateService from '../services/WorkoutTemplateService';

// Lista las plantillas de rutina (GET /workout-templates). Las puede ver cualquier usuario con sesion
const listTemplates = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const templates = await WorkoutTemplateService.listTemplates();

        res.status(200).json({ templates });
    } catch (error) {
        next(error);
    }
};

// Copia una plantilla a las rutinas del usuario (POST /workout-templates/:templateId/copy).
// La rutina nueva es del usuario de la sesion: 201 con ella, o 404 si la plantilla no existe
const copyTemplate = async (req: Request<{ templateId: string }>, res: Response, next: NextFunction) => {
    try {
        const workout = await WorkoutTemplateService.copyTemplate(req.params.templateId, req.user!.id);

        if (workout) {
            res.status(201).json({ workout });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { listTemplates, copyTemplate };
